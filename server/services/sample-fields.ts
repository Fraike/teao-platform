import { fail, field, obj } from './engineering-change-rules.ts';
import type { SampleBusiness, SampleItem, SampleProduct, SampleRecipient } from '../../src/types/samples.ts';
import { nextSampleDate, SAMPLE_EMAIL_PATTERN, validSamplePhone } from '../shared/sample-access.ts';

export type SampleProductLookup = (id: string) => SampleProduct | undefined;

export function optional(value: unknown, label: string, max = 240) {
  if (value != null && typeof value !== 'string') fail(400, label + '格式无效');
  return field(value, label, max, true) || undefined;
}

export function sampleDate(value: unknown, label: string) {
  const date = optional(value, label, 10);
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
    || new Date(date).toISOString().slice(0, 10) !== date)) fail(400, label + '无效');
  return date;
}

export function sampleRecipient(input: unknown, required = false): SampleRecipient {
  const row = obj(input ?? {});
  const name = optional(row.name, '收件人', 100), phone = optional(row.phone, '电话', 60);
  const email = optional(row.email, '邮箱', 160);
  if (required && (!name || !phone)) fail(400, '请填写收件人和电话');
  if (phone && !validSamplePhone(phone)) fail(400, '电话格式无效');
  if (email && !SAMPLE_EMAIL_PATTERN.test(email)) fail(400, '邮箱格式无效');
  return { name, phone, address: optional(row.address, '地址', 500), email };
}

export function sampleSchedule(input: Record<string, unknown>, fallback?: string) {
  const sampleOn = sampleDate(input.sampleOn, '送样日期') ?? fallback;
  return { sampleOn, dueOn: sampleDate(input.dueOn, '预计出货日') ?? (sampleOn ? nextSampleDate(sampleOn) : undefined) };
}

export function sampleItems(input: unknown, engineering: boolean): SampleItem[] {
  if (!Array.isArray(input) || !input.length || input.length > 40) fail(400, '请填写 1–40 行样品明细');
  return input.map(entry => {
    const row = obj(entry);
    const quantity = row.quantity ?? undefined;
    if (quantity !== undefined && (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity <= 0)) {
      fail(400, '数量须为正整数');
    }
    const common = {
      model: field(row.model, '需求型号', 100), requestedTorque: optional(row.requestedTorque, '需求扭矩', 80),
      torqueSource: optional(row.torqueSource, '扭矩原词', 160), spec: optional(row.spec, '需求规格', 500), quantity,
      productId: optional(row.productId, '商品', 120),
      productName: optional(row.productName, '商品名称', 400), productNumber: optional(row.productNumber, '商品料号', 120),
    };
    if (!engineering) return common;
    return {
      ...common, actualModel: optional(row.actualModel, '制作型号', 100), partNo: optional(row.partNo, '料号', 100),
      actualTorque: optional(row.actualTorque, '实际扭矩', 80), oilType: optional(row.oilType, '油型', 100),
      oilAmount: optional(row.oilAmount, '油量', 80), material: optional(row.material, '物料', 500),
      weldDelay: optional(row.weldDelay, '焊接延迟', 80), weldTime: optional(row.weldTime, '焊接时间', 80),
      pressure: optional(row.pressure, '超声气压', 80), weldHeight: optional(row.weldHeight, '焊接高度', 80),
    };
  });
}

export function resolveSampleItems(items: SampleItem[], lookup: SampleProductLookup, required = false) {
  const resolved = new Map<string, SampleProduct>();
  return items.map(item => {
    if (!item.productId) {
      if (required) fail(400, '开工前请为每项明细选择商品');
      return { ...item, productName: undefined, productNumber: undefined };
    }
    const product = resolved.get(item.productId) ?? lookup(item.productId);
    if (!product) fail(400, '该商品当前不可用，请重新选择');
    resolved.set(item.productId, product);
    return { ...item, productId: product.id, productName: product.name, productNumber: product.number };
  });
}

export function sampleBusiness(row: Record<string, unknown>): Omit<SampleBusiness, 'trackingNo'> {
  return {
    followedOn: sampleDate(row.followedOn, '跟进日期'), nextFollowUpOn: sampleDate(row.nextFollowUpOn, '下次跟进日'),
    result: optional(row.result, '跟进结果', 240), feedback: optional(row.feedback, '客户反馈', 1000),
    remark: optional(row.remark, '业务备注', 1000),
  };
}
