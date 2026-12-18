import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.KINGDEE_CLIENT_ID = "test-client";
process.env.KINGDEE_CLIENT_SECRET = "test-secret";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "teao-query-"));

const { fetchAllPages } = await import("../server/services/kingdee.js");
const originalFetch = globalThis.fetch;
let secondPageFails = true;
let stockPage = {};
let catalogReads = 0;
let categoryReads = 0;
const finished = "2314557705978701824";

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  let body;
  if (url.pathname === "/jdyconnector/app_management/push_app_authorize") {
    body = { code: 200, data: [{ appKey: "key", appSecret: "secret", domain: "https://example.com" }] };
  } else if (url.pathname === "/jdyconnector/app_management/kingdee_auth_token") {
    body = { code: 200, data: { "app-token": "test-token" } };
  } else if (url.pathname.endsWith("/inventory")) {
    body = { code: 200, data: stockPage };
  } else if (url.pathname.endsWith("/material_group")) {
    if (!url.searchParams.has("parent")) categoryReads++;
    body = { code: 200, data: url.searchParams.has("parent") ? [] : [{ id: finished, name: "成品", level: "1" }] };
  } else if (url.pathname.endsWith("/material") && url.searchParams.has("enable")) {
    catalogReads++;
    body = { code: 200, data: ["A", "B"].map(id => ({
      id, number: id, name: id, base_unit_name: "个", parent_id: finished,
    })) };
  } else if (url.searchParams.get("page") === "1") {
    body = { code: 200, data: { count: 3, rows: [{ id: "1" }, { id: "2" }] } };
  } else if (secondPageFails) {
    body = { code: 500, description: "page unavailable" };
  } else {
    body = { code: 200, data: { count: 3, rows: [{ id: "3" }] } };
  }
  return new Response(JSON.stringify(body), { status: 200 });
};

try {
  await assert.rejects(
    fetchAllPages("/jdy/v2/bd/material", {}, 2),
    /第2页/,
    "后续页面失败时不能返回不完整的商品列表",
  );
  secondPageFails = false;
  assert.deepEqual((await fetchAllPages("/jdy/v2/bd/material", {}, 2)).map((row) => row.id), ["1", "2", "3"]);
  await assert.rejects(fetchAllPages("/jdy/v2/scm/inventory"), /第1页返回的数据无效/);
  const { writeKingdeeCache } = await import("../server/services/kingdee-cache.js");
  const { readStockSnapshot } = await import("../server/services/assembly-scheduling-sync.ts");
  const { createInventoryQuery } = await import("../server/services/inventory-query.ts");
  writeKingdeeCache("materials", [{ id: "A", number: "A", base_unit_name: "个", parent_id: finished }]);
  writeKingdeeCache("categories", [{ id: finished, name: "成品" }]);
  const query = createInventoryQuery(refreshCatalog =>
    readStockSnapshot({ forInventoryCount: true, includeCatalog: true, refreshCatalog }));
  stockPage = { rows: [{ material_id: "B", stock_id: "W1", qty: "7" }], count: 1 };
  const initial = await query();
  assert.deepEqual(initial.rows.map(row => [row.code, row.quantity]), [["A", 0], ["B", 7]]);
  assert.deepEqual([catalogReads, categoryReads], [1, 1]);
  assert.equal(await query(), initial);
  const [fresh, shared] = await Promise.all([query(true), query(true)]);
  assert.equal(fresh, shared);
  assert.deepEqual([catalogReads, categoryReads], [2, 2]);
  for (stockPage of [{}, { rows: [], count: 0 }, []]) {
    const stale = await query(true);
    assert.match(stale.warning, /上次成功/);
    assert.equal(stale.at, fresh.at);
    assert.equal(stale.rows[1].quantity, 7);
  }
} finally {
  globalThis.fetch = originalFetch;
}

console.log("Kingdee pagination tests passed.");
