import { SAMPLE_ENGINEERING, SAMPLE_SALES, hasSampleAccess } from '../shared/sample-access.ts';
import type { SampleAction, SampleAssignment, SampleAttachment, SampleBusiness, SampleConfig, SampleHistory, SampleItem, SampleRequest, SampleStatus } from '../../src/types/samples.ts';
import { fail, field } from './engineering-change-rules.ts';
import { optional, resolveSampleItems, sampleBusiness, sampleDate, sampleItems, sampleRecipient, sampleSchedule } from './sample-fields.ts';
import type { SampleProductLookup } from './sample-fields.ts';

export interface SampleActor {
  id: string; name?: string; username?: string; role: string; permissions: string[]; status: string; wecomUserid?: string;
}
export type SampleLookup = (id: string) => SampleActor | null | undefined;
export interface Sample extends Omit<SampleRequest, 'salesId'> {
  id: string; number: string; version: number; round: number; status: SampleStatus;
  creatorId: string; intakeId?: string; makerId?: string; inspectorId?: string; reviewerId?: string; salesId?: string;
  engineeringRegistration?: boolean;
  createdAt: string; shippedOn?: string; business: SampleBusiness; attachments: SampleAttachment[]; history: SampleHistory[];
}

export const sampleSales = (user?: SampleActor | null) =>
  Boolean(user?.status === 'active' && hasSampleAccess(user) && user.permissions?.includes(SAMPLE_SALES));
export const sampleEngineer = (user?: SampleActor | null) =>
  Boolean(user?.status === 'active' && hasSampleAccess(user) && user.permissions?.includes(SAMPLE_ENGINEERING));
export const sampleAccess = (user: SampleActor) => user.status === 'active' && hasSampleAccess(user);
export const sampleAdmin = (user?: SampleActor | null) => user?.status === 'active' && user.role === 'admin';
export const canReadSampleBusiness = (user: SampleActor) => sampleAdmin(user) || sampleSales(user);
export const personName = (actor?: SampleActor | null) => actor?.name || actor?.username || actor?.id;

export function sampleTask(sample: Sample) {
  const key = sample.status === 'in_production' ? 'pending_production' : sample.status;
  const assignments = {
    pending_intake: sample.intakeId, pending_production: sample.makerId, pending_inspection: sample.inspectorId,
    pending_review: sample.reviewerId, pending_shipment: sample.salesId, shipped: sample.salesId, completed: undefined,
  };
  const userId = assignments[key];
  return userId ? { key, userId, dueOn: key === 'shipped' ? sample.business.nextFollowUpOn : sample.dueOn } : undefined;
}

export function actionsFor(sample: Sample, actor: SampleActor): SampleAction[] {
  if (!sampleAccess(actor)) return [];
  const { status } = sample;
  const intake = sample.intakeId === actor.id && sampleEngineer(actor);
  const sales = sample.salesId === actor.id && sampleSales(actor);
  const maker = sample.makerId === actor.id && sampleEngineer(actor);
  const admin = sampleAdmin(actor);
  const signedActor = sampleEngineer(actor) || admin;
  const result: SampleAction[] = [];
  if (status === 'pending_intake' && (admin || intake || sales || actor.id === sample.creatorId)) result.push('editRequest');
  if ((status === 'pending_intake' || status === 'pending_production') && (admin || intake)) result.push('assign');
  if (status !== 'shipped' && status !== 'completed') {
    if (admin || intake || sales) result.push('setSchedule');
    if (status !== 'pending_intake' && (admin || intake || (maker && ['pending_production', 'in_production'].includes(status)))) {
      result.push('editTechnical');
    }
  }
  if (status === 'pending_production' && (maker || admin)) result.push('start');
  if ((status === 'pending_production' || status === 'in_production') && sample.makerId === actor.id && signedActor) result.push('finishProduction');
  if (status === 'pending_inspection' && actor.id === sample.inspectorId && signedActor) result.push('inspect');
  if (status === 'pending_review') {
    if (actor.id === sample.reviewerId && signedActor) result.push('approve', 'returnReview');
    if (admin) result.push('reassignReview');
  }
  if (admin && reassignableSampleRoles(status).length) result.push('reassign');
  if (status === 'pending_shipment' && (admin || sales)) result.push('ship');
  if (status === 'shipped' && (admin || sales)) result.push('followUp', 'complete');
  return result;
}

export function eligibleEngineer(lookup: SampleLookup, input: unknown, label: string) {
  const id = field(input, label, 120);
  const user = lookup(id);
  if (!sampleEngineer(user) && !sampleAdmin(user)) fail(400, label + '须选择已开通样品工程权限的在职账号');
  return id;
}

function assertIndependent(sample: Sample, reviewerId: string) {
  if (reviewerId === sample.makerId || reviewerId === sample.inspectorId) fail(400, '审核人须与制作人、检验人不同');
}

function resetRound(sample: Sample, config: SampleConfig) {
  sample.round++;
  sample.reviewerId = [config.reviewerId, sample.reviewerId].find(id =>
    id && id !== sample.makerId && id !== sample.inspectorId);
  sample.status = 'pending_production';
  sample.items = sample.items.map(item => ({ ...item, inspection: undefined, inspectionNote: undefined }));
}

function requestFields(sample: Sample, body: Record<string, unknown>, actor: SampleActor, lookup: SampleLookup,
  productLookup: SampleProductLookup) {
  const salesId = optional(body.salesId, '跟单负责人', 120) ?? sample.salesId;
  if (salesId !== sample.salesId && !sampleAdmin(actor) && actor.id !== sample.creatorId && actor.id !== sample.salesId) fail(403, '无权修改跟单负责人');
  if (!salesId || !sampleSales(lookup(salesId))) fail(400, '请选择有样品业务权限的跟单负责人');
  const recipient = sampleRecipient(body.recipient, true);
  if (!canReadSampleBusiness(actor)) recipient.email = sample.recipient.email;
  Object.assign(sample, {
    salesId, customer: optional(body.customer, '客户名称') ?? fail(400, '请填写客户名称'), project: optional(body.project, '项目单号', 120),
    reason: optional(body.reason, '送样原因', 500), ...sampleSchedule(body, sample.sampleOn),
    recipient, items: resolveSampleItems(sampleItems(body.items, false), productLookup),
  });
}

function checkReady(items: SampleItem[], unassignedTorque?: string) {
  if (unassignedTorque) fail(400, '请先确认待分配的扭矩');
  if (items.some(item => !item.quantity)) fail(400, '请为每项填写数量');
}

function productionSpec(item: SampleItem) {
  const { model, requestedTorque, torqueSource, spec, quantity, actualModel, partNo, productId } = item;
  return JSON.stringify({ model, requestedTorque, torqueSource, spec, quantity, actualModel, partNo, productId });
}

export function reassignableSampleRoles(status: SampleStatus): SampleAssignment[] {
  if (status === 'completed') return [];
  if (status === 'pending_intake') return ['intake', 'sales'];
  if (status === 'pending_production' || status === 'in_production') return ['maker', 'inspector', 'sales'];
  if (status === 'pending_inspection') return ['inspector', 'sales'];
  return ['sales'];
}

const assignmentFields = { intake: 'intakeId', maker: 'makerId', inspector: 'inspectorId', sales: 'salesId' } as const;

function reassign(sample: Sample, body: Record<string, unknown>, lookup: SampleLookup, note?: string) {
  const target = body.target as SampleAssignment;
  if (!reassignableSampleRoles(sample.status).includes(target)) fail(400, '该环节目前不能改派');
  field(note, '改派原因', 1000);
  const id = target === 'sales' ? field(body.userId, '跟单负责人', 120) : eligibleEngineer(lookup, body.userId, '接手人员');
  if (target === 'sales' && !sampleSales(lookup(id))) fail(400, '请选择有样品业务权限的跟单负责人');
  const key = assignmentFields[target];
  if (sample[key] === id) fail(400, '请选择其他处理人');
  sample[key] = id;
  if (sample.reviewerId) assertIndependent(sample, sample.reviewerId);
}

function inspect(sample: Sample, body: Record<string, unknown>, config: SampleConfig, note?: string) {
  const results = body.results;
  if (!Array.isArray(results) || results.length !== sample.items.length || results.some(result => result !== 'pass' && result !== 'fail')) {
    fail(400, '请逐项填写检验结果');
  }
  const notes = Array.isArray(body.inspectionNotes) ? body.inspectionNotes : [];
  sample.items.forEach((item, index) => {
    item.inspection = results[index];
    item.inspectionNote = optional(notes[index], '检验备注', 500);
  });
  const inspected = sample.items.map(item => ({ ...item }));
  if (results.includes('fail')) {
    if (!note) fail(400, '请填写不合格原因');
    resetRound(sample, config);
  } else {
    assertIndependent(sample, sample.reviewerId ?? config.reviewerId);
    sample.status = 'pending_review';
  }
  return inspected;
}

export function applySampleAction(sample: Sample, actor: SampleActor, action: SampleAction, body: Record<string, unknown>,
  config: SampleConfig, lookup: SampleLookup, productLookup: SampleProductLookup, today: string) {
  const note = optional(body.note, '操作说明', 1000);
  const round = sample.round;
  let signature: SampleHistory['signature'];
  let inspected: SampleItem[] | undefined;
  switch (action) {
    case 'assign':
      sample.makerId = eligibleEngineer(lookup, body.makerId, '制作人');
      sample.inspectorId = eligibleEngineer(lookup, body.inspectorId, '检验人');
      sample.reviewerId ??= config.reviewerId;
      eligibleEngineer(lookup, sample.reviewerId, '主审核人');
      assertIndependent(sample, sample.reviewerId);
      sample.status = 'pending_production';
      break;
    case 'editRequest':
      requestFields(sample, body, actor, lookup, productLookup);
      break;
    case 'editTechnical': {
      const items = resolveSampleItems(sampleItems(body.items, true), productLookup);
      const pending = body.resolveLegacyTorque === true ? undefined : sample.unassignedTorque;
      if (JSON.stringify(sampleItems(sample.items, true)) === JSON.stringify(items) && sample.unassignedTorque === pending) break;
      if (['pending_inspection', 'pending_review', 'pending_shipment'].includes(sample.status)) {
        if (!note) fail(400, '请填写技术变更原因');
        resetRound(sample, config);
      }
      sample.items = items;
      sample.unassignedTorque = pending;
      break;
    }
    case 'setSchedule':
      sample.dueOn = sampleDate(body.dueOn, '预计出货日');
      break;
    case 'start':
      checkReady(sample.items, sample.unassignedTorque);
      sample.items = resolveSampleItems(sample.items, productLookup, true);
      sample.status = 'in_production';
      break;
    case 'finishProduction': {
      field(note, '制作备注', 1000);
      if (sample.status === 'pending_production') {
        checkReady(sample.items, sample.unassignedTorque);
        sample.items = resolveSampleItems(sample.items, productLookup, true);
      }
      const items = sampleItems(body.items ?? sample.items, true);
      if (JSON.stringify(items.map(productionSpec)) !== JSON.stringify(sample.items.map(productionSpec))) {
        fail(400, '签字前请先通过「更新制作要求」保存型号、规格或数量变更');
      }
      sample.items = items.map((item, index) => ({
        ...item, productName: sample.items[index].productName, productNumber: sample.items[index].productNumber,
      }));
      sample.status = 'pending_inspection';
      signature = 'production';
      break;
    }
    case 'inspect':
      inspected = inspect(sample, body, config, note);
      signature = 'inspection';
      break;
    case 'approve':
      assertIndependent(sample, actor.id);
      if (!sample.history.some(row => row.round === round && row.signature === 'production') ||
        !sample.history.some(row => row.round === round && row.signature === 'inspection') ||
        sample.items.some(item => item.inspection !== 'pass')) fail(409, '当前轮次制作及检验签字不完整');
      sample.status = 'pending_shipment';
      signature = 'review';
      break;
    case 'returnReview':
      field(note, '退回原因', 1000);
      resetRound(sample, config);
      break;
    case 'reassignReview': {
      const reviewerId = eligibleEngineer(lookup, body.userId, '审核人');
      if (![config.reviewerId, ...config.backupIds].includes(reviewerId) || reviewerId === sample.reviewerId) {
        fail(400, '请选择已配置的其他审核人');
      }
      field(note, '改派原因', 1000);
      assertIndependent(sample, reviewerId);
      sample.reviewerId = reviewerId;
      break;
    }
    case 'reassign':
      reassign(sample, body, lookup, note);
      break;
    case 'ship':
      if (!sample.history.some(row => row.round === round && row.signature === 'review')) fail(409, '当前轮次尚未审核签字');
      sample.business.trackingNo = field(body.trackingNo, '顺丰单号', 160);
      sample.shippedOn = sampleDate(body.shippedOn, '寄样日期') ?? today;
      sample.status = 'shipped';
      break;
    case 'followUp':
      sample.business = { trackingNo: sample.business.trackingNo, ...sampleBusiness(body) };
      break;
    case 'complete':
      sample.status = 'completed';
      break;
  }
  return { round, note, signature, inspected };
}
