import type { recordWecomFailure } from './wecom-delivery-alerts.ts';
import { formatShanghaiDate, isRestDay, readConfig } from '../config.js';
import { shanghaiMinute } from '../shared/push-schedule.ts';
import { appNotificationStatus, sendWecomAppText } from './wecom-app.ts';
import { isReleaseMaintenance } from './release-maintenance.js';
import type { createSampleStore } from './samples.ts';
import { sampleMessageTitle, taskAllowed } from './sample-tasks.ts';
import type { SampleMessage } from './sample-tasks.ts';
import type { SampleActor, SampleLookup } from './sample-workflow.ts';
import { sampleLink, SAMPLE_PATH } from '../shared/sample-access.ts';

interface ReminderOptions {
  now?: () => Date;
  restDay?: (date: string) => boolean;
  origin?: string;
  reportFailure?: typeof recordWecomFailure;
  send?: (recipient: string, content: string, options: { shouldSend?: () => boolean }) => Promise<unknown>;
}

const sampleNextSteps: Partial<Record<SampleMessage['key'], string>> = {
  pending_intake: '请打开样品单，核对需求后接单制作。',
  pending_production: '请核对型号、扭矩和数量，制作完成后登记结果并签字。',
  in_production: '请完成样品制作，登记结果并签字。',
  pending_inspection: '请核对样品并登记检验结果，由本人签字。',
  pending_review: '请核对样品需求和制作结果，审核通过后由本人签字。',
  pending_shipment: '审核已通过。寄出后请填写顺丰单号和实际寄出日期，保存即完成寄出登记。',
  shipped: '请跟进客户并记录本次反馈。如需继续跟进，请填写下次跟进日期。',
};

function reminderContent(store: ReturnType<typeof createSampleStore>, actor: SampleActor, message: SampleMessage, origin: string) {
  const detail = store.detail(actor, message.sampleId);
  const items = detail.items.slice(0, 3).map(item => {
    const model = item.model.replace(/[\r\n]+/g, ' ').slice(0, 70);
    return item.quantity == null ? model : `${model} × ${item.quantity}`;
  });
  const remaining = detail.items.length - items.length;
  return [
    `【${sampleMessageTitle(message)}】`,
    `样品单 ${message.number}`,
    items.length && `型号与数量：${items.join('、')}${remaining > 0 ? ` 等 ${detail.items.length} 项` : ''}`,
    message.dueOn && `${message.key === 'shipped' ? '下次跟进日期' : '预计送样日期'}：${message.dueOn}`,
    sampleNextSteps[message.key],
    `处理入口：${new URL(sampleLink(message.sampleId), origin)}`,
  ].filter(Boolean).join('\n');
}

export function createSampleReminderWorker(store: ReturnType<typeof createSampleStore>, lookup: SampleLookup, {
  now = () => new Date(), restDay = day => isRestDay(day, readConfig()),
  origin = 'https://teao.work', reportFailure, send = (id, content, options) => sendWecomAppText(id, content, options, 'samples'),
}: ReminderOptions = {}) {
  let running = false;
  const pendingPath = SAMPLE_PATH + '?pending=1';
  function summaryAlert(day: string, userId: string, status: string, error?: unknown) {
    reportFailure?.({ key: `sample:review-summary:${day}:${userId}`, module: '样品待审汇总',
      subject: day, link: pendingPath, status, error, recipientId: userId });
  }

  function reviewSummaryContent(actor: SampleActor, tasks: ReturnType<typeof store.tasks.reviewTasks>) {
    const header = `【样品待审核提醒】当前有 ${tasks.length} 张样品单待你审核。请核对制作结果并由本人签字。`;
    const footer = `查看全部待办：${new URL(pendingPath, origin)}`;
    const lines: string[] = [];
    for (const task of tasks) {
      const detail = store.detail(actor, task.sampleId);
      const models = [...new Set(detail.items.map(item => item.model.replace(/[\r\n]+/g, ' ')))].join('、').slice(0, 90);
      const line = `${task.number} · ${models || '型号未填写'} · 预计送样 ${task.dueOn || '未定'}\n${new URL(sampleLink(task.sampleId), origin)}`;
      if (Buffer.byteLength([header, ...lines, line, footer].join('\n'), 'utf8') > 1700) break;
      lines.push(line);
    }
    const omitted = tasks.length - lines.length;
    return [header, ...lines, omitted ? `另有 ${omitted} 张，请从待办查看。` : '', footer].filter(Boolean).join('\n');
  }

  async function sendReviewSummaries(day: string, time: Date) {
    const cutoff = new Date(day + 'T09:00:00+08:00').toISOString();
    for (let index = 0; index < 50 && !isReleaseMaintenance(); index++) {
      const claimed = store.tasks.claimReviewSummary(day, time.toISOString(), cutoff);
      if (!claimed) break;
      const { userId } = claimed;
      const actor = lookup(userId);
      let status = 'sent';
      let failure: unknown;
      if (!actor || !taskAllowed('pending_review', actor)) status = 'permission_missing';
      else if (!actor.wecomUserid) status = 'unbound';
      else {
        const tasks = store.tasks.reviewTasks(userId, cutoff);
        if (!tasks.length) {
          store.tasks.finishReviewSummary(day, userId, 'cancelled');
          continue;
        }
        try {
          await send(actor.wecomUserid, reviewSummaryContent(actor, tasks), {
            shouldSend: () => {
              const current = lookup(userId);
              if (isReleaseMaintenance() || !taskAllowed('pending_review', current) || current?.wecomUserid !== actor.wecomUserid) return false;
              const latest = store.tasks.reviewTasks(userId, cutoff);
              return latest.length === tasks.length && latest.every((task, i) =>
                task.sampleId === tasks[i].sampleId && task.generation === tasks[i].generation && task.dueOn === tasks[i].dueOn);
            },
          });
        } catch (error) {
          failure = error;
          status = appNotificationStatus(error);
        }
      }
      store.tasks.finishReviewSummary(day, userId, status);
      if (status === 'cancelled') break;
      if (status !== 'sent' && status !== 'disabled') summaryAlert(day, userId, status, failure);
    }
  }
  function alert(message: SampleMessage, status: string, error?: unknown) {
    if (!reportFailure || ['sent', 'cancelled', 'disabled'].includes(status)) return;
    reportFailure({ key: 'sample:' + message.id, module: '样品寄送', subject: message.number,
      link: sampleLink(message.sampleId), status, error, recipientId: message.userId,
      actorId: message.kind === 'new' ? store.notificationActor(message.sampleId, message.generation) : undefined });
  }
  async function drain() {
    if (running || isReleaseMaintenance()) return;
    running = true;
    try {
      const time = now();
      const today = formatShanghaiDate(time);
      const minute = shanghaiMinute(time.getTime());
      const overdueSlot = minute >= '09:00' && !restDay(today);
      const staleBefore = new Date(time.getTime() - 5 * 60_000).toISOString();
      for (const summary of store.tasks.recoverReviewSummaries(staleBefore)) summaryAlert(summary.day, summary.userId, 'uncertain');
      for (const message of store.tasks.recover(staleBefore)) {
        alert(message, 'uncertain');
      }
      if (overdueSlot) store.tasks.queueOverdue(today);
      for (let index = 0; index < 50; index++) {
        if (isReleaseMaintenance()) break;
        const message = store.tasks.claim(time.toISOString(), overdueSlot);
        if (!message) break;
        const actor = lookup(message.userId);
        let status = 'sent';
        let failure: unknown;
        if (!store.tasks.current(message) || !taskAllowed(message.key, actor)) status = 'cancelled';
        else if (!actor?.wecomUserid) status = 'unbound';
        else {
          let paused = false;
          try {
            await send(actor.wecomUserid, reminderContent(store, actor, message, origin), {
              shouldSend: () => {
                paused = isReleaseMaintenance();
                if (paused) return false;
                const current = lookup(message.userId);
                return store.tasks.current(message) && taskAllowed(message.key, current) && current?.wecomUserid === actor.wecomUserid;
              },
            });
          } catch (error) {
            failure = error;
            status = appNotificationStatus(error);
            if (paused && status === 'cancelled') {
              store.tasks.finish(message.id, 'queued');
              break;
            }
          }
        }
        store.tasks.finish(message.id, status);
        alert(message, status, failure);
      }
      if (overdueSlot && minute < '12:00') await sendReviewSummaries(today, time);
    } finally { running = false; }
  }
  return { drain, wake: () => { void drain().catch(() => console.error('[samples] 样品提醒处理失败')); } };
}
