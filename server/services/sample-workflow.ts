import { isRandomTorque, validMeasurement } from '../shared/sample-torque.ts';
import { SAMPLE_CLOSURE_RESULTS, SAMPLE_ENGINEERING, SAMPLE_SALES, hasSampleAccess } from '../shared/sample-access.ts';
import type { SampleLot, SampleAction, SampleAssignment, SampleAttachment, SampleBusiness, SampleConfig, SampleHistory, SampleItem, SampleRequest, SampleStatus } from '../../src/types/samples.ts';
import { fail, field, obj } from './engineering-change-rules.ts';
import { optional, resolveSampleItems, sampleDate, sampleFollowUp, sampleItems, sampleRecipient, sampleSchedule, sampleShippedOn, sampleTrackingNo } from './sample-fields.ts';
import type { SampleProductLookup } from './sample-fields.ts';

export interface SampleActor {
  id: string; name?: string; username?: string; role: string; permissions: string[]; status: string; wecomUserid?: string;
}
export type SampleLookup = (id: string) => SampleActor | null | undefined;
export interface Sample extends Omit<SampleRequest, 'salesId'> {
  id: string; number: string; version: number; round: number; status: SampleStatus;
  creatorId: string; intakeId?: string; makerId?: string; inspectorId?: string; reviewerId?: string; salesId?: string;
  lots?: SampleLot[];
  engineeringRegistration?: boolean;
  registrationNote?: string;
  createdAt: string; shippedOn?: string; business: SampleBusiness; attachments: SampleAttachment[]; history: SampleHistory[];
}

export const sampleSales = (user?: SampleActor | null) =>
  Boolean(user?.status === 'active' && hasSampleAccess(user) && user.permissions?.includes(SAMPLE_SALES));
export const sampleEngineer = (user?: SampleActor | null) =>
  Boolean(user?.status === 'active' && hasSampleAccess(user) && user.permissions?.includes(SAMPLE_ENGINEERING));
export const sampleAccess = (user: SampleActor) => user.status === 'active' && hasSampleAccess(user);
export const sampleAdmin = (user?: SampleActor | null) => user?.status === 'active' && user.role === 'admin';
export const canReadSampleBusiness = (user: SampleActor) => sampleAdmin(user) || sampleSales(user);
export const personName = (actor?: SampleActor | null) => actor?.name?.trim() || actor?.username || actor?.id;
export const canTakeOverSampleReview = (sample: Sample, user?: SampleActor | null): user is SampleActor =>
  Boolean(user && (sampleEngineer(user) || sampleAdmin(user)) && user.id !== sample.makerId && user.id !== sample.reviewerId);

export function sampleTask(sample: Sample) {
  const key = sample.status === 'in_production' ? 'pending_production' : sample.status;
  const assignments = {
    pending_intake: sample.intakeId, pending_production: sample.makerId, pending_inspection: undefined,
    pending_review: sample.reviewerId, pending_shipment: sample.salesId, shipped: sample.salesId, completed: undefined, cancelled: undefined,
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
  if (sample.engineeringRegistration) {
    return admin || sales || (sample.creatorId === actor.id && sampleEngineer(actor)) ? ['editRegistration'] : [];
  }
  if (status === 'cancelled') return [];
  if (!['shipped', 'completed'].includes(status) && (admin || intake || sales || maker || actor.id === sample.creatorId)) {
    result.push('editRequest', 'scrap', 'cancel');
  }
  if (status === 'pending_intake' && sample.intakeId === actor.id && signedActor) result.push('assign');
  if (status !== 'shipped' && status !== 'completed') {
    if (admin || intake || sales) result.push('setSchedule');
    if (status !== 'pending_intake' && (admin || intake || (maker && ['pending_production', 'in_production'].includes(status)))) {
      result.push('editTechnical');
    }
  }
  if (status === 'pending_production' && (maker || admin)) result.push('start');
  if ((status === 'pending_production' || status === 'in_production') && sample.makerId === actor.id && signedActor) result.push('finishProduction');
  if ((status === 'pending_production' || status === 'in_production') && sample.intakeId === actor.id && signedActor) result.push('delegateProduction');
  if (status === 'pending_review') {
    if (actor.id === sample.reviewerId && actor.id !== sample.makerId && signedActor) result.push('approve', 'returnReview');
    if (signedActor) result.push('reassignReview');
  }
  if (admin && reassignableSampleRoles(status).length) result.push('reassign');
  if (status === 'pending_shipment' && (signedActor || sales)) result.push('ship');
  if (status === 'shipped' || status === 'completed') {
    if (admin || sales || intake || maker || actor.id === sample.creatorId) result.push('editShipment');
    if (admin || sales) result.push('correctShipment');
  }
  if (status === 'shipped' && (admin || sales)) result.push('followUp', 'complete');
  return result;
}

export function eligibleEngineer(lookup: SampleLookup, input: unknown, label: string) {
  const id = field(input, label, 120);
  const user = lookup(id);
  if (!sampleEngineer(user) && !sampleAdmin(user)) fail(400, label + '须选择已开通样品工程权限的在职账号');
  return id;
}

export function selectSampleReviewer(sample: Sample, config: SampleConfig | null, lookup: SampleLookup, preferPrimary = false) {
  const first = preferPrimary ? [config?.reviewerId, sample.reviewerId] : [sample.reviewerId, config?.reviewerId];
  return [...first, ...(config?.backupIds ?? [])].find(id => {
    if (!id || id === sample.makerId) return false;
    const user = lookup(id);
    return sampleEngineer(user) || sampleAdmin(user);
  });
}

export function assignSampleReviewer(sample: Sample, config: SampleConfig, lookup: SampleLookup) {
  sample.reviewerId = selectSampleReviewer(sample, config, lookup);
  if (!sample.reviewerId) fail(400, '请在系统管理配置一名与制作人不同的可用审核人');
}

function resetRound(sample: Sample, config: SampleConfig, lookup: SampleLookup) {
  sample.round++;
  sample.reviewerId = selectSampleReviewer(sample, config, lookup, true);
  sample.status = 'pending_production';
  sample.items = sample.items.map(item => ({ ...item, ...(isRandomTorque(item.requestedTorque) && { actualTorque: undefined }), inspection: undefined, inspectionNote: undefined }));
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
    reason: optional(body.reason, '送样原因', 500), ...sampleSchedule(body, sample.sampleOn, sample.dueOn),
    recipient, items: resolveSampleItems(sampleItems(body.items, false), productLookup),
  });
}

function checkReady(items: SampleItem[], unassignedTorque?: string) {
  if (unassignedTorque) fail(400, '请先确认待分配的扭矩');
  if (items.some(item => !item.quantity)) fail(400, '请为每项填写数量');
}

function signedItems(previous: SampleItem[], submitted: unknown) {
  if (!Array.isArray(submitted) || submitted.length !== previous.length) fail(400, '请填写当前样品的制作结果');
  const rows = submitted.map((value, index) => {
    const old = previous[index];
    const input = obj(value);
    const changed = typeof input.model === 'string' && input.model.trim() !== old.model;
    if (!changed) return { ...old, ...input };
    // Carry over only the customer's request. Measurements must come from this signing.
    const { requestedTorque, spec, quantity, torqueSource } = old;
    return { requestedTorque, spec, quantity, torqueSource, ...input };
  });
  return sampleItems(rows, true).map((item, index) => {
    const old = previous[index];
    if (isRandomTorque(old.requestedTorque) && !item.requestedTorque) {
      fail(400, '第 ' + (index + 1) + ' 项请保留随机扭矩或填写指定扭矩');
    }
    if (isRandomTorque(item.requestedTorque) && !validMeasurement(item.actualTorque)) {
      fail(400, '第 ' + (index + 1) + ' 项为随机扭矩，请填写实际扭矩和单位');
    }
    for (const key of ['productId', 'partNo', 'actualModel', 'material'] as const) {
      if (item[key] !== old[key] && (item.model === old.model || item[key] !== undefined)) fail(400, '制作签字时不能直接修改商品绑定、料号或物料');
    }
    const changed = item.model !== old.model;
    return {
      ...item, productName: old.productName, productNumber: old.productNumber,
      torqueSource: item.requestedTorque === old.requestedTorque ? old.torqueSource : undefined,
      ...(changed && { productId: undefined, productName: undefined, productNumber: undefined,
        partNo: undefined, actualModel: undefined, material: undefined }),
    };
  });
}

export function reassignableSampleRoles(status: SampleStatus): SampleAssignment[] {
  if (status === 'completed' || status === 'cancelled') return [];
  if (status === 'pending_intake') return ['intake', 'sales'];
  if (status === 'pending_production' || status === 'in_production') return ['maker', 'sales'];
  return ['sales'];
}

const assignmentFields = { intake: 'intakeId', maker: 'makerId', sales: 'salesId' } as const;

function reassign(sample: Sample, body: Record<string, unknown>, config: SampleConfig, lookup: SampleLookup, note?: string,
  preserveIntake = false) {
  const target = body.target as SampleAssignment;
  if (!reassignableSampleRoles(sample.status).includes(target)) fail(400, '该环节目前不能改派');
  field(note, '改派原因', 1000);
  const id = target === 'sales' ? field(body.userId, '跟单负责人', 120) : eligibleEngineer(lookup, body.userId, '接手人员');
  if (target === 'sales' && !sampleSales(lookup(id))) fail(400, '请选择有样品业务权限的跟单负责人');
  const key = assignmentFields[target];
  if (sample[key] === id) fail(400, '请选择其他处理人');
  sample[key] = id;
  if (target === 'maker') {
    if (!preserveIntake) sample.intakeId = id;
    assignSampleReviewer(sample, config, lookup);
  } else if (target === 'intake' && sample.makerId) {
    sample.makerId = id;
    assignSampleReviewer(sample, config, lookup);
  }
}

function productionIdentity(item: SampleItem) {
  return JSON.stringify([item.model, item.requestedTorque, item.spec]);
}

function demand(item: SampleItem) {
  return JSON.stringify([productionIdentity(item), item.quantity]);
}

// Old signed orders have no production ledger. Derive their opening balance only once.
export function sampleLots(sample: Sample): SampleLot[] {
  if (sample.lots) return sample.lots;
  const signed = sample.history.some(row => row.round === sample.round && row.signature === 'production');
  return sample.items.map(({ model, requestedTorque, quantity = 0 }, index) => ({
    index, model, requestedTorque, quantity, round: sample.round, produced: signed ? quantity : 0, scrapped: 0,
  }));
}

function reviseLots(sample: Sample, previous: SampleItem[], config: SampleConfig, lookup: SampleLookup) {
  if (JSON.stringify(previous.map(demand)) === JSON.stringify(sample.items.map(demand))) return;
  if (['pending_inspection', 'pending_review', 'pending_shipment', 'in_production'].includes(sample.status)) {
    resetRound(sample, config, lookup);
  }
  reconcileLots(sample, previous);
}

function reconcileLots(sample: Sample, previous: SampleItem[], fixedRows = false) {
  const available = new Set(sample.items.map((_, index) => index));
  const retained = (sample.lots ?? []).filter(lot => {
    if (lot.index === undefined) return true;
    const prior = previous[lot.index];
    const candidates = fixedRows ? [lot.index] : [...available];
    const next = candidates.find(i => demand(sample.items[i]) === demand(prior)) ??
      candidates.find(i => productionIdentity(sample.items[i]) === productionIdentity(prior));
    if (next === undefined) {
      delete lot.index;
      return lot.produced > 0;
    }
    available.delete(next);
    lot.index = next;
    lot.quantity = sample.items[next].quantity ?? 0;
    return true;
  });
  for (const index of available) {
    const { model, requestedTorque, quantity = 0 } = sample.items[index];
    retained.push({ index, model, requestedTorque, quantity, round: sample.round, produced: 0, scrapped: 0 });
  }
  sample.lots = retained;
}

function recordScrap(sample: Sample, body: Record<string, unknown>, cancel: boolean, config: SampleConfig, lookup: SampleLookup) {
  const rows = body.scraps ?? [];
  const lots = sampleLots(sample);
  if (!Array.isArray(rows) || rows.length > lots.length) fail(400, '请核对报废明细');
  let changed = false;
  let shortage = false;
  lots.forEach((lot, i) => {
    const row = obj(rows[i] ?? {});
    const count = row.count ?? 0;
    const made = row.produced ?? lot.produced;
    const editable = lot.index !== undefined && ['pending_production', 'in_production'].includes(sample.status);
    if (typeof made !== 'number' || !Number.isSafeInteger(made) || made < lot.produced ||
      (made !== lot.produced && (!editable || made > lot.quantity + lot.scrapped))) fail(400, '请核对实际已制作数量');
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > made - lot.scrapped) {
      fail(400, '本次报废不能超过已制作且尚未报废的数量');
    }
    lot.produced = made;
    lot.scrapped += count;
    if (count) {
      changed = true;
      if (lot.index !== undefined && made - lot.scrapped < lot.quantity) shortage = true;
    }
  });
  if (!changed && !cancel) fail(400, '请填写本次报废数量');
  sample.lots = lots;
  if (cancel) sample.status = 'cancelled';
  else if (shortage && !['pending_production', 'pending_intake'].includes(sample.status)) resetRound(sample, config, lookup);
}

export function applySampleAction(sample: Sample, actor: SampleActor, action: SampleAction, body: Record<string, unknown>,
  config: SampleConfig, lookup: SampleLookup, productLookup: SampleProductLookup, today: string) {
  const note = optional(body.note, '操作说明', 1000);
  const round = sample.round;
  let signature: SampleHistory['signature'];
  let followUp: SampleHistory['followUp'];
  switch (action) {
    case 'assign':
      sample.makerId = eligibleEngineer(lookup, sample.makerId ?? sample.intakeId, '接单／制作人');
      assignSampleReviewer(sample, config, lookup);
      sample.status = 'pending_production';
      break;
    case 'scrap':
    case 'cancel':
      field(note, action === 'cancel' ? '取消原因' : '报废原因', 1000);
      recordScrap(sample, body, action === 'cancel', config, lookup);
      break;
    case 'editRequest': {
      const previous = sample.items;
      sample.lots = sampleLots(sample);
      requestFields(sample, body, actor, lookup, productLookup);
      const available = new Set(previous);
      sample.items = sample.items.map(item => {
        const source = [...available].find(old => demand(old) === demand(item)) ??
          [...available].find(old => productionIdentity(old) === productionIdentity(item));
        if (!source) return item;
        available.delete(source);
        return { ...source, ...item };
      });
      reviseLots(sample, previous, config, lookup);
      break;
    }
    case 'editTechnical': {
      const items = resolveSampleItems(sampleItems(body.items, true), productLookup).map((item, i) => {
        const old = sample.items[i];
        if (!old || productionIdentity(old) !== productionIdentity(item)) return item;
        return { ...item, categoryKey: old.categoryKey, categoryName: old.categoryName,
          parameters: old.parameters, parameterLabels: old.parameterLabels };
      });
      const pending = body.resolveLegacyTorque === true ? undefined : sample.unassignedTorque;
      if (JSON.stringify(sampleItems(sample.items, true)) === JSON.stringify(items) && sample.unassignedTorque === pending) break;
      const previous = sample.items;
      sample.lots = sampleLots(sample);
      if (['pending_review', 'pending_shipment', 'pending_inspection'].includes(sample.status)) {
        if (!note) fail(400, '请填写技术变更原因');
        resetRound(sample, config, lookup);
      }
      sample.items = items;
      reviseLots(sample, previous, config, lookup);
      sample.unassignedTorque = pending;
      break;
    }
    case 'setSchedule':
      sample.dueOn = sampleDate(body.dueOn, '预计送样日期');
      break;
    case 'start':
      checkReady(sample.items, sample.unassignedTorque);
      sample.status = 'in_production';
      break;
    case 'finishProduction': {
      if (body.confirm !== true) fail(400, '请确认由本人制作签字');
      const previous = sample.items;
      const items = signedItems(previous, body.items ?? previous);
      checkReady(items, sample.unassignedTorque);
      if (items.some(item => !item.categoryKey)) fail(400, '请为每项样品选择产品分类');
      sample.lots = sampleLots(sample);
      sample.items = items;
      reconcileLots(sample, previous, true);
      for (const lot of sample.lots) {
        if (lot.index === undefined) continue;
        lot.quantity = items[lot.index].quantity!;
        lot.produced = Math.max(lot.produced, lot.quantity + lot.scrapped);
        if (!Number.isSafeInteger(lot.produced)) fail(400, '累计制作数量过大');
      }
      sample.reviewerId = selectSampleReviewer(sample, config, lookup);
      sample.status = 'pending_review';
      signature = 'production';
      break;
    }
    case 'approve':
      if (body.confirm !== true) fail(400, '请确认由本人审核签字');
      if (!sample.history.some(row => row.round === round && row.signature === 'production' && row.actorId === sample.makerId)) {
        fail(409, '当前轮次制作签字不完整');
      }
      sample.status = 'pending_shipment';
      signature = 'review';
      break;
    case 'returnReview':
      field(note, '退回原因', 1000);
      resetRound(sample, config, lookup);
      break;
    case 'reassignReview': {
      const reviewerId = field(body.userId, '审核人', 120);
      if (reviewerId === sample.makerId) fail(400, '审核人须与制作人不同');
      if (!canTakeOverSampleReview(sample, lookup(reviewerId))) {
        fail(400, '请选择其他已启用的管理员或拥有样品工程权限的人员');
      }
      field(note, '改派原因', 1000);
      sample.reviewerId = reviewerId;
      break;
    }
    case 'reassign':
      reassign(sample, body, config, lookup, note);
      break;
    case 'delegateProduction':
      reassign(sample, { target: 'maker', userId: body.userId }, config, lookup, note, true);
      break;
    case 'ship':
      if (!sample.history.some(row => row.round === round && row.signature === 'review')) fail(409, '当前轮次尚未审核签字');
      sample.business.trackingNo = sampleTrackingNo(body.trackingNo);
      sample.shippedOn = sampleShippedOn(body.shippedOn, today);
      sample.status = 'shipped';
      break;
    case 'correctShipment': {
      field(note, '更正原因', 1000);
      const submitted = optional(body.trackingNo, '顺丰单号', 160);
      const trackingNo = submitted === sample.business.trackingNo ? submitted : sampleTrackingNo(submitted);
      const shippedOn = sampleShippedOn(body.shippedOn, today, true);
      if (trackingNo === sample.business.trackingNo && shippedOn === sample.shippedOn) fail(400, '顺丰单号和实际寄出日没有变化');
      sample.business.trackingNo = trackingNo;
      sample.shippedOn = shippedOn;
      break;
    }
    case 'followUp':
      followUp = sampleFollowUp(body, today);
      sample.business = { ...sample.business, ...followUp };
      break;
    case 'complete': {
      const closureResult = SAMPLE_CLOSURE_RESULTS.find(result => result === body.closureResult);
      if (!closureResult) fail(400, '请选择结案结果');
      const closureNote = optional(body.closureNote, '结案说明', 1000);
      if (closureResult === '其他' && !closureNote) fail(400, '请填写结案说明');
      sample.business = { ...sample.business, closureResult, closureNote, nextFollowUpOn: undefined };
      sample.status = 'completed';
      break;
    }
  }
  return { round, note, signature, followUp };
}
