import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { parseSampleText } from '../src/lib/sampleText.ts';
import { createSampleStore } from '../server/services/samples.ts';
import { createSampleReminderWorker } from '../server/services/sample-reminders.ts';
import { searchSampleProducts } from '../server/services/sample-products.ts';
import { PRODUCT_CATEGORY_IDS } from '../server/shared/product-classification.ts';
import { groupFinishedProductModels } from '../src/lib/productSeries.ts';
import type { ProductArchive } from '../src/types/product.ts';

test('pasted requests keep model hints and never guess missing or ambiguous values', () => {
  const parsed = parseSampleText('寄到［收件地址］，型号 RD-T015，700克扭矩');
  assert.equal(parsed.recipient.address, '［收件地址］');
  assert.deepEqual(parsed.items, [{ model: 'RD-T015', requestedTorque: '700 gf·cm', torqueSource: '700克扭矩' }]);
  const multiple = parseSampleText('型号 RD-T015、RD-T018，700克扭矩');
  assert.deepEqual(multiple.items.map(row => row.model), ['RD-T015', 'RD-T018']);
  assert.equal(multiple.items.some(row => row.requestedTorque), false);
  assert.equal(multiple.unassignedTorque, '700克扭矩');
  const labeled = parseSampleText('收件人：李女士 13800138000\n地址：东莞市测试路 1 号\nRD-T015 扭矩 700克 数量 2个；RD-T018 400gf.cm\n寄样日期 2026年12月9日');
  assert.deepEqual(labeled.recipient, { name: '李女士', phone: '13800138000', address: '东莞市测试路 1 号' });
  assert.equal(labeled.items[0].quantity, 2);
  assert.equal(labeled.items[1].requestedTorque, '400 gf·cm');
  assert.equal(labeled.sampleOn, '2026-12-09');
  assert.equal(labeled.dueOn, '2026-12-10');
  const shippingText = parseSampleText('李女士 13800138000\n广东省东莞市测试路1号\nRD-T015，700克扭矩');
  assert.deepEqual(shippingText.recipient, { name: '李女士', phone: '13800138000', address: '广东省东莞市测试路1号' });
});

test('automatic product matching requires one exact available catalog item', () => {
  const catalog = [
    { id: 'A', internalNumber: '10015', model: 'T013B', name: '定制件 1', standards: [{ model: 'T013B-650', customerPartNo: '' }], productionAvailable: true },
    { id: 'B', internalNumber: '10016', model: 'T013B', name: '定制件 2', standards: [{ model: 'T013B-700', customerPartNo: '' }], productionAvailable: true },
    { id: 'C', internalNumber: '10017', model: 'T018', name: '过期档案', standards: [], productionAvailable: false },
  ].map(row => ({ ...row, group: 'finished', categoryId: PRODUCT_CATEGORY_IDS.gear, category: '齿轮阻尼器' })) as ProductArchive[];
  assert.deepEqual(searchSampleProducts(catalog, 't013b').items.map(item => item.id), ['A', 'B']);
  assert.equal(searchSampleProducts(catalog, 't013b').exactId, undefined);
  assert.equal(searchSampleProducts(catalog, '10016').exactId, 'B');
  assert.deepEqual(searchSampleProducts(catalog, 'RD-T013B').items.map(item => item.id), ['A', 'B']);
  assert.deepEqual(groupFinishedProductModels(catalog).flatMap(group => group.models),
    [...new Set(searchSampleProducts(catalog, '').items.map(item => item.catalogModel))]);
  assert.equal(searchSampleProducts(catalog, 'T013B-650').exactId, 'A');
  assert.equal(searchSampleProducts(catalog, 'T018').items.length, 0);
  assert.equal(searchSampleProducts([{ ...catalog[0], group: 'semi' }, catalog[1]], '').items.length, 1);
  assert.equal(parseSampleText('1.2kg 10个 T013B').items[0]?.requestedTorque, '1.2 kgf·cm');
});

const actor = (id: string, scope?: string, admin = false) => ({
  id, name: id, role: admin ? 'admin' : 'user', status: 'active',
  permissions: ['samples_access', ...(scope ? [scope] : [])], wecomUserid: id,
});
const sales = actor('sales', 'samples_sales');
const otherSales = actor('sales2', 'samples_sales');
const intake = actor('intake', 'samples_engineering');
const maker = actor('maker', 'samples_engineering');
const reviewer = actor('reviewer', 'samples_engineering');
const backup = actor('backup', 'samples_engineering');
const stranger = actor('stranger');
const admin = actor('admin', undefined, true);
const people = [sales, otherSales, intake, maker, reviewer, backup, stranger, admin];
const lookup = (id: string) => people.find(user => user.id === id);
const png = { name: 'evidence.png', mime: 'image/png', base64: 'iVBORw0KGgo=' };
const definition = { model: 'RD-T015', actualModel: 'RD-T015-1', quantity: 2, requestedTorque: '700 gf·cm', productId: 'P15' };
const products = (id: string) => id === 'P15' || id === 'P18' ? { id, name: '产品 ' + id, model: id, number: id } : undefined;
const expectStatus = (fn: () => unknown, status: number) => assert.throws(fn, { status });

test('incomplete sample drafts are private and only a successful submission clears the matching draft', () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup);
    const draft = store.saveDraft(sales, { request: { recipient: {}, items: [{ model: '' }] }, text: '700克' });
    assert.deepEqual(store.getDraft(sales), { id: draft.id, request: draft.request, text: '700克' });
    assert.equal(store.getDraft(admin), null);
    assert.equal(store.getDraft(otherSales), null);
    assert.equal(store.list(sales, { view: 'sales', page: 1 }).total, 0);
    assert.equal(store.pending(intake).total, 0);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    expectStatus(() => store.create(sales, { draftId: draft.id }), 400);
    assert.equal(store.getDraft(sales)?.id, draft.id);
    const request = { customer: '测试客户', recipient: { name: '测试收件人', phone: '13800138000' }, items: [{ model: 'RD-T015' }] };
    const newer = store.saveDraft(sales, { expectedId: draft.id, request });
    expectStatus(() => store.saveDraft(sales, { expectedId: draft.id, request }), 409);
    expectStatus(() => store.create(otherSales, { ...request, draftId: newer.id }), 409);
    expectStatus(() => store.create(sales, { ...request, draftId: draft.id }), 409);
    assert.equal(store.getDraft(sales)?.id, newer.id);
    store.create(sales, { ...request, draftId: newer.id });
    assert.equal(store.getDraft(sales), null);
    expectStatus(() => store.create(sales, { ...request, draftId: newer.id }), 409);
  } finally { db.close(); }
});

test('versioned whole-order signatures gate shipping and protect business fields', () => {
  const db = new Database(':memory:');
  const store = createSampleStore(db, lookup, () => new Date('2026-12-07T04:00:00Z'), products);
  try {
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [backup.id] });
    const created = store.create(sales, {
      customer: '测试客户',
      recipient: { name: '收件人', phone: '13800138000', address: '测试地址', email: 'sample@example.test' },
      items: [{ model: 'RD-T015' }, { model: 'RD-T018' }],
    });
    const id = created.id;
    let version = created.version;
    const act = (user: ReturnType<typeof actor>, action: string, data = {}) => {
      const result = store.act(user, id, { ...data, action, version });
      version = result.version;
      return result;
    };
    assert.equal(created.status, 'pending_intake');
    assert.equal(created.items[0].quantity, undefined);
    assert.equal(store.detail(intake, id).recipient.address, '测试地址');
    expectStatus(() => store.detail(stranger, id), 404);
    expectStatus(() => act(sales, 'ship', { shippedOn: '2026-12-08' }), 403);
    act(admin, 'reassign', { target: 'sales', userId: otherSales.id, note: '交接' });
    act(admin, 'reassign', { target: 'sales', userId: sales.id, note: '归还' });
    act(admin, 'assign', { makerId: maker.id, inspectorId: maker.id });
    expectStatus(() => act(maker, 'finishProduction', { note: '完成' }), 400);
    const item2 = { ...definition, model: 'RD-T018', actualModel: 'RD-T018-1', productId: 'P18' };
    const items = [definition, item2];
    act(intake, 'editTechnical', { items: [{ ...definition, productId: undefined }, item2] });
    expectStatus(() => act(maker, 'finishProduction', { note: '完成' }), 400);
    expectStatus(() => act(intake, 'editTechnical', { items: [{ ...definition, productId: 'unknown' }, item2] }), 400);
    act(intake, 'editTechnical', { items });
    expectStatus(() => store.act(maker, id, { action: 'start', version: version - 1 }), 409);
    act(maker, 'finishProduction', { items, note: '已制作', uploads: [png] });
    const file = store.detail(intake, id).attachments[0];
    assert.equal(store.list(admin, { view: 'engineering', status: 'confirming', page: 1 }).total, 1);
    expectStatus(() => act(reviewer, 'approve'), 403);
    assert.deepEqual(store.attachment(intake, id, file.id).bytes, Buffer.from(png.base64, 'base64'));
    expectStatus(() => store.attachment(otherSales, id, file.id), 404);
    expectStatus(() => act(reviewer, 'inspect', { results: ['pass', 'pass'] }), 403);
    expectStatus(() => act(admin, 'inspect', { results: ['pass', 'pass'] }), 403);
    act(maker, 'inspect', { results: ['pass', 'fail'], note: '第二项返工' });
    assert.equal(store.detail(intake, id).status, 'pending_production');
    act(maker, 'start');
    act(maker, 'finishProduction', { items, note: '返工完成' });
    act(maker, 'inspect', { results: ['pass', 'pass'] });
    act(admin, 'reassignReview', { userId: backup.id, note: '请假' });
    expectStatus(() => act(reviewer, 'approve'), 403);
    expectStatus(() => act(admin, 'approve'), 403);
    act(backup, 'approve');
    act(intake, 'editTechnical', { items: [{ ...definition, quantity: 3 }, item2], note: '客户数量变更' });
    expectStatus(() => act(sales, 'ship', { shippedOn: '2026-12-08' }), 403);
    assert.equal(store.detail(intake, id).history.filter(row => row.signature === 'review').length, 1);
    act(maker, 'start');
    act(maker, 'finishProduction', { items: [{ ...definition, quantity: 3 }, item2], note: '重制完成' });
    act(maker, 'inspect', { results: ['pass', 'pass'] });
    act(reviewer, 'approve');
    expectStatus(() => act(otherSales, 'ship', { shippedOn: '2026-12-08' }), 403);
    expectStatus(() => act(admin, 'ship', { trackingNo: '   ' }), 400);
    assert.equal(store.detail(admin, id).status, 'pending_shipment');
    assert.equal(act(admin, 'ship', { trackingNo: 'PRIVATE-TRACK' }).shippedOn, '2026-12-07');
    expectStatus(() => act(admin, 'ship', { trackingNo: 'PRIVATE-TRACK' }), 403);
    act(sales, 'followUp', { nextFollowUpOn: '2026-12-10', feedback: 'PRIVATE-FEEDBACK' });
    const engineer = store.detail(intake, id);
    assert.doesNotMatch(JSON.stringify(engineer), /PRIVATE-/);
    assert.equal(store.detail(admin, id).business?.trackingNo, 'PRIVATE-TRACK');
    assert.equal(store.list(admin, { view: 'sales', page: 1 }).total, 1);
    assert.equal(store.detail(otherSales, id).business?.feedback, 'PRIVATE-FEEDBACK');
    assert.equal(store.list(intake, { view: 'engineering', model: 'rd-t018', status: 'shipped', page: 1 }).total, 1);
    assert.equal(act(sales, 'complete').status, 'completed');
    expectStatus(() => store.create(stranger, { sourceId: id }), 404);
    const resend = store.create(intake, { sourceId: id, items: [{ ...definition, requestedTorque: '750 gf·cm' }, item2] });
    assert.equal(resend.sourceId, id);
    assert.equal(resend.salesId, sales.id);
    assert.equal(resend.customer, '测试客户');
    assert.equal(resend.recipient.address, '测试地址');
    assert.equal(resend.recipient.email, undefined);
    assert.equal(store.detail(admin, resend.id).recipient.email, 'sample@example.test');
    assert.equal(resend.status, 'pending_intake');
    assert.equal(resend.items[0].requestedTorque, '750 gf·cm');
    assert.equal(resend.items[0].actualModel, undefined);
    assert.equal(resend.history.length, 1);
    assert.deepEqual(resend.attachments, []);
    assert.equal(store.detail(admin, resend.id).business?.trackingNo, undefined);
    assert.equal(store.detail(admin, id).items[0].requestedTorque, '700 gf·cm');
  } finally {
    db.close();
  }
});

test('reminders deduplicate and check the current assignee and overdue slot', async () => {
  const db = new Database(':memory:');
  let now = new Date('2026-12-05T03:00:00Z');
  const store = createSampleStore(db, lookup, () => now, products);
  const messages: string[] = [];
  try {
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const row = store.create(sales, { customer: '测试客户', recipient: { name: '测试收件人', phone: '13800138000' },
      items: [{ model: 'RD-T015' }], dueOn: '2026-12-05' });
    let snapshot = store.act(intake, row.id, { action: 'assign', version: row.version, makerId: maker.id, inspectorId: maker.id });
    let pauseBeforeSend = false;
    const marker = fileURLToPath(import.meta.url);
    const worker = createSampleReminderWorker(store, lookup, {
      now: () => now, restDay: day => day === '2026-12-06', origin: 'https://teao.test',
      send: async (id, body, options) => {
        if (pauseBeforeSend) process.env.TEAO_RELEASE_MAINTENANCE_FILE = marker;
        if (!options.shouldSend?.()) throw Object.assign(new Error(), { code: 'SEND_CANCELLED' });
        messages.push(id + ':' + body);
      },
    });
    const maintenanceFile = process.env.TEAO_RELEASE_MAINTENANCE_FILE;
    process.env.TEAO_RELEASE_MAINTENANCE_FILE = marker;
    try {
      await worker.drain();
      assert.equal(messages.length, 0);
      delete process.env.TEAO_RELEASE_MAINTENANCE_FILE;
      pauseBeforeSend = true;
      await worker.drain();
      assert.equal(messages.length, 0);
    } finally {
      pauseBeforeSend = false;
      if (maintenanceFile === undefined) delete process.env.TEAO_RELEASE_MAINTENANCE_FILE;
      else process.env.TEAO_RELEASE_MAINTENANCE_FILE = maintenanceFile;
    }
    await worker.drain();
    assert.equal(messages.length, 1);
    assert.match(messages[0], /^maker:/);
    now = new Date('2026-12-06T02:00:00Z');
    await worker.drain();
    assert.equal(messages.length, 1);
    now = new Date('2026-12-07T01:00:00Z');
    await worker.drain();
    await worker.drain();
    assert.equal(messages.length, 2);
    assert.match(messages[1], /逾期/);
    assert.match(store.pending(maker).data[0].title, /逾期/);
    snapshot = store.act(intake, row.id, { action: 'editTechnical', version: snapshot.version, items: [definition] });
    snapshot = store.act(maker, row.id, { action: 'start', version: snapshot.version });
    store.act(maker, row.id, { action: 'finishProduction', version: snapshot.version, note: '制作完成' });
    await worker.drain();
    assert.equal(messages.length, 3);
    assert.match(messages[2], /待检验/);
    assert.equal(messages.filter(message => /逾期/.test(message)).length, 1);
  } finally {
    db.close();
  }
});
