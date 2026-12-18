import { createHash } from 'node:crypto';
import type { EngineeringChange } from '../../src/types/engineeringChange.ts';
import { roundAffectedMaterials } from '../shared/engineering-change-content.ts';
import { readConfig } from '../config.js';
import { withPublicationQueue } from './standard-notification-queue.js';
import { sendWecomText } from './wecom.js';

function brief(text: string, limit: number) {
  const chars = Array.from(text.replace(/@/g, '＠').trim());
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join('');
}

export function closureContent(change: EngineeringChange, creator: string, department?: string) {
  const { draft } = change;
  const round = change.rounds.at(-1)!;
  const materials = roundAffectedMaterials(round);
  const actual = change.records.filter(record => !record.superseded).flatMap(record => record.lines)
    .filter(line => Number(line.quantity) > 0)
    .map(line => {
      const item = materials.find(m => m.id === line.allocation.materialId);
      return (item?.code ?? line.allocation.materialId) + ' × ' + line.quantity + (item?.unit ?? '');
    });
  const time = new Date(change.updatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  return ['【工程变更结案通知】', '变更单号：' + change.number, '变更主题：' + brief(draft.title, 42),
    '发起人：' + brief([department, creator].filter(Boolean).join(' · '), 28),
    draft.content && '变更内容：' + brief(draft.content, 96),
    draft.before && '变更前：' + brief(draft.before, 48), draft.after && '变更后：' + brief(draft.after, 48),
    '受影响物料：' + (brief(materials.map(m => m.code + ' ' + m.name).join('、'), 60) || '无受影响库存及在制品'),
    '处置结果：' + (actual.length ? '已复核报废 ' + brief(actual.join('、'), 55) : brief(round.note, 48) || '无需报废'),
    '生效要求：' + (draft.effective ? brief(draft.effective, 40) : '详见变更内容'),
    '已结案 · ' + time, '请相关部门知悉并按最新要求执行。'].filter(Boolean).join('\n');
}

// Pin the verified internal group. Replacing the publication webhook requires a new verification.
function verifiedWebhook() {
  const digest = process.env.TEAO_INTERNAL_GROUP_WEBHOOK_SHA256;
  if (!digest) return;
  const url = readConfig().wecomWebhook;
  if (url && createHash('sha256').update(url).digest('hex') === digest) return url;
}

export async function deliverClosure(content: string, current: () => boolean) {
  const webhook = verifiedWebhook();
  if (!webhook) throw Object.assign(new Error('未核实特澳内部群'), { code: 'GROUP_UNVERIFIED' });
  return withPublicationQueue(webhook, async () => {
    const shouldSend = () => current() && verifiedWebhook() === webhook;
    if (!shouldSend()) throw Object.assign(new Error('配置已更新'), { code: 'SEND_CANCELLED' });
    await sendWecomText(webhook, content, [], { channel: 'engineeringChange', shouldSend });
  });
}
