import Database from 'better-sqlite3';
import type { AutomationDeviceSignals, AutomationDeviceSnapshot, AutomationRecord, AutomationRecordKind, AutomationRecords, AutomationSummary } from '../../src/types/automationData.ts';

const pageSize = 50;
// These are the six fixed YunPLC test variables exposed by 013.
const validTestValues = Array.from({ length: 6 }, (_, index) =>
  `COALESCE(json_extract(data, '$[${index}]'), 0) <> 0`).join(' OR ');

type StoredRecord = { time: string; data: string };
type Gap = [string, string];
const decode = ({ time, data }: StoredRecord): AutomationRecord => ({ time, values: JSON.parse(data) });

function summarize(records: AutomationRecord[]): AutomationSummary {
  const first = records.at(0);
  const last = records.at(-1);
  const coverage: Gap | null = records.length >= 2 && first && last ? [first.time, last.time] : null;
  const totals = [0, 0, 0, 0, 0];
  let validIntervals = 0;
  for (let index = 1; index < records.length; index++) {
    const increments = totals.map((_, column) => {
      const before = records[index - 1].values[column];
      const after = records[index].values[column];
      if (typeof before !== 'number' || typeof after !== 'number' ||
          !Number.isFinite(before) || !Number.isFinite(after) || after < before) {
        return NaN;
      }
      return after - before;
    });
    const [total, ok1, ok2, ng1, ng2] = increments;
    if (!increments.every(Number.isFinite) || total !== ok1 + ok2 + ng1 + ng2) continue;
    increments.forEach((increment, column) => { totals[column] += increment; });
    validIntervals++;
  }
  const counterDiscontinuity = Boolean(coverage && validIntervals !== records.length - 1);
  const [total, ok1, ok2, ng1, ng2] = validIntervals ? totals : [null, null, null, null, null];
  const ok = ok1 === null || ok2 === null ? null : ok1 + ok2;
  const ng = ng1 === null || ng2 === null ? null : ng1 + ng2;
  const yieldRate = ok !== null && ng !== null && ok + ng > 0 ? ok / (ok + ng) : null;
  return { coverage, counterDiscontinuity, total, ok, ng, yieldRate, stations: [{ ok: ok1, ng: ng1 }, { ok: ok2, ng: ng2 }] };
}

export function createAutomationStore(filename: string, readonly = false) {
  const db = new Database(filename, { readonly });
  if (!readonly) db.pragma('journal_mode = WAL');
  if (!readonly) db.exec(`
    CREATE TABLE IF NOT EXISTS automation_records (
      device TEXT NOT NULL, kind TEXT NOT NULL, time TEXT NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY (device, kind, time)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS automation_raw_history_cursor (
      device TEXT PRIMARY KEY, time TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS automation_device_state (
      device TEXT PRIMARY KEY, time TEXT NOT NULL, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS automation_sync (
      device TEXT PRIMARY KEY, last_success TEXT, last_failure TEXT, gap_from TEXT, gap_to TEXT
    );
  `);
  if (!readonly) db.exec(`
    CREATE INDEX IF NOT EXISTS automation_valid_test_time ON automation_records(device, time)
    WHERE kind = 'test' AND (${validTestValues})
  `);
  const insert = db.prepare('INSERT OR IGNORE INTO automation_records VALUES (?, ?, ?, ?)');
  const range = 'WHERE device = ? AND kind = ? AND time BETWEEN ? AND ?';
  // The new cursor starts at the source's oldest record to restore previously skipped samples.
  const historyCursor = readonly ? null : db.prepare('SELECT time FROM automation_raw_history_cursor WHERE device = ?');
  const saveCursor = readonly ? null : db.prepare(
    'INSERT INTO automation_raw_history_cursor VALUES (?, ?) ON CONFLICT(device) DO UPDATE SET time = MAX(time, excluded.time)',
  );
  const writeHistory = db.prepare(
    'INSERT INTO automation_records VALUES (?, ?, ?, ?) ON CONFLICT(device, kind, time) DO UPDATE SET data = excluded.data WHERE data <> excluded.data',
  );
  const saveDevice = db.prepare(`
    INSERT INTO automation_device_state VALUES (?, ?, ?)
    ON CONFLICT(device) DO UPDATE SET time = excluded.time, data = excluded.data
    WHERE excluded.time >= automation_device_state.time
  `);
  const getDevice = db.prepare('SELECT time, data FROM automation_device_state WHERE device = ?');
  const writeGap = db.prepare(`
    INSERT INTO automation_sync (device, gap_from, gap_to) VALUES (?, ?, ?)
    ON CONFLICT(device) DO UPDATE SET gap_from = excluded.gap_from, gap_to = excluded.gap_to
  `);
  const getStatus = db.prepare('SELECT * FROM automation_sync WHERE device = ?');
  // Hide empty samples written by versions that kept PLC zero placeholders.
  const validRange = `WHERE device = ? AND kind = 'test' AND time BETWEEN ? AND ? AND (${validTestValues})`;
  const queries = [range, validRange].map(filtered => {
    return {
      page: db.prepare(`SELECT time, data FROM automation_records ${filtered} ORDER BY time DESC LIMIT ? OFFSET ?`),
      count: db.prepare(`SELECT COUNT(*) AS total FROM automation_records ${filtered}`),
    };
  });
  const getAll = db.prepare(`SELECT time, data FROM automation_records ${range} ORDER BY time`);
  const markSuccess = db.prepare(`
    INSERT INTO automation_sync (device, last_success) VALUES (?, ?)
    ON CONFLICT(device) DO UPDATE SET last_success = excluded.last_success, last_failure = NULL
  `);
  const markFailure = db.prepare(`
    INSERT INTO automation_sync (device, last_failure) VALUES (?, ?)
    ON CONFLICT(device) DO UPDATE SET last_failure = excluded.last_failure
  `);

  return {
    cursor: (device: string) => (historyCursor?.get(device) as { time: string } | undefined)?.time ?? null,
    saveHistory: db.transaction((device: string, rows: AutomationRecord[], gap: Gap | null) => {
      for (const { time, values } of rows) {
        writeHistory.run(device, 'test', time, JSON.stringify(values));
      }
      const end = rows.at(-1)?.time;
      if (end) saveCursor?.run(device, end);
      if (gap) writeGap.run(device, ...gap);
    }),
    saveSnapshot(device: string, time: string, counts: number[]) {
      insert.run(device, 'counts', time, JSON.stringify(counts));
    },
    finish(device: string, time: string, success: boolean) {
      (success ? markSuccess : markFailure).run(device, time);
    },
    saveDevice: db.transaction((device: string, time: string, signals: AutomationDeviceSignals) => {
      const data = JSON.stringify(signals);
      insert.run(device, 'device', time, data);
      saveDevice.run(device, time, data);
    }),
    latestDevice(device: string): AutomationDeviceSnapshot | null {
      const row = getDevice.get(device) as StoredRecord | undefined;
      return row ? { ...JSON.parse(row.data), time: row.time } : null;
    },
    status(device: string) {
      const row = getStatus.get(device) as {
        last_success: string | null; last_failure: string | null; gap_from: string | null; gap_to: string | null;
      } | undefined;
      const gap: Gap | null = row?.gap_from && row?.gap_to ? [row.gap_from, row.gap_to] : null;
      return { lastSuccess: row?.last_success ?? null, lastFailure: row?.last_failure ?? null, gap };
    },
    records(device: string, kind: AutomationRecordKind, from: string, to: string, page: number, includeEmpty = false): AutomationRecords {
      const validOnly = kind === 'test' && !includeEmpty;
      const query = queries[validOnly ? 1 : 0];
      const bounds = validOnly ? [device, from, to] : [device, kind, from, to];
      const { total } = query.count.get(...bounds) as { total: number };
      const rows = query.page.all(...bounds, pageSize, (page - 1) * pageSize) as StoredRecord[];
      return { total, rows: rows.map(stored => {
        const row = decode(stored);
        if (validOnly) row.values = row.values.map(value => value === 0 ? null : value);
        return row;
      }) };
    },
    summary(device: string, from: string, to: string) {
      const rows = getAll.all(device, 'counts', from, to) as StoredRecord[];
      return summarize(rows.map(decode));
    },
  };
}
