import type { SiteCheck, SiteLine, ChangeAllocation, ChangeDelivery, ChangeDraft, ChangeMaterial, ChangeRound, EngineeringChange } from '../../src/types/engineeringChange.ts';

export function siteMatches(line: SiteLine, round: ChangeRound) {
  const target = line.linkedLine == null ? undefined : round.lines[line.linkedLine];
  return Boolean(target && target.materialId === line.materials?.[0]?.id &&
    (line.batch ?? '').trim() === target.batch && Number(target.scrap) === Number(line.scrap) &&
    Number(line.quantity) === (Number(target.wip) || Number(target.stock)));
}

export const changeTypes: readonly string[] = ['材料变更', '产品结构变更', '模具变更', '工艺变更', '产品规格变更', '包装变更', '客户特殊要求', '其他'];
export const effectiveModes: readonly string[] = ['审批通过后立即执行', '旧库存消耗后切换', '下一批次开始执行', '指定日期', '指定客户', '其他'];
export const keepDispositions: readonly string[] = ['旧库存自然消耗，使用完后切换', '限定客户使用', '按原用途继续使用', '返工后使用', '隔离待处理', '其他'];
export const needsSiteCheck = (department: string) => /装配|组装|注塑|生管|生产|仓库|仓储|PMC|制造|车间/i.test(department);
export const assessmentSummary = (round: ChangeRound) => [round.keepDisposition, round.note].filter(Boolean).join(' · ');

export const naturalConsumptionText = '现有物料继续使用，自然消耗完毕后切换新规格';
export const canConsumeOnSite = (round: ChangeRound) => !round.lines.some(line => Number(line.scrap) > 0);

export function siteSummary(check?: SiteCheck) {
  if (!check) return '';
  if (check.kind === 'unrelated') return '本部门不涉及现场物料';
  if (check.kind === 'consume') return naturalConsumptionText;
  if (check.kind === 'none') return '无现场物料';
  return check.lines.map(line => {
    const m = line.materials[0];
    return [m.code, m.name, line.location, line.batch, '现场 ' + line.quantity + m.unit, '拟报废 ' + line.scrap,
      line.linkedLine != null && '关联 PMC 第 ' + (line.linkedLine + 1) + ' 行', line.disposition].filter(Boolean).join(' · ');
  }).join('；');
}

export const ENGINEERING_CHANGE_PERMISSION = 'engineering_change';

export function canAccessEngineeringChanges(user?: { role?: string; permissions?: string[] } | null) {
  return Boolean(user && (user.role === 'admin' || user.permissions?.includes(ENGINEERING_CHANGE_PERMISSION)));
}

export const changeDispositions: readonly string[] = [
  '按原用途继续使用', '转试用', '转待制品存放', '隔离待处理', '无剩余物料',
];

export const workInProgressScope = '在制品／工单';
export const warehouseScopes: readonly string[] = ['成品仓', '半成品仓', workInProgressScope, '原材料仓', '其他'];
export const quantitySources: readonly string[] = ['金蝶即时库存', '现场盘点', '生产工单／在制记录', '金蝶库存＋人工核对', '其他'];

export function materialDefaultWarehouse(value: unknown): ChangeMaterial['defaultWarehouse'] {
  const warehouse = typeof value === 'string' ? value.trim() : '';
  return warehouse === '成品仓' || warehouse === '半成品仓' ? warehouse : undefined;
}

export function applicationMaterialsChanged(change: EngineeringChange) {
  const previous = change.rounds.at(-1);
  if (!previous || change.history?.findLast(row => row.action === 'submit' || row.action === 'assess')?.action !== 'submit') return false;
  const old = new Map(previous.draft.materials.map(item => [item.id, item]));
  return old.size !== change.draft.materials.length || change.draft.materials.some(item => {
    const prior = old.get(item.id);
    return !prior || prior.code !== item.code || prior.unit !== item.unit || prior.name !== item.name;
  });
}

export function assessmentNoteRequired(hasScrap: boolean, disposition?: string) {
  return !hasScrap && (!disposition || disposition === '限定客户使用' || disposition === '其他');
}

export function roundAffectedMaterials(round: ChangeRound) {
  return round.affectedMaterials ?? (round.noImpact ? [] : round.draft.materials);
}

export function allocationWarehouse(row: ChangeAllocation) {
  return row.warehouseScope && row.warehouseScope !== row.warehouse ? `${row.warehouseScope} · ${row.warehouse}` : row.warehouse;
}

export function allocationSource(row: ChangeAllocation) {
  return [row.sourceKind, row.source].filter(Boolean).join(' · ');
}

function locationKey(row: ChangeAllocation) {
  return [row.materialId, row.warehouse.trim() || row.warehouseScope, row.batch.trim()];
}

export function allocationKey(row: ChangeAllocation, scope = row.warehouseScope) {
  return JSON.stringify([...locationKey(row), scope]);
}

export function scrapExecution(change: EngineeringChange, allocations: ChangeAllocation[], excludeCorrection = false) {
  const scopes = new Map<string, string | null>();
  for (const row of allocations) {
    if (!row.warehouseScope) continue;
    const location = JSON.stringify(locationKey(row));
    if (!scopes.has(location)) scopes.set(location, row.warehouseScope);
    else if (scopes.get(location) !== row.warehouseScope) scopes.set(location, null);
  }
  const corrected = excludeCorrection && change.correction ? change.records.at(-1) : undefined;
  return change.records.filter(record => !record.superseded && record !== corrected).flatMap(record => record.lines.map(line => {
    const savedScope = line.allocation.warehouseScope ?? line.reconciledWarehouseScope;
    const scope = savedScope ?? scopes.get(JSON.stringify(locationKey(line.allocation))) ?? undefined;
    return { line, scope, savedScope, key: allocationKey(line.allocation, scope) };
  }));
}

export function scrapRequestDecision(change: EngineeringChange, lines: ChangeAllocation[], scrapDepartment?: string) {
  const scale = (value: string) => Math.round(Number(value) * 1_000_000);
  const executed = new Map<string, number>();
  for (const { line, key } of scrapExecution(change, lines)) {
    executed.set(key, (executed.get(key) ?? 0) + scale(line.quantity));
  }
  const hasRemaining = lines.some(row => scale(row.scrap) > (executed.get(allocationKey(row)) ?? 0));
  if (!hasRemaining) return { hasRemaining };
  const previous = change.rounds.at(-1);
  const fingerprint = (rows: ChangeAllocation[]) => JSON.stringify(rows.filter(row => scale(row.scrap) > 0)
    .map(row => [allocationKey(row), scale(row.scrap)]).sort(([left], [right]) => String(left).localeCompare(String(right))));
  const existing = scrapDepartment && previous?.scrapDepartment === scrapDepartment && previous.scrapRequest &&
    fingerprint(previous.lines) === fingerprint(lines) ? previous.scrapRequest : undefined;
  return { hasRemaining, existing };
}

export function scrapFilingTitle(department?: string, pending = false) {
  const title = pending ? '待开具报废申请单' : '开具报废申请单';
  return department ? `${title} · ${department}` : title;
}

export function applicationContent(draft: ChangeDraft) {
  if (draft.changeType) return [
    ['变更类型', draft.changeType], ['变更前', draft.before], ['变更后', draft.after],
    ['变更原因及说明', draft.content || draft.reason], ['生效要求', draft.effective], ['资料引用', draft.references],
  ].flatMap(([label, value]) => value ? [label + '：' + value] : []).join('\n');
  return draft.content ?? [
    ['原因', draft.reason], ['变更前', draft.before], ['变更后', draft.after],
    ['生效条件', draft.effective], ['资料引用', draft.references],
  ].flatMap(([label, value]) => value ? [`${label}：${value}`] : []).join('\n');
}

export function draftCcUserIds(draft: ChangeDraft): string[] {
  return draft.ccUserIds ?? (draft.ccUserId ? [draft.ccUserId] : []);
}

export function changeCcRecipients(change: EngineeringChange) {
  return change.ccRecipients ?? (change.cc ? [change.cc] : []);
}

export function hasDraftContent(draft: ChangeDraft, attachmentCount = draft.attachments?.length ?? 0) {
  return Boolean(draft.title.trim() || applicationContent(draft).trim() || attachmentCount > 0);
}

export function hasExecutedScrap(change: EngineeringChange) {
  return change.records.some(record => !record.superseded && record.lines.some(row => Number(row.quantity) > 0));
}

export function submissionDeliveries(deliveries: ChangeDelivery[], version: number) {
  const current = deliveries.filter(row => row.generation === String(version) && (row.event === 'submit' || row.event === 'cc'));
  const ignored = new Set(['sent', 'cancelled', 'sample_suppressed', 'queued', 'sending']);
  return {
    pending: current.some(row => row.status === 'queued' || row.status === 'sending'),
    failures: current.filter(row => !ignored.has(row.status)),
  };
}
