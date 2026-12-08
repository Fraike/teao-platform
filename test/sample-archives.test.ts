import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { nginxConfig } from '../server/scripts/release-common.js';
import { createSampleArchiveStore } from '../server/services/sample-archives.ts';
import { SAMPLE_ACCESS, SAMPLE_ENGINEERING, SAMPLE_SALES } from '../server/shared/sample-access.ts';

const admin = { role: 'admin', permissions: [] };
const engineer = { role: 'user', permissions: [SAMPLE_ACCESS, SAMPLE_ENGINEERING] };
const salesperson = { role: 'user', permissions: [SAMPLE_ACCESS, SAMPLE_SALES] };

function workBook(sheets: Record<string, string[][]>) {
  const book = XLSX.utils.book_new();
  for (const [name, values] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(values), name);
  return XLSX.write(book, { bookType: 'xlsx', type: 'buffer' }) as Buffer;
}

test('archives preserve originals and expose only the matching department and sheets', () => {
  const store = createSampleArchiveStore(mkdtempSync(join(tmpdir(), 'sample-archive-')));
  try {
    const original = workBook({ '样品记录': [['客户信息', '型号', '数量'], ['测试一', 'T013B', '10'], [], ['测试二', 'T015', '20']], '2021年样品记录': [['保留原件']] });
    const business = workBook({ '国内客户': [['名称', '产品型号'], ['测试一', 'T013B']], '国外客户': [['名称', '产品型号']], '智能表1': [['保留原件']] });
    assert.throws(() => store.upload(engineer, 'engineering', '工程归档.xlsx', original), { status: 403 });
    const created = store.upload(admin, 'engineering', '工程归档.xlsx', original);
    const sales = store.upload(admin, 'sales', '业务归档.xlsx', business);
    assert.deepEqual(store.list(admin).map(row => row.id).sort(), [created.id, sales.id].sort());
    assert.deepEqual(store.list(engineer).map(row => row.id), [created.id]);
    assert.deepEqual(store.list(salesperson).map(row => row.id), [sales.id]);
    assert.deepEqual(store.list({ role: 'user', permissions: [SAMPLE_ACCESS] }), []);
    assert.throws(() => store.download(engineer, sales.id), { status: 404 });
    assert.throws(() => store.rows(engineer, sales.id, '国内客户', '', '', 1), { status: 404 });
    assert.throws(() => store.rows(engineer, created.id, '2021年样品记录', '', '', 1), { status: 404 });
    assert(store.download(admin, created.id).bytes.equals(original));
    assert.equal(store.rows(engineer, created.id, '样品记录', '测试', 't015', 1).rows[0]?.rowNumber, 4);
    assert.equal(store.rows(engineer, created.id, '样品记录', '测试', 't015', 2).rows.length, 0);
    assert.equal(store.upload(admin, 'engineering', '重复归档.xlsx', original).id, created.id);
    assert.throws(() => store.upload(admin, 'sales', '错误部门.xlsx', original), { status: 400 });
    assert.throws(() => store.upload(admin, 'engineering', '无效.xlsx', Buffer.from('not an Excel file')), { status: 400 });
  } finally { store.close(); }
});

const originals = [process.env.SAMPLE_ARCHIVE_ENGINEERING_XLSX, process.env.SAMPLE_ARCHIVE_SALES_XLSX];
test('actual archives support both visible sales sheets and an engineering file larger than 30 MiB', { skip: originals.some(path => !path) }, () => {
  const store = createSampleArchiveStore(mkdtempSync(join(tmpdir(), 'sample-archive-originals-')));
  try {
    const [engineering, sales] = originals.map(path => readFileSync(path!));
    assert(engineering.length > 30 * 1024 * 1024);
    const original = store.upload(admin, 'engineering', '样品制作统计表.xlsx', engineering);
    const business = store.upload(admin, 'sales', '样品寄送单.xlsx', sales);
    assert.deepEqual(original.sheets.map(sheet => sheet.name), ['样品记录']);
    assert.deepEqual(business.sheets.map(sheet => sheet.name), ['国内客户', '国外客户']);
    for (const archive of [original, business]) for (const sheet of archive.sheets) {
      const rows = store.rows(admin, archive.id, sheet.name, '', '', 1);
      assert(rows.total > 0);
      assert(rows.rows.length > 0);
    }
    assert(store.download(admin, original.id).bytes.equals(engineering));
    assert(store.download(admin, business.id).bytes.equals(sales));
  } finally { store.close(); }
});

test('release proxy permits 64 MiB only on the archive endpoint', () => {
  const source = 'server { root /var/www/teao-platform; location /api/ { proxy_read_timeout 5s; } }';
  const marker = '/tmp/sample-archive-maintenance';
  const generated = nginxConfig(source, marker);
  assert.match(generated, /location = \/api\/samples\/archives \{\s+client_max_body_size 64m;/);
  assert.match(generated, /location \/api\/ \{\s+client_max_body_size 30m;/);
  assert.equal(nginxConfig(generated, marker), generated);
});
