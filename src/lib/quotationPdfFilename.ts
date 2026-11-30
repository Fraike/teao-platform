import type { Quotation, QuotationMarket } from '../types/quotation.ts';
import { normalizeQuotationProjectCode } from '../../server/shared/quotation-project-code.ts';

const filenameLabels = {
  domestic: { prefix: '报价单', customer: '客户', quote: '报价单' },
  international: { prefix: 'Quotation', customer: 'Customer', quote: 'Quotation' },
};

const safePart = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_');

export function quotationPdfFilename(quotation: Quotation, market: QuotationMarket): string {
  const labels = filenameLabels[market];
  const { quoteMeta, customer } = quotation;
  const parts = [labels.prefix, safePart(quoteMeta.no || labels.quote), safePart(customer.name || labels.customer), quoteMeta.date];
  const code = market === 'domestic' ? normalizeQuotationProjectCode(quoteMeta.projectCode) : '';
  if (code) parts.push(safePart(code));
  return parts.join('_') + '.pdf';
}
