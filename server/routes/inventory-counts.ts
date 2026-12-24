import { registerCountDelivery } from '../services/wecom-delivery-details.ts';
import { recordWecomFailure } from '../services/wecom-delivery-alerts.ts';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { Express, Request, Response } from 'express';
import { DATA_DIR, formatShanghaiDate, isRestDay, readConfig } from '../config.js';
import { adminAuth, jwtAuth, requirePermission } from '../middleware/jwt-auth.js';
import { INVENTORY_COUNT_ASSIGNEE, INVENTORY_COUNT_PATH, STOCK_PATH, STOCK_PERMISSION, INVENTORY_COUNT_PERMISSION } from '../shared/inventory-count-access.ts';
import { shanghaiMinute } from '../shared/push-schedule.ts';
import { getUserById, listUsers } from '../services/users.js';
import { readStockSnapshot } from '../services/assembly-scheduling-sync.ts';
import { fail } from '../services/engineering-change-rules.ts';
import { registerInventoryCountPending } from '../services/notifications.js';
import { createInventoryCountStore, inventoryCountEligible } from '../services/inventory-counts.ts';
import { countDisplayHistory, type CountActor } from '../services/inventory-counts.ts';
import { inventoryCountPeriod } from '../services/inventory-count-rules.ts';
import { appNotificationStatus, sendWecomAppText } from '../services/wecom-app.ts';
import { isReleaseMaintenance } from '../services/release-maintenance.js';

import { createInventoryQuery } from '../services/inventory-query.ts';

const base = '/api/inventory-counts';
type CountRequest = Request & { user: CountActor };

function respond(action: (req: CountRequest) => unknown) {
  return async (req: Request, res: Response) => {
    try { res.json({ ok: true, data: await action(req as CountRequest) }); }
    catch (error) {
      const handled = error instanceof Error && 'status' in error && typeof error.status === 'number';
      if (!handled) console.error('[inventory-counts] 请求处理失败');
      res.status(handled ? Number(error.status) : 500).json({ error: handled ? error.message : '库存盘点请求失败' });
    }
  };
}

type Send = (recipient: string, message: string, options: { shouldSend: () => boolean }) => Promise<unknown>;
export function createInventoryCountWorker(store: ReturnType<typeof createInventoryCountStore>, {
  reportFailure = undefined as typeof recordWecomFailure | undefined, lookup = getUserById, restDay = (day: string) => isRestDay(day, readConfig()), now = () => new Date(),
  send = ((id, message, options) => sendWecomAppText(id, message, options, 'inventoryCount')) as Send,
} = {}) {
  let running = false;
  async function drain() {
    if (running || isReleaseMaintenance()) return;
    running = true;
    try {
      const time = now(), today = formatShanghaiDate(time), month = today.slice(0, 7);
      const { startsOn } = inventoryCountPeriod(month, restDay);
      if (startsOn && today >= startsOn && !restDay(today) && shanghaiMinute(time.getTime()) >= '09:00') {
        const last = store.attempt();
        if (store.settings()?.enabled && !store.get(month) && (!last || time.getTime() - Date.parse(last.at) >= 3_600_000)) {
          try { await store.generate(); } catch { /* 可在系统设置查看具体失败原因。 */ }
        }
        if (isReleaseMaintenance()) return;
        store.queueDue(today);
      }
      for (const pending of store.recoverNotices(new Date(time.getTime() - 5 * 60_000).toISOString())) {
        const task = store.get(pending.month);
        if (task && store.noticeIsCurrent(pending)) reportFailure?.({
          key: `inventory:${pending.month}:${pending.kind}`, module: '库存盘点', subject: task.month,
          link: INVENTORY_COUNT_PATH + '?task=' + task.month, recipientId: task.assigneeId, status: 'uncertain',
        });
      }
      for (let i = 0; i < 20; i++) {
        if (isReleaseMaintenance()) break;
        const pending = store.takeNotice();
        if (!pending) break;
        const task = store.get(pending.month);
        const user = task && lookup(task.assigneeId);
        const eligible = () => {
          const current = task && lookup(task.assigneeId);
          return store.noticeIsCurrent(pending) && inventoryCountEligible(current) && current?.wecomUserid === user?.wecomUserid;
        };
        let outcome = 'cancelled';
        let failure: unknown;
        if (task && eligible()) {
          outcome = 'unbound';
          if (user?.wecomUserid) {
            let paused = false;
            const title = pending.kind.startsWith('due') ? '库存盘点今日截止' :
              pending.kind.startsWith('reassigned') ? '库存盘点已改派给你' : '本月库存盘点已分派';
            try {
              const step = task.state === 'analysis'
                ? `还有本轮超差条目待分析（盘盈 ${task.surplus} 项、盘亏 ${task.shortage} 项）。请逐项填写差异原因和处理说明，再结案。`
                : '请到仓库逐项录入实盘数量。全部填完后整单提交，系统将读取金蝶实存对账。';
              await send(user.wecomUserid, [
                `【${title}】`,
                `${task.month} · 抽样 ${task.items.length} 项 · 截止 ${task.dueOn}`,
                `待做事项：${step}`,
                `处理入口：https://teao.work${INVENTORY_COUNT_PATH}?task=${task.month}`,
              ].join('\n'), {
                  shouldSend: () => {
                    paused = isReleaseMaintenance();
                    return !paused && Boolean(eligible());
                  },
                });
              outcome = 'sent';
            } catch (error) {
              failure = error;
              outcome = appNotificationStatus(error);
              if (paused && outcome === 'cancelled') {
                store.finishNotice(pending, 'pending');
                break;
              }
            }
          }
        }
        store.finishNotice(pending, outcome);
        if (task) reportFailure?.({ key: `inventory:${pending.month}:${pending.kind}`, module: '库存盘点',
          subject: task.month, link: INVENTORY_COUNT_PATH + '?task=' + task.month,
          recipientId: task.assigneeId, status: outcome, error: failure });
      }
    } finally { running = false; }
  }
  return { drain, wake: () => { void drain().catch(() => console.error('[inventory-counts] 定时任务失败')); } };
}

export function registerInventoryCountRoutes(app: Express) {
  mkdirSync(DATA_DIR, { recursive: true });
  const path = join(DATA_DIR, 'inventory-counts.db');
  try { closeSync(openSync(path, 'ax', 0o600)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const db = new Database(path);
  db.pragma('journal_mode=WAL');
  const restDay = (day: string) => isRestDay(day, readConfig());
  const assignee = () => {
    const matches = (listUsers() as CountActor[]).filter(person => person.status === 'active' && person.name?.trim() === INVENTORY_COUNT_ASSIGNEE);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const readStock = (mode: "sample" | "compare") => readStockSnapshot({ forInventoryCount: true, activeMaterialsOnly: mode === "sample" });
  const store = createInventoryCountStore(db, { restDay, assignee, lookup: getUserById, readStock });
  const queryStock = createInventoryQuery(refreshCatalog =>
    readStockSnapshot({ forInventoryCount: true, includeCatalog: true, refreshCatalog }));
  app.get('/api' + STOCK_PATH, jwtAuth, requirePermission(STOCK_PERMISSION), respond(req => {
    req.res?.set('Cache-Control', 'private, no-store');
    return queryStock(req.query.refresh === '1');
  }));
  const worker = createInventoryCountWorker(store, { restDay, reportFailure: recordWecomFailure });
  registerCountDelivery(app, store, worker);
  registerInventoryCountPending(store.pending);
  app.use(base, jwtAuth, requirePermission(INVENTORY_COUNT_PERMISSION), (_req: Request, res: Response, next: () => void) => {
    res.set('Cache-Control', 'private, no-store'); next();
  });
  app.get(base + '/settings', adminAuth, respond(() => {
    const person = store.defaultAssignee();
    return { config: store.settings(), attempt: store.attempt(),
      assignee: { id: person?.id, name: person?.name || person?.username || INVENTORY_COUNT_ASSIGNEE,
        eligible: Boolean(inventoryCountEligible(person)), bound: Boolean(person?.wecomUserid) },
      candidates: (listUsers() as CountActor[]).filter(inventoryCountEligible).map(user => ({
        id: user.id, name: user.name || user.username || user.id, bound: Boolean(user.wecomUserid),
      })),
    };
  }));
  app.put(base + '/settings', adminAuth, respond(req => store.configure(req.user, req.body)));
  app.get(base + '/warehouses', adminAuth, respond(async () => {
    try {
      const { stock } = await readStock("compare");
      return [...new Map(stock.filter(row => row.warehouseId && row.warehouse)
        .map(row => [row.warehouseId, { id: row.warehouseId, name: row.warehouse }])).values()];
    } catch { fail(502, '金蝶仓库读取失败，请稍后重试'); }
  }));
  const present = (task: ReturnType<typeof store.detail>) =>
    task.history.some(row => !row.actorId && row.actor !== '系统') ? countDisplayHistory(task, listUsers()) : task;
  app.post(base + '/generate', adminAuth, respond(async () => {
    const time = new Date(), today = formatShanghaiDate(time);
    const { startsOn } = inventoryCountPeriod(today.slice(0, 7), restDay);
    if (!startsOn || today < startsOn || (today === startsOn && shanghaiMinute(time.getTime()) < '09:00')) {
      fail(409, '未到本月盘点开始时间');
    }
    const task = await store.generate();
    worker.wake();
    return present(task);
  }));
  app.get(base, respond(req => {
    const { month, state, code } = req.query;
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1) fail(400, '页码无效');
    return store.list(req.user, {
      month: typeof month === 'string' ? month : undefined, page,
      state: typeof state === 'string' ? state : undefined, code: typeof code === 'string' ? code.trim() : undefined,
    });
  }));
  app.get(base + '/:month', respond(req => present(store.detail(req.user, String(req.params.month)))));
  app.put(base + '/:month/draft', respond(req => present(store.updateDraft(req.user, String(req.params.month), req.body))));
  app.post(base + '/:month/submit', respond(async req => present(await store.submit(req.user, String(req.params.month), req.body))));
  app.post(base + '/:month/reassign', adminAuth, respond(req => {
    const task = store.reassign(req.user, String(req.params.month), req.body);
    worker.wake();
    return present(task);
  }));
  app.post(base + '/:month/analysis', respond(req => present(store.analysis(req.user, String(req.params.month), req.body))));
  return worker;
}
