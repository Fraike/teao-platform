export type AutomationRecordKind = 'test' | 'counts';

export interface AutomationRecord {
  time: string;
  values: Array<number | null>;
}

export interface AutomationRecords {
  total: number;
  rows: AutomationRecord[];
}

export interface AutomationSummary {
  coverage: [string, string] | null;
  counterDiscontinuity: boolean;
  total: number | null;
  ok: number | null;
  ng: number | null;
  yieldRate: number | null;
  stations: Array<{ ok: number | null; ng: number | null }>;
}

export interface AutomationStatus {
  enabled: boolean;
  lastSuccess: string | null;
  lastFailure: string | null;
  gap: [string, string] | null;
  storage: {
    freeBytes: number;
    databaseBytes: number;
    walBytes: number;
    diskWarning: boolean;
    budgetWarning: boolean;
    paused: boolean;
  };
}

export interface AutomationDataSource {
  url: string;
  account: string | null;
  passwordConfigured: boolean;
}

export interface AutomationDeviceOption {
  id: string;
  label: string;
}

export interface AutomationResponse {
  devices: AutomationDeviceOption[];
  source: AutomationDataSource;
  device: AutomationDeviceOption & { snapshot: AutomationDeviceSnapshot | null; state: AutomationMachineState };
  status: AutomationStatus;
  summary: AutomationSummary;
  records: AutomationRecords;
}

export interface AutomationDeviceSignals {
  started: boolean | null;
  emergency: boolean | null;
  testing: boolean | null;
  standby: boolean | null;
  runPause: number | null;
  cycle: number | null;
  lights: Array<boolean | null>;
  limits: Array<{ lower: number | null; upper: number | null }>;
}

export type AutomationDeviceSnapshot = AutomationDeviceSignals & { time: string };
export type AutomationMachineState = 'testing' | 'standby' | 'running' | 'stopped' | 'emergency' | 'stale' | 'unknown';

export type AutomationTrendMetric = 'realtime' | 'average' | 'max';
export type AutomationTrendViewMode = 'smooth' | 'raw';

export interface AutomationTrendQuery {
  from: number;
  to: number;
  metric: AutomationTrendMetric;
  view?: AutomationTrendViewMode;
}

export interface AutomationTrendValue {
  min: number;
  max: number;
  average: number;
  median?: number;
  first: number;
  last: number;
  count: number;
}

export interface AutomationTrendPoint {
  time: number;
  end: number;
  stations: [AutomationTrendValue | null, AutomationTrendValue | null];
}

export interface AutomationTrendSummary {
  min: number;
  max: number;
  range: number;
  count: number;
}

export interface AutomationTrendOutlier {
  station: 0 | 1;
  time: number;
  value: number;
}

export interface AutomationTrend extends AutomationTrendQuery {
  mode: 'raw' | 'bucket';
  filtered: [number, number];
  outliers: AutomationTrendOutlier[];
  points: AutomationTrendPoint[];
  stations: [AutomationTrendSummary | null, AutomationTrendSummary | null];
  gap: [number, number] | null;
}
