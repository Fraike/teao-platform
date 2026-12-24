import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../server/package.json', import.meta.url));
const express = require('express'), jwt = require('jsonwebtoken');
process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'notification-routes-'));
process.env.JWT_SECRET = 'notification-test-secret-at-least-32-characters';
let users = [
  { id: 'reviewer', name: '乙', username: 'reviewer', role: 'user', status: 'active', permissions: ['engineering_review', 'samples_access'], passwordVersion: 0 },
  { id: 'reader', name: '丙', username: 'reader', role: 'user', status: 'active', permissions: [], passwordVersion: 0 },
];
const saveUsers = () => writeFileSync(path.join(process.env.DATA_DIR, 'users.json'), JSON.stringify({ users }));
saveUsers();
const store = await import('../server/services/standard-store.js');
const { registerNotificationRoutes } = await import('../server/routes/notifications.js');
const { productionQueryMetrics } = await import('../server/middleware/request-metrics.js');

test('real notification route caps items, excludes self/drafts, applies live permission and measures UTF-8 body', async () => {
  const editor = { id: 'editor', name: '甲' };
  const add = (serialNo, submitter, pending = true) => {
    const standard = store.createStandard({ serialNo, customer: '中文客户', model: '型号', categoryKey: 'gear_damper', fields: {} }, submitter);
    if (pending) store.submitStandard(standard.id, submitter, { versionId: standard.versions[0].id, revision: standard.versions[0].revision });
  };
  for (let i = 0; i < 25; i++) add(`SP-${i}`, editor);
  add('SELF', users[0]); add('DRAFT', editor, false);
  const app = express(); app.use(express.json()); app.use(productionQueryMetrics); registerNotificationRoutes(app);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const original = console.info, logs = [];
  console.info = line => logs.push(JSON.parse(line));
  const token = jwt.sign(users[0], process.env.JWT_SECRET);
  const call = async (authorization, query = '') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/notifications${query}`, { headers: authorization ? { authorization: `Bearer ${authorization}` } : {} });
    const text = await response.text(); return { status: response.status, text, body: JSON.parse(text) };
  };
  try {
    let response = await call(token);
    assert.equal(response.status, 200); assert.equal(response.body.total, 25); assert.equal(response.body.data.length, 20);
    assert(!response.text.includes('SELF')); assert(!response.text.includes('DRAFT'));
    assert.equal(logs.at(-1).responseRows, 20);
    assert.equal(logs.at(-1).responseBytes, Buffer.byteLength(response.text));
    response = await call(token, '?groups=true');
    assert.equal(response.body.data.length, 1);
    assert.equal(response.body.data[0].groupSize, 25);
    const query = '?type=standard_review&title=' + encodeURIComponent('产品标准待审核') + '&offset=';
    const pages = await Promise.all([0, 10, 20].map(n => call(token, query + n)));
    assert.deepEqual(pages.map(page => page.body.data.length), [10, 10, 5]);
    assert.equal(new Set(pages.flatMap(page => page.body.data.map(row => row.id))).size, 25);
    assert.equal((await call(token, query + '-1')).status, 400);
    assert(!response.text.includes('SELF') && !response.text.includes('DRAFT'));
    const { recordWecomFailure } = await import('../server/services/wecom-delivery-alerts.ts');
    const acknowledge = body => fetch(`http://127.0.0.1:${server.address().port}/api/notifications/wecom/acknowledge`, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    for (let i = 0; i < 3; i++) recordWecomFailure({
      key: 'test-' + i, module: '样品', subject: '测试', status: 'failed', actorId: users[0].id, link: '/samples?sampleId=1',
    });
    assert.equal((await call(token)).body.total, 28);
    assert.equal((await acknowledge({ id: pages[0].body.data[0].id })).status, 400);
    assert.equal((await (await acknowledge({ id: 'wecom_delivery:test-0' })).json()).changed, 1);
    const reminders = (await call(token, '?groups=true')).body;
    assert.equal(reminders.total, 27);
    const group = reminders.data.find(row => row.type === 'wecom_delivery');
    assert.equal(group.groupSize, 2);
    const result = await acknowledge({ title: group.title, through: group.alertSequence });
    assert.equal((await result.json()).changed, 2);
    assert.equal((await call(token)).body.total, 25);
    users = users.map(user => ({ ...user, permissions: [] })); saveUsers();
    assert.equal((await call(token, query + 0)).body.data.length, 0);
    response = await call(token);
    assert.deepEqual(response.body, { ok: true, data: [], total: 0 });
    assert.equal(logs.at(-1).responseRows, 0);
    response = await call();
    assert.equal(response.status, 401);
    assert.equal(logs.at(-1).responseBytes, Buffer.byteLength(response.text));
  } finally { console.info = original; await new Promise(resolve => server.close(resolve)); store.closeDB(); }
});
