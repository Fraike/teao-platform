import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "teao-report-control-"));
process.env.DATA_DIR = directory;
process.env.PRODUCTION_DB_PATH = path.join(directory, "production.db");
process.env.PRODUCTION_CONFIG_PATH = path.join(directory, "config.json");
fs.writeFileSync(process.env.PRODUCTION_CONFIG_PATH, JSON.stringify({ dataSource: "vika", enabled: true }));

const config = await import("../server/config.js");
const store = await import("../server/services/production-store.js");
const report = await import("../server/services/report.js");
const control = await import("../server/services/production-report-control.js");
const { productionReportPages } = await import("../server/services/production-report-pages.ts");
const attempts = [];
const originalFetch = globalThis.fetch;
let deliveryMode = "success";
let releaseDelivery;
globalThis.fetch = async (url, options) => {
  assert.equal(String(url), "https://mock.invalid/webhook", "生产日报不得再请求维格表");
  assert.ok(options.signal);
  const { content } = JSON.parse(options.body).markdown_v2;
  attempts.push(content);
  assert.ok(Buffer.byteLength(content) <= 4096);
  if (deliveryMode === "rejectSecond" && content.includes("（2/")) return Response.json({ errcode: 40058 });
  if (deliveryMode === "timeoutSecond" && content.includes("（2/")) throw new Error("timeout");
  if (deliveryMode === "wait") await new Promise((resolve) => { releaseDelivery = resolve; });
  if (deliveryMode === "network") throw new Error("network disconnected");
  return Response.json({ errcode: 0 });
};

try {
  store.initDB();
  assert.equal(config.readConfig().dataSource, "internal");
  await control.updateProductionConfig({ wecomWebhook: "https://mock.invalid/webhook" }, "admin");
  assert.equal((await control.sendProductionReport("2026-09-15", { automatic: true })).status, "skipped_empty");

  store.createEntry({ date: "2026-09-15", line: "1#", customer: "C", productName: "P", planQty: 200, dailyQty: 100, defects: 2 }, "test");
  const generated = await report.fetchAndStoreReport("2026-09-15");
  assert.equal(generated.dataSource, "internal");
  assert.equal(generated.assembly.summary.totalActualQty, 100);
  assert.match(report.buildWecomContent(generated.date, generated.assembly, generated.injection), /数据来源：内部平台/);

  assert.equal((await control.sendProductionReport("2026-09-15")).status, "sent");
  await assert.rejects(control.sendProductionReport("2026-09-15"), { code: "REPEAT_CONFIRMATION_REQUIRED" });
  assert.equal((await control.sendProductionReport("2026-09-15", { automatic: true })).status, "skipped_duplicate");

  deliveryMode = "wait";
  const pending = control.sendProductionReport("2026-09-15", { confirmRepeat: true });
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(control.sendProductionReport("2026-09-15", { confirmRepeat: true }), { code: "PRODUCTION_BUSY" });
  releaseDelivery();
  await pending;

  store.createEntry({ date: "2026-09-14", line: "1#", customer: "C", productName: "P", dailyQty: 1 }, "test");
  deliveryMode = "network";
  await assert.rejects(control.sendProductionReport("2026-09-14"), { code: "SEND_RESULT_UNCERTAIN" });
  const uncertain = store.getDB().prepare("SELECT * FROM production_report_sends WHERE date = ? ORDER BY id DESC LIMIT 1").get("2026-09-14");
  assert.equal(uncertain.status, "unknown");
  assert.match(uncertain.content_hash, /^[a-f0-9]{64}$/);
  assert.ok(store.getDB().prepare("SELECT COUNT(*) AS count FROM production_report_operations").get().count > 0);
  const title = "## 📊 生产日报 — 2026-12-17\n\n";
  const exact = title + "a".repeat(4096 - Buffer.byteLength(title));
  assert.deepEqual(productionReportPages(exact), [exact]);
  assert.equal(productionReportPages(exact + "x").length, 2);
  const sample = title + "汇总\n\n### 装配部\n| 产线 | 品名 |\n|---|---|\n" +
    "| 1号线 | 阻尼器 |\n".repeat(110) + "\n### 注塑部\n| 机台 | 品名 |\n|---|---|\n" +
    "| A | 齿轮 |\n".repeat(80) + "\n### 📋 当日总结\n";
  const sameSize = sample + "x".repeat(4543 - Buffer.byteLength(sample));
  const two = productionReportPages(sameSize);
  assert.equal(two.length, 2);
  assert.match(two[0], /（1\/2）.*装配部/s);
  assert.match(two[1], /（2\/2）.*注塑部.*当日总结/s);
  assert.ok(two.every(page => Buffer.byteLength(page) <= 4096));
  const longRemark = "🔧长备注".repeat(1100);
  const pages = productionReportPages(title + "### 📝 产线备注\n" + longRemark);
  assert.ok(pages.every(page => Buffer.byteLength(page) <= 4096));
  assert.equal(pages.map(page => page.split("\n").at(-1)).join(""), longRemark);

  const single = await control.sendProductionReport("2026-09-14", { checkDelivery: true });
  const calls = attempts.length;
  assert.equal(single.total, 1);
  await control.sendProductionReport("2026-09-14", { verification: { ...single, received: true } });
  assert.equal(attempts.length, calls);
  for (const date of ["2026-12-17", "2026-12-16", "2026-12-15", "2026-12-14"]) {
    const received = date <= "2026-12-15";
    const count = date === "2026-12-15" ? 170 : 100;
    for (let i = 0; i < count; i++) {
      store.createEntry({ date, line: "1#", customer: "客户", productName: "测试阻尼器产品-" + i,
        dailyQty: 10, planQty: 10, defects: 0 }, "test");
    }
    attempts.length = 0;
    const uncertainPart = date !== "2026-12-17";
    let verification;
    deliveryMode = uncertainPart ? "timeoutSecond" : "rejectSecond";
    await assert.rejects(control.sendProductionReport(date, { automatic: true }),
      uncertainPart ? /第 2.*检查网络/ : /第 2.*已成功 1.*字节长度.*40058/);
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every(page => page.includes("### 装配部") && page.includes("| 产线 | 客户名称")));
    store.closeDB();
    store.createEntry({ date, line: "1#", customer: "客户", productName: "重试时新增", dailyQty: 5 }, "test");
    const preview = await control.previewProductionReport(date, "admin");
    assert.match(preview.content, /原日报第 2 段/);
    assert.ok(preview.content.includes(attempts[1]));
    if (uncertainPart) {
      assert.equal((await control.sendProductionReport(date, { automatic: true })).status, "skipped_uncertain");
      await assert.rejects(control.sendProductionReport(date, { confirmRepeat: true }), { code: "REPORT_VERIFICATION_REQUIRED" });
      const prompt = await control.sendProductionReport(date, { checkDelivery: true });
      assert.equal(prompt.status, "verify");
      assert.equal(prompt.part, 2);
      verification = { attempt: prompt.attempt, part: prompt.part, received };
      await assert.rejects(control.sendProductionReport(date, { verification: { ...verification, part: 1 } }),
        { code: "STALE_REPORT_VERIFICATION" });
      assert.equal(attempts.length, 2);
    } else {
      await control.updateProductionConfig({ wecomWebhook: "https://mock.invalid/changed" }, "admin");
      await assert.rejects(control.sendProductionReport(date), { code: "REPORT_DESTINATION_CHANGED" });
      await control.updateProductionConfig({ wecomWebhook: "https://mock.invalid/webhook" }, "admin");
    }
    deliveryMode = "success";
    const resumed = await control.sendProductionReport(date, { verification });
    if (verification) await assert.rejects(control.sendProductionReport(date, { verification }), { code: "STALE_REPORT_VERIFICATION" });
    if (!received) {
      assert.match(resumed.message, /第 2 段补发/);
      assert.equal(attempts[2], attempts[1]);
    } else if (count === 100) {
      assert.match(resumed.message, /未重复推送/);
      assert.equal(attempts.length, 2);
    } else {
      assert.match(resumed.message, /第 3 段补发/);
      assert.match(attempts[2], /（3\//);
    }
    const delivered = [attempts[0], ...attempts.slice(received ? 1 : 2)].join("\n");
    assert.doesNotMatch(delivered, /重试时新增/);
    assert.match(delivered, /查看生产日报/);
    assert.equal(new Set(delivered.match(/测试阻尼器产品-\d+/g)).size, count);
    assert.equal(delivered.match(/测试阻尼器产品-\d+/g).length, count);
    assert.equal(store.getDB().prepare("SELECT count(*) n FROM production_report_sends WHERE date=? AND progress IS NOT NULL").get(date).n, 0);
  }
  console.log("Production report internal control tests passed.");
} finally {
  globalThis.fetch = originalFetch;
  store.closeDB();
  fs.rmSync(directory, { recursive: true, force: true });
}
