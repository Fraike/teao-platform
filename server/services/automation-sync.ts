import type { CronScheduler } from '../../src/types/scheduler.ts';
import type { createAutomationStore } from './automation-data.ts';
import { automationStorage, minimumFreeBytes } from './automation-runtime.ts';
import type { AutomationDeviceConfig } from './automation-runtime.ts';
import { createYunPlcClient, shanghaiTimestamp } from './yunplc.ts';

type Store = ReturnType<typeof createAutomationStore>;
type Session = Awaited<ReturnType<ReturnType<typeof createYunPlcClient>['login']>>;

export async function syncAutomationHistory(store: Store, device: string, session: Session, maxPages = 4) {
  const range = await session.historyRange();
  if (!range) return { pages: 0, backlog: false };
  const cursor = store.cursor(device);
  const gap: [string, string] | null = cursor && cursor < range.oldest ? [cursor, range.oldest] : null;
  let from = cursor && cursor > range.oldest ? cursor : range.oldest;
  let pages = 0;
  while (from <= range.newest && pages < maxPages) {
    const { rows, clipped } = await session.history(from, range.newest);
    const end = rows.at(-1)?.time;
    if (clipped && (!end || end <= from)) throw new Error('历史分页未前进');
    if (!rows.length) throw new Error('云 PLC 历史范围已变化');
    store.saveHistory(device, rows, from === range.oldest ? gap : null);
    pages++;
    if (!clipped || !end) return { pages, backlog: false };
    from = end;
  }
  return { pages, backlog: from < range.newest };
}

export function startAutomationSync(cron: CronScheduler, store: Store, devices: AutomationDeviceConfig[], filename: string) {
  const configured = devices.map(({ serial, password, label }) => ({ serial, label, client: createYunPlcClient(serial, password) }));
  const configuredPages = Number(process.env.AUTOMATION_HISTORY_MAX_PAGES);
  const maxPages = Number.isInteger(configuredPages) && configuredPages >= 1 && configuredPages <= 4
    ? configuredPages : 4;
  let running = false;

  async function collect({ serial: device, label, client }: typeof configured[number]) {
    const started = performance.now();
    let succeeded = false;
    let history: Awaited<ReturnType<typeof syncAutomationHistory>> | undefined;
    try {
      const space = automationStorage(filename);
      if (space.freeBytes < minimumFreeBytes) {
        console.warn('[automation-data] 磁盘空间不足，暂缓采集');
        return;
      }
      const session = await client.login();
      const counts = session.counts().then(values => store.saveSnapshot(device, shanghaiTimestamp(), values));
      const state = session.device().then(signals => store.saveDevice(device, shanghaiTimestamp(), signals));
      const results = await Promise.allSettled([counts, state, syncAutomationHistory(store, device, session, maxPages)]);
      if (results[2].status === 'fulfilled') history = results[2].value;
      if (results.some(result => result.status === 'rejected')) throw new Error('云 PLC 采集未完成');
      store.finish(device, shanghaiTimestamp(), true);
      succeeded = true;
    } catch {
      store.finish(device, shanghaiTimestamp(), false);
      console.warn('[automation-data] 云 PLC 采集未完成');
    } finally {
      console.info(JSON.stringify({
        event: 'automation_collection', device: label, success: succeeded, durationMs: Math.round(performance.now() - started),
        ...history, ...automationStorage(filename),
      }));
    }
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      for (const device of configured) {
        try {
          await collect(device);
        } catch {
          console.warn('[automation-data] 无法保存设备同步状态');
        }
      }
    } finally {
      running = false;
    }
  }

  const tick = () => { void run().catch(() => console.error('[automation-data] 无法保存同步状态')); };
  cron.schedule('*/5 * * * *', tick, { timezone: 'Asia/Shanghai' });
  tick();
}
