import type { SampleArchiveDepartment } from './sampleArchives.ts';
import type { SampleListRow } from './samples.ts';

export interface HistorySource {
  key: string;
  archiveId: string;
  department: SampleArchiveDepartment;
  fileName: string;
  sheet: string;
  rowNumber: number;
  values: Record<string, string>;
}
export interface HistoryPair {
  engineering: HistorySource;
  sales: HistorySource;
  signals: string[];
  clear: boolean;
}
export interface HistoryPreview {
  engineeringRows: number;
  salesRows: number;
  alreadyImported: number;
  standaloneRows: number;
  candidateRows: number;
  candidateGroups: number;
  pairs: HistoryPair[];
}
export type HistorySummary = SampleListRow & { historical: true };
export interface SampleHistoryDetail extends Omit<HistorySummary, 'itemSummaries'> {
  quantity?: string;
  engineeringDate?: string;
  sources: HistorySource[];
}
