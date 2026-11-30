import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import type { AutomationTrend, AutomationTrendOutlier, AutomationTrendPoint, AutomationTrendQuery, AutomationTrendValue } from '../../src/types/automationData.ts';
import { shanghaiTimestamp } from './yunplc.ts';

const limit = 600;
const stations = [0, 1] as const;
const fieldOffset = { realtime: 0, average: 1, max: 2 };
type Row = { time: string; data: string };

export function parseAutomationTrendQuery(from: unknown, to: unknown, metric: unknown, view: unknown = 'raw'): AutomationTrendQuery | null {
  if (typeof from !== 'string' || !/^\d{13}$/.test(from) || typeof to !== 'string' || !/^\d{13}$/.test(to)) return null;
  if (metric !== 'realtime' && metric !== 'average' && metric !== 'max') return null;
  if (view !== 'smooth' && view !== 'raw') return null;
  const start = Number(from);
  const end = Number(to);
  return end > start && end - start <= 7 * 86400000 ? { from: start, to: end, metric, view } : null;
}

function timestamp(time: string) {
  const date = time.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1-$2-$3T$4:$5:$6+08:00');
  return Date.parse(date);
}

function addSample(current: AutomationTrendValue | null, value: number, time: number): AutomationTrendValue {
  if (!current) return { min: value, max: value, average: value, count: 1, first: time, last: time };
  current.min = Math.min(current.min, value);
  current.max = Math.max(current.max, value);
  current.average += (value - current.average) / ++current.count;
  current.last = time;
  return current;
}

type Sample = {
  time: number;
  values: [number | null, number | null];
  lowAverage?: [boolean, boolean];
};

function* decodeSamples(rows: Iterable<Row>, { from, to, metric }: AutomationTrendQuery): Iterable<Sample> {
  const offset = fieldOffset[metric];
  for (const row of rows) {
    const time = timestamp(row.time);
    if (!Number.isFinite(time) || time < from || time > to) continue;
    const data: unknown[] = JSON.parse(row.data);
    const value = (index: number) => {
      const item = data[index];
      return typeof item === 'number' && Number.isFinite(item) && item !== 0 ? item : null;
    };
    const values: Sample['values'] = [value(offset), value(offset + 3)];
    const sample: Sample = { time, values };
    if (metric === 'average') {
      const farBelowSameCycle = (station: 0 | 1) => {
        const average = values[station];
        const realtime = value(station * 3);
        const maximum = value(station * 3 + 2);
        return average !== null && realtime !== null && maximum !== null
          && average < Math.min(realtime, maximum) * 0.5;
      };
      sample.lowAverage = [farBelowSameCycle(0), farBelowSameCycle(1)];
    }
    yield sample;
  }
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function markBriefAverageRuns(valid: Sample[], station: 0 | 1, excluded: Set<Sample>) {
  for (let index = 1; index < valid.length - 1; index++) {
    const before = valid[index - 1];
    const first = valid[index];
    if (!first.lowAverage?.[station] || before.lowAverage?.[station]) continue;
    const second = valid[index + 1];
    const paired = second.lowAverage?.[station] === true;
    const after = valid[index + (paired ? 2 : 1)];
    if (!after || after.lowAverage?.[station] || after.time - before.time > 180000) continue;

    const left = before.values[station]!;
    const right = after.values[station]!;
    const level = Math.min(left, right);
    if (level <= 0 || Math.abs(left - right) > level * 0.15 || first.values[station]! >= level * 0.5
      || (paired && second.values[station]! >= level * 0.5)) continue;
    excluded.add(first);
    if (paired) excluded.add(second);
  }
}

function filterIsolatedSamples(samples: Sample[], filtered: [number, number], outliers: AutomationTrendOutlier[]) {
  for (const station of stations) {
    const valid = samples.filter(sample => sample.values[station] !== null);
    const excluded = new Set<Sample>();
    markBriefAverageRuns(valid, station, excluded);
    for (let index = 1; index < valid.length - 1; index++) {
      const item = valid[index];
      const reading = item.values[station]!;
      const before = valid[index - 1];
      const after = valid[index + 1];
      const close = item.time - before.time <= 60000 && after.time - item.time <= 60000;

      // Use the immediate rebound for steep dips so nearby dips do not mask each other.
      const previous = before.values[station]!;
      const next = after.values[station]!;
      const localLevel = (previous + next) / 2;
      if (close && Math.abs(previous - next) <= Math.abs(localLevel) * 0.15 && reading < Math.min(previous, next)
        && localLevel - reading > Math.max(5, Math.abs(localLevel) * 0.20)) {
        excluded.add(item);
        continue;
      }

      const earlier = valid[index - 2];
      const later = valid[index + 2];
      if (!earlier || !later) continue;
      const contextSpan = Math.max(item.time - earlier.time, later.time - item.time);
      const leftLevel = (earlier.values[station]! + previous) / 2;
      const rightLevel = (next + later.values[station]!) / 2;
      const lowerLevel = Math.min(leftLevel, rightLevel);

      // A deep, brief drop may have a delayed or uneven rebound. Require both
      // flanks to recover so a sustained drop still contributes to the trend.
      if (contextSpan <= 120000 && lowerLevel > 0 && reading < lowerLevel * 0.5
        && Math.abs(leftLevel - rightLevel) <= lowerLevel * 0.15
        && Math.min(previous, next) >= lowerLevel * 0.75) {
        excluded.add(item);
        continue;
      }

      if (contextSpan > 60000) continue;
      const peers = [earlier.values[station]!, previous, next, later.values[station]!];
      const reference = median(peers);
      const scale = Math.abs(reference);
      const consistent = peers[3] - peers[0] <= Math.max(3, scale * 0.04);
      if (consistent && Math.abs(reading - reference) > Math.max(5, scale * 0.12)) excluded.add(item);
    }
    for (const sample of valid) {
      if (!excluded.has(sample)) continue;
      outliers.push({ station, time: sample.time, value: sample.values[station]! });
      sample.values[station] = null;
    }
    filtered[station] = excluded.size;
  }
  return samples;
}

function outlierExtremes(outliers: AutomationTrendOutlier[], from: number, width: number) {
  const buckets = new Map<number, [AutomationTrendOutlier, AutomationTrendOutlier]>();
  for (const outlier of outliers) {
    const key = Math.floor((outlier.time - from) / width) * 2 + outlier.station;
    const pair = buckets.get(key);
    if (!pair) buckets.set(key, [outlier, outlier]);
    else {
      if (outlier.value < pair[0].value) pair[0] = outlier;
      if (outlier.value > pair[1].value) pair[1] = outlier;
    }
  }
  return [...buckets.values()].flatMap(([low, high]) => low === high ? [low] : [low, high]);
}

export function aggregateAutomationTrend(rows: Iterable<Row>, query: AutomationTrendQuery): AutomationTrend {
  const { from, to } = query;
  const width = Math.ceil((to - from + 1) / limit);
  const buckets: AutomationTrendPoint[] = Array.from({ length: Math.ceil((to - from + 1) / width) }, (_, index) => ({
    time: from + width * index,
    end: Math.min(to, from + width * (index + 1) - 1),
    stations: [null, null],
  }));
  const raw: AutomationTrendPoint[] = [];
  const stats: [AutomationTrendValue | null, AutomationTrendValue | null] = [null, null];
  const filtered: [number, number] = [0, 0];
  const outliers: AutomationTrendOutlier[] = [];
  const source = decodeSamples(rows, query);
  const smooth = query.view === 'smooth';
  const samples = smooth ? filterIsolatedSamples(Array.from(source), filtered, outliers) : source;
  const levels = smooth ? buckets.map((): [number[], number[]] => [[], []]) : undefined;
  let count = 0;

  for (const { time, values } of samples) {
    const point: AutomationTrendPoint = { time, end: time, stations: [null, null] };
    const index = Math.floor((time - from) / width);
    const bucket = buckets[index];
    for (const station of stations) {
      const value = values[station];
      if (value === null) continue;
      levels?.[index][station].push(value);
      if (count < limit) point.stations[station] = addSample(null, value, time);
      bucket.stations[station] = addSample(bucket.stations[station], value, time);
      stats[station] = addSample(stats[station], value, time);
    }
    if (count++ < limit) raw.push(point);
  }

  if (count > limit && levels) {
    buckets.forEach((bucket, index) => {
      for (const station of stations) {
        const value = bucket.stations[station];
        if (value) value.median = median(levels[index][station]);
      }
    });
  }

  function summary(value: AutomationTrendValue | null) {
    return value ? { min: value.min, max: value.max, range: value.max - value.min, count: value.count } : null;
  }

  return {
    ...query, mode: count > limit ? 'bucket' : 'raw', points: count > limit ? buckets : raw,
    stations: [summary(stats[0]), summary(stats[1])], filtered,
    outliers: count > limit ? outlierExtremes(outliers, from, width) : outliers, gap: null,
  };
}

export function readAutomationTrend(filename: string, device: string, query: AutomationTrendQuery) {
  if (!existsSync(filename)) return aggregateAutomationTrend([], query);
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    const rows = db.prepare("SELECT time, data FROM automation_records WHERE device = ? AND kind = 'test' AND time BETWEEN ? AND ? ORDER BY time")
      .iterate(device, shanghaiTimestamp(new Date(query.from)), shanghaiTimestamp(new Date(query.to))) as Iterable<Row>;
    const result = aggregateAutomationTrend(rows, query);
    const gap = db.prepare('SELECT gap_from, gap_to FROM automation_sync WHERE device = ?').get(device) as {
      gap_from?: string; gap_to?: string;
    } | undefined;
    if (gap?.gap_from && gap.gap_to) {
      const from = timestamp(gap.gap_from);
      const to = timestamp(gap.gap_to);
      if (from < query.to && to > query.from) result.gap = [from, to];
    }
    return result;
  } finally {
    db.close();
  }
}
