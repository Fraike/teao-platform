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
  assert.equal(labeled.dueOn, '2026-12-09');
  assert.equal(parseSampleText('送样日期 2026-12-09，预计送样日期 2026-12-11').dueOn, '2026-12-11');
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

test('a reviewer can make a sample and the assigned backup reviews it', () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup);
    const existing = store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    expectStatus(() => store.configure(admin, { intakeId: reviewer.id, reviewerId: reviewer.id, backupIds: [] }), 400);
    assert.deepEqual(store.configuration(), existing);
    const request = {
      customer: '测试客户', recipient: { name: '收件人', phone: '13800138000', address: '测试地址' }, items: [{ model: 'RD-T015', quantity: 1 }],
    };
    store.configure(admin, { intakeId: reviewer.id, reviewerId: reviewer.id, backupIds: [backup.id] });
    const assigned = store.create(sales, request);
    assert.equal(assigned.makerId, reviewer.id);
    assert.equal(assigned.reviewerId, backup.id);
    const finished = store.act(reviewer, assigned.id, { action: 'finishProduction', items: [{ categoryKey: 'gear_damper' }], version: assigned.version, confirm: true });
    assert.equal(finished.status, 'pending_review');
    expectStatus(() => store.act(reviewer, assigned.id, { action: 'approve', version: finished.version, confirm: true }), 403);
    expectStatus(() => store.act(backup, assigned.id, { action: 'approve', version: finished.version }), 400);
    const approved = store.act(backup, assigned.id, { action: 'approve', version: finished.version, confirm: true });
    assert.equal(approved.status, 'pending_shipment');
    assert.equal(store.act(sales, assigned.id, { action: 'ship', version: approved.version, trackingNo: '755123456789', shippedOn: '2026-12-08' }).shippedOn, '2026-12-08');
  } finally { db.close(); }
});

test('manual carriers support shipment, carrier-only correction and custom names', async () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup, () => new Date('2026-12-08T04:00:00Z'));
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const { id } = store.create(sales, { customer: '测试客户', recipient: { name: '收件人', phone: '13800138000' },
      items: [{ model: 'RD-T015', quantity: 1 }] });
    const run = (user: typeof admin, action: string, data: Record<string, unknown>) =>
      store.act(user, id, { action, version: store.detail(admin, id).version, ...data });
    run(intake, 'finishProduction', { confirm: true, items: [{ categoryKey: 'gear_damper' }] });
    run(reviewer, 'approve', { confirm: true });
    const shipment = { trackingNo: '00123-ZT', shippedOn: '2026-12-08', carrier: '中通快递' };
    expectStatus(() => run(sales, 'ship', { ...shipment, carrier: '其他', customCarrier: ' ' }), 400);
    expectStatus(() => run(sales, 'ship', { ...shipment, trackingNo: '' }), 400);
    assert.equal(run(sales, 'ship', shipment).business?.trackingNo, shipment.trackingNo);
    const correction = { ...shipment, note: '更正快递公司', carrier: '圆通速递' };
    expectStatus(() => run(otherSales, 'correctShipment', correction), 403);
    const result = run(sales, 'correctShipment', correction);
    assert.equal(result.status, 'shipped');
    assert.equal(result.shippedOn, shipment.shippedOn);
    assert.equal(result.business?.carrier, '圆通速递');
    expectStatus(() => run(sales, 'correctShipment', correction), 400);
    expectStatus(() => run(sales, 'correctShipment', { ...correction, carrier: '顺丰速运' }), 400);
    run(sales, 'correctShipment', { ...correction, carrier: '其他', customCarrier: ' 本地快运 ' });
    const row = store.list(sales, { view: 'sales', page: 1 }).rows[0];
    assert.equal(row.carrier, '本地快运');
    assert.equal(row.trackingNo, shipment.trackingNo);
    const messages: string[] = [];
    await createSampleReminderWorker(store, lookup, {
      now: () => new Date('2026-12-08T04:00:00Z'), restDay: () => false,
      send: async (id, body) => { if (id === sales.id) messages.push(body); },
    }).drain();
    assert.ok(messages.some(message => message.includes('快递：本地快运 00123-ZT')));
  } finally { db.close(); }
});

test('old inspection tasks move to review only with a current production signature', () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const seed = (id: string, signed: boolean) => {
      const event = { action: 'finishProduction', signature: 'production', actorId: maker.id, round: signed ? 2 : 1, version: 3 };
      db.prepare('INSERT INTO samples (id, body) VALUES (?, ?)').run(id, JSON.stringify({
        id, number: id, status: 'pending_inspection', round: 2, version: 4, makerId: maker.id,
        reviewerId: reviewer.id, inspectorId: intake.id, creatorId: sales.id, history: [event],
        items: [{ model: 'RD-T015', quantity: 1 }], business: {}, attachments: [], recipient: {},
      }));
      db.prepare('INSERT INTO sample_tasks VALUES (?, ?, ?, ?, ?, ?, NULL)')
        .run(id, id, 'pending_inspection', intake.id, '2:4', '2026-12-07T04:00:00Z');
    };
    seed('signed', true);
    seed('unsigned', false);
    const reopened = createSampleStore(db, lookup);
    const signed = reopened.detail(reviewer, 'signed');
    assert.equal(signed.status, 'pending_review');
    assert.equal(signed.history[0].signature, 'production');
    assert.equal(reopened.detail(admin, 'unsigned').status, 'pending_production');
    assert.equal(reopened.pending(intake).total, 0);
    assert.equal(reopened.pending(reviewer).total, 1);
    assert.equal(createSampleStore(db, lookup).detail(reviewer, 'signed').version, signed.version);
    const approved = reopened.act(reviewer, 'signed', { action: 'approve', version: signed.version, confirm: true });
    assert.equal(approved.status, 'pending_shipment');
    assert.equal(reopened.act(admin, 'signed', { action: 'ship', version: approved.version, trackingNo: 'SF1234567890123' }).status, 'shipped');
    db.prepare('INSERT INTO samples (id, body) VALUES (?, ?)').run('unclaimed', JSON.stringify({
      id: 'unclaimed', number: 'unclaimed', status: 'pending_intake', round: 1, version: 1,
      intakeId: intake.id, creatorId: sales.id, items: [{ model: 'RD-T015', quantity: 1 }],
      business: {}, attachments: [], recipient: {}, history: [],
    }));
    const claim = { action: 'assign', version: 1 };
    expectStatus(() => reopened.act(maker, 'unclaimed', claim), 403);
    const claimed = reopened.act(intake, 'unclaimed', claim);
    assert.equal(claimed.status, 'pending_production');
    assert.equal(claimed.makerId, intake.id);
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
      const result = store.act(user, id, { confirm: action === 'finishProduction' ? true : undefined, ...data, action, version });
      version = result.version;
      return result;
    };
    assert.equal(created.status, 'pending_production');
    assert.equal(created.makerId, intake.id);
    assert.equal(created.items[0].quantity, undefined);
    assert.equal(store.detail(intake, id).recipient.address, '测试地址');
    expectStatus(() => store.detail(stranger, id), 404);
    expectStatus(() => act(sales, 'ship', { shippedOn: '2026-12-08' }), 403);
    act(admin, 'reassign', { target: 'sales', userId: otherSales.id, note: '交接' });
    act(admin, 'reassign', { target: 'sales', userId: sales.id, note: '归还' });
    const reassigned = act(admin, 'reassign', { target: 'maker', userId: maker.id, note: '制作交接' });
    assert.equal(reassigned.intakeId, maker.id);
    assert.equal(reassigned.makerId, maker.id);
    expectStatus(() => act(maker, 'finishProduction', { confirm: false, items: [{ quantity: 2 }, { quantity: 2 }] }), 400);
    expectStatus(() => act(maker, 'finishProduction', { note: '完成' }), 400);
    assert.equal(store.list(maker, { view: 'engineering', page: 1 }).rows[0].myTask, true);
    assert.equal(store.list(intake, { view: 'engineering', page: 1 }).rows[0].myTask, false);
    const item2 = { ...definition, model: 'RD-T018', actualModel: 'RD-T018-1', productId: 'P18' };
    act(maker, 'editTechnical', { items: [{ ...definition, quantity: undefined, productId: undefined, material: '旧单物料' }, item2] });
    expectStatus(() => act(maker, 'finishProduction'), 400);
    expectStatus(() => act(maker, 'editTechnical', { items: [{ ...definition, productId: 'unknown' }, item2] }), 400);
    expectStatus(() => store.act(maker, id, { action: 'start', version: version - 1 }), 409);
    expectStatus(() => act(maker, 'finishProduction', { items: [{ ...definition, productId: 'unknown' }, item2], note: '完成' }), 400);
    expectStatus(() => act(maker, 'finishProduction', { items: [definition, { ...item2, productId: 'P15' }], note: '完成' }), 400);
    expectStatus(() => act(maker, 'finishProduction', { items: [{ quantity: 2 }, { quantity: 3 }] }), 400);
    const finished = act(maker, 'finishProduction', { items: [{ categoryKey: 'gear_damper', quantity: 2, actualTorque: '700-800', oilAmount: '0.21g' }, { categoryKey: 'rack_damper' }], uploads: [png] });
    assert.equal(finished.status, 'pending_review');
    assert.equal(finished.items[0].productId, undefined);
    assert.equal(finished.items[0].quantity, 2);
    assert.equal(finished.items[0].model, 'RD-T015');
    assert.equal(finished.items[0].material, '旧单物料');
    assert.equal(finished.history.at(-1)?.note, undefined);
    assert.equal(finished.items[0].actualTorque, '700-800');
    assert.equal(finished.items[0].oilAmount, '0.21g');
    const file = store.detail(intake, id).attachments[0];
    assert.equal(store.list(admin, { view: 'engineering', status: 'confirming', page: 1 }).total, 1);
    expectStatus(() => act(maker, 'approve'), 403);
    assert.deepEqual(store.attachment(intake, id, file.id).bytes, Buffer.from(png.base64, 'base64'));
    expectStatus(() => store.attachment(otherSales, id, file.id), 404);
    expectStatus(() => act(reviewer, 'inspect', { results: ['pass', 'pass'] }), 403);
    expectStatus(() => act(admin, 'inspect', { results: ['pass', 'pass'] }), 403);
    const returned = act(reviewer, 'returnReview', { note: '第二项返工' });
    assert.equal(store.detail(intake, id).status, 'pending_production');
    assert.ok(store.detail(sales, id).actions.includes('editRequest'));
    const edited = act(sales, 'editRequest', { customer: returned.customer, recipient: store.detail(sales, id).recipient,
      items: [returned.items[0], { ...returned.items[1], requestedTorque: '750 gf·cm' }] });
    assert.equal(edited.items[1].requestedTorque, '750 gf·cm');
    assert.equal(edited.round, returned.round);
    act(maker, 'start');
    act(maker, 'finishProduction', { items: [{ categoryKey: 'gear_damper' }, { categoryKey: 'rack_damper' }], note: '返工完成' });
    act(admin, 'reassignReview', { userId: backup.id, note: '请假' });
    expectStatus(() => act(reviewer, 'approve'), 403);
    expectStatus(() => act(admin, 'approve'), 403);
    act(backup, 'approve', { confirm: true });
    act(admin, 'editTechnical', { items: [{ ...definition, quantity: 3 }, item2], note: '客户数量变更' });
    expectStatus(() => act(sales, 'ship', { shippedOn: '2026-12-08' }), 403);
    assert.equal(store.detail(intake, id).history.filter(row => row.signature === 'review').length, 1);
    act(maker, 'start');
    act(maker, 'finishProduction', { items: [{ ...definition, categoryKey: 'gear_damper', quantity: 3 }, { ...item2, categoryKey: 'gear_damper' }], note: '重制完成' });
    act(reviewer, 'approve', { confirm: true });
    assert.ok(!store.list(otherSales, { view: 'sales', page: 1 }).rows[0].actions?.includes('ship'));
    expectStatus(() => act(otherSales, 'ship', { shippedOn: '2026-12-08' }), 403);
    expectStatus(() => act(admin, 'ship', { trackingNo: '   ' }), 400);
    expectStatus(() => act(admin, 'ship', { trackingNo: '随手输入' }), 400);
    expectStatus(() => act(admin, 'ship', { trackingNo: 'SF1234567890123', shippedOn: '2026-12-08' }), 400);
    assert.equal(store.detail(admin, id).status, 'pending_shipment');
    const originalTracking = 'SF1234567890123', correctedTracking = 'SF2234567890123';
    assert.equal(act(intake, 'ship', { trackingNo: 'sf 123 456 789 0123' }).shippedOn, '2026-12-07');
    expectStatus(() => act(admin, 'ship', { trackingNo: originalTracking }), 403);
    expectStatus(() => act(otherSales, 'correctShipment', { trackingNo: correctedTracking, shippedOn: '2026-12-06', note: '更正' }), 403);
    expectStatus(() => act(sales, 'correctShipment', { trackingNo: correctedTracking, shippedOn: '2026-12-06' }), 400);
    const corrected = act(sales, 'correctShipment', { trackingNo: correctedTracking, shippedOn: '2026-12-06', note: 'PRIVATE-CORRECTION' });
    assert.equal(corrected.status, 'shipped');
    assert.equal(corrected.shippedOn, '2026-12-06');
    assert.equal(corrected.business?.trackingNo, correctedTracking);
    assert.equal((corrected.history.at(-1)?.changes?.before.business as {trackingNo: string}).trackingNo, originalTracking);
    expectStatus(() => act(sales, 'followUp', { result: ' ' }), 400);
    expectStatus(() => act(sales, 'followUp', { result: '已联系', followedOn: '2026-12-07', nextFollowUpOn: '2026-12-06' }), 400);
    const first = act(sales, 'followUp', { result: '已联系客户', nextFollowUpOn: '2026-12-10', feedback: 'PRIVATE-FEEDBACK' });
    assert.equal(first.followUps?.[0]?.followedOn, '2026-12-07');
    const saved = db.prepare('SELECT body FROM samples WHERE id=?').get(id) as { body: string };
    const legacy = JSON.parse(saved.body);
    delete legacy.history.at(-1).followUp;
    db.prepare('UPDATE samples SET body=? WHERE id=?').run(JSON.stringify(legacy), id);
    const second = act(sales, 'followUp', { followedOn: '2026-12-07', nextFollowUpOn: '2026-12-12', result: '客户准备试装' });
    assert.deepEqual(second.followUps?.map(row => row.result), ['已联系客户', '客户准备试装']);
    assert.equal(second.business?.nextFollowUpOn, '2026-12-12');
    const third = act(sales, 'followUp', { followedOn: '2026-12-07', nextFollowUpOn: '2026-12-12', result: '客户准备试装' });
    assert.equal(third.followUps?.length, 3);
    const engineer = store.detail(intake, id);
    assert.equal(engineer.trackingNo, correctedTracking);
    assert.doesNotMatch(JSON.stringify(engineer), /PRIVATE-|SF1234567890123/);
    assert.equal(store.detail(admin, id).business?.trackingNo, correctedTracking);
    assert.equal(store.list(admin, { view: 'sales', page: 1 }).total, 1);
    assert.equal(store.detail(otherSales, id).followUps?.[0]?.feedback, 'PRIVATE-FEEDBACK');
    assert.equal(store.list(intake, { view: 'engineering', model: 'rd-t018', status: 'shipped', page: 1 }).total, 1);
    expectStatus(() => act(sales, 'complete'), 400);
    expectStatus(() => act(sales, 'complete', { closureResult: '其他' }), 400);
    const closed = act(sales, 'complete', { closureResult: '其他', closureNote: 'PRIVATE-CLOSURE' });
    assert.equal(closed.status, 'completed');
    assert.equal(closed.business?.closureResult, '其他');
    assert.equal(closed.business?.closureNote, 'PRIVATE-CLOSURE');
    assert.equal(closed.business?.nextFollowUpOn, undefined);
    assert.equal(store.list(admin, { view: 'sales', status: 'completed', page: 1 }).rows[0]?.id, id);
    assert.equal(store.list(admin, { view: 'sales', status: 'shipped', page: 1 }).total, 0);
    assert.equal(closed.followUps?.[2]?.nextFollowUpOn, '2026-12-12');
    assert.equal(store.pending(sales).total, 0);
    assert.doesNotMatch(JSON.stringify(store.detail(intake, id)), /PRIVATE-|客户准备试装/);
    expectStatus(() => act(sales, 'followUp', { result: '结案后补录' }), 403);
    expectStatus(() => store.create(stranger, { sourceId: id }), 404);
    const resend = store.create(intake, { sourceId: id, items: [{ ...definition, requestedTorque: '750 gf·cm' }, item2] });
    assert.equal(resend.sourceId, id);
    assert.equal(resend.salesId, sales.id);
    assert.equal(resend.customer, '测试客户');
    assert.equal(resend.recipient.address, '测试地址');
    assert.equal(resend.recipient.email, undefined);
    assert.equal(store.detail(admin, resend.id).recipient.email, 'sample@example.test');
    assert.equal(resend.status, 'pending_production');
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
    const delegate = { action: 'delegateProduction', version: row.version, userId: maker.id, note: '制作交接' };
    expectStatus(() => store.act(sales, row.id, delegate), 403);
    let snapshot = store.act(intake, row.id, delegate);
    assert.equal(snapshot.intakeId, intake.id);
    assert.equal(snapshot.makerId, maker.id);
    assert.equal(snapshot.dueOn, '2026-12-05');
    assert.equal(store.pending(intake).total, 0);
    assert.equal(store.pending(maker).total, 1);
    expectStatus(() => store.act(intake, row.id, { action: 'finishProduction', items: [{ categoryKey: 'gear_damper' }], version: snapshot.version, confirm: true }), 403);
    const failures: { actorId?: string; status: string }[] = [];
    let pauseBeforeSend = false;
    const marker = fileURLToPath(import.meta.url);
    const worker = createSampleReminderWorker(store, lookup, {
      now: () => now, restDay: day => day === '2026-12-06', origin: 'https://teao.test',
      reportFailure: alert => failures.push(alert),
      send: async (id, body, options) => {
        if (pauseBeforeSend) process.env.TEAO_RELEASE_MAINTENANCE_FILE = marker;
        if (!options.shouldSend?.()) throw Object.assign(new Error(), { code: 'SEND_CANCELLED' });
        messages.push(id + ':' + body);
        if (body.includes('已逾期')) throw Object.assign(new Error(), { code: 'SEND_RESULT_UNCERTAIN' });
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
    assert.match(messages[0], /型号与数量：RD-T015/);
    assert.match(messages[0], /预计送样日期：2026-12-05/);
    assert.match(messages[0], /登记结果并签字/);
    assert.ok(messages[0].includes(`https://teao.test/samples?sampleId=${row.id}`));
    assert.match(messages[0], /寄给：测试客户 · 测试收件人/);
    assert.doesNotMatch(messages[0], /13800138000/);
    now = new Date('2026-12-06T02:00:00Z');
    await worker.drain();
    assert.equal(messages.length, 1);
    now = new Date('2026-12-07T01:00:00Z');
    await worker.drain();
    await worker.drain();
    assert.equal(messages.length, 2);
    assert.match(messages[1], /逾期/);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].status, 'unknown');
    assert.equal(failures[0].actorId, undefined);
    assert.match(store.pending(maker).data[0].title, /逾期/);
    const group = store.pending(maker, 'groups').data[0];
    assert.equal(group.groupSize, 1);
    assert.match(group.title, /逾期/);
    assert.equal(store.pending(maker, { type: 'sample', title: group.title, offset: 0 }).data[0].id, group.id);
    snapshot = store.act(maker, row.id, { action: 'editTechnical', version: snapshot.version, items: [definition] });
    snapshot = store.act(maker, row.id, { action: 'start', version: snapshot.version });
    store.act(maker, row.id, { action: 'finishProduction', items: [{ categoryKey: 'gear_damper' }], version: snapshot.version, confirm: true, note: '制作完成' });
    await worker.drain();
    assert.equal(messages.length, 3);
    assert.match(messages[2], /待审核/);
    assert.equal(messages.filter(message => /逾期/.test(message)).length, 1);
  } finally {
    db.close();
  }
});

test('workday review summaries group only current pending samples by reviewer and persist the daily claim', async () => {
  const db = new Database(':memory:');
  try {
    let now = new Date('2026-12-14T00:58:00Z');
    const store = createSampleStore(db, lookup, () => now, products);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [backup.id] });
    function waiting() {
      const sample = store.create(sales, { customer: '测试客户', recipient: { name: '测试人', phone: '13800138000' },
        dueOn: '2026-12-20', items: [{ model: 'RD-T015', quantity: 2 }] });
      return store.act(intake, sample.id, { action: 'finishProduction', items: [{ categoryKey: 'gear_damper' }], version: sample.version, confirm: true });
    }
    const first = waiting();
    const second = waiting();
    const third = waiting();
    store.act(reviewer, third.id, { action: 'reassignReview', version: third.version, userId: backup.id, note: '审核交接' });
    const summaries: { id: string; body: string }[] = [];
    const worker = () => createSampleReminderWorker(store, lookup, { now: () => now, restDay: day => day === '2026-12-15',
      send: async (id, body, options) => {
        assert.equal(options.shouldSend?.(), true);
        if (body.includes('【样品待审核提醒】')) summaries.push({ id, body });
      },
    });
    await worker().drain();
    assert.equal(summaries.length, 0);
    now = new Date('2026-12-14T01:00:00Z');
    const late = waiting();
    await worker().drain();
    await worker().drain();
    assert.equal(summaries.length, 2);
    const grouped = summaries.find(item => item.id === reviewer.id)?.body ?? '';
    assert.match(grouped, /当前有 2 张/);
    assert.ok(grouped.includes(first.id) && grouped.includes(second.id));
    assert.ok(!grouped.includes(third.id) && !grouped.includes(late.id));
    assert.match(grouped, /测试客户 · 测试人 · RD-T015 × 2 .*预计送样 2026-12-20/);
    assert.ok(summaries.find(item => item.id === backup.id)?.body.includes(third.id));
    store.act(reviewer, first.id, { action: 'approve', version: first.version, confirm: true });
    now = new Date('2026-12-15T01:00:00Z');
    await worker().drain();
    assert.equal(summaries.length, 2);
    now = new Date('2026-12-16T01:00:00Z');
    await worker().drain();
    assert.equal(summaries.length, 4);
    assert.ok(!summaries.slice(2).some(item => item.body.includes(first.id)));
    assert.ok(summaries.slice(2).some(item => item.body.includes(late.id)));
  } finally { db.close(); }
});

test('resend binds production parameters to the original line across removal, edits and drafts', () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const items = [650, 750].map(t => ({ model: 'RD-T013B', requestedTorque: t + ' gf·cm', quantity: 20 }));
    const recipient = { name: '测试人', phone: '13800138000' };
    const order = store.create(sales, { customer: '测试', recipient, items });
    const sourceId = order.id;
    const made = store.act(intake, sourceId, { action: 'finishProduction', version: order.version, confirm: true,
      items: ['0.15g', '0.25g'].map(oilAmount => ({ categoryKey: 'gear_damper', oilAmount })) });
    const approved = store.act(reviewer, sourceId, { action: 'approve', version: made.version, confirm: true });
    store.act(sales, sourceId, { action: 'ship', version: approved.version, trackingNo: 'SF1234567890123' });
    const adjusted = { ...items[1], sourceLine: '2', requestedTorque: '700 gf·cm' };
    const draft = store.saveDraft(intake, { request: { recipient, sourceId, items: [adjusted] } });
    const saved = store.create(intake, { ...draft.request, draftId: draft.id });
    assert.equal(saved.items[0].oilAmount, '0.25g');
    assert.equal(saved.items[0].requestedTorque, '700 gf·cm');
    const legacy = store.create(intake, { sourceId, items: [items[1]] });
    assert.equal(legacy.items[0].oilAmount, '0.25g');
    const changed = store.create(intake, { sourceId, items: [{ ...adjusted, model: 'OTHER' }] });
    assert.equal(changed.items[0].oilAmount, undefined);
    expectStatus(() => store.create(intake, { sourceId, items: [adjusted, adjusted] }), 400);
  } finally { db.close(); }
});

test('sample ledger separates replaced lots and blocks stale approval, overscrap and cancelled tasks', () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const request = { customer: '测试', recipient: { name: '测试人', phone: '13800138000' },
      items: [{ model: 'RD-T013B', quantity: 30, requestedTorque: '750 gf·cm' }, { model: 'X', quantity: 4 }] };
    let order = store.create(sales, request);
    const run = (who: typeof sales, action: string, data: object = {}) =>
      order = store.act(who, order.id, { action, version: order.version, ...data });
    const make = { confirm: true, items: [
      { categoryKey: 'gear_damper', parameters: { gear_spec: '12齿', spring: '非法字段' } },
      { categoryKey: 'air_pull_cord', parameters: { spring: '长', winter_test_standard: '10' } },
    ] };
    expectStatus(() => run(intake, 'finishProduction', { confirm: true }), 400);
    run(intake, 'finishProduction', make);
    assert.deepEqual(order.items[0].parameters, { gear_spec: '12齿' });
    assert.equal(order.items[1].parameters?.spring, '长');
    run(reviewer, 'approve', { confirm: true });
    run(sales, 'editRequest', { ...request, customer: '改名' });
    assert.equal(order.status, 'pending_shipment');
    assert.ok(!JSON.stringify(order).includes('12齿'));
    expectStatus(() => run(otherSales, 'cancel', { note: '越权' }), 403);
    const scrap = { scraps: [{ count: 12 }], note: '客户调整规格' };
    run(sales, 'scrap', scrap);
    assert.equal(order.status, 'pending_production');
    expectStatus(() => run(intake, 'scrap', { scraps: [{ count: 19 }], note: '超量' }), 400);
    expectStatus(() => run(sales, 'ship'), 403);
    run(intake, 'finishProduction', make);
    assert.equal(order.lots?.[0].produced, 42);
    request.items[0].requestedTorque = '700 gf·cm';
    run(intake, 'editRequest', request);
    assert.equal(order.status, 'pending_production');
    assert.equal(order.lots?.find(l => l.index === 0)?.produced, 0);
    assert.equal(order.lots?.find(l => l.index === undefined)?.scrapped, 12);
    assert.equal(store.pending(reviewer).total, 0);
    run(admin, 'cancel', { note: '客户取消', scraps: [{ count: 30 }] });
    assert.equal(order.status, 'cancelled');
    assert.deepEqual(order.actions, []);
    assert.equal(store.pending(intake).total, 0);
    assert.equal(store.list(sales, { view: 'sales', status: 'cancelled', page: 1 }).total, 1);
    assert.equal(order.history.filter(entry => entry.signature === 'production').length, 2);
  } finally { db.close(); }
});

test('only the maker can correct a specific row at signing and the original lot remains traceable', () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const item = { model: 'T013', requestedTorque: '750 gf·cm', quantity: 10 };
    const order = store.create(sales, { customer: '测试', recipient: { name: '测试人', phone: '13800138000' },
      items: [item, item] });
    const partial = store.act(intake, order.id, { action: 'scrap', version: order.version,
      scraps: [{ produced: 4, count: 2 }], note: '测试报废' });
    const body = { action: 'finishProduction', version: partial.version, confirm: true,
      items: [{ model: 'T013B', requestedTorque: '1 kgf·cm', quantity: 12, spec: '黑色', categoryKey: 'gear_damper' },
        { categoryKey: 'rack_damper' }] };
    expectStatus(() => store.act(sales, order.id, body), 403);
    const signed = store.act(intake, order.id, body);
    assert.equal(signed.status, 'pending_review');
    assert.deepEqual(signed.items.map(i => [i.model, i.quantity]), [['T013B', 12], ['T013', 10]]);
    assert.deepEqual(signed.lots?.map(l => [l.index, l.model, l.produced, l.scrapped]),
      [[undefined, 'T013', 4, 2], [1, 'T013', 10, 0], [0, 'T013B', 12, 0]]);
    const entry = signed.history.find(e => e.signature === 'production');
    assert.equal(entry?.actorId, intake.id);
    assert.equal((entry?.changes?.before.items as typeof item[])[0].model, 'T013');
    assert.equal((entry?.changes?.after.items as { spec: string }[])[0].spec, '黑色');
    expectStatus(() => store.act(intake, order.id, body), 409);
  } finally { db.close(); }
});

test('switching models after review clears old manufacturing results and preserves the demand and history', () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup, undefined, products);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const initial = store.create(sales, { customer: '测试', recipient: { name: '测试人', phone: '13800138000' },
      items: [{ ...definition, spec: '黑色' }] });
    const made = store.act(intake, initial.id, { action: 'finishProduction', confirm: true, version: initial.version,
      items: [{ categoryKey: 'gear_damper', parameters: { gear_spec: '12齿' }, actualTorque: '700', oilType: 'A',
        oilAmount: '1', weldTime: '2', weldHeight: '3', pressure: '4', weldDelay: '5' }] });
    const back = store.act(reviewer, initial.id, { action: 'returnReview', version: made.version, note: '换款' });
    const next = store.act(intake, initial.id, { action: 'finishProduction', confirm: true, version: back.version,
      items: [{ model: 'RD-T018', categoryKey: 'rack_damper', oilAmount: '0.5' }] });
    const item = next.items[0];
    assert.deepEqual([item.quantity, item.requestedTorque, item.spec, item.oilAmount], [2, '700 gf·cm', '黑色', '0.5']);
    assert.deepEqual(item.parameters, {});
    for (const field of ['actualTorque','oilType','weldTime','weldHeight','pressure','weldDelay','productId'] as const) {
      assert.equal(item[field], undefined);
    }
    assert.equal(next.history.filter(e => e.signature === 'production').length, 2);
    assert.match(JSON.stringify(next.history.at(-1)?.changes?.before.items), /12齿/);
  } finally { db.close(); }
});

test('随机扭矩逐项签字校验，业务可查实测值，清单不含邮箱', () => {
  for (const phrase of ['选品阶段扭力随机', '扭矩随机', '随机扭矩']) {
    assert.equal(parseSampleText('RD-T015 ' + phrase + ' 1个').items[0].requestedTorque, '随机扭矩');
  }
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const contact = { name: '张三', phone: '13800138000', address: '测试地址' };
    const order = store.create(sales, { customer: '测试客户', project: 'KX11', recipient: { ...contact, email: 'test@example.com' },
      items: [{ model: 'RD-T015', quantity: 1, requestedTorque: '随机扭矩' },
        { model: 'RD-T013B', quantity: 2, requestedTorque: '700 gf·cm' }] });
    assert.equal(store.list(sales, { view: 'sales', page: 1, customer: 'kx11 EXAMPLE.COM' }).total, 1);
    const filters = { page: 1, project: 'kx1', customer: '测试', model: '015' };
    assert.equal(store.list(sales, { ...filters, view: 'sales' }).total, 1);
    assert.equal(store.list(intake, { ...filters, view: 'engineering' }).total, 1);
    assert.equal(store.list(sales, { ...filters, view: 'sales', model: '999' }).total, 0);
    assert.equal(store.list(sales, { view: 'sales', page: 1, project: '测试客户' }).total, 0);
    assert.equal(store.list(intake, { view: 'engineering', page: 1, customer: 'example.com' }).total, 0);
    expectStatus(() => store.act(admin, order.id, { action: 'editRegistration', version: 1 }), 403);
    const finish = (actualTorque?: string) => store.act(intake, order.id, {
      action: 'finishProduction', confirm: true, version: order.version,
      items: [{ categoryKey: 'gear_damper', actualTorque, oilType: 'A' }, { categoryKey: 'gear_damper' }],
    });
    for (const invalid of [undefined, '待测', '650', '650-700 gf·cm']) expectStatus(() => finish(invalid), 400);
    const finished = finish('0.65 kgf·cm');
    assert.equal(finished.status, 'pending_review');
    const item = store.detail(sales, order.id).items[0];
    assert.equal(item.actualTorque, '0.65 kgf·cm');
    assert.equal(item.oilType, undefined);
    const row = store.list(intake, { view: 'engineering', page: 1 }).rows[0];
    assert.deepEqual(row.contact, contact);
    assert.equal(row.itemSummaries[0].actualTorque, '0.65 kgf·cm');
  } finally { db.close(); }
});

test('post-shipment corrections keep signed evidence, task state and private fields separate', () => {
  const db = new Database(':memory:');
  try {
    const store = createSampleStore(db, lookup, () => new Date('2026-12-07T04:00:00Z'), products);
    store.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [backup.id] });
    const recipient = { name: '李工', phone: '13800138000', email: 'private@example.test' };
    const { id } = store.create(stranger, { customer: '原客户', salesId: sales.id, recipient,
      items: [definition, { model: 'RD-T018', quantity: 3 }] });
    const run = (user: typeof admin, action: string, data = {}) =>
      store.act(user, id, { action, version: store.detail(admin, id).version, ...data });
    expectStatus(() => run(intake, 'editShipment'), 403);
    run(intake, 'delegateProduction', { userId: maker.id, note: '改派' });
    run(maker, 'finishProduction', { confirm: true, uploads: [png], items: [
      { categoryKey: 'gear_damper', actualTorque: '710 gf·cm' }, { categoryKey: 'rack_damper', actualTorque: '650 gf·cm' }] });
    run(reviewer, 'approve', { confirm: true });
    run(sales, 'ship', { trackingNo: '755123456789' });
    const original = run(admin, 'followUp', { result: '收到', feedback: 'private-feedback', nextFollowUpOn: '2026-12-10' });
    const tasks = () => ['sample_tasks', 'sample_messages'].map(table => db.prepare('SELECT * FROM ' + table).all());
    const pending = tasks();
    for (const user of [admin, sales, stranger, intake, maker]) assert(store.detail(user, id).actions.includes('editShipment'));
    const edit = { customer: '新客户', recipient: { name: '张工', phone: '13800138001' }, note: '补录漏项',
      items: [{ model: 'RD-T018', quantity: 4, sourceLine: '2' }, { model: 'NEW', quantity: 1, actualTorque: '伪造值' }],
      shippedOn: '2026-12-06' };
    expectStatus(() => run(otherSales, 'editShipment', edit), 403);
    expectStatus(() => run(stranger, 'editShipment', { ...edit, carrier: '中通快递' }), 403);
    expectStatus(() => run(stranger, 'editShipment', { ...edit, trackingNo: '755123456780' }), 403);
    for (const invalid of [{ note: ' ' }, { shippedOn: '2026-12-09' }, { items: [] }, { items: [edit.items[0], edit.items[0]] }])
      expectStatus(() => run(maker, 'editShipment', { ...edit, ...invalid }), 400);
    const edited = run(reviewer, 'editShipment', { ...edit, trackingNo: '755123456781' });
    assert.equal(edited.trackingNo, '755123456781');
    assert.equal(edited.status, 'shipped');
    assert.equal(edited.items[0].actualTorque, '650 gf·cm');
    assert.equal(edited.items[1].actualTorque, undefined);
    assert.deepEqual(edited.history.at(-1)?.changes?.before.items, original.items);
    assert.deepEqual(edited.attachments, original.attachments);
    assert.deepEqual(edited.history.filter(h => h.signature), original.history.filter(h => h.signature));
    assert.deepEqual(tasks(), pending);
    assert.equal(store.detail(admin, id).recipient.email, recipient.email);
    assert.deepEqual(store.detail(admin, id).business, { ...original.business, trackingNo: '755123456781' });
    expectStatus(() => run(maker, 'editShipment', { ...edit, items: [{ ...edit.items[0], sourceLine: '1' }, { ...edit.items[1], sourceLine: '2' }] }), 400);
    expectStatus(() => run(maker, 'editShipment', { ...edit, version: original.version }), 409);
    run(sales, 'complete', { closureResult: '其他', closureNote: '已结案' });
    const closed = run(sales, 'editShipment', { ...edit, recipient, trackingNo: '755123456780', note: 'private-tracking',
      items: [{ model: 'CORRECTED', requestedTorque: '500 gf·cm', quantity: 5, sourceLine: '1' }] });
    assert.equal(closed.status, 'completed');
    assert.equal(closed.business?.trackingNo, '755123456780');
    assert.equal(closed.business?.closureNote, '已结案');
    assert.deepEqual(closed.followUps, original.followUps);
    assert.equal(store.pending(sales).total, 0);
    assert.doesNotMatch(JSON.stringify(store.detail(stranger, id)), /private|75512345678/);
    assert.doesNotMatch(JSON.stringify(store.detail(maker, id)), /private|755123456781/);
  } finally { db.close(); }
});

test('shipment registration transfers once to 符立超 while customer follow-up stays with sales', async () => {
  const db = new Database(':memory:');
  const owner = { ...actor('shipping', 'samples_engineering'), name: '符立超' };
  const find = (id: string) => id === owner.id ? owner : lookup(id);
  const now = () => new Date('2026-12-10T02:00:00Z');
  const reopen = () => createSampleStore(db, find, now, products, () => [...people, owner]);
  try {
    const legacy = createSampleStore(db, find, now);
    legacy.configure(admin, { intakeId: intake.id, reviewerId: reviewer.id, backupIds: [] });
    const approve = (store: ReturnType<typeof reopen>) => {
      const order = store.create(sales, { customer: '测试客户', recipient: { name: '收件人', phone: '13800138000' },
        dueOn: '2026-12-09', items: [{ model: 'RD-T015', quantity: 1 }] });
      const done = store.act(intake, order.id, { action: 'finishProduction', items: [{ categoryKey: 'gear_damper' }], version: order.version, confirm: true });
      return store.act(reviewer, order.id, { action: 'approve', version: done.version, confirm: true });
    };
    const old = approve(legacy);
    assert.equal(legacy.pending(sales).total, 1);
    const fresh = approve(reopen());
    const store = reopen();
    assert.equal(store.pending(sales).total, 0);
    assert.equal(store.pending(owner).total, 2);
    assert.equal(store.detail(owner, old.id).owner, owner.name);
    assert.equal(store.list(owner, { view: 'engineering', pending: true, page: 1 }).total, 2);
    const recipients: string[] = [];
    let time = new Date('2026-12-10T00:59:00Z');
    const worker = createSampleReminderWorker(store, find, { now: () => time, restDay: () => false,
      send: async id => { recipients.push(id); } });
    await worker.drain();
    assert.deepEqual(recipients, []);
    time = new Date('2026-12-10T01:00:00Z');
    await worker.drain();
    await worker.drain();
    assert.deepEqual(recipients, [owner.id, owner.id]);
    const message = store.tasks.get(old.id)!;
    owner.name = '更名后';
    store.tasks.reconcileShipments();
    assert.equal(store.pending(owner).total, 2);
    owner.permissions = ['samples_access', 'samples_sales'];
    assert.equal(store.tasks.canReceive({ ...message, id: 'test', kind: 'overdue' }, owner), false);
    await worker.drain();
    assert.equal(store.pending(owner).total, 0);
    assert.equal(store.pending(sales).total, 2);
    assert.match(store.pending(admin, 'groups').data[0].title, /备用分派/);
    owner.status = 'disabled';
    assert.equal(reopen().pending(sales).total, 2);
    owner.status = 'active';
    owner.permissions = ['samples_access', 'samples_engineering'];
    await worker.drain();
    assert.equal(store.pending(admin).total, 0);
    assert.equal(store.pending(owner).total, 2);
    for (const order of [old, fresh]) {
      const shipped = store.act(owner, order.id, { action: 'ship', version: order.version, trackingNo: 'SF1234567890123', shippedOn: '2026-12-10' });
      assert.equal(shipped.owner, sales.name);
    }
    assert.equal(store.pending(owner).total, 0);
    assert.equal(store.pending(sales).total, 2);
  } finally { db.close(); }
});
