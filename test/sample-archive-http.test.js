import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as XLSX from 'xlsx';

const require = createRequire(new URL('../server/package.json', import.meta.url));
const express = require('express');
const jwt = require('jsonwebtoken');
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'sample-archive-http-'));
process.env.JWT_SECRET = 'sample-archive-http-fixture-secret-for-local-tests';
const people = {
  admin: { role: 'admin', permissions: [] },
  engineer: { role: 'user', permissions: ['samples_access', 'samples_engineering'] },
  sales: { role: 'user', permissions: ['samples_access', 'samples_sales'] },
};
const users = Object.entries(people).map(([id, access]) => ({
  id, username: id, name: id, status: 'active', passwordVersion: 0, ...access,
}));
writeFileSync(join(process.env.DATA_DIR, 'users.json'), JSON.stringify({ users }));
const { registerSampleArchiveRoutes } = await import('../server/routes/sample-archives.ts');
const { createSampleArchiveStore } = await import('../server/services/sample-archives.ts');

test('archive HTTP upload requires admin and downloads enforce current archive department', async t => {
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  const store = createSampleArchiveStore(process.env.DATA_DIR);
  registerSampleArchiveRoutes(app, store);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port + '/api/samples/archives';
  const tokens = Object.fromEntries(users.map(user => [user.id, jwt.sign(user, process.env.JWT_SECRET)]));
  const readAs = (user, url = base) => fetch(url, { headers: { Authorization: 'Bearer ' + tokens[user] } });
  const book = XLSX.utils.book_new();
  for (const sheet of ['国内客户', '国外客户']) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['名称', '产品型号'], ['档案客户', 'T013B']]), sheet);
  }
  const source = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
  const upload = (user, department = 'sales', fileName = '归档原件.xlsx', bytes = source) => fetch(base + '?' + new URLSearchParams({ department, fileName }), {
    method: 'POST', headers: { Authorization: 'Bearer ' + tokens[user], 'Content-Type': 'application/octet-stream' }, body: bytes,
  });

  assert.equal((await fetch(base)).status, 401);
  assert.equal((await upload('engineer')).status, 403);
  const response = await upload('admin');
  assert.equal(response.status, 201);
  const { data } = await response.json();
  assert.deepEqual((await (await readAs('engineer')).json()).data, []);
  assert.equal((await readAs('engineer', base + '/' + data.id + '/download')).status, 404);
  assert.equal((await readAs('engineer', base + '/' + data.id + '/rows?' + new URLSearchParams({ sheet: '国内客户' }))).status, 404);
  const result = await readAs('sales', base + '/' + data.id + '/rows?' + new URLSearchParams({ sheet: '国外客户', model: 'T013B' }));
  assert.equal((await result.json()).data.total, 1);
  const original = await readAs('sales', base + '/' + data.id + '/download');
  assert.equal(original.status, 200);
  assert.equal(original.headers.get('Cache-Control'), 'private, no-store');
  assert.match(original.headers.get('Content-Disposition'), /^attachment;/);
  assert(Buffer.from(await original.arrayBuffer()).equals(source));

  const realFiles = [
    ['engineering', '样品制作统计表.xlsx', process.env.SAMPLE_ARCHIVE_ENGINEERING_XLSX],
    ['sales', '样品寄送单.xlsx', process.env.SAMPLE_ARCHIVE_SALES_XLSX],
  ];
  for (const [department, name, path] of realFiles) {
    if (!path) continue;
    const bytes = readFileSync(path);
    const received = await upload('admin', department, name, bytes);
    assert.equal(received.status, 201);
    const { data: entry } = await received.json();
    const stored = await readAs('admin', base + '/' + entry.id + '/download');
    assert(Buffer.from(await stored.arrayBuffer()).equals(bytes));
  }
});
