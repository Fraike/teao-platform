import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import Database from '../server/node_modules/better-sqlite3/lib/index.js';
import { EventEmitter } from 'node:events';

let queries = [];
const db = new Database(':memory:');
mock.module('../server/services/users.js', { namedExports: {
  listPasswordRecoveryRequests() { return []; },
  listPendingRegistrations() { return []; },
} });
mock.module('../server/services/standard-store.js', { namedExports: {
  initDB() {},
  getDB() { return db; },
  listCategories() { return [{ key: 'gear_damper', name: '齿形阻尼器' }, { key: 'rack_damper', name: '齿条阻尼器' }]; },
  listStandards() { throw new Error('full scan forbidden'); },
  listPendingStandardNotifications(user, options) {
    queries.push({ user, options });
    if (user.id === "reader") return {total:0,items:[]};
    if (user.id === 'retirement') return { total: 1, items: [{ id: 'retire', requestId: 'request', kind: 'retirement', serialNo: 'SP-R', customer: '客户', model: 'RD-R', categoryKey: 'rack_damper' }] };
    return { total: 25, items: Array.from({ length: 20 }, (_, i) => ({
      id: String(i), serialNo: `SP-${i}`, customer: '客户', model: '型号',
      categoryKey: 'gear_damper', updatedAt: '2026-10-14',
    })) };
  },
} });
const service = await import('../server/services/notifications.js');

test('notification page preserves total, bounds the indexed query and keeps item shape', () => {
  assert.equal(typeof service.listNotificationsPage, 'function');
  const user = { id: 'reviewer', permissions: ['engineering_review'] };
  const page = service.listNotificationsPage(user);
  assert.equal(page.total, 25);
  assert.equal(page.data.length, 20);
  assert.deepEqual(queries.at(-1), { user, options: { limit: 20 } });
  assert.equal(page.data[0].id, 'standard_review:0');
  assert.equal(page.data[0].link, '/product-standards?category=gear_damper&standardId=0&status=pending_review');
  assert(page.data[0].description.includes('齿形阻尼器'));
  assert.deepEqual(service.listNotifications(user), page.data);
});

test('retirement notifications show category and open the published standard', () => {
  const item = service.listNotificationsPage({ id: 'retirement' }).data[0];
  assert.equal(item.type, 'standard_retirement');
  assert.equal(item.description, '齿条阻尼器 · SP-R · 客户 · RD-R');
  assert.equal(item.link, '/product-standards?category=rack_damper&standardId=retire');
});

test('no user skips queries and ordinary users use scoped pending queries', () => {
  assert.equal(typeof service.listNotificationsPage, 'function');
  queries = [];
  for (const user of [null, { id: 'reader', permissions: [] }]) {
    assert.deepEqual(service.listNotificationsPage(user), { total: 0, data: [] });
  }
  assert.equal(queries.length, 1);
  assert.equal(queries[0].user.id,"reader");
  service.listNotificationsPage({ id: 'admin', role: 'admin' });
  assert.equal(queries.length, 2);
});

test('WeCom failures are deduplicated, scoped, and distinguish configuration from uncertain delivery', async () => {
  const { recordWecomFailure, listWecomFailures } = await import('../server/services/wecom-delivery-alerts.ts');
  const alert = { key: 'sample:attempt', module: '样品寄送', subject: 'SP-1', link: '/samples?sampleId=1',
    status: 'unbound', actorId: 'sender', recipientId: 'recipient' };
  recordWecomFailure(alert, db);
  recordWecomFailure(alert, db);
  recordWecomFailure({ ...alert, key: 'sample:cancelled', status: 'cancelled' }, db);
  recordWecomFailure({ ...alert, key: 'sample:config', status: 'not_configured' }, db);
  recordWecomFailure({ ...alert, key: 'sample:rejected', status: 'failed',
    error: Object.assign(new Error(), { code: 'SEND_REJECTED', wecomCode: 60020 }) }, db);
  recordWecomFailure({ ...alert, key: 'sample:timeout', status: 'unknown' }, db);
  const permissions = ['samples_access'];
  const own = listWecomFailures({ id: 'sender', permissions }, db);
  assert.equal(own.total, 4);
  assert.ok(own.data.every(item => item.toast === 1));
  assert.match(own.data.find(item => item.id.endsWith(':attempt')).description, /未绑定/);
  assert.match(own.data.find(item => item.id.endsWith(':config')).description, /应用未配置/);
  assert.match(own.data.find(item => item.id.endsWith(':rejected')).description, /可信 IP.*60020/);
  assert.match(own.data.find(item => item.id.endsWith(':timeout')).description, /先在企业微信核查/);
  assert.equal(listWecomFailures({ id: 'sender' }, db).total, 0);
  assert.equal(listWecomFailures({ id: 'stranger', permissions }, db).total, 0);
  assert.ok(listWecomFailures({ id: 'recipient', permissions }, db).data.every(item => item.toast === 0));
  assert.equal(listWecomFailures({ id: 'admin', role: 'admin' }, db).total, 4);
});

const { productionQueryMetrics } = await import('../server/middleware/request-metrics.js');
test('standard and notification metrics record supplied bytes and rows, including zero', () => {
  const logs = [];
  const original = console.info;
  console.info = value => logs.push(JSON.parse(value));
  try {
    for (const path of ['/api/standards', '/api/standards/categories', '/api/notifications']) {
      const res = Object.assign(new EventEmitter(), { statusCode: 200, locals: { responseRows: 0, responseBytes: 42 } });
      productionQueryMetrics({ method: 'GET', path }, res, () => {});
      res.emit('finish');
    }
    assert.equal(logs.length, 3);
    for (const log of logs) {
      assert.equal(log.responseRows, 0); assert.equal(log.responseBytes, 42);
      assert.equal(log.event, 'api_query'); assert.equal(log.error, false);
    }
  } finally { console.info = original; }
});

test('acknowledgements respect visibility, group snapshot, other accounts and delivery history', async () => {
  const { recordWecomFailure, listWecomFailures, acknowledgeWecomFailures } = await import('../server/services/wecom-delivery-alerts.ts');
  const isolated = new Database(':memory:');
  const owner = { id: 'one', permissions: ['samples_access'] };
  const admin = { id: 'admin', role: 'admin' };
  const add = (key, status = 'failed') => recordWecomFailure({
    key, module: '样品寄送', subject: key, link: '/samples?sampleId=1', actorId: owner.id, status,
  }, isolated);
  for (let i = 0; i < 25; i++) add(String(i));
  add('uncertain', 'unknown');
  const single = { id: 'wecom_delivery:0' };
  assert.equal(acknowledgeWecomFailures({ ...owner, id: 'other' }, single, isolated), 0);
  assert.equal(acknowledgeWecomFailures({ id: owner.id }, single, isolated), 0);
  assert.equal(acknowledgeWecomFailures(owner, single, isolated), 1);
  assert.equal(acknowledgeWecomFailures(owner, single, isolated), 0);
  const group = listWecomFailures(owner, isolated, 'groups').data.find(row => row.groupSize === 24);
  const target = { title: group.title, through: group.alertSequence };
  add('new');
  assert.equal(acknowledgeWecomFailures(owner, target, isolated), 24);
  assert.equal(acknowledgeWecomFailures(owner, target, isolated), 0);
  assert.deepEqual(listWecomFailures(owner, isolated).data.map(row => row.id).sort(),
    ['wecom_delivery:new', 'wecom_delivery:uncertain']);
  assert.equal(listWecomFailures(admin, isolated).total, 27);
  assert.equal(isolated.prepare('SELECT count(*) AS n FROM wecom_delivery_alerts').get().n, 27);
  isolated.close();
});
