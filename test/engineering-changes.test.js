import { roundAffectedMaterials, siteSummary } from '../server/shared/engineering-change-content.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Database from '../server/node_modules/better-sqlite3/lib/index.js';
import { createEngineeringChangeStore } from '../server/services/engineering-changes.ts';

const eng = { id: 'eng', permissions: ['engineering_submit'] };
const pmc = { id: 'pmc' };
const qa = { id: 'qa' };
const prod = { id: 'prod' };
const wh = { id: 'wh' };
const admin = { id: 'admin', role: 'admin' };
const engineeringMaterial = { id: 'm1', code: 'M01', name: '材料', unit: '个' };

const proof = { verificationPhoto: {
  name: '已盖报废章.png', mime: 'image/png',
  base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2n8AAAAASUVORK5CYII=',
}, kingdeeScrapEvidence: {
  name: '金蝶报废记录.pdf', mime: 'application/pdf', base64: Buffer.from('%PDF-1.4').toString('base64'),
}, kingdeeScrapBillNo: 'BF-001' };

function fixture(lookup = id => ({ id, name: id, status: 'active', permissions: ['engineering_change'] }), historical = false, combined = false, autoFile = true) {
  const db = new Database(':memory:');
  const quality = { id: 'quality-officer' };
  const store = createEngineeringChangeStore(db, lookup, undefined, undefined, () => [
    { name: '装配部', supervisorId: autoFile ? quality.id : qa.id, memberIds: [qa.id, quality.id, wh.id] },
    { name: '注塑部', supervisorId: prod.id, memberIds: [prod.id] },
    { name: '无主管部门', memberIds: [] },
    { name: '主管已停用部门', supervisorId: 'disabled-supervisor', memberIds: [] },
  ]);
  store.configure(admin, { pmc: 'pmc', warehouse: 'wh', departments: [{ name: '品质', userId: 'qa' }, { name: '生产', userId: 'prod' }] });
  let doc = store.create(eng, { draft: { title: '待补充' } });
  function act(actor, action, data = {}) {
    doc = store.act(actor, doc.id, { siteCheck: { kind: 'none' }, action, version: doc.version,
      ...(action === 'assess' ? { scrapDepartment: '装配部' } : {}), ...data });
    if (autoFile && action === 'assess' && doc.status === 'quality') {
      doc = store.act(quality, doc.id, { action: 'fileScrapRequest', version: doc.version, scrapRequest: proof.kingdeeScrapEvidence });
    }
    return doc;
  }
  act(eng, 'save', { draft: { title: '更换材料', routing: { departments: ['品质', '生产'] }, reason: '客户要求', before: 'A', after: 'B', effective: '下一批', references: '', materials: [engineeringMaterial] } });
  act(eng, 'submit');
  if (!combined) doc.scrapMode = 'legacy';
  if (historical) delete doc.reviewMode;
  if (historical || !combined) {
    db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(doc), doc.id);
  }
  return { db, store, act, current: () => doc };
}

function assess(act, quantity, stock = '10', semi = '3', wip = '2') {
  return act(pmc, 'assess', { materials: [engineeringMaterial], note: '现场确认', lines: [{ materialId: 'm1', warehouseScope: '半成品仓', warehouse: '一仓', batch: 'A', stock, semi, wip, scrap: quantity, sourceKind: '现场盘点', source: '实点', checkedAt: '2026-11-24T01:00:00.000Z', disposition: '按原用途继续使用' }] });
}

test('department supervisor files a single scrap request and reassignment stays within the department', () => {
  const { store, act, current } = fixture(undefined, false, false, false);
  const waiting = assess((actor, action, values) => act(actor, action, {
    ...values, lines: [...values.lines, { ...values.lines[0], warehouse: '二仓', batch: 'B' }],
  }), '3');
  assert.equal(waiting.status, 'quality');
  assert.equal(waiting.rounds[0].scrapDepartment, '装配部');
  assert.deepEqual(store.detail(qa, waiting.id).tasks, [
    { key: 'quality', userId: qa.id, title: '待开具报废申请单 · 装配部' },
  ]);
  assert.ok(store.detail(admin, waiting.id).scrapReassignmentIds.includes(wh.id));
  assert.equal(store.pending(prod).total, 0);
  assert.throws(() => act(qa, 'approve'), { status: 403 });
  assert.throws(() => act(qa, 'fileScrapRequest'), { status: 400 });
  assert.throws(() => act(admin, 'reassign', { task: 'quality', userId: prod.id, note: '跨部门改派' }), { status: 400 });
  act(admin, 'reassign', { task: 'quality', userId: wh.id, note: '改派开单' });
  assert.throws(() => act(qa, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence }), { status: 403 });
  const filed = act(wh, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence });
  assert.equal(filed.status, 'review');
  assert.equal(filed.rounds[0].scrapRequest.userId, wh.id);
  assert.equal(store.pending(qa).total, 1);
  assert.throws(() => store.act(wh, filed.id, { action: 'fileScrapRequest', version: filed.version - 1 }), { status: 409 });
  assert.equal(store.attachment(eng, filed.id, current().rounds[0].scrapRequest.file.id).file.mime, 'application/pdf');
  assert.throws(() => store.attachment({ id: 'stranger' }, filed.id, filed.rounds[0].scrapRequest.file.id), { status: 404 });
  assert.deepEqual(store.detail(eng, filed.id).deliveries.map(row => row.userId), [qa.id, wh.id, qa.id, pmc.id]);
});

test('reassessment reuses an unchanged scrap request, requires a new one for changed quantities, and skips a fully executed plan', () => {
  const { store, act } = fixture(undefined, false, true, false);
  assess(act, '5');
  const first = act(qa, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence }).rounds[0].scrapRequest;
  act(qa, 'return', { target: 'pmc', note: '请复核库存' });
  const reused = assess(act, '5', '12');
  assert.equal(reused.status, 'review');
  assert.deepEqual(reused.rounds[1].scrapRequest, first);
  act(qa, 'return', { target: 'pmc', note: '变更数量' });
  assert.equal(assess(act, '6').status, 'quality');
  const file = act(qa, 'fileScrapRequest', { scrapRequest: proof.verificationPhoto }).rounds[2].scrapRequest;
  assert.notEqual(file.file.id, first.file.id);
  act(qa, 'approve');
  act(prod, 'approve');
  const returned = act(wh, 'recordAndVerify', { ...proof, lines: [{ line: 0, quantity: '4' }], note: '调整累计报废量' });
  assert.equal(returned.status, 'assessment');
  const fullyExecuted = assess(act, '4', '0', '0', '0');
  assert.equal(fullyExecuted.status, 'review');
  assert.equal(fullyExecuted.rounds[3].scrapRequest, undefined);
  act(qa, 'approve');
  assert.equal(act(prod, 'approve').status, 'closed');
  assert.equal(store.attachment(wh, returned.id, first.file.id).file.id, first.file.id);
});

test('reassessment routes unchanged quantities to a different filing department and blocks missing supervisors', () => {
  const { act, store } = fixture(id => ({
    id, status: id === 'disabled-supervisor' ? 'disabled' : 'active', permissions: ['engineering_change'],
  }), false, true, false);
  const assessIn = department => assess((actor, action, values) => act(actor, action, { ...values, scrapDepartment: department }), '5');
  assert.throws(() => assessIn('无主管部门'), /主管账号待核对/);
  assert.throws(() => assessIn('主管已停用部门'), /主管账号未启用/);
  assessIn('装配部');
  act(qa, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence });
  act(qa, 'return', { note: '改由注塑部统一开单' });
  const reassessed = assessIn('注塑部');
  assert.equal(reassessed.rounds[1].scrapRequest, undefined);
  assert.equal(store.detail(prod, reassessed.id).tasks[0].userId, prod.id);
  assert.throws(() => act(qa, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence }), { status: 403 });
  assert.equal(act(prod, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence }).status, 'review');
});

test('an already assigned legacy filing continues and the next reassessment uses the new department', () => {
  const { db, act } = fixture(undefined, false, true, false);
  const waiting = assess(act, '5');
  delete waiting.rounds[0].scrapDepartment;
  db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(waiting), waiting.id);
  const filed = act(qa, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence });
  assert.equal(filed.status, 'review');
  const oldRequest = filed.rounds[0].scrapRequest;
  act(qa, 'return', { note: '重新核对开单部门' });
  const reassessed = assess(act, '5');
  assert.equal(reassessed.status, 'quality');
  assert.equal(reassessed.rounds[1].scrapDepartment, '装配部');
  assert.deepEqual(reassessed.rounds[0].scrapRequest, oldRequest);
  db.close();
});

test('withdrawal invalidates the PMC task and a new submission creates a new generation', () => {
  const { store, act, current } = fixture();
  const original = current();
  const notification = store.claimMessage();
  assert.equal(notification.userId, pmc.id);
  store.finishMessage(notification.key, 'failed');
  const delivery = store.delivery(notification.key);
  assert.equal(store.retryDelivery(delivery), true);
  assert.equal(store.retryDelivery(delivery), false);
  assert.equal(store.claimMessage().key, notification.key);
  store.finishMessage(notification.key, 'failed');
  assert.throws(() => act(admin, 'withdraw'), { status: 403 });
  const draft = act(eng, 'withdraw');
  assert.equal(draft.status, 'draft');
  assert.equal(draft.number, original.number);
  assert.equal(draft.history.at(-1).action, 'withdraw');
  assert.equal(store.pending(pmc).total, 0);
  assert.equal(store.messageCurrent(notification), false);
  assert.equal(store.retryDelivery(delivery), false);
  assert.throws(() => store.act(pmc, draft.id, { action: 'assess', version: original.version }), { status: 409 });
  act(eng, 'save', { draft: { ...draft.draft, content: '修改变更说明' }, uploads: [proof.verificationPhoto] });
  act(eng, 'submit');
  assert.equal(store.pending(pmc).total, 1);
  assert.equal(store.messageCurrent(notification), false);
  assert.equal(store.messageCurrent(store.claimMessage()), true);
  const file = current().draft.attachments[0];
  const withdrawn = act(eng, 'withdraw');
  assert.equal(withdrawn.draft.attachments[0].id, file.id);
  assert.equal(store.attachment(eng, withdrawn.id, file.id).bytes.toString('base64'), proof.verificationPhoto.base64);
  const beforeReview = act(eng, 'submit');
  assess(act, '0');
  assert.throws(() => store.act(eng, beforeReview.id, { action: 'withdraw', version: beforeReview.version }), { status: 409 });
  assert.throws(() => act(eng, 'withdraw'), { status: 403 });
  assert.equal(act(qa, 'return', { target: 'pmc', note: '确认剩余用量' }).status, 'assessment');
  assert.throws(() => act(eng, 'withdraw'), { status: 403 });
  assert.equal(act(pmc, 'return', { target: 'engineering', note: '补充工艺信息' }).status, 'draft');
  act(eng, 'submit');
  assert.equal(act(eng, 'withdraw').status, 'draft');
});

test('all departments must approve before no-scrap closure', () => {
  const { store, act, current } = fixture();
  assert.throws(() => store.get(wh, current().id), { status: 404 });
  assess(act, '0');
  assert.equal(act(qa, 'approve').status, 'review');
  assert.throws(() => act(qa, 'approve'), { status: 403 });
  assert.equal(act(prod, 'approve').status, 'closed');
});

test('batch quantities are independently validated, recorded and preserved through fresh approvals', () => {
  const { db, store, act, current } = fixture();
  const line = { materialId: 'm1', warehouseScope: '半成品仓', warehouse: '一仓', batch: 'A', stock: '10', semi: '3', wip: '2',
    scrap: '5', sourceKind: '现场盘点', source: '实点', disposition: '按原用途继续使用' };
  assert.throws(() => act(pmc, 'assess', { materials: [engineeringMaterial], lines: [line] }), /数量核对时间/);
  const batchA = { ...line, checkedAt: '2026-11-24T01:00:00.000Z' };
  assert.throws(() => act(pmc, 'assess', { materials: [engineeringMaterial], lines: [batchA, batchA] }), /批次不能重复/);
  const batchB = { ...batchA, batch: 'B', scrap: '2' };
  act(pmc, 'assess', { materials: [engineeringMaterial], lines: [batchA, batchB] });
  act(qa, 'approve');
  act(prod, 'approve');
  const old = act(pmc, 'record', { lines: [{ line: 0, quantity: '4' }, { line: 1, quantity: '2' }], evidence: '凭证 1' });
  delete old.rounds[0].affectedMaterials;
  for (const row of old.rounds[0].lines) delete row.warehouseScope;
  for (const row of old.records[0].lines) delete row.allocation.warehouseScope;
  db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(old), old.id);
  assert.throws(() => act(pmc, 'confirm'), { status: 403 });
  act(wh, 'difference', { note: '批次 A 实点少 1' });
  const oldVersion = current().version;
  assert.throws(() => act(pmc, 'assess', { materials: [engineeringMaterial], lines: [{ ...batchA, scrap: '6' }] }), /保留已执行/);
  assert.throws(() => act(pmc, 'assess', { materials: [engineeringMaterial], lines: [
    { ...batchA, scrap: '4' }, { ...batchA, warehouseScope: '成品仓', scrap: '4' }, batchB,
  ] }), /保留已执行/);
  const reassessed = act(pmc, 'assess', { materials: [engineeringMaterial], lines: [{ ...batchA, scrap: '4' }, batchB] });
  assert.equal(reassessed.records[0].lines[0].allocation.warehouseScope, undefined);
  assert.equal(reassessed.records[0].lines[0].reconciledWarehouseScope, '半成品仓');
  assert.throws(() => store.act(qa, current().id, { version: oldVersion, action: 'approve' }), { status: 409 });
  act(qa, 'approve');
  assert.equal(act(prod, 'approve').status, 'verify');
  const closed = act(wh, 'confirm', proof);
  assert.equal(closed.status, 'closed');
  assert.deepEqual(closed.records[0].lines.map(row => [row.allocation.batch, row.quantity]), [['A', '4'], ['B', '2']]);
  assert.equal(closed.rounds[1].lines[0].checkedAt, batchA.checkedAt);
});

test('warehouse confirmation closes only after full approval and both proofs', () => {
  const { db, store, act, current } = fixture();
  assess(act, '5');
  act(qa, 'approve');
  assert.equal(store.pending(pmc).total, 0);
  const legacyScrap = act(prod, 'approve');
  delete legacyScrap.scrapMode;
  db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(legacyScrap), legacyScrap.id);
  assert.equal(store.pending(pmc).total, 1);
  const legacyVerify = act(pmc, 'record', { evidence: '凭证 2', lines: [{ line: 0, quantity: '5' }] });
  delete legacyVerify.scrapMode;
  db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(legacyVerify), legacyVerify.id);
  assert.equal(store.pending(wh).total, 1);
  const version = current().version;
  assert.throws(() => act(pmc, 'confirm'), { status: 403 });
  assert.throws(() => act(wh, 'confirm', { kingdeeScrapEvidence: proof.kingdeeScrapEvidence }), /报废现场照片/);
  assert.throws(() => act(wh, 'confirm', { verificationPhoto: proof.verificationPhoto }), /金蝶报废记录/);
  assert.equal(db.prepare('SELECT count(*) AS total FROM engineering_change_attachments').get().total, 1);
  assert.throws(() => act(wh, 'confirm', { verificationPhoto: { ...proof.verificationPhoto,
    mime: 'application/pdf', base64: Buffer.from('%PDF-1.4').toString('base64') } }), { status: 400 });
  assert.equal(store.get(wh, current().id).version, version);
  assert.equal(store.pending(wh).total, 1);
  const closed = act(wh, 'confirm', proof);
  assert.equal(closed.status, 'closed');
  assert.equal(store.attachment(eng, closed.id, closed.scrapVerificationPhoto.id).file.name, proof.verificationPhoto.name);
  assert.deepEqual(store.attachment(wh, closed.id, closed.scrapVerificationPhoto.id).bytes,
    Buffer.from(proof.verificationPhoto.base64, 'base64'));
  assert.throws(() => store.attachment({ id: 'unrelated' }, closed.id, closed.scrapVerificationPhoto.id), { status: 404 });
  assert.equal(closed.kingdeeScrapBillNo, 'BF-001');
  assert.equal(store.attachment(eng, closed.id, closed.kingdeeScrapEvidence.id).file.mime, 'application/pdf');
  assert.throws(() => store.attachment({ id: 'unrelated' }, closed.id, closed.kingdeeScrapEvidence.id), { status: 404 });
  assert.equal(store.pending(wh).total, 0);
  assert.throws(() => store.act(wh, current().id, { action: 'confirm', version }), { status: 409 });
});

test('negative and unallocated actuals leave the approved task intact', () => {
  const { store, act, current } = fixture();
  assess(act, '5');
  act(qa, 'approve');
  act(prod, 'approve');
  assert.throws(() => act(pmc, 'record', { evidence: '待核对', lines: [{ line: 0, quantity: '-1' }] }), { status: 400 });
  assert.throws(() => act(pmc, 'record', { evidence: '待核对', lines: [{ line: 1, quantity: '5' }] }), { status: 400 });
  assert.equal(store.get(pmc, current().id).version, current().version);
  assert.equal(store.pending(pmc).total, 1);
});

test('historical parallel return and reassignment preserve existing behavior', () => {
  const { db, store, act, current } = fixture(undefined, true);
  assess(act, '5');
  const review = current();
  delete review.rounds[0].scrapRequest;
  delete review.rounds[0].qualityUserId;
  db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(review), review.id);
  const messages = [store.claimMessage(), store.claimMessage(), store.claimMessage(), store.claimMessage()]
    .filter(message => message.task !== 'quality');
  assert.deepEqual(messages.map(row => row.userId), ['pmc', 'qa', 'prod']);
  assert.equal(store.messageCurrent(messages[0]), false);
  assert.equal(store.messageCurrent(messages[1]), true);
  const other = { id: 'other' };
  act(admin, 'reassign', { task: 'review:0', userId: other.id, note: '品质改派' });
  assert.equal(store.pending(qa).total, 0);
  assert.equal(store.pending(other).total, 1);
  assert.equal(store.messageCurrent(messages[1]), false);
  assert.equal(store.messageCurrent(messages[2]), true);
  assert.throws(() => store.act(qa, review.id, { siteCheck: { kind: 'none' }, action: 'approve', version: current().version }), { status: 404 });
  act(other, 'return', { note: '需补设计资料', target: 'engineering' });
  assert.equal(store.pending(prod).total, 0);
  assert.equal(store.pending(eng).total, 1);
  assert.equal(current().rounds[0].reviewers[0].decision, 'returned');
  assert.equal(act(eng, 'submit').status, 'assessment');
  assert.equal(current().reviewMode, 'parallel');
  assess(act, '0');
  assert.equal(store.pending(prod).total, 1);
});

test('warehouse can return a bad voucher and the corrected record supersedes it', () => {
  const { act, current } = fixture();
  assess(act, '4');
  act(qa, 'approve');
  act(prod, 'approve');
  act(pmc, 'record', { evidence: '凭证编号录错', lines: [{ line: 0, quantity: '4' }] });
  act(wh, 'correct', { note: '请补正确凭证' });
  act(pmc, 'record', { evidence: '正确凭证', lines: [{ line: 0, quantity: '4' }] });
  assert.equal(act(wh, 'confirm', proof).status, 'closed');
  assert.deepEqual(current().records.map(row => Boolean(row.superseded)), [true, false]);
});

test('an inactive future reviewer can be replaced before assessment is submitted', () => {
  const active = new Set(['eng', 'pmc', 'qa', 'prod', 'wh', 'backup']);
  const { store, act, current } = fixture(id => ({ id, status: active.has(id) ? 'active' : 'disabled', permissions: ['engineering_change'] }));
  active.delete('qa');
  assert.throws(() => assess(act, '0'), { status: 400 });
  assert.equal(current().status, 'assessment');
  act(admin, 'reassign', { task: 'review-next:0', userId: 'backup', note: '原审批人停用' });
  assert.equal(store.pending({ id: 'backup' }).total, 0);
  assess(act, '0');
  assert.equal(store.pending({ id: 'backup' }).total, 1);
  assert.equal(store.pending(qa).total, 0);
});

test('the approved total may include previously scrapped units when current stock is zero', () => {
  const { act } = fixture();
  assess(act, '5');
  act(qa, 'approve');
  act(prod, 'approve');
  act(pmc, 'record', { lines: [{ line: 0, quantity: '4' }], evidence: '凭证 3' });
  act(wh, 'difference', { note: '实点少 1' });
  assess(act, '4', '0', '0', '0');
  act(qa, 'approve');
  assert.equal(act(prod, 'approve').status, 'verify');
  assert.equal(act(wh, 'confirm', proof).status, 'closed');
});

test('a short application can be submitted, copied and approved without inventory impact', () => {
  const db = new Database(':memory:');
  const store = createEngineeringChangeStore(db, id => ({ id, name: id, status: 'active', permissions: ['engineering_change'] }));
  const cc = { id: 'cc' };
  const newCc = { id: 'new-cc' };
  store.configure(admin, { pmc: 'pmc', warehouse: 'wh', departments: [{ name: '品质', userId: 'qa' }] });
  let doc = store.create(eng, { draft: { title: '待补充' } });
  const act = (actor, action, data = {}) => {
    doc = store.act(actor, doc.id, { siteCheck: { kind: 'none' }, action, version: doc.version, ...data });
  };
  function save(recipient) {
    act(eng, 'save', { draft: { title: '调整扭矩', content: '库存用完后切换规格', ccUserId: recipient, routing: { departments: ['品质'] } } });
  }
  save(cc.id);
  assert.throws(() => store.get(cc, doc.id), { status: 404 });
  act(eng, 'submit');
  assert.equal(store.get(cc, doc.id).submittedAt, doc.submittedAt);
  assert.deepEqual(store.detail(cc, doc.id).actions, []);
  assert.equal(store.pending(cc).total, 0);
  act(pmc, 'return', { note: '补充说明' });
  assert.throws(() => store.get(cc, doc.id), { status: 404 });
  save(cc.id);
  act(eng, 'submit');
  assert.equal(store.detail(cc, doc.id).deliveries.filter(row => row.event === 'cc').length, 1);
  act(pmc, 'return', { note: '调整抄送人' });
  save(newCc.id);
  act(eng, 'submit');
  assert.throws(() => store.get(cc, doc.id), { status: 404 });
  assert.equal(store.detail(newCc, doc.id).deliveries.filter(row => row.event === 'cc').length, 2);
  act(pmc, 'assess', { noImpact: true, note: '未投产，无库存及在制' });
  assert.equal(doc.rounds[0].lines.length, 0);
  act(qa, 'approve');
  assert.equal(doc.status, 'closed');
  db.close();
});

test('multi-copy keeps existing deliveries, revokes removed readers and queues only new recipients', () => {
  const db = new Database(':memory:');
  const store = createEngineeringChangeStore(db, id => ({ id, status: 'active', permissions: ['engineering_change'] }));
  store.configure(admin, { pmc: 'pmc', warehouse: 'wh', departments: [{ name: '品质', userId: 'qa' }] });
  let doc = store.create(eng, { draft: { title: '待补充' } });
  const act = (actor, action, data = {}) => {
    doc = store.act(actor, doc.id, { siteCheck: { kind: 'none' }, action, version: doc.version, ...data });
  };
  function submit(recipients) {
    act(eng, 'save', { draft: { title: '扭矩调整', content: '新规格', routing: { departments: ['品质'] }, ...recipients } });
    act(eng, 'submit');
  }
  const first = { id: 'cc-a' };
  const second = { id: 'cc-b' };
  const third = { id: 'cc-c' };
  submit({ ccUserId: first.id });
  const legacy = { ...doc, cc: doc.ccRecipients[0], ccRecipients: undefined };
  db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(legacy), doc.id);
  assert.deepEqual(store.detail(first, doc.id).actions, []);
  act(pmc, 'return', { note: '补充说明' });
  submit({ ccUserIds: [first.id, second.id, first.id] });
  assert.deepEqual(store.detail(second, doc.id).actions, []);
  assert.equal(store.pending(second).total, 0);
  assert.equal(store.list(second, 'all', 1).length, 1);
  act(pmc, 'return', { note: '调整抄送' });
  submit({ ccUserIds: [third.id, second.id] });
  assert.throws(() => store.get(first, doc.id), { status: 404 });
  assert.equal(store.list(first, 'all', 1).length, 0);
  assert.deepEqual(store.detail(third, doc.id).deliveries.filter(row => row.event === 'cc').map(row => row.userId),
    [third.id, second.id, first.id]);
  const messages = [];
  for (let message = store.claimMessage(); message; message = store.claimMessage()) {
    if (message.task === 'cc') messages.push([message.userId, store.messageCurrent(message)]);
  }
  assert.deepEqual(messages, [[first.id, false], [second.id, true], [third.id, true]]);
  db.close();
});

test('the applicant chooses departments and may assign the same person to PMC and warehouse', () => {
  const db = new Database(':memory:');
  const store = createEngineeringChangeStore(db, id => ({ id, status: 'active', permissions: ['engineering_change'] }),
    undefined, undefined, () => [{ name: '装配部', supervisorId: wh.id, memberIds: [wh.id] }]);
  const departments = [{ name: '品质', userId: qa.id }, { name: '生产', userId: prod.id }];
  store.configure(admin, { pmc: pmc.id, warehouse: pmc.id, departments });
  let doc = store.create(eng, { draft: { title: '待补充' } });
  const act = (actor, action, data = {}) => {
    doc = store.act(actor, doc.id, { siteCheck: { kind: 'none' }, action, version: doc.version, ...data });
    return doc;
  };
  const draft = { title: '扭矩变更', content: '旧库存报废', materials: [engineeringMaterial] };
  act(eng, 'save', { draft });
  assert.throws(() => act(eng, 'submit'), { status: 400 });
  act(eng, 'save', { draft: { ...draft, routing: { departments: ['未知部门'] } } });
  assert.throws(() => act(eng, 'submit'), { status: 400 });
  act(eng, 'save', { draft: { ...draft, routing: { departments: ['品质'] } } });
  act(eng, 'submit');
  assert.deepEqual(doc.assignment.departments, [departments[0]]);
  assert.equal(doc.assignment.pmc, pmc.id);
  assert.equal(doc.assignment.warehouse, pmc.id);
  store.configure(admin, { pmc: wh.id, warehouse: wh.id, departments: [departments[1]] });
  assert.throws(() => assess(act, '5'), /请选择报废开单部门/);
  const submitScrap = (actor, action, values) => act(actor, action, { ...values, scrapDepartment: '装配部' });
  assert.equal(assess(submitScrap, '5').status, 'quality');
  act(wh, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence });
  assert.equal(store.pending(prod).total, 0);
  assert.equal(act(qa, 'approve').status, 'verify');
  assert.throws(() => act(pmc, 'confirm'), { status: 403 });
  assert.equal(act(pmc, 'recordAndVerify', { ...proof, lines: [{ line: 0, quantity: '5' }] }).status, 'closed');
  assert.equal(doc.history.at(-1).actor, pmc.id);
  db.close();
});

test('a new document needs content, refuses concurrent unfinished drafts and can be discarded with history', () => {
  const db = new Database(':memory:');
  const store = createEngineeringChangeStore(db, id => ({ id, status: 'active', permissions: ['engineering_change'] }));
  const old = { id: 'legacy-empty', number: 'EC-OLD', creator: eng.id, status: 'draft', version: 1, title: '',
    draft: { title: '', materials: [] }, updatedAt: new Date().toISOString(), rounds: [], records: [], history: [] };
  db.prepare('INSERT INTO engineering_changes(id, body, updatedAt) VALUES(?, ?, ?)').run(old.id, JSON.stringify(old), old.updatedAt);
  assert.throws(() => store.create(eng, { draft: { title: ' ', routing: { departments: ['品质'] } } }), { status: 400 });
  assert.equal(store.list(eng, 'mine', 1).length, 0);
  assert.deepEqual(store.listCounts(admin), { pending: 0, mine: 0, all: 0 });
  const one = store.create(eng, { draft: { title: '调整扭矩' } });
  assert.equal(store.openDraft(eng).id, one.id);
  assert.throws(() => store.create(eng, { draft: { content: '第二份' } }), { status: 409 });
  assert.throws(() => store.act(eng, old.id, { action: 'save', version: old.version, draft: { title: '旧标签页' } }), { status: 409 });
  assert.throws(() => store.act(qa, one.id, { action: 'discard', version: one.version }), { status: 404 });
  const archived = store.act(eng, one.id, { action: 'discard', version: one.version });
  assert.equal(archived.status, 'discarded');
  assert.equal(archived.history.at(-1).action, 'discard');
  assert.equal(store.openDraft(eng), null);
  assert.equal(store.create(eng, { draft: { content: '第二份' } }).draft.content, '第二份');
  db.close();
});


test('three ordered departments receive one task each in turn, including future reassignment', () => {
  const db = new Database(':memory:');
  const store = createEngineeringChangeStore(db, id => ({ id, status: 'active', permissions: ['engineering_change'] }));
  const changeOwner = { id: 'engineering', permissions: ['engineering_submit'] };
  store.configure(admin, { pmc: 'pmc', warehouse: 'wh',
    departments: [{ name: '品质', userId: 'qa' }, { name: '生产', userId: 'prod' }, { name: '采购', userId: 'buyer' }] });
  let doc = store.create(changeOwner, { submit: true, draft: {
    title: '顺序会签', content: '无库存影响', routing: { departments: ['采购', '生产', '品质'] },
  } });
  function act(actor, action, values = {}) {
    doc = store.act(actor, doc.id, { siteCheck: { kind: 'none' }, version: doc.version, action, ...values });
    return doc;
  }
  act(pmc, 'assess', { noImpact: true, note: '无需报废' });
  assert.deepEqual(store.detail(changeOwner, doc.id).tasks.map(task => task.userId), ['buyer']);
  assert.throws(() => act(prod, 'approve'), { status: 403 });
  act(admin, 'reassign', { task: 'review-next:2', userId: 'qa-alt', note: '主管请假' });
  assert.equal(store.pending({ id:'qa-alt' }).total, 0);
  assert.deepEqual(store.detail(changeOwner, doc.id).deliveries.map(row => row.userId).sort(), ['buyer', 'pmc']);
  const version = doc.version;
  act({ id:'buyer' }, 'approve');
  assert.throws(() => act({ id:'buyer' }, 'approve', { version }), { status: 409 });
  assert.deepEqual(store.detail(changeOwner, doc.id).tasks.map(task => task.userId), ['prod']);
  act(prod, 'approve');
  assert.deepEqual(store.detail(changeOwner, doc.id).tasks.map(task => task.userId), ['qa-alt']);
  assert.equal(act({ id:'qa-alt' }, 'approve').status, 'closed');
  assert.deepEqual(store.detail(changeOwner, doc.id).deliveries.map(row => row.userId).sort(), ['buyer', 'pmc', 'prod', 'qa-alt', '特澳内部群']);
  db.close();
});

test('a zero actual quantity corrected to no scrap closes after the new approvals without a warehouse task', () => {
  const { store, act } = fixture(undefined, false, true);
  assess(act, '1');
  act(qa, 'approve');
  act(prod, 'approve');
  act(wh, 'recordAndVerify', { note: '调整为无需报废', lines: [{ line: 0, quantity: '0' }] });
  act(pmc, 'assess', { noImpact: true, note: '重新核对，无受影响库存' });
  act(qa, 'approve');
  const closed = act(prod, 'approve');
  assert.equal(closed.status, 'closed');
  assert.equal(closed.scrapVerificationPhoto, undefined);
  assert.equal(store.pending(wh).total, 0);
});

test('warehouse submits quantities and both proofs atomically and only records outstanding batches after reapproval', () => {
  const { db, store, act, current } = fixture(undefined, false, true);
  const batch = { materialId: 'm1', warehouseScope: '半成品仓', warehouse: '一仓', batch: 'A', stock: '10', semi: '0', wip: '0',
    scrap: '5', sourceKind: '现场盘点', source: '实点', checkedAt: '2026-11-24T01:00:00.000Z', disposition: '隔离待处理' };
  assert.throws(() => act(pmc, 'assess', { materials: [engineeringMaterial], lines: [{ ...batch, disposition: '旧值' }] }), /剩余物料处置/);
  const lines = [batch, { ...batch, batch: 'B', scrap: '2' }];
  const assessBoth = () => act(pmc, 'assess', { materials: [engineeringMaterial], lines });
  assessBoth();
  act(qa, 'approve');
  const ready = act(prod, 'approve');
  assert.equal(ready.status, 'verify');
  assert.deepEqual(store.detail(eng, ready.id).tasks.map(task => task.userId), ['wh']);
  const submit = { lines: [{ line: 0, quantity: '3' }, { line: 1, quantity: '2' }] };
  assert.throws(() => act(pmc, 'recordAndVerify', { ...submit, ...proof, note: '少 2' }), { status: 403 });
  assert.throws(() => act(wh, 'recordAndVerify', { ...submit, ...proof }), /差异原因/);
  assert.throws(() => act(wh, 'recordAndVerify', { ...submit, note: '少 2', kingdeeScrapEvidence: proof.kingdeeScrapEvidence }), /报废现场照片/);
  assert.throws(() => act(wh, 'recordAndVerify', { ...submit, note: '少 2', verificationPhoto: proof.verificationPhoto }), /金蝶报废记录/);
  assert.equal(db.prepare('SELECT count(*) AS total FROM engineering_change_attachments').get().total, 1);
  assert.equal(store.get(wh, ready.id).version, ready.version);

  const returned = act(wh, 'recordAndVerify', { ...submit, ...proof, note: '少 2' });
  assert.equal(returned.status, 'assessment');
  const firstPhoto = returned.records[0].verificationPhoto;
  assert.equal(store.attachment(wh, ready.id, firstPhoto.id).file.name, proof.verificationPhoto.name);
  assert.throws(() => store.attachment({ id: 'other' }, ready.id, firstPhoto.id), { status: 404 });
  assert.throws(() => store.act(wh, ready.id, { ...submit, ...proof, action: 'recordAndVerify', version: ready.version }), { status: 409 });

  assessBoth();
  act(qa, 'approve');
  assert.equal(act(prod, 'approve').status, 'verify');
  assert.throws(() => act(wh, 'recordAndVerify', { ...submit, ...proof }), /不在待处置范围/);
  assert.equal(act(wh, 'recordAndVerify', { ...proof, lines: [{ line: 0, quantity: '2' }] }).status, 'closed');
  assert.equal(current().records.length, 2);
  assert.equal(current().records[1].kingdeeScrapEvidence.name, proof.kingdeeScrapEvidence.name);
  assert.equal(store.attachment(eng, ready.id, firstPhoto.id).file.id, firstPhoto.id);
  db.close();
});

test('reapproval closes a combined warehouse change when the new approved total matches prior execution', () => {
  const { db, store, act } = fixture(undefined, false, true);
  assess(act, '5');
  act(qa, 'approve');
  act(prod, 'approve');
  act(wh, 'recordAndVerify', { ...proof, lines: [{ line: 0, quantity: '4' }], note: '仅执行 4 件' });
  assess(act, '4', '0', '0', '0');
  act(qa, 'approve');
  const closed = act(prod, 'approve');
  assert.equal(closed.status, 'closed');
  assert.equal(closed.records.length, 1);
  assert.equal(store.pending(wh).total, 0);
  db.close();
});

test('PMC may choose a different material, and approvals and scrap retain the engineering source and the affected scope', () => {
  const { db, store, act, current } = fixture(undefined, false, true);
  const semi = { id: 's1', code: 'S01', name: '半成品', unit: '件' };
  const line = { materialId: semi.id, warehouseScope: '半成品仓', warehouse: 'A 库位', batch: 'B1',
    stock: '5', semi: '5', wip: '0', scrap: '2', sourceKind: '现场盘点', source: '',
    checkedAt: '2026-11-24T01:00:00.000Z', disposition: '隔离待处理' };
  assert.throws(() => act(pmc, 'assess', { lines:[line] }), /请选择受影响物料/);
  assert.throws(() => act(pmc, 'assess', { materials:[semi], lines:[{ ...line, materialId:'m1' }] }), /全部受影响物料/);
  assert.throws(() => act(pmc, 'assess', { materials:[semi], lines:[{ ...line, warehouseScope:'无效' }] }), /有效的仓库/);
  const review = act(pmc, 'assess', { materials:[semi], lines:[line] });
  assert.deepEqual(review.draft.materials, [engineeringMaterial]);
  assert.deepEqual(review.rounds[0].draft.materials, [engineeringMaterial]);
  assert.deepEqual(roundAffectedMaterials(review.rounds[0]), [semi]);
  act(qa, 'approve');
  act(prod, 'approve');
  act(wh, 'recordAndVerify', { ...proof, lines:[{ line:0, quantity:'1' }], note:'少 1 件' });
  assert.throws(() => act(pmc, 'assess', { materials:[semi], lines:[{ ...line, warehouse:'B 库位' }] }), /保留已执行/);
  assert.throws(() => act(pmc, 'assess', { materials:[semi], lines:[{ ...line, warehouseScope:'成品仓' }] }), /保留已执行/);
  const reassessed = act(pmc, 'assess', { materials:[semi], lines:[{ ...line, sourceKind:'金蝶库存＋人工核对', scrap:'2' },
    { ...line, warehouseScope:'成品仓', scrap:'1' }] });
  assert.equal(reassessed.rounds[0].lines[0].sourceKind, '现场盘点');
  act(qa, 'approve');
  act(prod, 'approve');
  const closed = act(wh, 'recordAndVerify', { ...proof, lines:[{ line:0, quantity:'1' }, { line:1, quantity:'1' }] });
  assert.equal(closed.status, 'closed');
  assert.deepEqual(closed.records.flatMap(record => record.lines.map(row => row.allocation.materialId)), ['s1','s1','s1']);
  assert.deepEqual(store.get(eng, current().id).draft.materials, [engineeringMaterial]);
  db.close();
});

test('compact assessment accepts both other options and an omitted half-finished subtotal', () => {
  const { db, act } = fixture();
  const assessed = act(pmc, 'assess', { materials:[engineeringMaterial], note:'继续使用', lines:[{
    materialId: engineeringMaterial.id, warehouseScope:'其他', batch:'B1', stock:'2', wip:'0', scrap:'0',
    sourceKind:'其他', checkedAt:'2026-11-24T01:00:00.000Z', disposition:'按原用途继续使用',
  }] });
  const [line] = assessed.rounds[0].lines;
  assert.equal(line.warehouse, '其他');
  assert.equal(line.semi, undefined);
  assert.equal(line.source, '');
  db.close();
});

test('only the assessing PMC can recall an unfiled assessment and resubmit with more materials', () => {
  const { store, act } = fixture(undefined, true, false, false);
  const waiting = assess(act, '3');
  const note = '遗漏半成品';
  assert.deepEqual(store.detail(pmc, waiting.id).actions, ['withdrawAssessment']);
  for (const actor of [eng, admin, qa, prod]) {
    assert.throws(() => act(actor, 'withdrawAssessment', { note }), { status: 403 });
  }
  assert.throws(() => act(pmc, 'withdrawAssessment', { note: '  ' }), { status: 400 });
  const recalled = act(pmc, 'withdrawAssessment', { note });
  assert.equal(recalled.status, 'assessment');
  assert.equal(store.pending(pmc).total, 1);
  assert.equal(store.pending(qa).total, 0);
  const original = recalled.rounds[0];
  assert.deepEqual(original.lines, waiting.rounds[0].lines);
  assert.deepEqual(original.withdrawal, { actor: pmc.id, at: recalled.updatedAt, note });
  assert.throws(() => store.act(qa, waiting.id, { action: 'fileScrapRequest', version: waiting.version,
    scrapRequest: proof.kingdeeScrapEvidence }), { status: 409 });

  const updated = act(pmc, 'assess', {
    materials: [engineeringMaterial, { ...engineeringMaterial, id: 'm2', code: 'M02' }],
    lines: [...original.lines, { ...original.lines[0], materialId: 'm2' }],
    scrapDepartment: '注塑部', note: original.note,
  });
  assert.equal(updated.status, 'quality');
  assert.equal(updated.rounds[1].lines.length, 2);
  assert.equal(store.pending(prod).total, 1);
  assert.equal(store.pending(pmc).total, 0);
  act(prod, 'fileScrapRequest', { scrapRequest: proof.kingdeeScrapEvidence });
  assert.throws(() => store.act(pmc, updated.id, { action: 'withdrawAssessment', version: updated.version, note }), { status: 409 });
  assert.throws(() => act(pmc, 'withdrawAssessment', { note }), { status: 403 });
});

test('recall notifies the reassigned filer once and cancels stale notices after reassessment', async () => {
  const { createChangeNotificationWorker } = await import('../server/services/engineering-change-notifications.ts');
  const lookup = id => ({ id, status: 'active', permissions: ['engineering_change'], wecomUserid: id });
  const { store, act } = fixture(lookup, false, true, false);
  store.configure(admin, { origin: 'https://platform.example', pmc: 'pmc', warehouse: 'wh',
    departments: [{ name: '品质', userId: 'qa' }, { name: '生产', userId: 'prod' }] });
  const sent = [];
  const worker = createChangeNotificationWorker(store, lookup, async (id, content, options) => {
    assert.ok(options.shouldSend());
    sent.push({ id, content });
  });
  assess(act, '3');
  act(admin, 'reassign', { task: 'quality', userId: wh.id, note: '改派开单' });
  act(pmc, 'withdrawAssessment', { note: '遗漏物料' });
  await worker.drain();
  await worker.drain();
  assert.deepEqual(sent.map(row => row.id).sort(), ['pmc', 'wh']);
  assert.match(sent.find(row => row.id === 'wh').content, /请暂停开单/);
  assess(act, '4');
  act(pmc, 'withdrawAssessment', { note: '核对库存' });
  const review = assess(act, '0');
  assert.equal(review.status, 'review');
  assert.equal(review.history.filter(row => row.action === 'withdrawAssessment').length, 2);
  assert.equal(review.rounds.length, 3);
  await worker.drain();
  assert.equal(sent.filter(row => row.content.includes('暂停开单')).length, 1);
  assert.equal(sent.filter(row => row.content.includes('待开具报废申请单')).length, 0);
});

test('department reconciliation requires site evidence and explicit PMC review of variances', () => {
  const { act, store, current, db } = fixture();
  const site = { materials: [engineeringMaterial], location: '一线', batch: 'A', quantity: '2', scrap: '2', disposition: '隔离' };
  const check = { kind: 'scrap', lines: [site] };
  assess(act, '0');
  assert.throws(() => act(qa, 'approve', { siteCheck: undefined }), { status: 400 });
  assert.throws(() => act(qa, 'approve', { siteCheck: check }), /退回 PMC/);
  assert.throws(() => act(qa, 'return', { siteCheck: check, target: 'engineering', note: '漏报' }), /退回 PMC/);
  const pending = act(qa, 'return', { siteCheck: check, target: 'pmc', note: '漏报' });
  assert.equal(pending.status, 'assessment');
  assert.equal(store.pending(pmc).total, 1);
  assert.throws(() => assess(act, '2'), /汇总/);
  const updated = assess((actor, action, data) => act(actor, action, { ...data, siteConfirmed: true }), '2');
  assert.ok(updated.rounds[1].scrapRequest);
  const matched = { kind: 'scrap', lines: [{ ...site, linkedLine: 0 }] };
  assert.throws(() => act(qa, 'approve', { siteCheck: { kind: 'scrap', lines: [{ ...site, scrap: '1', linkedLine: 0 }] } }), /退回 PMC/);
  act(qa, 'approve', { siteCheck: matched });
  assert.throws(() => act(prod, 'approve', { siteCheck: matched }), /已被核实/);
  act(prod, 'approve', { siteCheck: { kind: 'keep', lines: [{ ...site, disposition: '返工' }] } });
  assert.equal(current().rounds[1].reviewers[1].siteCheck.lines[0].scrap, '0');
  assert.equal(current().rounds[1].lines.length, 1);
  assert.equal(current().status, 'scrap');
  db.close();
});

test('closure is atomic, only sent once and uncertain results require verified admin retry', async () => {
  const { createChangeNotificationWorker } = await import('../server/services/engineering-change-notifications.ts');
  const { act, store, current, db } = fixture(id => ({ id, name: id === 'eng' ? '王文涛' : id,
    username: id === 'eng' ? 'wwt' : id, status: 'active', permissions: ['engineering_change'] }));
  const legacy = structuredClone(current());
  legacy.history[0].name = 'wwt';
  db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(legacy), legacy.id);
  assert.equal(store.detail(admin, legacy.id).change.history[0].name, '王文涛');
  assert.equal(store.get(admin, legacy.id).history[0].name, 'wwt');
  store.configure(admin, { ...store.config(), origin: 'https://test.invalid' });
  assess(act, '0');
  act(qa, 'approve');
  act(prod, 'approve');
  const id = current().id;
  const notices = [];
  const worker = createChangeNotificationWorker(store, () => null, async () => {}, undefined, async (content, current) => {
    assert.ok(current());
    notices.push(content);
    if (notices.length === 1) throw new Error('timeout');
  });
  await Promise.all([worker.drain(), worker.drain()]);
  assert.equal(store.detail(admin, id).change.status, 'closed');
  assert.equal(store.detail(admin, id).deliveries[0].status, 'uncertain');
  assert.equal(notices.length, 1);
  assert.match(notices[0], /发起人：王文涛/);
  assert.match(notices[0], /变更前：A.*变更后：B.*下一批.*已结案.*https:\/\/test.invalid/s);
  assert.throws(() => store.retryClosure(eng, id, { generation: '1', verified: true }), { status: 403 });
  assert.throws(() => store.retryClosure(admin, id, { generation: '1' }), { status: 400 });
  store.retryClosure(admin, id, { generation: '1', verified: true });
  assert.throws(() => store.retryClosure(admin, id, { generation: '1', verified: true }), { status: 409 });
  await worker.drain();
  await worker.drain();
  assert.equal(notices.length, 2);
  assert.equal(store.detail(admin, id).deliveries[0].status, 'sent');
  assert.throws(() => store.retryClosure(admin, id, { generation: '2', verified: true }), { status: 409 });
  db.close();
});

test('scope totals count documents across pages, even with multiple tasks for a person', () => {
  const { db, store, current } = fixture();
  const doc = current();
  const extra = db.prepare('INSERT INTO engineering_change_tasks VALUES (?, ?, ?, ?, ?, ?)');
  extra.run(doc.id, 'extra', pmc.id, '1', '额外任务', doc.updatedAt);
  assert.equal(store.listCounts(pmc).pending, 1);
  const groups = store.pending(pmc, 'groups').data;
  assert.equal(groups.length, 2);
  const page = store.pending(pmc, { type: 'engineering_change', title: '额外任务', offset: 0 });
  assert.deepEqual(page.data.map(row => row.title), ['额外任务']);
  for (let i = 0; i < 32; i++) {
    const id = 'copy-' + i;
    db.prepare('INSERT INTO engineering_changes(id,body,updatedAt) VALUES(?,?,?)')
      .run(id, JSON.stringify({ ...doc, id }), doc.updatedAt);
    db.prepare('INSERT INTO engineering_change_people VALUES(?,?)').run(id, eng.id);
  }
  assert.equal(store.list(eng, 'mine', 2).length, 3);
  assert.deepEqual(store.listCounts(eng), { pending: 0, mine: 33, all: 33 });
  assert.deepEqual(store.listCounts(pmc), { pending: 1, mine: 0, all: 1 });
  db.close();
});

test('trash hides a returned draft, protects files and restores its task without overwriting newer drafts', () => {
  const { store, act } = fixture();
  const draft = act(eng, 'withdraw');
  const saved = act(eng, 'save', { draft: draft.draft, uploads: [proof.verificationPhoto] });
  const file = saved.draft.attachments[0];
  const hidden = store.recycle(admin, saved.id, { version: saved.version }, false);
  assert.equal(store.pending(eng).total, 0);
  assert.equal(store.openDraft(eng), null);
  assert.throws(() => store.attachment(eng, saved.id, file.id), { status: 404 });
  assert.throws(() => store.act(eng, saved.id, { version: saved.version, action: 'submit' }), { status: 404 });
  const other = store.create(eng, { draft: { title: '另一张申请' } });
  assert.throws(() => store.recycle(admin, saved.id, hidden, true), { status: 409 });
  assert.equal(store.openDraft(eng).id, other.id);
  store.act(eng, other.id, { version: other.version, action: 'discard' });
  store.recycle(admin, saved.id, hidden, true);
  assert.equal(store.openDraft(eng).id, saved.id);
  assert.equal(store.pending(eng).total, 1);
  assert.equal(store.attachment(eng, saved.id, file.id).bytes.toString('base64'), proof.verificationPhoto.base64);
  assert.ok(!store.claimMessage());
});

test('restored closure requires verified, single admin retry and restores visibility of delivery alerts', async () => {
  const { recordWecomFailure, listWecomFailures } = await import('../server/services/wecom-delivery-alerts.ts');
  const { store, db, act } = fixture();
  assess(act, '0');
  act(qa, 'approve');
  const doc = act(prod, 'approve');
  recordWecomFailure({ key: 'warn', module: '工程变更', subject: doc.number, status: 'unbound',
    link: '/engineering-changes?changeId=' + doc.id, recipientId: 'pmc' }, db);
  const reader = { ...pmc, permissions: ['engineering_change'] };
  assert.equal(listWecomFailures(reader, db, 'groups').data[0].groupSize, 1);
  const hidden = store.recycle(admin, doc.id, { version: doc.version }, false);
  assert.equal(listWecomFailures(reader, db).total, 0);
  assert.equal(listWecomFailures(admin, db, 'groups').data.length, 0);
  assert.throws(() => store.retryClosure(admin, doc.id, { generation: '1', verified: true }), { status: 404 });
  store.recycle(admin, doc.id, hidden, true);
  assert.equal(listWecomFailures(reader, db).total, 1);
  assert.throws(() => store.retryClosure(admin, doc.id, { generation: '1' }), { status: 400 });
  assert.throws(() => store.retryClosure(eng, doc.id, { generation: '1', verified: true }), { status: 403 });
  store.retryClosure(admin, doc.id, { generation: '1', verified: true });
  assert.throws(() => store.retryClosure(admin, doc.id, { generation: '1', verified: true }), { status: 409 });
  assert.equal(store.claimMessage().generation, '2');
  assert.ok(!store.claimMessage());
  db.close();
});

test('bulk no-scrap review keeps thirty items, effective condition and department decisions through closure', () => {
  const { db, store, act } = fixture();
  act(eng, 'withdraw');
  const materials = Array.from({ length: 30 }, (_, i) => ({ ...engineeringMaterial, id: String(i), code: 'B' + i }));
  const draft = { title: '齿轮切换', changeType: '材料变更', before: '旧材料', after: '新材料',
    content: '说明'.repeat(56) + '按指定客户切换', effectiveMode: '指定客户', effective: '指定客户：甲客户',
    routing: { departments: ['品质', '生产'] }, materials };
  assert.throws(() => act(eng, 'save', { draft: { ...draft, materials: [materials[0], { ...materials[1], code: 'b0' }] } }), /料号不能重复/);
  act(eng, 'save', { draft: { ...draft, effectiveMode: '指定日期', effective: '指定日期：2027-02-29' } });
  assert.throws(() => act(eng, 'submit'), /日期无效/);
  act(eng, 'save', { draft });
  act(eng, 'submit');
  const keep = { materials, keepDisposition: '限定客户使用', note: '甲客户使用新料，其余消耗旧料', lines: [] };
  assert.throws(() => act(pmc, 'assess', { ...keep, note: '' }), /原因/);
  assert.throws(() => act(pmc, 'assess', { ...keep, noImpact: true }), /冲突/);
  assert.throws(() => act(pmc, 'assess', { ...keep, lines: [{ scrap: '1' }] }), /冲突/);
  const review = act(pmc, 'assess', keep);
  assert.equal(review.status, 'review');
  assert.equal(review.rounds.at(-1).affectedMaterials.length, 30);
  assert.equal(review.rounds.at(-1).noImpact, false);
  assert.ok(store.detail(qa, review.id).taskSince['review:0']);
  const unrelated = { siteCheck: { kind: 'unrelated' }, note: '按要求执行' };
  act(qa, 'approve', unrelated);
  assert.throws(() => act(prod, 'approve', unrelated), /现场物料核实/);
  const closed = act(prod, 'approve');
  assert.equal(closed.status, 'closed');
  assert.equal(closed.rounds.at(-1).reviewers[0].note, '按要求执行');
  assert.deepEqual(store.detail(admin, review.id).taskSince, {});
  const { content } = db.prepare("SELECT content FROM engineering_change_messages WHERE event='closure'").get();
  for (const term of ['工程申请物料：30 项', '涉及 30 项物料，无需报废', '限定客户使用', '指定客户：甲客户', '按指定客户切换']) {
    assert.ok(content.includes(term), content);
  }
  assert.doesNotMatch(content, /无受影响库存及在制品/);
});

test('no-scrap natural transition accepts a preset without entering quantities or repeating a note', () => {
  const { act } = fixture();
  const review = act(pmc, 'assess', { materials: [engineeringMaterial], keepDisposition: '旧库存自然消耗，使用完后切换', lines: [] });
  assert.equal(review.rounds[0].keepDisposition, '旧库存自然消耗，使用完后切换');
  assert.equal(review.status, 'review');
});

test('departments can confirm natural consumption without lines or opinion and advance in order', () => {
  const { act, store } = fixture();
  const review = act(pmc, 'assess', { materials: [engineeringMaterial], keepDisposition: '旧库存自然消耗，使用完后切换', lines: [] });
  act(qa, 'approve', { siteCheck: { kind: 'consume' } });
  assert.deepEqual(store.detail(admin, review.id).tasks.map(task => task.userId), [prod.id]);
  const result = act(prod, 'approve', { siteCheck: { kind: 'consume' }, note: '旧齿轮用完切换' });
  assert.equal(result.status, 'closed');
  for (const row of result.rounds[0].reviewers) {
    assert.deepEqual(row.siteCheck, { kind: 'consume', lines: [] });
    assert.equal(siteSummary(row.siteCheck), '现有物料继续使用，自然消耗完毕后切换新规格');
  }
  assert.equal(result.rounds[0].reviewers[1].note, '旧齿轮用完切换');
});

test('planned scrap blocks natural consumption and preserves the pending review', () => {
  const { act, store } = fixture();
  const review = assess(act, '1');
  assert.throws(() => act(qa, 'approve', { siteCheck: { kind: 'consume' } }), /不能选择自然消耗/);
  assert.deepEqual(store.detail(admin, review.id).tasks.map(task => task.userId), [qa.id]);
});

test('replaced application materials require a new PMC check and preserve previous scrap history', () => {
  const { act } = fixture();
  assess(act, '1');
  const returned = act(qa, 'return', { target: 'engineering', note: '更换料号' });
  const materials = [{ ...engineeringMaterial, id: 'm2', code: 'M02' }];
  act(eng, 'save', { draft: { ...returned.draft, materials } });
  act(eng, 'submit');
  const keep = { materials, keepDisposition: '按原用途继续使用', lines: [] };
  assert.throws(() => act(pmc, 'assess', keep), /重新核对/);
  const result = act(pmc, 'assess', { ...keep, materialsConfirmed: true });
  assert.equal(result.rounds[0].lines[0].scrap, '1');
  assert.equal(result.rounds[1].affectedMaterials[0].code, 'M02');
  assert.equal(result.rounds[1].scrapRequest, undefined);
});

test('closure distinguishes initial PMC findings from on-site consumption', () => {
  const { act, db } = fixture();
  act(pmc, 'assess', { noImpact: true, note: '未发现库存' });
  act(qa, 'approve');
  act(prod, 'approve', { siteCheck: { kind: 'consume' } });
  const { content } = db.prepare("SELECT content FROM engineering_change_messages WHERE event='closure'").get();
  assert.match(content, /PMC 评估：初评未发现受影响库存/);
  assert.match(content, /生产：现有物料继续使用，自然消耗完毕后切换新规格/);
  assert.doesNotMatch(content, /处置结果：未发现库存/);
});
