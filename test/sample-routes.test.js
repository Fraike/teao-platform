import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';

const require = createRequire(new URL('../server/package.json', import.meta.url));
const express = require('express');
const jwt = require('jsonwebtoken');
process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'teao-sample-http-'));
process.env.JWT_SECRET = 'sample-http-fixture-secret-for-local-tests';
const named = { engineer: '符立超', secondIntake: '张佑铖', reviewer: '邓世艺', otherEngineer: '王文涛', disabledEngineer: '停用工程账号' };
const users = ['sales', 'engineer', 'secondIntake', 'reviewer', 'otherEngineer', 'disabledEngineer', 'other', 'admin'].map(id => ({
  id, wecomUserid: id === 'engineer' ? 'test-engineer' : '', name: named[id] ?? id, username: id, role: id === 'admin' ? 'admin' : 'user',
  status: id === 'disabledEngineer' ? 'disabled' : 'active', passwordVersion: 0,
  permissions: id === 'sales' ? ['samples_access', 'samples_sales'] :
    Object.hasOwn(named, id) ? ['samples_access', 'samples_engineering'] : [],
}));
writeFileSync(path.join(process.env.DATA_DIR, 'users.json'), JSON.stringify({ users }));
const { registerSampleRoutes } = await import('../server/routes/samples.ts');
const { createSampleStore } = await import('../server/services/samples.ts');
const { registerNotificationRoutes } = await import('../server/routes/notifications.js');
const { getUserById, listUsers, setUserPermission } = await import('../server/services/users.js');
const { closeDB } = await import('../server/services/standard-store.js');

test('sample routes honor live permissions and project private fields through the real notification entry point', async t => {
  const db = new Database(':memory:');
  let wakes = 0;
  const app = express();
  app.use(express.json());
  registerSampleRoutes(app, createSampleStore(db, getUserById, undefined, undefined, listUsers), () => ({
    wake: () => { wakes++; }, drain: async () => {},
  }));
  registerNotificationRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
    closeDB();
  });
  const tokens = new Map(users.map(({ id, username, role, permissions, passwordVersion }) =>
    [id, jwt.sign({ id, username, role, permissions, passwordVersion }, process.env.JWT_SECRET)]));
  async function call(user, route, method = 'GET', body) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + route, {
      method, headers: { authorization: 'Bearer ' + tokens.get(user), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json(), cache: response.headers.get('cache-control') };
  }

  const base = '/api/samples';
  const contact = { name: '符立超', department: '工程部', phone: '13800138000' };
  const person = { ...contact, status: 'active', address: 'private' };
  const contacts = async employees => {
    writeFileSync(path.join(process.env.DATA_DIR, 'employees.json'), JSON.stringify({ employees }));
    return (await call('sales', base + '/guide-contact')).data.data;
  };
  assert.equal((await call('other', base + '/guide-contact')).status, 403);
  assert.deepEqual(await contacts([person, { ...person, department: '业务部' }]), contact);
  assert.deepEqual(await contacts([{ ...person, phone: '' }]), { name: contact.name, department: contact.department });
  assert.equal(await contacts([person, person]), null);
  assert.equal(await contacts([{ ...person, status: 'resigned' }]), null);
  for (const view of ['sales', 'engineering']) assert.equal((await call('admin', base + '?view=' + view)).status, 200);
  assert.equal((await call('admin', base + '?pageSize=101')).status, 400);
  const config = { intakeId: 'engineer', reviewerId: 'reviewer', backupIds: [] };
  assert.equal((await call('other', base)).status, 403);
  const registration = base + '/engineering-registration';
  const record = { shippedOn: '2026-12-01', items: [
    { model: 'RD-T015', requestedTorque: '650 gf·cm', quantity: 10 },
    { model: 'RD-T015', requestedTorque: '750 gf·cm', spec: '反向', quantity: 20 },
  ], note: '工程记录' };
  assert.equal((await call('sales', registration, 'POST', record)).status, 403);
  assert.equal((await call('engineer', registration, 'POST', { ...record, shippedOn: undefined })).status, 400);
  const registered = await call('engineer', registration, 'POST', record);
  assert.equal(registered.status, 200);
  const stored = registered.data.data;
  assert.equal(stored.status, 'completed');
  assert.equal(stored.engineeringRegistration, true);
  assert.deepEqual(stored.recipient, {});
  assert.deepEqual(stored.actions, ['editRegistration']);
  assert.equal(stored.history[0].actorId, 'engineer');
  assert.equal(stored.history[0].actorName, named.engineer);
  assert.equal(stored.history[0].note, '工程记录');
  assert.equal(stored.history[0].signature, undefined);
  for (const view of ['sales', 'engineering']) {
    const row = (await call('admin', base + '?view=' + view)).data.data.rows[0];
    assert.equal(row.engineeringRegistration, true);
    assert.deepEqual(row.itemSummaries, record.items);
  }
  const update = base + '/' + stored.id + '/actions';
  const fields = { action: 'editRegistration', version: 1, customer: '长春测试公司', salesId: 'sales',
    recipient: { name: '测试员', address: '西湖大路', phone: '138-0013-8000' },
    trackingNo: 'SF1234567890123', shippedOn: '2026-12-02', note: '更新备注',
    items: [{ model: 'RD-T018', quantity: 3, requestedTorque: '随机扭矩', actualTorque: '650 gf·cm' }] };
  const edit = (actor, changes = {}) => call(actor, update, 'POST', { ...fields, ...changes });
  assert.equal((await edit('other')).status, 403);
  assert.equal((await edit('sales')).status, 403);
  assert.equal((await edit('engineer', { items: [{ ...fields.items[0], actualTorque: '' }] })).status, 400);
  const updated = (await edit('otherEngineer')).data.data;
  assert.equal(updated.number, stored.number);
  assert.equal(updated.status, 'completed');
  assert.equal(updated.registrationNote, fields.note);
  assert.equal(updated.registrationTrackingNo, fields.trackingNo);
  assert.equal(updated.items[0].actualTorque, '650 gf·cm');
  assert.equal(updated.history.at(-1).changes.before.items.length, 2);
  assert.equal(updated.history.at(-1).changes.after.items.length, 1);
  assert.equal((await edit('admin')).status, 409);
  const search = async (actor, customer, origin = 'registration') => {
    const params = new URLSearchParams({ customer, origin, model: '018', view: actor === 'sales' ? 'sales' : 'engineering' });
    return (await call(actor, base + '?' + params)).data.data.total;
  };
  for (const q of ['长春 测试员', '西湖 8000', '13800138000', '138 0013 8000', stored.number, 'sf123456']) {
    assert.equal(await search('engineer', q), 1, q);
  }
  assert.equal(await search('engineer', '长春 不匹配'), 0);
  assert.equal(await search('admin', '长春', 'request'), 0);
  assert.equal(await search('otherEngineer', fields.trackingNo), 1);
  assert.equal(await search('sales', fields.trackingNo), 1);
  assert.equal((await call('engineer', base + '/' + stored.id)).data.data.registrationTrackingNo, fields.trackingNo);
  assert.equal((await edit('sales', { version: 2, trackingNo: '', note: '' })).status, 200);
  assert.equal(await search('sales', fields.trackingNo), 0);
  const last = (await edit('admin', { version: 3, items: record.items })).data.data;
  assert.equal(last.items.length, 2);
  assert.equal(last.version, 4);
  const manual = await edit('admin', { version: 4, carrier: '其他', customCarrier: '同城快运', trackingNo: 'D-0007' });
  assert.equal(manual.data.data.carrier, '同城快运');
  assert.equal(manual.data.data.registrationTrackingNo, 'D-0007');
  assert.equal(await search('engineer', 'D-0007'), 1);
  assert.equal((await call('admin', registration, 'POST', record)).status, 200);
  assert.equal(wakes, 0);
  assert.equal((await call('engineer', '/api/notifications')).data.data.some(item => item.type === 'sample'), false);
  const draft = await call('sales', base + '/draft', 'PUT', { request: { recipient: {}, items: [{ model: '' }] } });
  assert.equal(draft.status, 200);
  assert.equal(draft.cache, 'private, no-store');
  assert.equal((await call('sales', base + '/draft')).data.data.id, draft.data.data.id);
  assert.equal((await call('admin', base + '/draft')).data.data, null);
  assert.equal((await call('sales', base + '/settings', 'PUT', config)).status, 403);
  const settings = (await call('admin', base + '/settings')).data.data;
  assert.deepEqual(new Set(settings.intakeCandidates.map(row => row.name)), new Set(['符立超', '张佑铖', '邓世艺', '王文涛']));
  assert.equal(settings.primaryReviewer.name, '邓世艺');
  assert.equal(settings.config, null);
  for (const intakeId of ['sales', 'disabledEngineer', 'admin']) {
    assert.equal((await call('admin', base + '/settings', 'PUT', { ...config, intakeId })).status, 400);
  }
  const wang = await call('admin', base + '/settings', 'PUT', { ...config, intakeId: 'otherEngineer' });
  assert.equal(wang.status, 200);
  assert.equal((await call('admin', base + '/settings')).data.data.config.intakeId, 'otherEngineer');
  for (const reviewerId of ['sales', 'disabledEngineer']) {
    assert.equal((await call('admin', base + '/settings', 'PUT', { ...config, reviewerId })).status, 400);
  }
  assert.equal((await call('admin', base + '/settings', 'PUT', { ...config, reviewerId: 'otherEngineer' })).status, 200);
  assert.equal((await call('admin', base + '/settings')).data.data.primaryReviewer.id, 'otherEngineer');
  assert.equal((await call('admin', base + '/options')).data.data.engineers.some(person => person.id === 'otherEngineer'), true);
  const alternate = await call('admin', base + '/settings', 'PUT', { intakeId: 'secondIntake', backupIds: ['reviewer'] });
  assert.equal(alternate.status, 200);
  assert.equal(alternate.data.data.reviewerId, 'otherEngineer');
  assert.deepEqual(alternate.data.data.backupIds, ['reviewer']);
  assert.equal((await call('admin', base + '/settings', 'PUT', config)).status, 200);
  assert.equal((await call('engineer', base + '?view=sales')).status, 403);
  const body = { customer: '测试客户', sampleOn: '2026-12-31', items: [{ model: 'RD-T015', requestedTorque: '700 gf·cm' }],
    recipient: { name: '测试收件人', phone: '13800138000', address: '测试收件地址', email: 'private@example.test' } };
  assert.equal((await call('sales', base, 'POST', { ...body, customer: '' })).status, 400);
  assert.equal((await call('sales', base, 'POST', { ...body, recipient: { ...body.recipient, phone: 'ABC' } })).status, 400);
  assert.equal((await call('sales', base, 'POST', { ...body, recipient: { ...body.recipient, email: 'invalid' } })).status, 400);
  const requested = await call('sales', base, 'POST', { ...body, draftId: draft.data.data.id });
  assert.equal(requested.status, 200);
  assert.equal((await call('sales', base + '/draft')).data.data, null);
  const id = requested.data.data.id;
  assert.equal(requested.data.data.salesId, 'sales');
  assert.equal(requested.data.data.dueOn, '2027-01-01');
  assert.equal(requested.cache, 'private, no-store');
  const engineeringDetail = (await call('engineer', base + '/' + id)).data.data;
  assert.equal(engineeringDetail.recipient.address, '测试收件地址');
  assert.equal(engineeringDetail.recipient.email, undefined);
  const notice = (await call('engineer', '/api/notifications')).data.data.find(item => item.type === 'sample');
  assert.equal(notice.link, '/samples?sampleId=' + id);
  assert.doesNotMatch(JSON.stringify(notice), /测试收件|private@example/);
  assert.equal((await call('engineer', base + '/' + id + '/actions', 'POST', { action: 'ship', version: 1 })).status, 403);
  const { recordWecomFailure } = await import('../server/services/wecom-delivery-alerts.ts');
  const messageId = db.prepare("SELECT id FROM sample_messages WHERE sampleId=? AND kind='new'").get(id).id;
  const report = () => {
    db.prepare("UPDATE sample_messages SET status='failed' WHERE id=?").run(messageId);
    recordWecomFailure({ key: 'sample:' + messageId, module: '样品寄送', actorId: 'sales',
      recipientId: 'engineer', subject: requested.data.data.number, link: notice.link, status: 'failed' });
  };
  report();
  const delivery = (actor, alertId, action = 'details') => call(actor, '/api/notifications/wecom/' + action, 'POST', { id: alertId });
  const original = 'wecom_delivery:sample:' + messageId;
  const failure = (await delivery('sales', original)).data.data;
  assert.equal(failure.recipient, '符立超');
  assert.equal(failure.stage, '样品制作待办');
  assert.equal(failure.customer, body.customer);
  assert.equal(failure.canRetry, true);
  assert.equal((await delivery('otherEngineer', original)).status, 404);
  const retries = await Promise.all(['sales', 'admin'].map(actor => delivery(actor, original, 'retry')));
  assert.deepEqual(retries.map(item => item.status).sort(), [200, 409]);
  assert.equal(db.prepare('SELECT status FROM sample_messages WHERE id=?').get(messageId).status, 'queued');
  report();
  const repeated = (await call('admin', '/api/notifications')).data.data.find(item => item.id.startsWith('wecom_delivery:retry:'));
  assert.equal((await delivery('admin', repeated.id)).data.data.recipient, '符立超');
  const actions = base + '/' + id + '/actions';
  const finished = await call('engineer', actions, 'POST', { action: 'finishProduction', version: 1, confirm: true, items: [{ categoryKey: 'gear_damper', quantity: 1 }] });
  assert.equal(finished.status, 200);
  assert.match((await delivery('admin', repeated.id)).data.data.note, /原待办已处理/);
  assert.equal((await delivery('admin', repeated.id, 'retry')).status, 409);
  assert.equal(finished.data.data.history.at(-1).actorName, named.engineer);
  assert.equal(finished.data.data.owner, named.reviewer);
  const waiting = (await call('engineer', base + '?view=engineering')).data.data.rows.find(row => row.id === id);
  assert.equal(waiting.owner, named.reviewer);
  const readSample = () => JSON.parse(db.prepare('SELECT body FROM samples WHERE id=?').get(id).body);
  const legacy = readSample();
  assert.equal(legacy.history.at(-1).actorName, named.engineer);
  legacy.history.at(-1).actorName = 'engineer';
  db.prepare('UPDATE samples SET body=? WHERE id=?').run(JSON.stringify(legacy), id);
  const displayed = (await call('sales', base + '/' + id)).data.data.history.at(-1);
  assert.equal(displayed.actorName, named.engineer);
  assert.equal(displayed.signature, 'production');
  assert.equal(displayed.at, legacy.history.at(-1).at);
  assert.equal(readSample().history.at(-1).actorName, 'engineer');
  const { version: reviewVersion, reviewCandidates } = finished.data.data;
  assert.ok(reviewCandidates.some(person => person.id === 'otherEngineer'));
  assert.ok(reviewCandidates.some(person => person.id === 'admin'));
  assert.ok(reviewCandidates.every(person => !['engineer', 'disabledEngineer', 'sales', 'reviewer'].includes(person.id)));
  const reassignment = { action: 'reassignReview', version: reviewVersion, userId: 'otherEngineer', note: '审核交接' };
  assert.equal((await call('sales', actions, 'POST', reassignment)).status, 403);
  assert.equal((await call('engineer', actions, 'POST', { ...reassignment, userId: 'engineer' })).status, 400);
  assert.equal((await call('admin', actions, 'POST', { ...reassignment, userId: 'disabledEngineer' })).status, 400);
  assert.equal((await call('engineer', actions, 'POST', { ...reassignment, note: '' })).status, 400);
  const reassigned = await call('engineer', actions, 'POST', reassignment);
  assert.equal(reassigned.status, 200);
  assert.equal(reassigned.data.data.reviewerId, 'otherEngineer');
  assert.equal(reassigned.data.data.history.at(-1).actorId, 'engineer');
  assert.equal(reassigned.data.data.history.at(-1).note, '审核交接');
  assert.equal((await call('admin', base + '/settings')).data.data.config.reviewerId, 'reviewer');
  for (const actor of ['reviewer', 'otherEngineer']) {
    const pending = (await call(actor, '/api/notifications')).data.data;
    assert.equal(pending.some(item => item.type === 'sample' && item.link === '/samples?sampleId=' + id), actor === 'otherEngineer');
  }
  const approval = { action: 'approve', version: reassigned.data.data.version, confirm: true };
  assert.equal((await call('reviewer', actions, 'POST', approval)).status, 403);
  const toAdmin = await call('otherEngineer', actions, 'POST', { ...reassignment, version: approval.version, userId: 'admin' });
  assert.equal(toAdmin.status, 200);
  assert.equal(toAdmin.data.data.reviewerId, 'admin');
  const adminApproval = { ...approval, version: toAdmin.data.data.version };
  assert.equal((await call('otherEngineer', actions, 'POST', adminApproval)).status, 403);
  const approved = await call('admin', actions, 'POST', adminApproval);
  assert.equal(approved.status, 200);
  for (const [actor, view] of [['engineer', 'engineering'], ['admin', 'sales'], ['sales', 'sales']]) {
    const listing = await call(actor, base + '?view=' + view + '&origin=current&status=sending');
    assert.equal(listing.status, 200);
    const row = listing.data.data.rows.find(item => item.id === id);
    assert.ok(row?.actions.includes('ship'));
    assert.equal(row.body, undefined);
    assert.equal(row.business, undefined);
  }
  const shipment = { action: 'ship', version: approved.data.data.version, trackingNo: 'SF1234567890123', shippedOn: '2026-12-08' };
  assert.equal((await call('engineer', actions, 'POST', { ...shipment, trackingNo: ' ' })).status, 400);
  assert.equal((await call('engineer', actions, 'POST', shipment)).data.data.status, 'shipped');
  assert.equal((await call('sales', actions, 'POST', shipment)).status, 409);
  const shipped = (await call('engineer', base + '?view=engineering&origin=current&status=sent')).data.data.rows.find(row => row.id === id);
  assert.equal(shipped.shippedOn, shipment.shippedOn);
  assert.equal(shipped.trackingNo, shipment.trackingNo);
  assert.ok(!shipped.actions.includes('ship'));
  const history = new Database(path.join(process.env.DATA_DIR, 'sample-history.db'));
  const add = history.prepare('INSERT INTO historical_samples VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, 1, 0, ?, ?)');
  for (let i = 0; i < 102; i++) {
    const key = 'history-' + i;
    add.run(key, JSON.stringify({ id: key, sources: [] }), '旧客户', 'X', 'admin', '2026-12-01');
  }
  history.close();
  const list = async query => (await call('admin', base + '?view=engineering&' + query)).data.data;
  const first = await list('');
  assert.equal(first.rows.length, 50);
  const live = await list('origin=current');
  const expected = [...live.rows.map(row => row.id), ...Array.from({length:102}, (_, i) => 'history-' + i).sort()];
  for (const size of [20, 50, 100]) {
    const received = [];
    for (let page = 1; page <= Math.ceil(first.total / size); page++) {
      const result = await list('pageSize=' + size + '&page=' + page);
      assert.equal(result.rows.length, Math.min(size, first.total - received.length));
      received.push(...result.rows.map(row => row.id));
    }
    assert.deepEqual(received, expected);
  }
  assert.equal((await setUserPermission('engineer', 'samples_engineering', false)).ok, true);
  assert.equal((await call('engineer', base + '?view=engineering')).status, 403);
  assert.equal((await call('engineer', base + '/' + id)).status, 404);
  assert.equal((await call('engineer', '/api/notifications')).data.data.some(item => item.type === 'sample'), false);
});
