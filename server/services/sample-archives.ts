import { createHash, randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import * as XLSX from 'xlsx';
import { hasSampleAccess, SAMPLE_ENGINEERING, SAMPLE_SALES } from '../shared/sample-access.ts';
import { fail, field } from './engineering-change-rules.ts';
import type {
  SampleArchiveDepartment, SampleArchiveEntry, SampleArchivePage, SampleArchiveRow, SampleArchiveSheet,
} from '../../src/types/sampleArchives.ts';

export const SAMPLE_ARCHIVE_MAX_BYTES = 64 * 1024 * 1024;
export const SAMPLE_ARCHIVE_PAGE_SIZE = 30;
const sheetNames = { engineering: ['样品记录'], sales: ['国内客户', '国外客户'] } as const;
const maxExpandedBytes = 128 * 1024 * 1024;
const maxIndexedRows = 100_000;
const maxIndexedColumns = 100;
const maxIndexCells = 1_000_000;
type Actor = { role?: string; permissions?: string[] };
type ArchiveRecord = Omit<SampleArchiveEntry, 'sheets'> & { sheets: string };
type IndexRow = SampleArchiveRow & { customer: string; model: string };

function allowedDepartments(actor: Actor): SampleArchiveDepartment[] {
  if (actor.role === 'admin') return ['engineering', 'sales'];
  if (!hasSampleAccess(actor)) return [];
  return [...(actor.permissions?.includes(SAMPLE_ENGINEERING) ? ['engineering' as const] : []),
    ...(actor.permissions?.includes(SAMPLE_SALES) ? ['sales' as const] : [])];
}

function validateZipSize(bytes: Buffer) {
  const invalid = () => fail(400, '请上传有效的 .xlsx 工作簿');
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) invalid();
  let end = bytes.length - 22;
  const minEnd = Math.max(0, end - 65_535);
  while (end >= minEnd && (bytes.readUInt32LE(end) !== 0x06054b50 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length)) end--;
  if (end < minEnd || bytes.readUInt32LE(end + 4) !== 0) invalid();
  const entries = bytes.readUInt16LE(end + 10);
  const size = bytes.readUInt32LE(end + 12);
  let cursor = bytes.readUInt32LE(end + 16);
  if (!entries || entries > 2_000 || cursor + size !== end || entries !== bytes.readUInt16LE(end + 8)) invalid();
  let expanded = 0;
  for (let i = 0; i < entries; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50 || bytes.readUInt16LE(cursor + 8) & 1) invalid();
    const entryBytes = bytes.readUInt32LE(cursor + 24);
    const local = bytes.readUInt32LE(cursor + 42);
    if (local + 30 > end || bytes.readUInt32LE(local) !== 0x04034b50) invalid();
    expanded += entryBytes;
    if (expanded > maxExpandedBytes) fail(400, 'Excel 解压后超过 128 MiB，无法索引');
    cursor += 46 + bytes.readUInt16LE(cursor + 28) + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
  }
  if (cursor !== end) invalid();
}

function readArchiveSheet(book: XLSX.WorkBook, department: SampleArchiveDepartment, name: string) {
  const sheet = book.Sheets[name];
  if (!sheet) fail(400, '工作簿缺少「' + name + '」工作表');
  const range = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1:A1');
  if (range.e.r >= maxIndexedRows || range.e.c >= maxIndexedColumns || (range.e.r + 1) * (range.e.c + 1) > maxIndexCells) {
    fail(400, '「' + name + '」的行列范围过大，无法索引');
  }
  const raw = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '', blankrows: true,
    range: { s: { r: 0, c: 0 }, e: range.e } });
  const header = (raw.shift() ?? []).map((value, index) => ({ name: String(value).trim(), index })).filter(column => column.name);
  const columns = header.map(column => column.name);
  const customerColumn = columns.indexOf(department === 'engineering' ? '客户信息' : '名称');
  const modelColumn = columns.indexOf(department === 'engineering' ? '型号' : '产品型号');
  if (customerColumn < 0 || modelColumn < 0) fail(400, '「' + name + '」缺少原表的客户或型号列');
  const rows = raw.flatMap((row, index): IndexRow[] => {
    const cells = header.map(column => String(row[column.index] ?? '').trim().slice(0, 2_000));
    return cells.some(Boolean) ? [{ rowNumber: index + 2, customer: cells[customerColumn], model: cells[modelColumn], cells }] : [];
  });
  return { meta: { name, columns, rowCount: rows.length }, rows };
}

function indexWorkbook(bytes: Buffer, department: SampleArchiveDepartment) {
  validateZipSize(bytes);
  let workbook: XLSX.WorkBook;
  try {
    // Some exports declare A1:A1 although their worksheet XML contains the full table.
    workbook = XLSX.read(bytes, { type: 'buffer', nodim: true, sheets: [...sheetNames[department]], cellHTML: false, cellStyles: false });
  } catch { fail(400, '无法读取 Excel 工作簿，请确认文件完整'); }
  return sheetNames[department].map(name => readArchiveSheet(workbook, department, name));
}

export function createSampleArchiveStore(dataDirectory: string) {
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const file = join(dataDirectory, 'sample-archives.db');
  try { closeSync(openSync(file, 'wx', 0o600)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS sample_archives (
      id TEXT PRIMARY KEY, department TEXT NOT NULL, fileName TEXT NOT NULL, uploadedAt TEXT NOT NULL,
      sizeBytes INTEGER NOT NULL, digest TEXT NOT NULL, sheets TEXT NOT NULL,
      UNIQUE (department, digest)
    );
    CREATE TABLE IF NOT EXISTS sample_archive_originals (
      archiveId TEXT PRIMARY KEY REFERENCES sample_archives(id), bytes BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sample_archive_rows (
      archiveId TEXT NOT NULL REFERENCES sample_archives(id), sheet TEXT NOT NULL,
      rowNumber INTEGER NOT NULL, customer TEXT NOT NULL, model TEXT NOT NULL, cells TEXT NOT NULL,
      PRIMARY KEY (archiveId, sheet, rowNumber)
    );
  `);
  const archiveColumns = 'id, department, fileName, uploadedAt, sizeBytes, sheets';
  const get = db.prepare(`SELECT ${archiveColumns} FROM sample_archives WHERE id=?`);
  const getDuplicate = db.prepare(`SELECT ${archiveColumns} FROM sample_archives WHERE department=? AND digest=?`);
  const hydrate = ({ sheets, ...record }: ArchiveRecord): SampleArchiveEntry => ({ ...record, sheets: JSON.parse(sheets) as SampleArchiveSheet[] });
  const load = (actor: Actor, id: string) => {
    const record = get.get(id) as ArchiveRecord | undefined;
    if (!record || !allowedDepartments(actor).includes(record.department)) fail(404, '未找到档案');
    return hydrate(record);
  };
  const selectRows = `FROM sample_archive_rows WHERE archiveId=@id AND sheet=@sheet
    AND instr(lower(customer), lower(@customer)) > 0 AND instr(lower(model), lower(@model)) > 0`;
  const countRows = db.prepare('SELECT count(*) AS total ' + selectRows);
  const browse = db.prepare('SELECT rowNumber, cells ' + selectRows + ' ORDER BY rowNumber LIMIT @limit OFFSET @offset');
  const upload = db.transaction((actor: Actor, department: string, name: string, bytes: Buffer): SampleArchiveEntry => {
    if (actor.role !== 'admin') fail(403, '只有管理员可以上传档案');
    if (department !== 'engineering' && department !== 'sales') fail(400, '请选择归档部门');
    const fileName = field(name, '文件名', 200);
    if (fileName.length <= 5 || !/\.xlsx$/i.test(fileName) || /[/\\]/.test(fileName)
      || Array.from(fileName).some(character => character.charCodeAt(0) < 32)) fail(400, '请上传原始 .xlsx 工作簿');
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > SAMPLE_ARCHIVE_MAX_BYTES) fail(400, 'Excel 文件须小于或等于 64 MiB');
    const digest = createHash('sha256').update(bytes).digest('hex');
    const duplicate = getDuplicate.get(department, digest) as ArchiveRecord | undefined;
    if (duplicate) return hydrate(duplicate);
    const indexed = indexWorkbook(bytes, department);
    const entry: SampleArchiveEntry = { id: randomUUID(), department, fileName, sizeBytes: bytes.length, uploadedAt: new Date().toISOString(),
      sheets: indexed.map(item => item.meta) };
    db.prepare('INSERT INTO sample_archives VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(entry.id, department, fileName, entry.uploadedAt, bytes.length, digest, JSON.stringify(entry.sheets));
    db.prepare('INSERT INTO sample_archive_originals VALUES (?, ?)').run(entry.id, bytes);
    const insert = db.prepare('INSERT INTO sample_archive_rows VALUES (?, ?, ?, ?, ?, ?)');
    for (const { meta, rows } of indexed) for (const row of rows) {
      insert.run(entry.id, meta.name, row.rowNumber, row.customer, row.model, JSON.stringify(row.cells));
    }
    return entry;
  }).immediate;
  return {
    upload,
    importRows(actor: Actor, id: string) {
      if (actor.role !== 'admin') fail(403, '只有管理员可以导入历史样品');
      const archive = load(actor, id);
      return { archive, sheets: archive.sheets.map(sheet => ({
        ...sheet,
        rows: (db.prepare('SELECT rowNumber,cells FROM sample_archive_rows WHERE archiveId=? AND sheet=? ORDER BY rowNumber')
          .all(id, sheet.name) as { rowNumber: number; cells: string }[]).map(row => ({
          rowNumber: row.rowNumber, cells: JSON.parse(row.cells) as string[],
        })),
      })) };
    },
    list(actor: Actor): SampleArchiveEntry[] {
      const rows = db.prepare(`SELECT ${archiveColumns} FROM sample_archives
        WHERE department IN (SELECT value FROM json_each(?)) ORDER BY uploadedAt DESC, rowid DESC`)
        .all(JSON.stringify(allowedDepartments(actor))) as ArchiveRecord[];
      return rows.map(hydrate);
    },
    rows(actor: Actor, id: string, sheet: string, customer: string, model: string, page: number): SampleArchivePage {
      const archive = load(actor, id);
      if (!archive.sheets.some(entry => entry.name === sheet)) fail(404, '未找到可查阅的工作表');
      if (!Number.isSafeInteger(page) || page < 1 || page > maxIndexedRows) fail(400, '页码无效');
      const args = { id, sheet, customer, model };
      const { total } = countRows.get(args) as { total: number };
      const offset = (page - 1) * SAMPLE_ARCHIVE_PAGE_SIZE;
      const rows = browse.all({ ...args, limit: SAMPLE_ARCHIVE_PAGE_SIZE, offset }) as { rowNumber: number; cells: string }[];
      return { total, rows: rows.map(row => ({ ...row, cells: JSON.parse(row.cells) as string[] })) };
    },
    download(actor: Actor, id: string) {
      const { fileName } = load(actor, id);
      const result = db.prepare('SELECT bytes FROM sample_archive_originals WHERE archiveId=?').get(id) as { bytes: Buffer } | undefined;
      if (!result) fail(404, '未找到档案原件');
      return { fileName, bytes: result.bytes };
    },
    close: () => db.close(),
  };
}
