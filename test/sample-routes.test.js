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
const named = { engineer: '符立超', secondIntake: '张佑铖', reviewer: '邓世艺' };
const users = ['sales', 'engineer', 'secondIntake', 'reviewer', 'otherEngineer', 'other', 'admin'].map(id => ({
  id, name: named[id] ?? id, username: id, role: id === 'admin' ? 'admin' : 'user', status: 'active', passwordVersion: 0,
  permissions: id === 'sales' ? ['samples_access', 'samples_sales'] :
    Object.hasOwn(named, id) || id === 'otherEngineer' ? ['samples_access', 'samples_engineering'] : [],
}));
writeFileSync(path.join(process.env.DATA_DIR, 'users.json'), JSON.stringify({ users }));
const { registerSampleRoutes } = await import('../server/routes/samples.ts');
const { createSampleStore } = await import('../server/services/samples.ts');
const { registerNotificationRoutes } = await import('../server/routes/notifications.js');
const { getUserById, setUserPermission } = await import('../server/services/users.js');
const { closeDB } = await import('../server/services/standard-store.js');

test('sample routes honor live permissions and project private fields through the real notification entry point', async t => {
  const db = new Database(':memory:');
  let wakes = 0;
  const app = express();
  app.use(express.json());
  registerSampleRoutes(app, createSampleStore(db, getUserById), () => ({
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
  for (const view of ['sales', 'engineering']) assert.equal((await call('admin', base + '?view=' + view)).status, 200);
  const config = { intakeId: 'engineer', reviewerId: 'reviewer', backupIds: [] };
  assert.equal((await call('other', base)).status, 403);
  const registration = base + '/engineering-registration';
  const record = { shippedOn: '2026-12-01', items: [{ model: 'RD-T015' }], note: '工程记录' };
  assert.equal((await call('sales', registration, 'POST', record)).status, 403);
  assert.equal((await call('engineer', registration, 'POST', { ...record, shippedOn: undefined })).status, 400);
  const registered = await call('engineer', registration, 'POST', record);
  assert.equal(registered.status, 200);
  const stored = registered.data.data;
  assert.equal(stored.status, 'completed');
  assert.equal(stored.engineeringRegistration, true);
  assert.deepEqual(stored.recipient, {});
  assert.deepEqual(stored.actions, []);
  assert.equal(stored.history[0].actorId, 'engineer');
  assert.equal(stored.history[0].note, '工程记录');
  assert.equal(stored.history[0].signature, undefined);
  assert.equal((await call('admin', base + '?view=engineering')).data.data.rows[0].engineeringRegistration, true);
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
  assert.deepEqual(settings.intakeCandidates.map(row => row.name), ['符立超', '张佑铖']);
  assert.equal(settings.primaryReviewer.name, '邓世艺');
  assert.equal(settings.config, null);
  assert.equal((await call('admin', base + '/settings', 'PUT', { ...config, intakeId: 'otherEngineer' })).status, 400);
  assert.equal((await call('admin', base + '/settings', 'PUT', { ...config, reviewerId: 'otherEngineer' })).status, 400);
  const alternate = await call('admin', base + '/settings', 'PUT', { intakeId: 'secondIntake', backupIds: ['otherEngineer'] });
  assert.equal(alternate.status, 200);
  assert.equal(alternate.data.data.reviewerId, 'reviewer');
  assert.deepEqual(alternate.data.data.backupIds, ['otherEngineer']);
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
  assert.equal((await setUserPermission('engineer', 'samples_engineering', false)).ok, true);
  assert.equal((await call('engineer', base + '?view=engineering')).status, 403);
  assert.equal((await call('engineer', base + '/' + id)).status, 404);
  assert.equal((await call('engineer', '/api/notifications')).data.data.some(item => item.type === 'sample'), false);
});
