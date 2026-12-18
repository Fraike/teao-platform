import { recordWecomFailure, wecomFailureReason } from "./wecom-delivery-alerts.ts";
import { pushAllowed } from "./push-settings.ts";
import { capturePushGuard, pushDisabledError } from "./push-policy.ts";
import cron from "node-cron";
import { createHash } from "node:crypto";
import { readConfig, writeConfig } from "../config.js";
import { getDB } from "./production-store.js";
import {
  generateProductionReport,
  generateProductionReportRange,
  getProductionReportRecordPage,
  buildWecomContent,
  buildEmptyContent,
  hasProductionData,
} from "./report.js";
import { productionReportPages } from "./production-report-pages.ts";
import { sendWecomMessage } from "./wecom.js";

let busy = false;

function apiError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function logDB() {
  const d = getDB();
  d.exec(`
    CREATE TABLE IF NOT EXISTS production_report_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL,
      data_source TEXT NOT NULL, actor TEXT NOT NULL, status TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS production_report_sends (
      id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL,
      data_source TEXT NOT NULL, trigger_type TEXT NOT NULL, status TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_production_report_send_date ON production_report_sends(date, status);
  `);
  const extraColumns = {
    production_report_operations: ["target_source", "error_code"],
    production_report_sends: ["actor", "content_hash", "error_code", "progress"],
  };
  for (const [table, fields] of Object.entries(extraColumns)) {
    const existing = d.prepare(`PRAGMA table_info(${table})`).all();
    for (const field of fields) {
      if (!existing.some((column) => column.name === field)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${field} TEXT`);
    }
  }
  return d;
}

async function withOperation(action, actor, run, changesConfig = false) {
  if (busy) throw apiError(409, "生产日报正在处理，请稍后重试", "PRODUCTION_BUSY");
  busy = true;
  let d;
  let id;
  try {
    const config = readConfig();
    d = logDB();
    const now = new Date().toISOString();
    id = d.prepare("INSERT INTO production_report_operations (action, data_source, actor, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)")
      .run(action, config.dataSource, actor || "user", now, now).lastInsertRowid;
    const result = await run(config, d);
    const targetSource = changesConfig ? result.nextConfig.dataSource : config.dataSource;
    // A log failure must happen before config persistence. No await between success log and commit.
    d.prepare("UPDATE production_report_operations SET status = 'success', target_source = ?, updated_at = ? WHERE id = ?").run(targetSource, new Date().toISOString(), id);
    if (changesConfig) writeConfig(result.nextConfig);
    return changesConfig ? result.response : result;
  } catch (error) {
    try {
      if (id) d.prepare("UPDATE production_report_operations SET status = 'failed', error_code = ?, updated_at = ? WHERE id = ?").run(error.code || `HTTP_${error.status || 500}`, new Date().toISOString(), id);
    } catch { console.error("[production] operation failure could not be logged"); }
    throw error;
  } finally {
    busy = false;
  }
}

export function isProductionSourceReady(config) {
  try {
    getDB().prepare("SELECT 1 FROM assembly_records LIMIT 1").get();
    getDB().prepare("SELECT 1 FROM injection_records LIMIT 1").get();
    return true;
  } catch {
    return false;
  }
}

export async function updateProductionConfig(updates, actor) {
  if (!updates || typeof updates !== "object" || Array.isArray(updates)) throw apiError(400, "配置格式无效");
  if (Object.hasOwn(updates, "dataSource")) throw apiError(400, "生产日报已固定使用内部平台数据");
  return withOperation("update_config", actor, async (config) => {
    const fields = ["wecomWebhook", "cronExpression", "enabled", "restDays", "makeupWorkdays"];
    const next = { ...config };
    for (const field of fields) if (updates[field] !== undefined) next[field] = updates[field];
    if (!cron.validate(next.cronExpression)) throw apiError(400, "定时表达式无效");
    return { nextConfig: next, response: { ok: true } };
  }, true);
}

function validateDate(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw apiError(400, "日期格式无效", "INVALID_DATE");
  }
}

function validateRange(dateFrom, dateTo) {
  validateDate(dateFrom);
  validateDate(dateTo);
  const from = Date.parse(`${dateFrom}T00:00:00Z`);
  const to = Date.parse(`${dateTo}T00:00:00Z`);
  if (from > to) throw apiError(400, "开始日期不能晚于结束日期", "INVALID_DATE_RANGE");
  const days = Math.floor((to - from) / 86400000) + 1;
  if (days > 365) throw apiError(400, "单次最多查询365个自然日", "DATE_RANGE_TOO_LARGE");
}

export async function getProductionReport(date, actor) {
  validateDate(date);
  return withOperation("generate_report", actor, (config) => generateProductionReport(date, config));
}

export async function getProductionReportRange(dateFrom, dateTo, actor) {
  validateRange(dateFrom, dateTo);
  return withOperation("generate_range_report", actor, () => generateProductionReportRange(dateFrom, dateTo));
}

export async function getProductionReportRecords(department, dateFrom, dateTo, page = 1, pageSize = 50) {
  validateRange(dateFrom, dateTo);
  if (!['assembly', 'injection'].includes(department)) throw apiError(400, "部门参数无效", "INVALID_DEPARTMENT");
  if (!Number.isInteger(page) || page < 1) throw apiError(400, "页码必须为正整数", "INVALID_PAGE");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw apiError(400, "每页数量必须在1到100之间", "INVALID_PAGE_SIZE");
  return getProductionReportRecordPage(department, dateFrom, dateTo, page, pageSize);
}

export async function previewProductionReport(date, actor) {
  const report = await getProductionReport(date, actor);
  const pending = unfinished(logDB(), date);
  const parts = pending?.parts ?? productionReportPages(reportContent(report));
  const start = pending?.next ?? 0;
  const prefix = pending ? `上次推送未完成，以下为原日报第 ${start + 1} 段起的内容。请先核对群记录。\n\n` : "";
  return { ok: true, date, dataSource: report.dataSource, generatedAt: report.generatedAt, missingDepartments: report.missingDepartments,
    hasData: hasProductionData(report), content: prefix + parts.slice(start).join("\n\n──────────\n\n") };
}

function reportContent(report) {
  return hasProductionData(report) ? buildWecomContent(report.date, report.assembly, report.injection, report.dataSource) : buildEmptyContent(report.date, report.dataSource);
}

function repeatState(d, date) {
  const uncertain = d.prepare("SELECT 1 FROM production_report_sends WHERE date = ? AND status IN ('pending', 'unknown') LIMIT 1").get(date);
  if (uncertain) return "skipped_uncertain";
  return d.prepare("SELECT 1 FROM production_report_sends WHERE date = ? AND status = 'sent' LIMIT 1").get(date) ? "skipped_duplicate" : null;
}

const hash = value => createHash("sha256").update(value).digest("hex");

function unfinished(d, date) {
  const row = d.prepare("SELECT id, status, progress, content_hash FROM production_report_sends WHERE date=? ORDER BY id DESC LIMIT 1").get(date);
  return row?.progress ? { ...JSON.parse(row.progress), id: row.id, status: row.status, contentHash: row.content_hash } : null;
}

function startAttempt(d, date, config, automatic, actor, batch, previous) {
  const now = new Date().toISOString();
  const progress = JSON.stringify(batch);
  return d.transaction(() => {
    if (previous) {
      const current = unfinished(d, date);
      if (current?.id !== previous.id || current.next !== previous.next || current.status !== previous.status) {
        throw apiError(409, "日报推送进度已更新，请刷新后重试");
      }
      const claimed = d.prepare("UPDATE production_report_sends SET progress=NULL WHERE id=? AND progress IS NOT NULL").run(previous.id);
      if (!claimed.changes) throw apiError(409, "日报推送进度已更新，请刷新后重试");
    }
    return d.prepare(`INSERT INTO production_report_sends
      (date, data_source, trigger_type, status, created_at, updated_at, actor, content_hash, progress)
      VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)`)
      .run(date, config.dataSource, automatic ? "automatic" : "manual", now, now, actor || (automatic ? "cron" : "user"),
        batch.contentHash, progress).lastInsertRowid;
  }).immediate();
}

async function deliverReport(d, id, batch, webhook, valid, alert) {
  const total = batch.parts.length;
  const checkpoint = d.prepare("UPDATE production_report_sends SET status=?, progress=?, error_code=?, updated_at=? WHERE id=?");
  const save = (status, progress, code = null) => checkpoint.run(status, progress ? JSON.stringify(progress) : null, code, new Date().toISOString(), id);
  while (batch.next < total) {
    try {
      await sendWecomMessage(webhook, batch.parts[batch.next], { channel: "production", shouldSend: valid });
    } catch (error) {
      const paused = ["PUSH_DISABLED", "SEND_CANCELLED"].includes(error.code);
      const rejected = error.code === "SEND_REJECTED";
      const status = paused ? "paused" : rejected ? "rejected" : "unknown";
      const resume = batch.next > 0 || status === "unknown";
      save(status, resume ? batch : null, error.code || "SEND_RESULT_UNCERTAIN");
      const part = total > 1 ? `第 ${batch.next + 1}/${total} 段，已成功 ${batch.next} 段` : "";
      if (paused) throw apiError(409, part ? part + "，推送已暂停" : pushDisabledError().message, "PUSH_DISABLED");
      if (status === "unknown") error.reportNetworkFailure = true;
      const subject = [alert.subject, part].filter(Boolean).join(" · ");
      recordWecomFailure({ ...alert, subject, key: "production:send:" + id, status, error });
      error.message = [part, wecomFailureReason(status, error),
        rejected && batch.next ? "再次推送将从本段继续。" : ""].filter(Boolean).join(" · ");
      throw error;
    }
    batch.next++;
    if (batch.next === total) save("sent", null);
    else save("pending", batch);
  }
}

function checkUncertainPart(previous, verification, checkDelivery) {
  const uncertain = previous && ["unknown", "pending"].includes(previous.status);
  if (verification !== undefined) {
    if (!uncertain || verification?.attempt !== previous.id || verification?.part !== previous.next + 1 ||
      typeof verification?.received !== "boolean") {
      throw apiError(409, "日报推送进度已变化，请重新核对群消息。", "STALE_REPORT_VERIFICATION");
    }
  } else if (uncertain) {
    if (!checkDelivery) throw apiError(409, "请刷新页面并核对本段是否送达。", "REPORT_VERIFICATION_REQUIRED");
    return { status: "verify", attempt: previous.id, part: previous.next + 1, total: previous.parts.length };
  }
}

export async function sendProductionReport(date, {
  automatic = false, confirmRepeat = false, actor, shouldSend, verification, checkDelivery = false,
} = {}) {
  validateDate(date);
  if (!pushAllowed("production")) {
    if (automatic) return { ok: true, date, status: "skipped_disabled" };
    throw pushDisabledError();
  }
  const allowed = capturePushGuard("production");
  const valid = () => allowed() && (!shouldSend || shouldSend());
  return withOperation("send_report", actor || (automatic ? "cron" : "user"), async (config, d) => {
    if (!valid()) throw pushDisabledError();
    const previous = unfinished(d, date);
    const repeated = repeatState(d, date);
    if (repeated && automatic) return { ok: true, date, dataSource: config.dataSource, status: repeated };
    const verificationPrompt = checkUncertainPart(previous, verification, checkDelivery);
    if (verificationPrompt) return verificationPrompt;
    if (repeated && !previous && !confirmRepeat) throw apiError(409, "该日报已发送或发送结果待核查，请确认是否重复发送", "REPEAT_CONFIRMATION_REQUIRED");
    const report = previous ? null : await generateProductionReport(date, config);
    if (automatic && report && !hasProductionData(report)) return { ok: true, date, dataSource: config.dataSource, status: "skipped_empty" };
    const deliveryAlert = { module: "生产日报", subject: date, link: "/production-report",
      actorId: automatic ? undefined : actor, inline: !automatic };
    if (!config.wecomWebhook) {
      const error = apiError(400, "未配置企微 Webhook，请联系管理员核对生产日报的群机器人配置", "WEBHOOK_NOT_CONFIGURED");
      recordWecomFailure({ ...deliveryAlert, key: `production:missing:${date}:${actor ?? "cron"}`,
        status: "not_configured", error });
      throw error;
    }
    if (!valid()) throw pushDisabledError();
    const destination = hash(config.wecomWebhook);
    if (previous && destination !== previous.destination) {
      throw apiError(409, "日报上次未推送完，群机器人已变更。请管理员核对原群和推送配置后再补发。", "REPORT_DESTINATION_CHANGED");
    }
    const content = report && reportContent(report);
    const batch = previous ? { parts: previous.parts, next: previous.next, destination, contentHash: previous.contentHash }
      : { parts: productionReportPages(content), next: 0, destination, contentHash: hash(content) };
    // A verified delivery must never go back through the webhook, including the final part.
    if (verification?.received) batch.next++;
    if (batch.next === batch.parts.length) {
      const done = d.prepare(`UPDATE production_report_sends SET status='sent', progress=NULL, updated_at=?
        WHERE id=? AND status=? AND json_extract(progress,'$.next')=?`)
        .run(new Date().toISOString(), previous.id, previous.status, previous.next);
      if (!done.changes) throw apiError(409, "日报推送进度已变化，请刷新后核对。", "STALE_REPORT_VERIFICATION");
      return { ok: true, date, status: "sent", message: "已确认群内收到最后一段，未重复推送。" };
    }
    const start = batch.next;
    const id = startAttempt(d, date, config, automatic, actor, batch, previous);
    await deliverReport(d, id, batch, config.wecomWebhook, valid, deliveryAlert);
    const message = previous ? `已从第 ${start + 1} 段补发，原日报共 ${batch.parts.length} 段，已全部送达企微`
      : batch.parts.length > 1 ? `已分 ${batch.parts.length} 段推送到企业微信群` : "已推送到企业微信群";
    return { ok: true, date, dataSource: config.dataSource, status: "sent", message };
  });
}
