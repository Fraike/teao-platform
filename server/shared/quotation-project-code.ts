export const maxQuotationProjectCodeLength = 40;

export function normalizeQuotationProjectCode(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').trim().toUpperCase() : '';
}
