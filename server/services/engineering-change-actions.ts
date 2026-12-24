import { applicationMaterialsChanged, assessmentNoteRequired, canConsumeOnSite, needsSiteCheck, keepDispositions, siteMatches, allocationKey, applicationContent, canAccessEngineeringChanges, changeCcRecipients, draftCcUserIds, hasExecutedScrap, roundAffectedMaterials, scrapRequestDecision } from '../shared/engineering-change-content.ts';
import type { SiteCheck, ChangeConfig, ChangeScrapDepartmentOption, EngineeringChange } from '../../src/types/engineeringChange.ts';
import {
  executed, fail, field, hasDifference, latestRound, obj, quantity, readAssessment,
  readDraft, readMaterials, reassignableTasks, tasks, units,
} from './engineering-change-rules.ts';
import type { Actor } from './engineering-change-rules.ts';

export type LookupUser = (id: string) => (Actor & { status: string; wecomUserid?: string }) | null;
type ScrapDepartment = ChangeScrapDepartmentOption & { supervisorId?: string; memberIds: string[] };
export type ScrapDepartments = () => ScrapDepartment[];

export function activeUser(value: unknown, lookup: LookupUser) {
  const id = field(value, '处理人', 120);
  const user = lookup(id);
  if (user?.status !== 'active') fail(400, '请选择已激活的人员');
  if (!canAccessEngineeringChanges(user)) fail(400, `${user.name || user.username || id}未开通工程变更权限`);
  return id;
}

export function readConfig(input: unknown, lookup: LookupUser, legacyDepartments?: ChangeConfig['departments']): ChangeConfig {
  const body = obj(input);
  const departments = legacyDepartments ?? readDepartmentConfig(body.departments, lookup);
  const pmc = activeUser(body.pmc, lookup);
  const warehouse = activeUser(body.warehouse, lookup);
  const origin = field(body.origin, '平台地址', 300, true);
  if (origin) {
    let url: URL;
    try { url = new URL(origin); } catch { fail(400, '请填写有效的平台地址'); }
    if (!['http:', 'https:'].includes(url.protocol) || ![url.origin, url.origin + '/'].includes(origin)) {
      fail(400, '平台地址须为 HTTP(S) 站点根地址');
    }
  }
  return { pmc, warehouse, departments, origin: origin.replace(/\/$/, '') };
}

function readDepartmentConfig(input: unknown, lookup: LookupUser) {
  if (!Array.isArray(input) || !input.length || input.length > 20) fail(400, '请设置 1–20 个会签部门');
  const departments = input.map(item => {
    const row = obj(item);
    return { name: field(row.name, '部门', 50), userId: activeUser(row.userId, lookup) };
  });
  if (new Set(departments.map(row => row.name)).size !== departments.length) fail(400, '部门名称不能重复');
  if (new Set(departments.map(row => row.userId)).size !== departments.length) fail(400, '各部门须指定不同审批人');
  return departments;
}

function toAssessment(change: EngineeringChange) {
  change.status = 'assessment';
}

function canFileScrap(user: ReturnType<LookupUser>) {
  return user?.status === 'active' && canAccessEngineeringChanges(user);
}

export function scrapDepartmentIssue(department: ScrapDepartment, lookup: LookupUser) {
  if (!department.supervisorId) return department.unavailableReason ?? '主管账号待核对';
  const supervisor = lookup(department.supervisorId);
  if (supervisor?.status !== 'active') return '主管账号未启用';
  if (!canAccessEngineeringChanges(supervisor)) return '主管未开通工程变更权限';
}

export function scrapMemberIds(department: string, departments: ScrapDepartments, lookup: LookupUser) {
  return departments().find(row => row.name === department)?.memberIds.filter(id => canFileScrap(lookup(id))) ?? [];
}

function startReview(change: EngineeringChange, body: Record<string, unknown>, now: string, lookup: LookupUser, departments: ScrapDepartments) {
  if (applicationMaterialsChanged(change) && body.materialsConfirmed !== true) {
    fail(400, '工程申请物料已变化，请重新核对本轮物料及处置方案');
  }
  const noImpact = body.noImpact === true;
  const keepDisposition = field(body.keepDisposition, '统一处置方式', 100, true);
  if (keepDisposition && (!keepDispositions.includes(keepDisposition) || noImpact || !Array.isArray(body.lines) || body.lines.length)) {
    fail(400, '统一处置方式无效或与报废明细冲突');
  }
  if ((noImpact || keepDisposition) && hasExecutedScrap(change)) fail(400, '已有报废记录，请核对并保留处置明细');
  const previous = change.rounds.at(-1);
  if (previous?.reviewers.some(row => row.siteCheck?.needsReview) && body.siteConfirmed !== true) {
    fail(400, '请确认已核对并汇总部门反馈的现场物料');
  }
  const known = new Map([...(previous ? roundAffectedMaterials(previous) : []), ...change.draft.materials].map(row => [row.id, row]));
  const materials = noImpact ? [] : readMaterials(body.materials).map(row => known.get(row.id) ?? row);
  if (!noImpact && !materials.length) fail(400, '请选择受影响物料，或确认无受影响库存及在制品');
  const lines = noImpact || keepDisposition ? [] : readAssessment(change, materials, body.lines);
  const noScrap = lines.every(row => units(row.scrap) === 0);
  const note = field(body.note, noImpact ? '无影响说明' : noScrap ? '无需报废原因' : '评估说明', 2000, !assessmentNoteRequired(!noScrap, keepDisposition));
  const selected = typeof body.scrapDepartment === 'string' ? body.scrapDepartment.trim() : undefined;
  const { hasRemaining, existing } = scrapRequestDecision(change, lines, selected);
  let department: ScrapDepartment | undefined;
  if (hasRemaining) {
    if (!selected) fail(400, '请选择报废开单部门');
    department = departments().find(row => row.name === selected);
    if (!department) fail(400, '报废开单部门已调整，请重新选择');
    const issue = scrapDepartmentIssue(department, lookup);
    if (issue) fail(400, `「${department.name}」${issue}，请联系管理员处理`);
  }
  const reviewers = change.assignment!.departments.map(row => ({ ...row, userId: activeUser(row.userId, lookup) }));
  change.rounds.push({ number: change.rounds.length + 1, note, at: now, lines, noImpact, ...(keepDisposition && { keepDisposition }), affectedMaterials: materials,
    draft: change.draft, reviewers, scrapDepartment: department?.name,
    qualityUserId: existing ? previous?.qualityUserId : department?.supervisorId, scrapRequest: existing });
  change.status = hasRemaining && !existing ? 'quality' : 'review';
}

function readScrapLines(change: EngineeringChange, input: unknown) {
  const round = latestRound(change);
  if (!Array.isArray(input) || input.length > round.lines.length) fail(400, '请填写报废明细');
  const totals = executed(change, true);
  const eligible = round.lines.flatMap((row, index) =>
    units(row.scrap) > (totals.get(allocationKey(row)) ?? 0) ? [index] : []);
  const indices = new Set<number>();
  const lines = input.map(item => {
    const row = obj(item);
    const index = row.line;
    if (typeof index !== 'number' || !eligible.includes(index) || indices.has(index)) fail(400, '报废行不在待处置范围或已重复');
    indices.add(index);
    return { allocation: round.lines[index], quantity: quantity(row.quantity) };
  });
  if (indices.size !== eligible.length) fail(400, '请逐项登记实际报废数量，未执行填 0');
  return lines;
}

function registerScrap(change: EngineeringChange, actor: Actor, body: Record<string, unknown>, now: string) {
  const lines = readScrapLines(change, body.lines);
  const evidence = field(body.evidence, '报废凭证', 2000);
  change.scrapMode = 'legacy';
  if (change.correction) change.records.at(-1)!.superseded = true;
  change.records.push({ round: latestRound(change).number, at: now, userId: actor.id, evidence, lines });
  change.correction = false;
  change.status = 'verify';
}

function recordAndVerify(change: EngineeringChange, actor: Actor, body: Record<string, unknown>, now: string) {
  const record: EngineeringChange['records'][number] = {
    round: latestRound(change).number, at: now, userId: actor.id, lines: readScrapLines(change, body.lines),
  };
  change.records.push(record);
  if (hasDifference(change)) {
    record.warehouseResult = 'difference';
    record.differenceReason = field(body.note, '数量差异原因', 2000);
    toAssessment(change);
    return record.differenceReason;
  }
  record.warehouseResult = 'closed';
  change.status = 'closed';
  return '';
}

function reassign(change: EngineeringChange, body: Record<string, unknown>, lookup: LookupUser, departments: ScrapDepartments) {
  const task = reassignableTasks(change).find(item => item.key === body.task);
  if (!task) fail(400, '请选择可改派的处理人');
  const id = activeUser(body.userId, lookup);
  if (id === task.userId) fail(400, '请选择新的处理人');
  const config = change.assignment!;
  if (task.key === 'quality') {
    const round = latestRound(change);
    if (round.scrapDepartment && !scrapMemberIds(round.scrapDepartment, departments, lookup).includes(id)) {
      fail(400, '请选择报废开单部门内已启用且有工程变更权限的人员');
    }
    round.qualityUserId = id;
  } else if (task.key === 'verify') {
    config.warehouse = id;
  } else if (task.key.startsWith('review-next:')) {
    const index = Number(task.key.split(':')[1]);
    if (id === change.creator) fail(400, '发起人不能接办会签');
    config.departments[index].userId = id;
    if (change.status === 'review') latestRound(change).reviewers[index].userId = id;
  } else if (task.key.startsWith('review:')) {
    const index = Number(task.key.split(':')[1]);
    const reviewers = latestRound(change).reviewers;
    if (id === change.creator) fail(400, '发起人不能接办会签');
    reviewers[index].userId = id;
    config.departments[index].userId = id;
  } else {
    config.pmc = id;
  }
  return `${task.title}｜${task.userId} → ${id}｜${field(body.note, '改派原因', 2000)}`;
}

function reviewTarget(change: EngineeringChange, actor: Actor, task: unknown) {
  const pending = tasks(change).filter(row => row.key.startsWith('review:') && row.userId === actor.id);
  if (task === undefined && pending.length > 1) fail(400, '请选择本次处理的会签部门');
  const target = task === undefined ? pending[0] : pending.find(row => row.key === task);
  if (!target) fail(403, '该会签部门当前未分派给你');
  return latestRound(change).reviewers[Number(target.key.split(':')[1])];
}

function checkSite(change: EngineeringChange, department: string, input: unknown): SiteCheck {
  const data = obj(input ?? {});
  if (data.kind === 'unrelated' && !needsSiteCheck(department)) return { kind: 'unrelated', lines: [] };
  if (data.kind === 'none') return { kind: 'none', lines: [] };
  if (data.kind === 'consume') {
    if (!canConsumeOnSite(latestRound(change))) fail(400, '本轮 PMC 已登记拟报废物料，不能选择自然消耗');
    return { kind: 'consume', lines: [] };
  }
  if ((data.kind !== 'keep' && data.kind !== 'scrap') || !Array.isArray(data.lines) ||
      !data.lines.length || data.lines.length > 100) fail(400, '请完成本部门现场物料核实');
  const round = latestRound(change);
  const linked = new Set(round.reviewers.flatMap(r => r.siteCheck?.lines.map(l => l.linkedLine) ?? []));
  const lines = data.lines.map(value => {
    const row = obj(value);
    const materials = readMaterials(row.materials);
    if (materials.length !== 1) fail(400, '每行请选择一种现场物料');
    const known = roundAffectedMaterials(round).find(m => m.id === materials[0].id);
    if (known) materials[0] = known;
    const count = quantity(row.quantity);
    const scrap = data.kind === 'scrap' ? quantity(row.scrap) : '0';
    if (!units(count) || units(scrap) > units(count)) fail(400, '现场数量须大于零，拟报废不能超过现场数量');
    const index = row.linkedLine;
    let linkedLine: number | undefined;
    if (index != null && units(scrap)) {
      if (typeof index !== 'number' || !Number.isInteger(index) || !round.lines[index] || linked.has(index) ||
        round.lines[index].materialId !== materials[0].id) fail(400, '关联明细无效或已被核实，请重新选择');
      linked.add(index);
      linkedLine = index;
    }
    return { materials, quantity: count, scrap, linkedLine, batch: field(row.batch, '批次', 120, true),
      location: field(row.location, '现场位置', 120), disposition: field(row.disposition, '处置说明', 500) };
  });
  if (data.kind === 'scrap' && !lines.some(l => units(l.scrap))) fail(400, '请填写拟报废数量');
  return { kind: data.kind, lines, needsReview: lines.some(l => units(l.scrap) && !siteMatches(l, round)) };
}

function approve(change: EngineeringChange, actor: Actor, task: unknown, note: string, now: string, input: unknown) {
  const row = reviewTarget(change, actor, task);
  row.siteCheck = checkSite(change, row.name, input);
  if (row.siteCheck.needsReview) fail(400, '存在新增或数量不符的现场物料，请退回 PMC 汇总');
  Object.assign(row, { decision: 'approved', note, at: now });
  if (latestRound(change).reviewers.every(item => item.decision === 'approved')) {
    if (hasDifference(change)) {
      change.scrapMode ??= change.records.length > 0 ? 'legacy' : 'warehouse';
      change.status = change.scrapMode === 'warehouse' ? 'verify' : 'scrap';
    } else {
      change.status = change.scrapMode !== 'warehouse' && hasExecutedScrap(change) ? 'verify' : 'closed';
    }
  }
  return [row.name, note].filter(Boolean).join(' · ');
}

function submittedAssignment(change: EngineeringChange, actor: Actor, config: ChangeConfig | null, lookup: LookupUser): ChangeConfig {
  const selected = change.draft.routing;
  if (!config) fail(409, '请管理员先维护会签部门和默认处理人');
  if (!selected?.departments.length) fail(400, '请为本单选择至少一个会签部门');
  const departments = selected.departments.map(name => {
    const department = config.departments.find(row => row.name === name);
    if (!department) fail(400, `会签部门「${name}」已调整，请重新选择`);
    if (department.userId === actor.id) fail(400, `你是「${name}」的审批人，请调整本单会签部门或联系管理员`);
    const supervisor = lookup(department.userId);
    if (supervisor?.status !== 'active') fail(400, `「${name}」的主管已停用，请联系管理员更新`);
    if (!canAccessEngineeringChanges(supervisor)) fail(400, `「${name}」的主管未开通工程变更权限`);
    return department;
  });
  return {
    departments, pmc: activeUser(selected.pmc || config.pmc, lookup),
    warehouse: activeUser(selected.warehouse || config.warehouse, lookup),
  };
}

export function applyAction(change: EngineeringChange, actor: Actor, body: Record<string, unknown>, now: string,
  lookup: LookupUser, configured: () => ChangeConfig | null, departments: ScrapDepartments) {
  const note = field(body.note, '处理说明', 2000, !['return', 'difference', 'correct'].includes(String(body.action)));
  switch (body.action) {
    case 'save':
      change.draft = readDraft(body.draft);
      change.title = change.draft.title;
      break;
    case 'submit': {
      const draft = change.draft;
      if (draft.changeType) {
        if (!draft.content?.trim() && !(draft.before && draft.after)) fail(400, '请填写变更前后或补充说明');
        if (!draft.effectiveMode || !draft.effective) fail(400, '请填写生效要求');
        const mode = draft.effectiveMode;
        if (['指定日期', '指定客户', '其他'].includes(mode)) {
          const value = draft.effective.slice(mode.length + 1);
          if (!draft.effective.startsWith(mode + '：') || !value.trim()) fail(400, '请补充生效条件');
          if (mode === '指定日期' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
            new Date(value).toISOString().slice(0, 10) !== value)) fail(400, '生效日期无效');
        } else if (mode !== draft.effective) fail(400, '生效方式和要求不一致');
      }
      if (!draft.title || !applicationContent(draft).trim()) fail(400, '请填写申请事项和申请内容');
      const previous = new Map(changeCcRecipients(change).map(row => [row.userId, row]));
      change.ccRecipients = draftCcUserIds(draft).map(value => {
        const userId = activeUser(value, lookup);
        if (userId === actor.id) fail(400, '请选择其他人员作为抄送人');
        return previous.get(userId) ?? { userId, generation: String(change.version + 1) };
      });
      delete change.cc;
      change.reviewMode ??= change.assignment || change.submittedAt || change.rounds.length ? 'parallel' : 'sequential';
      change.submittedAt = now;
      change.assignment = submittedAssignment(change, actor, configured(), lookup);
      toAssessment(change);
      break;
    }
    case 'assess': startReview(change, body, now, lookup, departments); break;
    case 'fileScrapRequest': change.status = 'review'; break;
    case 'approve': return approve(change, actor, body.task, note, now, body.siteCheck);
    case 'return': {
      if (body.target === 'engineering' && change.records.length) fail(400, '已有报废执行记录，请退回 PMC 修正处置方案');
      const row = change.status === 'review' ? reviewTarget(change, actor, body.task) : undefined;
      if (row) {
        row.siteCheck = checkSite(change, row.name, body.siteCheck);
        if (row.siteCheck.needsReview && body.target !== 'pmc') fail(400, '新增或变动的现场报废物料须退回 PMC');
        Object.assign(row, { decision: 'returned', note, at: now });
      }
      change.status = change.status === 'assessment' || body.target === 'engineering' ? 'draft' : 'assessment';
      return row ? `${row.name} · ${note}` : note;
    }
    case 'withdrawAssessment':
      if (!note) fail(400, '请填写撤回原因');
      latestRound(change).withdrawal = { actor: actor.id, at: now, note };
      toAssessment(change);
      break;
    case 'withdraw': change.status = 'draft'; break;
    case 'discard': change.status = 'discarded'; break;
    case 'record': registerScrap(change, actor, body, now); break;
    case 'recordAndVerify': return recordAndVerify(change, actor, body, now);
    case 'confirm': change.status = 'closed'; break;
    case 'difference': toAssessment(change); break;
    case 'correct': change.correction = true; change.status = 'scrap'; break;
    case 'reassign': return reassign(change, body, lookup, departments);
  }
  return note;
}
