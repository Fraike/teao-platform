import type { Sample, SampleActor } from './sample-workflow.ts';
import { actionsFor, canReadSampleBusiness, sampleLots } from './sample-workflow.ts';
import { fail, field, obj } from './engineering-change-rules.ts';
import { optional, resolveSampleItems, sampleItems, sampleRecipient, sampleShippedOn, sampleTrackingNo } from './sample-fields.ts';
import type { SampleProductLookup } from './sample-fields.ts';

function correctedItems(sample: Sample, raw: unknown, lookup: SampleProductLookup) {
  const items = sampleItems(raw, false);
  const used = new Set<number>();
  return items.map((item, index) => {
    if (!item.quantity) fail(400, '请为每项样品填写数量');
    const link = obj((raw as unknown[])[index]).sourceLine;
    const line = typeof link === 'string' ? Number(link) - 1 : -1;
    const old = sample.items[line];
    if (link != null && (!Number.isInteger(line) || !old || used.has(line))) fail(400, '原样品行无效或重复，请重新打开单据');
    if (link != null) used.add(line);
    // Never transfer measurements by position after a removal or a model change.
    if (old && item.model === old.model && item.requestedTorque === old.requestedTorque && item.spec === old.spec) {
      return { ...old, quantity: item.quantity };
    }
    const productId = old && item.model !== old.model && item.productId === old.productId ? undefined : item.productId;
    return resolveSampleItems([{ ...item, productId, torqueSource: undefined }], lookup)[0];
  });
}

export function editShippedSample(sample: Sample, actor: SampleActor, body: Record<string, unknown>, today: string, lookup: SampleProductLookup) {
  const note = field(body.note, '更正原因', 1000);
  const recipient = sampleRecipient(body.recipient, true);
  if (!canReadSampleBusiness(actor)) recipient.email = sample.recipient.email;
  if (body.trackingNo !== undefined) {
    if (!actionsFor(sample, actor).includes('correctShipment')) fail(403, '无权修改顺丰单号');
    if (body.trackingNo !== sample.business.trackingNo) sample.business.trackingNo = sampleTrackingNo(body.trackingNo);
  }
  const items = correctedItems(sample, body.items, lookup);
  // Old orders without a ledger must keep the signed quantities, even after a correction.
  if (!sample.lots && JSON.stringify(items) !== JSON.stringify(sample.items)) sample.lots = sampleLots(sample);
  Object.assign(sample, {
    items, recipient, customer: field(body.customer, '客户名称', 240),
    project: optional(body.project, '客户项目号', 120), reason: optional(body.reason, '送样原因', 500),
    shippedOn: sampleShippedOn(body.shippedOn, today, true),
  });
  return note;
}
