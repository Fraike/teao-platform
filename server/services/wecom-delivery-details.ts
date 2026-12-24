import type { Express } from 'express';
import type { SampleActor } from './sample-workflow.ts';
import type { createSampleStore } from './samples.ts';
import type { createEngineeringChangeStore } from './engineering-changes.ts';
import { inventoryCountEligible, type createInventoryCountStore } from './inventory-counts.ts';
import { sampleMessageTitle, taskAllowed } from './sample-tasks.ts';
import { canAccessEngineeringChanges } from '../shared/engineering-change-content.ts';
import { requestDeliveryRetry, visibleFailure } from './wecom-delivery-alerts.ts';
import { fail } from './engineering-change-rules.ts';
import { isReleaseMaintenance } from './release-maintenance.js';
import { pushAllowed } from './push-settings.ts';
import { getUserById } from './users.js';

type Worker = { wake: () => void };
interface Delivery {
  stage: string;
  recipient?: string;
  recipientId?: string;
  customer?: string;
  current?: boolean;
  eligible?: boolean;
  status?: string;
  note?: string;
  enqueue?: () => boolean;
  wake?: () => void;
  hideLink?: boolean;
}
type Inspect = (key: string, actor: SampleActor, recipientId?: string) => Delivery | undefined;
const expired = '原待办已处理或已改派，无需重新推送。';

export function registerSampleDelivery(app: Express, store: ReturnType<typeof createSampleStore>, worker: Worker) {
  const inspect: Inspect = (key, actor, recipientId) => {
    if (key.startsWith('review-summary:')) return { stage: '样品待审汇总', recipientId,
      note: '每日汇总以当时的待办为准，请核对当前待审核清单。', hideLink: actor.id !== recipientId };
    const message = store.tasks.delivery(key);
    if (!message) return;
    const detail = store.detail(actor, message.sampleId);
    return {
      stage: sampleMessageTitle(message), customer: detail.customer, recipientId: message.userId,
      status: message.status, current: store.tasks.current(message),
      eligible: taskAllowed(message.key, getUserById(message.userId)),
      enqueue: () => store.tasks.retryDelivery(message), wake: worker.wake,
    };
  };
  app.locals.sampleDelivery = inspect;
}

export function registerChangeDelivery(app: Express, store: ReturnType<typeof createEngineeringChangeStore>, worker: Worker) {
  const inspect: Inspect = (key, actor) => {
    const message = store.delivery(key);
    if (!message) return;
    store.get(actor, message.changeId);
    if (message.task === 'closure') return { stage: '工程变更结案公告', recipient: '企业微信群',
      note: '请管理员核对群记录后，在变更详情中处理公告补发。' };
    return {
      stage: message.content.split('\n')[0].replace(/[【】]/g, ''), recipientId: message.userId,
      status: message.status, current: store.messageCurrent(message),
      eligible: canAccessEngineeringChanges(getUserById(message.userId)),
      enqueue: () => store.retryDelivery(message), wake: worker.wake,
    };
  };
  app.locals.engineeringDelivery = inspect;
}

export function registerCountDelivery(app: Express, store: ReturnType<typeof createInventoryCountStore>, worker: Worker) {
  const inspect: Inspect = (key, actor, recipientId) => {
    const notice = { month: key.slice(0, 7), kind: key.slice(8) };
    const row = store.delivery(notice);
    if (!row || !recipientId) return;
    const current = store.noticeIsCurrent(notice) && store.get(notice.month)?.assigneeId === recipientId;
    return {
      stage: notice.kind.startsWith('due') ? '盘点截止提醒' : notice.kind.startsWith('reassigned') ? '盘点改派' : '盘点任务',
      recipientId, current, status: row.status, eligible: inventoryCountEligible(getUserById(recipientId)),
      hideLink: !current && actor.role !== 'admin' && store.get(notice.month)?.assigneeId !== actor.id,
      enqueue: () => store.retryDelivery(notice, row.status), wake: worker.wake,
    };
  };
  app.locals.inventoryDelivery = inspect;
}

function blocked(delivery: Delivery, person: SampleActor | null, retried: number, module: string) {
  if (delivery.note) return delivery.note;
  if (!delivery.current) return expired;
  if (delivery.status === 'sent') return '消息已发送，无需重新推送。';
  if (retried) return '已申请重新推送，请查看最新通知。';
  if (['uncertain', 'unknown'].includes(delivery.status ?? '')) return '送达情况不确定，请先联系接收人核实，避免重复推送。';
  if (!['failed', 'unbound', 'not_configured', 'inactive', 'permission_missing', 'link_unconfigured'].includes(delivery.status ?? '')) {
    return '当前消息已取消、正在处理或不可重发。';
  }
  if (person?.status !== 'active' || !delivery.eligible) return '请管理员核对接收人账号状态和业务权限。';
  if (!person.wecomUserid) return '请管理员先在用户管理中绑定接收人的企业微信账号。';
  if (!pushAllowed(module === 'engineering' ? 'engineeringChange' : module === 'inventory' ? 'inventoryCount' : 'samples')) return '企微推送已关闭，请管理员核对系统设置。';
  if (isReleaseMaintenance()) return '系统维护中，请稍后重试。';
}

export function deliveryDetails(app: Express, actor: SampleActor, id: string, retry: boolean) {
  const alert = visibleFailure(actor, id);
  if (!alert) fail(404, '提醒已知晓、已过期或无权查看');
  const source = alert.source ?? id.slice('wecom_delivery:'.length);
  const module = source.split(':')[0];
  const inspect: Inspect | undefined = ['sample', 'engineering', 'inventory'].includes(module)
    ? app.locals[module + 'Delivery'] : undefined;
  let delivery: Delivery | undefined;
  try {
    delivery = inspect?.(source.slice(module.length + 1), actor, alert.recipientId);
  } catch (error) {
    if (!(error instanceof Error && 'status' in error && [403, 404].includes(Number(error.status)))) throw error;
  }
  delivery ??= module === 'production' ? { stage: '生产日报', recipient: '生产日报群', note: '请核对群内日报及分段记录，在生产日报页面处理补发。' }
    : { stage: '历史通知', hideLink: true, note: '原任务已不可用或当前账号无权查看单据。' };
  const person = delivery.recipientId ? getUserById(delivery.recipientId) : null;
  const note = blocked(delivery, person, alert.retried, module);
  if (retry) {
    if (note || !delivery.enqueue || !delivery.wake) fail(409, note ?? '无法重发');
    if (!requestDeliveryRetry(actor, id, source, delivery.enqueue)) fail(409, '已申请重发，请刷新通知');
    delivery.wake();
    return { queued: true };
  }
  const split = alert.description.lastIndexOf(' · ');
  return {
    subject: split < 0 ? '' : alert.description.slice(0, split), customer: delivery.customer,
    stage: delivery.stage, recipient: delivery.recipient ?? (person?.name?.trim() || person?.username || '无法核实'),
    reason: split < 0 ? alert.description : alert.description.slice(split + 3), note,
    link: delivery.hideLink ? undefined : alert.link, canRetry: !note && Boolean(delivery.enqueue),
  };
}
