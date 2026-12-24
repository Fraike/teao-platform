import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { countDisplayHistory, createInventoryCountStore } from '../server/services/inventory-counts.ts';
import { inventoryCountPeriod } from '../server/services/inventory-count-rules.ts';
import { inventoryCountTolerance } from '../server/shared/inventory-count-tolerance.ts';
import { buildProductCategoryTree, PRODUCT_CATEGORY_IDS } from '../server/shared/product-classification.ts';
import type { ScheduleStock } from '../src/types/assemblyScheduling.ts';

const permission = 'inventory_count';
const admin = { id: 'admin', role: 'admin', status: 'active', name: '测试管理员' };
const owner = { id: 'owner', role: 'user', status: 'active', name: '胡锡兰', permissions: [permission], wecomUserid: 'mock' };
const other = { ...owner, id: 'other' };
const config = { finishedWarehouseId: 'F', semiWarehouseId: 'S', enabled: true };
const stock: ScheduleStock[] = ['F', 'S'].flatMap(warehouseId => Array.from({ length: 10 }, (_, index) => ({
  materialId: warehouseId + index, warehouseId, warehouse: warehouseId === 'F' ? '成品仓' : '半成品仓',
  code: warehouseId + index, product: '商品', specification: '规格', unit: '个', variant: '0',
  lot: '', batch: 'first', locationId: 'L1', location: '库位一', qty: 40, onHand: 2,
  finished: warehouseId === 'F', restricted: false,
  categoryId: warehouseId === 'F' ? PRODUCT_CATEGORY_IDS.gear : index % 2 ? '2314560542703938560' : '2314560770664341504',
})));
const snapshot = () => ({ at: '2026-12-25T03:00:00Z', categories: buildProductCategoryTree([]), stock: [
  ...stock, { ...stock[0], batch: 'second', locationId: 'L2', location: '库位二', onHand: 3 },
  { ...stock[0], warehouseId: 'OTHER', onHand: 99 },
] });

test('tolerance includes the boundary and rounds uncapped five percent down above 1000', async t => {
  const book = [0, 10, 11, 20, 21, 100, 101, 500, 501, 1000, 1001, 1250, 4000, 50000];
  assert.deepEqual(book.map(inventoryCountTolerance), [0, 0, 1, 1, 5, 5, 20, 20, 50, 50, 50, 62, 200, 2500]);
  const db = new Database(':memory:');
  t.after(() => db.close());
  const store = createInventoryCountStore(db, {
    lookup: () => owner, assignee: () => owner, restDay: () => false, now: () => new Date('2026-12-08T02:00:00Z'),
    readStock: async () => ({ ...snapshot(), stock: stock.map(row => ({ ...row, onHand: 100 })) }),
  });
  store.configure(admin, config);
  const task = await store.generate();
  const counts = Object.fromEntries(task.items.map((item, index) => [item.id, index === 0 ? 95 : index === 1 ? 105 : 100]));
  const draft = store.updateDraft(owner, task.month, { version: task.version, counts });
  const result = await store.submit(owner, task.month, { version: draft.version });
  assert.equal(result.state, 'completed');
  assert.equal(result.matched, 18);
  assert.equal(result.tolerated, 2);
  assert.equal(result.shortage + result.surplus, 0);
  assert.equal(result.items[0].tolerance, 5);
});

test('monthly counting uses the first and last working days, including make-up days', () => {
  const plain = inventoryCountPeriod('2027-01', day => [0, 6].includes(new Date(day + 'T00:00:00Z').getUTCDay()));
  assert.deepEqual(plain, { startsOn: '2027-01-01', dueOn: '2027-01-29' });
  const adjusted = inventoryCountPeriod('2027-01', day => !['2027-01-03', '2027-01-30'].includes(day));
  assert.deepEqual(adjusted, { startsOn: '2027-01-03', dueOn: '2027-01-30' });
  assert.deepEqual(inventoryCountPeriod('2027-02', () => true), { startsOn: undefined, dueOn: undefined });
});

test('monthly sampling is durable, drafts stay blind, and a fresh snapshot gates analysis', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  let reads = 0;
  let faults = false;
  let isShort = true;
  const store = createInventoryCountStore(db, { lookup: id => [owner, admin, other].find(user => user.id === id),
    assignee: () => owner, restDay: () => false, now: () => new Date('2026-12-24T01:00:00Z'),
    readStock: async () => {
      reads++;
      if (faults) throw new Error('network');
      const result = snapshot();
      return isShort ? { ...result, stock: result.stock.filter(row => row.materialId !== 'S9') } : result;
    },
  });
  store.configure(admin, config);
  await assert.rejects(store.generate(), { status: 409 });
  assert.match(store.attempt()?.error ?? '', /半成品仓只有 9/);
  isShort = false;
  const [task, same] = await Promise.all([store.generate(), store.generate()]);
  assert.deepEqual(task, same);
  assert.equal(reads, 2);
  assert.equal(store.attempt(), undefined);
  assert.equal(task.items.filter(item => item.group === 'finished').length, 10);
  assert.equal(task.items.filter(item => item.group === 'semi').length, 10);
  assert.deepEqual(task.items.find(item => item.id === 'F0')?.locations, ['库位一', '库位二']);
  assert.ok(task.items.every(item => !('book' in item)));
  assert.equal(store.list(other, { page: 1 }).total, 0);
  assert.throws(() => store.detail(other, task.month), { status: 404 });
  assert.throws(() => store.updateDraft(admin, task.month, { version: 1, counts: {} }), { status: 403 });
  const draft = store.updateDraft(owner, task.month, { version: 1, counts: { F0: 0 } });
  assert.equal(draft.items.find(item => item.id === 'F0')?.counted, 0);
  await assert.rejects(store.submit(owner, task.month, { version: draft.version }), { status: 400 });
  const ready = store.updateDraft(owner, task.month, {
    version: draft.version, counts: Object.fromEntries(task.items.filter(item => item.id !== 'F0').map(item => [item.id, 2])),
  });
  faults = true;
  await assert.rejects(store.submit(owner, task.month, { version: ready.version }), { status: 502 });
  assert.deepEqual(store.detail(owner, task.month), ready);
  faults = false;
  const submitted = await store.submit(owner, task.month, { version: ready.version });
  const example = submitted.items.find(item => item.id === 'F0');
  assert.equal(example?.book, 5);
  assert.equal(example?.difference, -5);
  assert.equal(submitted.shortage, 1);
  assert.equal(submitted.state, 'analysis');
  assert.equal(store.pending(owner).total, 1);
  assert.throws(() => store.analysis(owner, task.month, { version: submitted.version, entries: { F0: { reason: '已核查' } } }), { status: 400 });
  const closed = store.analysis(owner, task.month, {
    version: submitted.version, entries: { F0: { reason: '出库未同步', resolution: '对照流水后调整' } },
  });
  assert.equal(closed.state, 'completed');
  assert.equal(store.pending(owner).total, 0);
  assert.equal(store.list(admin, { page: 1, code: 'S9', state: 'completed' }).total, 1);
});

test('the worker sends one assignment and one deadline reminder and keeps in-app pending', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'teao-inventory-worker-'));
  process.env.DATA_DIR = directory;
  process.env.JWT_SECRET ||= 'inventory-count-test-isolated-secret-long';
  const { createInventoryCountWorker } = await import('../server/routes/inventory-counts.ts');
  const { closeDB } = await import('../server/services/standard-store.js');
  const db = new Database(':memory:');
  t.after(() => { db.close(); closeDB(); rmSync(directory, { recursive: true, force: true }); });
  let current = new Date('2026-12-01T00:59:00Z');
  const lookup = () => owner;
  const opts = { now: () => current, restDay: () => false, lookup };
  const store = createInventoryCountStore(db, { ...opts, readStock: async () => snapshot(), assignee: () => owner });
  const sent: string[] = [];
  let pauseBeforeSend = false;
  const failures: string[] = [];
  const worker = createInventoryCountWorker(store, { ...opts,
    reportFailure: alert => { if (alert.status === 'failed') failures.push(alert.recipientId ?? ''); },
    send: async (recipient, message, options) => {
    if (pauseBeforeSend) process.env.TEAO_RELEASE_MAINTENANCE_FILE = directory;
    assert.equal(recipient, 'mock');
    if (!options.shouldSend()) throw Object.assign(new Error(), { code: 'SEND_CANCELLED' });
    sent.push(message);
    if (message.includes('分派')) throw new Error('模拟发送失败');
  }});
  store.configure(admin, config);
  await worker.drain();
  assert.equal(store.get('2026-12'), undefined);
  current = new Date('2026-12-01T01:00:00Z');
  const maintenanceFile = process.env.TEAO_RELEASE_MAINTENANCE_FILE;
  process.env.TEAO_RELEASE_MAINTENANCE_FILE = directory;
  try {
    await worker.drain();
    assert.equal(store.get('2026-12'), undefined);
    assert.equal(sent.length, 0);
    delete process.env.TEAO_RELEASE_MAINTENANCE_FILE;
    pauseBeforeSend = true;
    await worker.drain();
    assert.equal(store.pending(owner).total, 1);
    assert.equal(sent.length, 0);
  } finally {
    pauseBeforeSend = false;
    if (maintenanceFile === undefined) delete process.env.TEAO_RELEASE_MAINTENANCE_FILE;
    else process.env.TEAO_RELEASE_MAINTENANCE_FILE = maintenanceFile;
  }
  await Promise.all([worker.drain(), worker.drain()]);
  assert.equal(store.pending(owner).total, 1);
  assert.match(sent[0], /已分派/);
  assert.deepEqual(failures, [owner.id]);
  const notice = { month: '2026-12', kind: 'assigned' };
  assert.equal(store.delivery(notice)?.status, 'failed');
  assert.equal(store.retryDelivery(notice, 'failed'), true);
  assert.equal(store.retryDelivery(notice, 'failed'), false);
  assert.deepEqual(store.takeNotice(), notice);
  store.finishNotice(notice, 'sent');
  assert.match(sent[0], /抽样 20 项 · 截止 2026-12-31/);
  assert.match(sent[0], /逐项录入实盘数量/);
  assert.match(sent[0], /https:\/\/teao\.work\/inventory-counts\?task=2026-12/);
  const task = store.detail(owner, '2026-12');
  const ready = store.updateDraft(owner, task.month, {
    version: task.version, counts: Object.fromEntries(task.items.map(item => [item.id, 0])),
  });
  assert.equal((await store.submit(owner, task.month, { version: ready.version })).state, 'analysis');
  current = new Date('2026-12-31T01:00:00Z');
  await worker.drain(); await worker.drain();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /今日截止/);
  assert.match(sent[1], /请逐项填写差异原因和处理说明，再结案/);
  current = new Date('2027-01-08T01:00:00Z');
  await worker.drain(); await worker.drain();
  assert.equal(store.get('2027-01')?.dueOn, '2027-01-31');
  assert.equal(sent.length, 3);
  assert.match(sent[2], /2027-01/);
});

test('default changes apply to future tasks, and reassignment preserves draft, snapshot and due date', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  let now = new Date('2026-12-24T01:00:00Z');
  const replacement = { ...other, name: '接手人', wecomUserid: 'new-recipient' };
  const store = createInventoryCountStore(db, {
    assignee: () => owner, lookup: id => [owner, admin, replacement].find(person => person.id === id),
    restDay: () => false, now: () => now, readStock: async () => snapshot(),
  });
  store.configure(admin, config);
  const december = await store.generate();
  const claimedBeforeReassign = store.takeNotice()!;
  assert.equal(store.noticeIsCurrent(claimedBeforeReassign), true);
  store.configure(admin, { ...config, assigneeId: replacement.id });
  assert.equal(store.detail(admin, december.month).assigneeId, owner.id);
  const counts = Object.fromEntries(december.items.map(item => [item.id, 0]));
  const draft = store.updateDraft({ ...owner, name: undefined, username: 'hxl' }, december.month, { version: december.version, counts });
  assert.equal(draft.history.at(-1)?.actor, '胡锡兰');
  const legacy = { ...draft, history: [{ at: '', actor: 'hxl', action: '保存实盘草稿' }] };
  const account = { ...owner, username: 'hxl' };
  assert.equal(countDisplayHistory(legacy, [account]).history[0].actor, '胡锡兰');
  assert.equal(countDisplayHistory(legacy, [account, { ...replacement, name: 'hxl' }]).history[0].actor, 'hxl');
  assert.equal(legacy.history[0].actor, 'hxl');
  assert.throws(() => store.reassign(owner, december.month, { version: draft.version, assigneeId: replacement.id, reason: '调班' }), { status: 403 });
  assert.throws(() => store.reassign(admin, december.month, { version: december.version, assigneeId: replacement.id, reason: '调班' }), { status: 409 });
  const reassigned = store.reassign(admin, december.month, { version: draft.version, assigneeId: replacement.id, reason: '调班' });
  assert.equal(reassigned.dueOn, '2026-12-31');
  assert.deepEqual(reassigned.items, draft.items);
  assert.match(reassigned.history.at(-1)?.action ?? '', /胡锡兰 → 接手人.*调班/);
  assert.equal(store.noticeIsCurrent(claimedBeforeReassign), false);
  assert.equal(store.takeNotice()?.kind, 'reassigned:1');
  assert.equal(store.pending(owner).total, 0);
  assert.equal(store.pending(replacement).total, 1);
  await assert.rejects(store.submit(owner, december.month, { version: reassigned.version }), { status: 404 });
  const submitted = await store.submit(replacement, december.month, { version: reassigned.version });
  const analyzing = store.reassign(admin, december.month, { version: submitted.version, assigneeId: owner.id, reason: '复核' });
  assert.equal(analyzing.state, 'analysis');
  assert.equal(analyzing.bookAt, submitted.bookAt);
  assert.deepEqual(analyzing.items, submitted.items);
  const entries = Object.fromEntries(analyzing.items.map(item => [item.id, { reason: '差异', resolution: '核查' }]));
  const closed = store.analysis(owner, december.month, { version: analyzing.version, entries });
  assert.throws(() => store.reassign(admin, december.month, { version: closed.version, assigneeId: replacement.id, reason: '复核' }), { status: 409 });
  now = new Date('2027-01-24T01:00:00Z');
  assert.equal((await store.generate()).assigneeId, replacement.id);
});

test('query aggregates all warehouses by code and unit, preserves zero, caches and marks stale failures', async () => {
  const { createInventoryQuery } = await import('../server/services/inventory-query.ts');
  const data = snapshot();
  data.stock.push({ ...stock[0], unit: '箱', onHand: 0.5 });
  const catalog = stock.map(row => ({ id: row.materialId, code: row.code, name: row.product, specification: '',
    unit: row.unit, categoryId: row.categoryId }));
  catalog.push({ ...catalog[0], id: 'ZERO', code: 'ZERO' });
  let calls = 0;
  const read = createInventoryQuery(async () => {
    if (++calls > 1) throw new Error('offline');
    return { ...data, at: new Date().toISOString(), catalog };
  });
  const [first, second] = await Promise.all([read(), read()]);
  assert.equal(first, second);
  assert.equal(await read(), first);
  assert.equal(calls, 1);
  assert.equal(first.rows.find(row => row.code === 'ZERO')?.quantity, 0);
  assert.equal(first.rows.find(row => row.code === 'F0' && row.unit === '个')?.quantity, 104);
  assert.equal(first.rows.find(row => row.code === 'F0' && row.unit === '箱')?.quantity, 0.5);
  assert.equal(first.rows.filter(row => row.group === 'semi').length, 10);
  const stale = await read(true);
  assert.equal(stale.at, first.at);
  assert.match(stale.warning!, /失败/);
  assert.equal(calls, 2);
  await assert.rejects(createInventoryQuery(async () => { throw new Error('offline'); })(), { status: 502 });
  await assert.rejects(createInventoryQuery(async () => ({ ...data, catalog, stock: [] }))(), { status: 502 });
});

test('manual inventory refresh during a cached catalog read still refreshes the catalog once', async () => {
  const { createInventoryQuery } = await import('../server/services/inventory-query.ts');
  const flags: boolean[] = [];
  const catalog = stock.map(row => ({ id: row.materialId, code: row.code, name: row.product,
    unit: row.unit, categoryId: row.categoryId, specification: '' }));
  const read = createInventoryQuery(async refresh => {
    flags.push(refresh);
    return { ...snapshot(), catalog };
  });
  const [, manual, repeated] = await Promise.all([read(), read(true), read(true)]);
  assert.equal(manual, repeated);
  assert.deepEqual(flags, [false, true]);
});
