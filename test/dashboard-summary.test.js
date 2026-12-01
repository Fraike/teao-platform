import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const require = createRequire(new URL('../server/package.json', import.meta.url));
const Database = require('better-sqlite3');
const directory = mkdtempSync(join(tmpdir(), 'teao-dashboard-'));
process.env.DATA_DIR = directory;
process.env.JWT_SECRET = 'dashboard-local-test-secret-fixture';
process.env.PRODUCTION_DB_PATH = join(directory, 'production.db');
process.env.QUOTATION_DB_PATH = join(directory, 'quotation.db');
const production = await import('../server/services/production-store.js');
const quote = await import('../server/services/quotation-store.js');
const standards = await import('../server/services/standard-store.js');
const { getDashboardSummary } = await import('../server/services/dashboard-summary.ts');

after(() => {
  production.closeDB();
  quote.closeQuotationDB();
  standards.closeDB();
  rmSync(directory, { recursive: true, force: true });
});

production.initDB();
quote.initQuotationDB();
standards.initDB();
writeFileSync(join(directory, 'employees.json'), JSON.stringify([
  { status: 'active', entryDate: '2026-11-01', name: 'private name' },
  { status: 'resigned', entryDate: '2026-10-20', resignDate: '2026-11-01' },
  { status: 'active', entryDate: '2026-11-02' },
]));
const fixture = new Database(process.env.QUOTATION_DB_PATH);
const insert = fixture.prepare(`INSERT INTO quotations
  (id, market, quote_no, quote_date, customer_name, quotation_json, created_at, updated_at, created_by, updated_by)
  VALUES (?, ?, ?, '2026-10-12', 'private customer', '{}', ?, '2026-11-01T09:00:00Z', ?, 'editor')`);
insert.run('1', 'domestic', '1', '2026-10-31T16:00:00Z', 'alice');
insert.run('2', 'international', '2', '2026-11-01T00:00:00Z', 'bob');
insert.run('3', 'domestic', '3', '2026-10-31T15:59:59Z', 'alice');
insert.run('4', 'international', '4', '2026-11-01T16:00:00Z', 'alice');
fixture.close();

const sd = standards.getDB();
const addStandard = sd.prepare("INSERT INTO product_standards VALUES (?, ?, 'gear_damper', '', '')");
const addVersion = sd.prepare(`INSERT INTO product_standard_versions
  (id, standard_id, version_no, serial_no, category_key, status, model, created_by, created_at, published_at, customer)
  VALUES (?, ?, ?, ?, 'gear_damper', ?, ?, 'engineer', '', ?, ?)`);
addStandard.run('old', 'S01');
addVersion.run('old-1', 'old', 1, 'S01', 'archived', 'old model', '2026-10-31T15:59:59Z', '');
addVersion.run('old-2', 'old', 2, 'S01', 'published', 'revision', '2026-11-01T09:00:00Z', '后续版本公司');
addStandard.run('new', 'S02');
addVersion.run('new-1', 'new', 1, 'S02', 'published', 'new model', '2026-10-31T16:00:00Z', '客户甲公司');
addVersion.run('new-2', 'new', 2, 'S02', 'draft', 'private draft', null, 'private draft company');
addStandard.run('pending', 'S03');
addVersion.run('pending-1', 'pending', 1, 'S03', 'pending_review', 'private pending', null, 'private pending company');

production.createEntry({ date: '2026-10-31', line: '1#', customer: 'private customer', productName: 'P', planQty: 40, dailyQty: 30, defects: 2 }, 'tester');
production.createEntry({ date: '2026-11-02', line: '1#', customer: 'C', productName: 'P', planQty: 90, dailyQty: 80 }, 'tester');
production.createInjectionEntry({ date: '2026-11-01', machine: '1#', shift: '白班', productName: 'P', dailyQty: 0 }, 'tester');

const now = new Date('2026-10-31T18:00:00Z');
const admin = { id: 'admin', role: 'admin', username: 'admin', permissions: [] };

test('uses Beijing dates, independent latest report days and first standard publication', () => {
  const result = getDashboardSummary(admin, now);
  assert.deepEqual(result.period, { from: '2026-11-01', to: '2026-11-01' });
  assert.deepEqual(result.cards.hr, { active: 2, joined: 1, resigned: 1 });
  assert.deepEqual(result.cards.assembly, { date: '2026-10-31', plan: 40, actual: 30, defects: 2, rate: 0.75 });
  assert.deepEqual(result.cards.injection, { date: '2026-11-01', actual: 0, defects: 0, rate: null });
  assert.deepEqual(result.cards.quotations, { total: 2, domestic: 1, international: 1 });
  assert.equal(result.cards.standards.firstPublished, 1);
  assert.equal(result.cards.standards.active, 2);
  assert.deepEqual(result.cards.standards.recent.map(s => [s.id, s.firstPublishedOn, s.customer]), [
    ['new', '2026-11-01', '客户甲公司'], ['old', '2026-10-31', ''],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('scopes quotation counts and returns only permitted cards', () => {
  const result = getDashboardSummary({ role: 'user', username: 'alice', permissions: ['business'] }, now);
  assert.deepEqual(Object.keys(result.cards).sort(), ['quotations', 'standards']);
  assert.deepEqual(result.cards.quotations, { total: 1, domestic: 1, international: 0 });
  const minimal = getDashboardSummary({ role: 'user', username: 'any', permissions: [] }, now);
  assert.deepEqual(Object.keys(minimal.cards), ['standards']);
});

test('engineering summary reuses personal task count and visible-item ordering', async () => {
  const { engineeringChanges } = await import('../server/routes/engineering-changes.ts');
  engineeringChanges();
  const add = sd.prepare('INSERT INTO engineering_changes (id, body, updatedAt) VALUES (?, ?, ?)');
  const participant = sd.prepare('INSERT INTO engineering_change_people VALUES (?, ?)');
  for (const [id, day] of [['first', '01'], ['second', '02'], ['third', '03'], ['private', '04']]) {
    add.run(id, JSON.stringify({ id, number: id.toUpperCase(), title: id, status: 'review' }), `2026-11-${day}T00:00:00Z`);
    if (id !== 'private') participant.run(id, 'engineer');
  }
  add.run('empty-draft', JSON.stringify({ id: 'empty-draft', status: 'draft', draft: {} }), '2026-11-05T00:00:00Z');
  participant.run('empty-draft', 'engineer');
  const task = sd.prepare('INSERT INTO engineering_change_tasks VALUES (?, ?, ?, ?, ?, ?)');
  task.run('second', 'review', 'engineer', '1', '会签', '2026-11-02');
  task.run('private', 'review', 'someone-else', '1', '会签', '2026-11-04');
  const viewer = { id: 'engineer', role: 'user', username: 'engineer', permissions: ['engineering_change'] };
  const card = getDashboardSummary(viewer, now).cards.engineeringChanges;
  assert.equal(card.pending, 1);
  assert.deepEqual(card.recent.map(item => item.id), ['third', 'second', 'first']);
  assert.deepEqual(card.recent[0], { id: 'third', number: 'THIRD', title: 'third', status: 'review' });
  assert.deepEqual(getDashboardSummary(admin, now).cards.engineeringChanges.recent.map(item => item.id), ['private', 'third', 'second']);
  assert.equal(getDashboardSummary({ ...viewer, permissions: [] }, now).cards.engineeringChanges, undefined);
});

test('distinguishes no reports from a failed card and returns other cards', () => {
  production.getDB().exec('DROP TABLE injection_records');
  const result = getDashboardSummary(admin, new Date('2026-10-01T00:00:00Z'));
  assert.equal(result.cards.injection, 'unavailable');
  assert.equal(result.cards.assembly, null);
  assert.equal(result.cards.standards.active, 2);
});

test('HTTP summary requires a session and sends only current permitted cards without caching', async () => {
  const express = require('express');
  const jwt = require('jsonwebtoken');
  const { registerDashboardRoutes } = await import('../server/routes/dashboard.ts');
  const user = { id: 'sales', username: 'alice', role: 'user', status: 'active', permissions: ['business'] };
  writeFileSync(join(directory, 'users.json'), JSON.stringify({ users: [user] }));
  const token = jwt.sign({ id: user.id, role: 'admin' }, process.env.JWT_SECRET);
  const app = express();
  registerDashboardRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/api/dashboard/summary';
    assert.equal((await fetch(url)).status, 401);
    const authorized = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(authorized.status, 200);
    assert.equal(authorized.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys((await authorized.json()).cards).sort(), ['quotations', 'standards']);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
