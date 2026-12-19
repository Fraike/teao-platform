import type Database from 'better-sqlite3';
import type { Sample } from './sample-workflow.ts';
import type { SampleHistoryDetail } from '../../src/types/sampleHistory.ts';

const normalize = (value: string) => value.normalize('NFKC').toLowerCase();
const compact = (value: string) => value.replace(/[\s()‐–—-]+/g, '');

function historicalFields(doc: SampleHistoryDetail, sales: boolean, engineering: boolean) {
  const fields = [doc.customer, doc.number, sales ? doc.project : undefined];
  for (const source of doc.sources) {
    if (source.department === 'sales' ? !sales : !engineering) continue;
    for (const key of ['名称', '客户信息', '联系人', '收件人', '电话', '手机', '地址', '收件地址', '项目代号', '邮箱', 'Email', '快递单号', '顺丰单号']) {
      fields.push(source.values[key]);
    }
  }
  return fields;
}

// Search only fields readable on this record. Never match the serialized audit trail.
export function installSampleSearch(db: Database.Database) {
  db.function('sample_matches', { deterministic: true },
    (body: string, query: string, sales: number, engineering: number, actor: string) => {
      const doc: Sample | SampleHistoryDetail = JSON.parse(body);
      const values = 'historical' in doc ? historicalFields(doc, !!sales, !!engineering) : [
        doc.customer, doc.number, doc.project, doc.recipient?.name, doc.recipient?.phone, doc.recipient?.address,
        sales ? doc.recipient?.email : undefined,
        sales || (engineering && doc.engineeringRegistration && doc.creatorId === actor) ? doc.business?.trackingNo : undefined,
      ];
      const text = normalize(values.filter(Boolean).join('\n'));
      const phone = compact(text.replaceAll('\n', '|'));
      return Number(normalize(query).trim().split(/\s+/).every(term =>
        text.includes(term) || (/\d/.test(term) && phone.includes(compact(term)))));
    });
}
