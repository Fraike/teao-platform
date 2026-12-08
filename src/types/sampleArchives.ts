export type SampleArchiveDepartment = 'engineering' | 'sales';

export interface SampleArchiveSheet {
  name: string;
  columns: string[];
  rowCount: number;
}

export interface SampleArchiveEntry {
  id: string;
  department: SampleArchiveDepartment;
  fileName: string;
  uploadedAt: string;
  sizeBytes: number;
  sheets: SampleArchiveSheet[];
}

export interface SampleArchiveRow {
  rowNumber: number;
  cells: string[];
}

export interface SampleArchivePage {
  rows: SampleArchiveRow[];
  total: number;
}
