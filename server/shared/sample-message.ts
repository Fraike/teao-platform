import type { SampleDetail } from '../../src/types/samples.ts';
import { demandTorque } from './sample-torque.ts';

function short(value?: string, limit = 36) {
  const chars = Array.from((value ?? '').replace(/\s+/g, ' ').trim());
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join('');
}

export function sampleBrief(detail: SampleDetail, compact = false) {
  const company = short(detail.customer, compact ? 22 : 60);
  const name = short(detail.recipient?.name, 16);
  const recipient = [company, name].filter(Boolean).join(' · ');
  const maker = detail.status === 'pending_review' && detail.people.find(p => p.id === detail.makerId);
  const items = detail.items.slice(0, compact ? 1 : 3).map(item => {
    const torque = short(demandTorque(item.requestedTorque), 24);
    return [short(item.model) || '型号未填写', item.quantity == null ? '数量未定' : '× ' + item.quantity, torque].filter(Boolean).join(' ');
  });
  const total = detail.items.every(item => item.quantity != null)
    ? '，共 ' + detail.items.reduce((sum, item) => sum + (item.quantity ?? 0), 0) + ' 个' : '';
  const more = detail.items.length > items.length ? ' 等 ' + detail.items.length + ' 项' : '';
  return [
    recipient && (compact ? '' : '寄给：') + recipient,
    items.length && (compact ? '' : '型号与数量：') + items.join('、') + more + (detail.items.length > 1 ? total : ''),
    maker && '制作人：' + short(maker.name, 16),
  ].filter(Boolean).join(compact ? ' · ' : '\n');
}
