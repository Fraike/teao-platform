import { formatShanghaiDate, isRestDay, readConfig } from '../config.js';
import { shanghaiMinute } from '../shared/push-schedule.ts';
import { appNotificationStatus, sendWecomAppText } from './wecom-app.ts';
import { isReleaseMaintenance } from './release-maintenance.js';
import type { createSampleStore } from './samples.ts';
import { sampleLink, sampleMessageTitle, taskAllowed } from './sample-tasks.ts';
import type { SampleLookup } from './sample-workflow.ts';

interface ReminderOptions {
  now?: () => Date;
  restDay?: (date: string) => boolean;
  origin?: string;
  send?: (recipient: string, content: string, options: { shouldSend?: () => boolean }) => Promise<unknown>;
}

export function createSampleReminderWorker(store: ReturnType<typeof createSampleStore>, lookup: SampleLookup, {
  now = () => new Date(), restDay = day => isRestDay(day, readConfig()),
  origin = 'https://teao.work', send = (id, content, options) => sendWecomAppText(id, content, options, 'samples'),
}: ReminderOptions = {}) {
  let running = false;
  async function drain() {
    if (running || isReleaseMaintenance()) return;
    running = true;
    try {
      const time = now();
      const today = formatShanghaiDate(time);
      const overdueSlot = shanghaiMinute(time.getTime()) >= '09:00' && !restDay(today);
      store.tasks.recover(new Date(time.getTime() - 5 * 60_000).toISOString());
      if (overdueSlot) store.tasks.queueOverdue(today);
      for (let index = 0; index < 50; index++) {
        if (isReleaseMaintenance()) break;
        const message = store.tasks.claim(time.toISOString(), overdueSlot);
        if (!message) break;
        const actor = lookup(message.userId);
        let status = 'sent';
        if (!store.tasks.current(message) || !taskAllowed(message.key, actor)) status = 'cancelled';
        else if (!actor?.wecomUserid) status = 'unbound';
        else {
          let paused = false;
          try {
            const link = new URL(sampleLink(message.sampleId), origin);
            await send(actor.wecomUserid, sampleMessageTitle(message) + '\n' + message.number + '\n处理入口：' + link, {
              shouldSend: () => {
                paused = isReleaseMaintenance();
                if (paused) return false;
                const current = lookup(message.userId);
                return store.tasks.current(message) && taskAllowed(message.key, current) && current?.wecomUserid === actor.wecomUserid;
              },
            });
          } catch (error) {
            status = appNotificationStatus(error);
            if (paused && status === 'cancelled') {
              store.tasks.finish(message.id, 'queued');
              break;
            }
          }
        }
        store.tasks.finish(message.id, status);
      }
    } finally { running = false; }
  }
  return { drain, wake: () => { void drain().catch(() => console.error('[samples] 样品提醒处理失败')); } };
}
