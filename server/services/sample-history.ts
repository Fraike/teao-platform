import { installSampleSearch } from './sample-search.ts';
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { HistoryPair, HistoryPreview, HistorySource, HistorySummary, SampleHistoryDetail } from '../../src/types/sampleHistory.ts';
import type { createSampleArchiveStore } from './sample-archives.ts';
import type { SampleActor } from './sample-workflow.ts';
import { canReadSampleBusiness, sampleAccess, sampleAdmin, sampleEngineer } from './sample-workflow.ts';
import { fail, field, obj } from './engineering-change-rules.ts';

type ArchiveStore = ReturnType<typeof createSampleArchiveStore>;
type SourceInput = { engineeringId: string; salesId: string };
type SourceChoice = HistorySource['department'];
export interface HistoryQuery {
  view: string; customer?: string; project?: string; model?: string; from?: string; to?: string; date?: string;
  owner?: string; status?: string; pending?: boolean; limit: number; offset: number;
}

const normalize = (value: string) => value.normalize('NFKC').toUpperCase().replace(/[\s‐–—-]+/g, '');
const important = (s: HistorySource) => ({
  customer: s.values[s.department === 'sales' ? '名称' : '客户信息'] ?? '',
  model: s.values[s.department === 'sales' ? '产品型号' : '型号'] ?? '',
  quantity: s.values['数量'] ?? '',
  date: s.values[s.department === 'sales' ? '寄样日期' : '日期'] ?? '',
  spec: s.values[s.department === 'sales' ? '规格' : '扭矩'] ?? '',
});
function isoDate(value = '') {
  const match = value.match(/^(\d{2,4})[-./年]\s*(\d{1,2})[-./月]\s*(\d{1,2})(?:日|\s|$)/);
  if (!match || match[1].length !== 4) return undefined;
  const result = match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0');
  const date = new Date(result);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === result ? result : undefined;
}
function pairSignals(engineering: HistorySource, sales: HistorySource) {
  const left = important(engineering), right = important(sales);
  const model = normalize(left.model), peer = normalize(right.model);
  const exact = model === peer;
  if (!exact && (Math.min(model.length, peer.length) < 4 || (!model.startsWith(peer) && !peer.startsWith(model)))) return;
  const quantity = Boolean(left.quantity && normalize(left.quantity) === normalize(right.quantity));
  const spec = Boolean(left.spec && normalize(left.spec) === normalize(right.spec));
  const date = isoDate(left.date);
  const dateMatch = Boolean(date && date === isoDate(right.date));
  return { signals: [exact ? '型号相同' : '型号相近', ...(quantity ? ['数量相同'] : []),
    ...(spec ? ['规格相同'] : []), ...(dateMatch ? ['日期相同'] : [])],
    score: (exact ? 8 : 0) + (quantity ? 4 : 0) + (spec ? 2 : 0) + (dateMatch ? 1 : 0),
    clear: exact && quantity && dateMatch };
}
function mayRead(actor: SampleActor, department: HistorySource['department']) {
  return department === 'sales' ? canReadSampleBusiness(actor) : sampleAdmin(actor) || sampleEngineer(actor);
}

export function createSampleHistoryStore(directory: string, archives: () => ArchiveStore, userName: (id: string) => string = id => id) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, 'sample-history.db');
  try { closeSync(openSync(file, 'wx', 0o600)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const db = new Database(file);
  installSampleSearch(db);
  db.pragma('journal_mode=WAL');
  db.pragma('foreign_keys=ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS historical_samples (
      id TEXT PRIMARY KEY, body TEXT NOT NULL, customer TEXT NOT NULL, model TEXT NOT NULL,
      project TEXT, owner TEXT, engineeringDate TEXT, shippedOn TEXT,
      engineering INTEGER NOT NULL, sales INTEGER NOT NULL, importedBy TEXT NOT NULL, importedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS historical_sample_sources (
      key TEXT PRIMARY KEY, historyId TEXT NOT NULL REFERENCES historical_samples(id)
    );
  `);
  const linked = db.prepare('SELECT historyId FROM historical_sample_sources WHERE key=?');
  const read = db.prepare('SELECT body FROM historical_samples WHERE id=?');

  function sources(actor: SampleActor, input: SourceInput) {
    if (!sampleAdmin(actor)) fail(403, '只有管理员可以导入历史样品');
    return (['engineering', 'sales'] as const).flatMap(department => {
      const id = field(department === 'engineering' ? input.engineeringId : input.salesId, '档案', 100);
      const { archive, sheets } = archives().importRows(actor, id);
      if (archive.department !== department) fail(400, '请选择对应部门的档案');
      return sheets.flatMap(sheet => sheet.rows.flatMap(({ rowNumber, cells }): HistorySource[] => {
        const values = Object.fromEntries(sheet.columns.flatMap((column, index) => cells[index] ? [[column, cells[index]]] : []));
        if (!Object.keys(values).some(label => label !== '序号')) return [];
        return [{ key: id + '/' + sheet.name + '/' + rowNumber, archiveId: id, department, fileName: archive.fileName,
          sheet: sheet.name, rowNumber, values }];
      }));
    });
  }

  function candidates(available: HistorySource[]) {
    const salesByCustomer = new Map<string, HistorySource[]>();
    for (const row of available.filter(row => row.department === 'sales')) {
      const { customer, model } = important(row);
      if (!customer || !model) continue;
      const key = normalize(customer);
      const rows = salesByCustomer.get(key) ?? [];
      rows.push(row);
      salesByCustomer.set(key, rows);
    }
    const matches = available.filter(row => row.department === 'engineering').flatMap(engineering => {
      const { customer, model } = important(engineering);
      if (!customer || !model) return [];
      return (salesByCustomer.get(normalize(customer)) ?? []).flatMap(sales => {
        const signals = pairSignals(engineering, sales);
        return signals ? [{ ...signals, engineering, sales }] : [];
      });
    });
    const counts = new Map<string, number>();
    for (const pair of matches) for (const row of [pair.engineering, pair.sales]) counts.set(row.key, (counts.get(row.key) ?? 0) + 1);
    const groups = new Set(matches.map(pair => normalize(important(pair.engineering).customer) + '/' + normalize(important(pair.engineering).model)));
    return { candidateRows: counts.size, candidateGroups: groups.size,
      pairs: matches.sort((a,b) => b.score - a.score).map(({ engineering, sales, signals, clear }): HistoryPair => ({
        engineering, sales, signals, clear: clear && counts.get(engineering.key) === 1 && counts.get(sales.key) === 1,
      })) };
  }
  function preview(actor: SampleActor, input: SourceInput): HistoryPreview {
    const rows = sources(actor, input);
    const available = rows.filter(row => !linked.get(row.key));
    const matches = candidates(available);
    return { engineeringRows: available.filter(row => row.department === 'engineering').length,
      salesRows: available.filter(row => row.department === 'sales').length, alreadyImported: rows.length - available.length,
      standaloneRows: available.length - matches.candidateRows, ...matches };
  }

  function save(actor: SampleActor, rows: HistorySource[], quantitySource?: SourceChoice, modelSource?: SourceChoice) {
    const engineering = rows.find(row => row.department === 'engineering');
    const sales = rows.find(row => row.department === 'sales');
    const left = engineering && important(engineering), right = sales && important(sales);
    const customer = right?.customer || left?.customer || '';
    const model = (modelSource === 'sales' ? right?.model : left?.model) || left?.model || right?.model || '';
    const engineeringDate = left?.date || undefined;
    const shippedOn = right?.date || undefined;
    const createdAt = isoDate(shippedOn) ?? isoDate(engineeringDate) ?? '';
    const key = createHash('sha256').update(rows.map(row => row.key).sort().join('\n')).digest('hex');
    const id = 'history-' + key.slice(0, 24);
    const doc: SampleHistoryDetail = { id, historical: true, number: '历史-' + key.slice(0, 8).toUpperCase(),
      status: 'completed', models: model ? [model] : [], customer: customer || undefined, overdue: false, createdAt,
      project: sales?.values['项目代号'], owner: sales?.values['跟单负责人'], shippedOn, engineeringDate,
      quantity: quantitySource === 'engineering' ? left?.quantity : right?.quantity || left?.quantity || undefined, sources: rows };
    db.prepare('INSERT INTO historical_samples VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, JSON.stringify(doc), customer, model,
      doc.project ?? null, doc.owner ?? null, isoDate(engineeringDate) ?? null, isoDate(shippedOn) ?? null,
      Number(Boolean(engineering)), Number(Boolean(sales)), actor.id, new Date().toISOString());
    const link = db.prepare('INSERT INTO historical_sample_sources VALUES (?,?)');
    for (const row of rows) link.run(row.key, id);
  }

  const commit = db.transaction((actor: SampleActor, input: SourceInput, selected: unknown, includeOthers: boolean,
    includeStandalone = false) => {
    const rows = sources(actor, input);
    if (!Array.isArray(selected) || selected.length > rows.length) fail(400, '请选择有效的合并记录');
    const used = new Set<string>();
    let merged = 0, standalone = 0;
    const candidatesByKey = new Map(candidates(rows).pairs.map(pair => [pair.engineering.key + '|' + pair.sales.key, pair]));
    for (const entry of selected) {
      const match = obj(entry);
      const engineering = field(match.engineering, '工程行', 200);
      const sales = field(match.sales, '业务行', 200);
      const pair = candidatesByKey.get(engineering + '|' + sales);
      if (!pair || used.has(engineering) || used.has(sales)) fail(400, '一条来源记录只能合并一次，请核对所选记录');
      used.add(engineering); used.add(sales);
      const prevEng = (linked.get(engineering) as {historyId: string} | undefined)?.historyId;
      const prevSales = (linked.get(sales) as {historyId: string} | undefined)?.historyId;
      if (prevEng && prevEng === prevSales) continue;
      if (prevEng || prevSales) fail(409, '所选来源已导入，请重新预览');
      const e = important(pair.engineering).quantity, s = important(pair.sales).quantity;
      const choice = match.quantitySource;
      if (e && s && normalize(e) !== normalize(s) && choice !== 'engineering' && choice !== 'sales') fail(400, '数量冲突，请选择保留的来源');
      const modelSource = match.modelSource;
      if (normalize(important(pair.engineering).model) !== normalize(important(pair.sales).model)
        && modelSource !== 'engineering' && modelSource !== 'sales') fail(400, '型号不一致，请选择保留的来源');
      save(actor, [pair.engineering, pair.sales], choice === 'engineering' ? 'engineering' : 'sales',
        modelSource === 'sales' ? 'sales' : 'engineering');
      merged++;
    }
    if (includeOthers || includeStandalone) {
      const pending = rows.filter(row => !used.has(row.key) && !linked.get(row.key));
      const unmatchedCandidates = includeOthers ? new Set<string>() : new Set(candidates(rows.filter(row => !linked.get(row.key) || used.has(row.key)))
        .pairs.flatMap(pair => [pair.engineering.key, pair.sales.key]));
      for (const row of pending) if (!unmatchedCandidates.has(row.key)) { save(actor, [row]); standalone++; }
    }
    return { merged, standalone, imported: merged + standalone };
  }).immediate;

  function detail(actor: SampleActor, id: string): SampleHistoryDetail {
    const row = read.get(id) as { body: string } | undefined;
    if (!row || !sampleAccess(actor) || (!mayRead(actor, 'engineering') && !mayRead(actor, 'sales'))) fail(404, '找不到该历史样品');
    const doc = JSON.parse(row.body) as SampleHistoryDetail;
    const visible = doc.sources.filter(source => mayRead(actor, source.department));
    if (!canReadSampleBusiness(actor)) {
      delete doc.owner;
      delete doc.project;
    }
    return { ...doc, sources: visible };
  }

  function list(actor: SampleActor, query: HistoryQuery): { rows: HistorySummary[]; total: number } {
    if (!sampleAccess(actor) || query.pending || query.view === 'mine' || (query.status && query.status !== 'historical' && query.status !== 'completed')) return {rows: [], total: 0};
    const department = query.view === 'sales' ? 'sales' : 'engineering';
    if (!mayRead(actor, department)) fail(403, '无权查看该样品清单');
    const where = ['1=1'];
    const args: Record<string, string | number> = {};
    if (query.customer) {
      where.push('sample_matches(body,@customer,@sales,@engineering)');
      Object.assign(args, { customer: query.customer, sales: Number(mayRead(actor, 'sales')),
        engineering: Number(mayRead(actor, 'engineering')) });
    }
    if (query.project) {
      if (!canReadSampleBusiness(actor)) return { rows: [], total: 0 };
      where.push('instr(lower(project),lower(@project))>0');
      args.project = query.project;
    }
    if (query.model) {
      where.push('instr(lower(model),lower(@model))>0');
      args.model = query.model;
    }
    if (query.owner) {
      if (department !== 'sales') return { rows: [], total: 0 };
      where.push('owner=@owner');
      args.owner = userName(query.owner);
    }
    const date = query.date === 'shipped' ? 'shippedOn' : 'engineeringDate';
    if (query.date === 'due' && (query.from || query.to)) return { rows: [], total: 0 };
    if (query.from) { where.push(date + '>=@from'); args.from = query.from; }
    if (query.to) { where.push(date + '<=@to'); args.to = query.to; }
    const suffix = ' FROM historical_samples WHERE ' + where.join(' AND ');
    const { total } = db.prepare('SELECT count(*) AS total' + suffix).get(args) as { total: number };
    const rows = db.prepare('SELECT id' + suffix + " ORDER BY COALESCE(shippedOn,engineeringDate,'') DESC,id LIMIT @limit OFFSET @offset")
      .all({ ...args, limit: query.limit, offset: query.offset }) as { id: string }[];
    return { total, rows: rows.map(({id}) => {
      const { sources, quantity, engineeringDate, ...summary } = detail(actor, id);
      void engineeringDate;
      const source = sources.find(row => row.department === department) ?? sources[0];
      if (!source) return { ...summary, itemSummaries: [] };
      const { spec } = important(source);
      const fields = source.department === 'engineering' ? { requestedTorque: spec || undefined } : { spec: spec || undefined };
      const sales = sources.find(row => row.department === 'sales')?.values;
      const contact = sales && { name: sales['联系人'], address: sales['地址'], phone: sales['电话'] };
      return { ...summary, contact, itemSummaries: [{ ...fields, quantity }] };
    }) };
  }
  return { preview, commit, list, detail, close: () => db.close() };
}
