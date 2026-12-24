import { createHash } from 'node:crypto';
import type { ChangeRound, EngineeringChange } from '../../src/types/engineeringChange.ts';
import { assessmentSummary, naturalConsumptionText, roundAffectedMaterials } from '../shared/engineering-change-content.ts';
import { readConfig } from '../config.js';
import { withPublicationQueue } from './standard-notification-queue.js';
import { sendWecomText } from './wecom.js';

function brief(text: string, limit: number) {
  const chars = Array.from(text.replace(/@/g, '＠').trim());
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join('');
}

function siteResults(round: ChangeRound) {
  const byAction = new Map<string, Set<string>>();
  for (const { decision, name, siteCheck } of round.reviewers) {
    if (decision !== 'approved' || !siteCheck) continue;
    const action = siteCheck.kind === 'consume' ? naturalConsumptionText
      : siteCheck.kind === 'keep' ? '有现场物料，无需报废，按会签明细处理'
      : siteCheck.kind === 'scrap' ? '已核实现场报废明细' : undefined;
    if (!action) continue;
    const names = byAction.get(action) ?? new Set<string>();
    names.add(name);
    byAction.set(action, names);
  }
  return [...byAction].map(([action, names]) => brief([...names].join('、'), 32) + '：' + action).join('；');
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
  const site = siteResults(round);
  const pmc = round.noImpact && site ? '初评未发现受影响库存，现场核实结果见下方'
    : round.noImpact ? '无受影响库存及在制品'
    : '涉及 ' + materials.length + ' 项物料' + (!actual.length ? '，无需报废' : '');
  const outcome = actual.length ? '已复核报废 ' + brief(actual.join('、'), 55)
    : round.noImpact && site ? '无需报废，按部门现场核实结果处理' : brief(assessmentSummary(round), 84) || '无需报废';
  const time = new Date(change.updatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  return ['【工程变更结案通知】', '变更单号：' + change.number, '变更主题：' + brief(draft.title, 42),
    '发起人：' + brief([department, creator].filter(Boolean).join(' · '), 28),
    draft.changeType && '变更类型：' + draft.changeType,
    !draft.content && draft.reason && '变更原因：' + brief(draft.reason, 70),
    draft.before && '变更前：' + brief(draft.before, 48), draft.after && '变更后：' + brief(draft.after, 48),
    '工程申请物料：' + draft.materials.length + ' 项',
    'PMC 评估：' + pmc,
    '处置结果：' + outcome,
    site && '现场核实 · ' + site,
    '生效要求：' + (draft.effective ? brief(draft.effective, 100) : '详见变更内容'),
    '已结案 · ' + time,
    draft.content && '变更内容：' + brief(draft.content.replace(/\s+/g, ' '), 240),
    '请相关部门知悉并按最新要求执行。'].filter(Boolean).join('\n');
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
