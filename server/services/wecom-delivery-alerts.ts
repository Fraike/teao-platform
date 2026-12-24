import { notificationWindow, type NotificationWindow } from './notification-window.ts';
import type Database from 'better-sqlite3';
import { getDB } from './standard-store.js';

interface FailureAlert {
  key: string;
  module: string;
  subject: string;
  link: string;
  status: string;
  error?: unknown;
  actorId?: string;
  recipientId?: string;
  inline?: boolean;
}

const ignored = new Set(['sent', 'cancelled', 'pending', 'queued', 'disabled', 'sample_suppressed']);

export function wecomFailureReason(status: string, error?: unknown) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  const wecomCode = error instanceof Error && 'wecomCode' in error && Number.isInteger(error.wecomCode) ? error.wecomCode : undefined;
  const suffix = wecomCode === undefined ? '' : `（企微错误码 ${wecomCode}）`;
  if (status === 'group_unverified') return '请管理员核实产品标准公告机器人指向特澳内部群，确认配置后补发结案公告。';
  if (status === 'unbound' || code === 'RECIPIENT_UNBOUND') return '收件人未绑定有效的企微账号，请在用户管理核对绑定。';
  if (code === 'WEBHOOK_NOT_CONFIGURED') return '生产日报群机器人未配置，请联系管理员核对生产日报的企微 Webhook。';
  if (status === 'not_configured' || code === 'APP_NOT_CONFIGURED') return '企微应用未配置，请联系管理员核对企业和应用配置。';
  if (status === 'permission_missing') return '收件人缺少工程变更权限，请核对账号权限。';
  if (status === 'link_unconfigured') return '工程变更未配置站点地址，请在系统设置核对企微处理入口。';
  if (status === 'inactive') return '收件人账号已停用，请核对账号状态或改派待办。';
  if (code === 'SEND_RESULT_UNCERTAIN' && error instanceof Error && 'reportNetworkFailure' in error) {
    return '生产日报请求超时或未收到有效响应，请检查网络并核对群消息，确认未送达后再补发。';
  }
  if (['unknown', 'uncertain'].includes(status) || code === 'SEND_RESULT_UNCERTAIN') {
    return '送达结果不确定，请先在企业微信核查是否已收到，再决定是否重发。';
  }
  if (wecomCode === 40058) return '企微拒绝了消息参数，请检查消息格式和字节长度。' + suffix;
  if (wecomCode === 60020) return '企业微信拒绝当前服务器 IP，请核对应用可信 IP。' + suffix;
  if (wecomCode === 81013 || wecomCode === 60111 || (error instanceof Error && 'invalidRecipient' in error && error.invalidRecipient)) return '企业微信无法投递给该成员，请核对账号绑定和应用可见范围。' + suffix;
  if (code === 'TOKEN_FAILED') return '获取企微应用凭据失败，请核对企业、应用凭据及网络。' + suffix;
  if (code === 'SEND_REJECTED' || status === 'rejected') return '企业微信拒绝发送，请联系管理员核对推送配置。' + suffix;
  return '发送失败，请联系管理员核对推送配置、收件人及服务日志。';
}

const prepared = new WeakSet<Database.Database>();

function prepare(db: Database.Database) {
  if (prepared.has(db)) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS wecom_delivery_alerts (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, time TEXT NOT NULL,
      link TEXT NOT NULL, actorId TEXT, recipientId TEXT, inline INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wecom_delivery_acknowledgements (
      userId TEXT NOT NULL, alertId TEXT NOT NULL, acknowledgedAt TEXT NOT NULL,
      PRIMARY KEY (userId, alertId)
    );
    CREATE TABLE IF NOT EXISTS wecom_delivery_retries (
      alertId TEXT PRIMARY KEY, source TEXT NOT NULL, nextId TEXT UNIQUE NOT NULL,
      requestedBy TEXT NOT NULL, requestedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wecom_retry_source ON wecom_delivery_retries(source);
    CREATE INDEX IF NOT EXISTS wecom_delivery_alerts_time ON wecom_delivery_alerts(time DESC);
  `);
  prepared.add(db);
  return db;
}

export function recordWecomFailure(alert: FailureAlert, database?: Database.Database) {
  if (ignored.has(alert.status)) return;
  const uncertain = alert.status === 'unknown' || alert.status === 'uncertain';
  try {
    const db = prepare(database ?? getDB());
    const retry = db.prepare('SELECT nextId FROM wecom_delivery_retries WHERE source=? ORDER BY rowid DESC LIMIT 1')
      .get(alert.key) as { nextId: string } | undefined;
    db.prepare(`INSERT OR IGNORE INTO wecom_delivery_alerts VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      retry?.nextId ?? 'wecom_delivery:' + alert.key, alert.module + (uncertain ? '企微送达待核查' : '企微推送失败'),
      `${alert.subject} · ${wecomFailureReason(alert.status, alert.error)}`, new Date().toISOString(),
      alert.link, alert.actorId ?? null, alert.recipientId ?? null, Number(Boolean(alert.inline)),
    );
  } catch { console.error('[wecom-delivery] 无法记录站内推送告警'); }
}

type Viewer = { id: string; role?: string; permissions?: string[] };

function visibleFailures(user: Viewer, database?: Database.Database) {
  const db = prepare(database ?? getDB());
  const args = { id: user.id, admin: Number(user.role === 'admin'),
    sample: Number(user.permissions?.includes('samples_access') ?? false),
    engineering: Number(user.permissions?.includes('engineering_change') ?? false),
    inventory: Number(user.permissions?.includes('inventory_count') ?? false),
    production: Number(user.permissions?.some(key => key === 'production' || key === 'reports') ?? false),
  };
  // The notifications store also runs without the engineering module in isolated deployments.
  const visible = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='engineering_changes'").get()
    ? `AND (link NOT LIKE '/engineering-changes?changeId=%' OR NOT EXISTS (
        SELECT 1 FROM engineering_changes c WHERE c.id=substr(link,length('/engineering-changes?changeId=')+1)
          AND json_extract(c.body,'$.trash') IS NOT NULL))` : '';
  const where = `WHERE (@admin=1 OR ((actorId=@id OR recipientId=@id) AND (
    (@sample=1 AND link LIKE '/samples?%') OR (@engineering=1 AND link LIKE '/engineering-changes?%')
    OR (@inventory=1 AND link LIKE '/inventory-counts?%') OR (@production=1 AND link='/production-report')
  ))) AND time >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days') ${visible}
    AND NOT EXISTS (SELECT 1 FROM wecom_delivery_acknowledgements a
      WHERE a.userId=@id AND a.alertId=wecom_delivery_alerts.id)`;
  return { db, args, where };
}

export function acknowledgeWecomFailures(user: Viewer, target: { id: string } | { title: string; through: number }, database?: Database.Database) {
  const { db, args, where } = visibleFailures(user, database);
  // Keep alerts created after the displayed group snapshot, even within the same millisecond.
  const clause = 'id' in target ? 'id=@alertId' : 'title=@title AND rowid<=@through';
  return db.prepare(`INSERT OR IGNORE INTO wecom_delivery_acknowledgements (userId, alertId, acknowledgedAt)
    SELECT @id, id, @now FROM wecom_delivery_alerts ${where} AND ${clause}`)
    .run({ ...args, now: new Date().toISOString(), ...('id' in target ? { alertId: target.id } : target) }).changes;
}

export function listWecomFailures(user: Viewer, database?: Database.Database, view?: NotificationWindow) {
  const { db, args, where } = visibleFailures(user, database);
  const { total } = db.prepare(`SELECT count(*) AS total FROM wecom_delivery_alerts ${where}`).get(args) as { total: number };
  const through = view === 'groups' ? 'max(rowid) OVER (PARTITION BY title)' : 'rowid';
  const query = notificationWindow(`SELECT id, ${through} AS alertSequence, 'wecom_delivery' AS type, title, description, time, link,
    CASE WHEN actorId=@id AND inline=0 THEN 1 ELSE 0 END AS toast
    FROM wecom_delivery_alerts ${where}`, view);
  const data = db.prepare(query.sql).all({ ...args, ...query.params });
  return { total, data };
}

export function visibleFailure(user: Viewer, id: string) {
  const { db, args, where } = visibleFailures(user);
  return db.prepare(`SELECT id, title, description, time, link, recipientId,
      (SELECT source FROM wecom_delivery_retries WHERE nextId=@alertId) AS source,
      EXISTS(SELECT 1 FROM wecom_delivery_retries WHERE alertId=@alertId) AS retried
    FROM wecom_delivery_alerts ${where} AND id=@alertId`).get({ ...args, alertId: id }) as {
      id: string; title: string; description: string; time: string; link: string; recipientId?: string;
      source?: string; retried: number;
    } | undefined;
}

export function requestDeliveryRetry(user: Viewer, id: string, source: string, enqueue: () => boolean) {
  const db = prepare(getDB());
  return db.transaction(() => {
    const current = visibleFailure(user, id);
    if (!current || current.retried) return false;
    db.prepare('INSERT INTO wecom_delivery_retries VALUES (?, ?, ?, ?, ?)')
      .run(id, source, 'wecom_delivery:retry:' + crypto.randomUUID(), user.id, new Date().toISOString());
    if (!enqueue()) throw Object.assign(new Error('任务已变化，请重新查看'), { status: 409 });
    acknowledgeWecomFailures(user, { id }, db);
    return true;
  }).immediate();
}
