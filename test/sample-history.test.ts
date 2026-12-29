import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { createSampleArchiveStore } from '../server/services/sample-archives.ts';
import { createSampleHistoryStore } from '../server/services/sample-history.ts';

const admin = { id: 'admin', role: 'admin', status: 'active', permissions: [] };
const engineer = { id: 'eng', role: 'user', status: 'active', permissions: ['samples_access', 'samples_engineering'] };
const sales = { id: 'sales', role: 'user', status: 'active', permissions: ['samples_access', 'samples_sales'] };
const book = (sheets: Record<string, string[][]>) => {
  const workbook = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};
function fixture(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'teao-history-test-'));
  const archives = createSampleArchiveStore(dir), history = createSampleHistoryStore(dir, () => archives);
  t.after(() => { history.close(); archives.close(); rmSync(dir, { recursive: true, force: true }); });
  return { archives, history };
}

test('historical import requires confirmation, is idempotent and projects each source by department', t => {
  const { archives, history } = fixture(t);
  const engineering = archives.upload(admin, 'engineering', '工程.xlsx', book({ 样品记录: [
    ['客户信息', '型号', '数量', '日期', '扭矩'], ['甲', 'T-013', '10', '2026-11-18', '650'],
    ['甲', 'T-014', '20', '2026-11-18', '750'], ['乙', 'T-018', '1', '2026-11-19', '800'],
  ] }));
  const business = archives.upload(admin, 'sales', '业务.xlsx', book({ 国内客户: [
    ['名称', '产品型号', '数量', '寄样日期', '快递单号', '反馈情况', '项目代号'], ['甲', 'T013', '10', '2026-11-18', 'PRIVATE', 'PRIVATE FEEDBACK', 'KX11'],
    ['甲', 'T014', '15', '2026-11-18', '', ''],
  ], 国外客户: [['名称', '产品型号', '数量']] }));
  const input = { engineeringId: engineering.id, salesId: business.id };
  const preview = history.preview(admin, input);
  assert.equal(preview.pairs.length, 2);
  assert.equal(preview.standaloneRows, 1);
  assert.equal(history.list(admin, { view: 'engineering', limit: 0, offset: 0 }).total, 0);
  const decisions = preview.pairs.map(pair => ({ engineering: pair.engineering.key, sales: pair.sales.key }));
  assert.throws(() => history.preview(engineer, input), { status: 403 });
  assert.throws(() => history.commit(admin, input, decisions, true), { status: 400 });
  assert.equal(history.list(admin, { view: 'engineering', limit: 0, offset: 0 }).total, 0);
  const approved = decisions.map(pair => ({ ...pair, quantitySource: 'engineering' }));
  assert.deepEqual(history.commit(admin, input, approved, true), { merged: 2, standalone: 1, imported: 3 });
  assert.equal(history.commit(admin, input, approved, true).imported, 0);
  assert.equal(history.preview(admin, input).alreadyImported, 5);
  const search = { view: 'sales', limit: 1, offset: 0, customer: '甲 private' };
  assert.equal(history.list(sales, search).total, 1);
  assert.equal(history.list(sales, { ...search, project: 'kx1' }).total, 1);
  assert.equal(history.list(sales, { ...search, project: 'private' }).total, 0);
  assert.equal(history.list(engineer, { view: 'engineering', limit: 1, offset: 0, project: 'kx1' }).total, 0);
  assert.equal(history.list(sales, { ...search, customer: 'FEEDBACK' }).total, 0);
  assert.equal(history.list(engineer, { ...search, view: 'engineering' }).total, 0);
  const listing = history.list(engineer, { view: 'engineering', limit: 1, offset: 0, model: 'T-013' });
  assert.equal(listing.total, 1);
  assert.deepEqual(listing.rows[0].itemSummaries, [{ requestedTorque: '650', quantity: '10' }]);
  const id = listing.rows[0].id;
  assert.match(id, /^history-/);
  assert.equal(history.detail(admin, id).sources.length, 2);
  assert.doesNotMatch(JSON.stringify(history.detail(engineer, id)), /PRIVATE/);
  assert.doesNotMatch(JSON.stringify(history.detail(sales, id)), /扭矩/);
  const otherDepartment = history.list(sales, { view: 'sales', limit: 1, offset: 0, model: 'T-018' }).rows[0];
  assert.equal(otherDepartment.customer, '乙');
  assert.deepEqual(otherDepartment.itemSummaries, []);
  assert.deepEqual(history.detail(sales, otherDepartment.id).sources, []);
  assert.equal(history.list(sales, { view: 'sales', limit: 0, offset: 0, pending: true }).total, 0);
  assert.equal(history.list(admin, { view: 'engineering', limit: 0, offset: 0 }).total, 3);
});

test('actual workbooks can be previewed in an isolated store without committing any historical rows',
  { skip: !process.env.SAMPLE_ARCHIVE_ENGINEERING_XLSX || !process.env.SAMPLE_ARCHIVE_SALES_XLSX }, t => {
  const { archives, history } = fixture(t);
  const engineering = archives.upload(admin, 'engineering', '工程.xlsx', readFileSync(process.env.SAMPLE_ARCHIVE_ENGINEERING_XLSX!));
  const business = archives.upload(admin, 'sales', '业务.xlsx', readFileSync(process.env.SAMPLE_ARCHIVE_SALES_XLSX!));
  const result = history.preview(admin, { engineeringId: engineering.id, salesId: business.id });
  assert.ok(result.engineeringRows > 3_000 && result.salesRows > 1_400 && result.pairs.length > 0);
  assert.equal(history.list(admin, { view: 'engineering', limit: 0, offset: 0 }).total, 0);
  console.log(JSON.stringify({
    engineering: result.engineeringRows, sales: result.salesRows, candidateGroups: result.candidateGroups,
    candidateSources: result.candidateRows, suggestedPairs: result.pairs.length,
    clearPairs: result.pairs.filter(pair => pair.clear).length, standaloneSources: result.standaloneRows,
  }));
});
