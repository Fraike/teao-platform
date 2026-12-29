import { registerSampleDelivery } from '../services/wecom-delivery-details.ts';
import type { NotificationWindow } from '../services/notification-window.ts';
import { recordWecomFailure } from '../services/wecom-delivery-alerts.ts';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { Express, Request, Response } from 'express';
import { DATA_DIR } from '../config.js';
import { jwtAuth, adminAuth, requirePermission } from '../middleware/jwt-auth.js';
import { guideContact } from '../services/guide-contact.ts';
import { listUsers, getUserById } from '../services/users.js';
import { registerSamplePending } from '../services/notifications.js';
import { createSampleStore } from '../services/samples.ts';
import { createSampleReminderWorker } from '../services/sample-reminders.ts';
import { personName, sampleEngineer } from '../services/sample-workflow.ts';
import type { SampleActor } from '../services/sample-workflow.ts';
import { fail, obj } from '../services/engineering-change-rules.ts';
import { SAMPLE_ACCESS, SAMPLE_DEFAULT_SALES_NAME, SAMPLE_PRIMARY_REVIEWER_NAME } from '../shared/sample-access.ts';
import type { SampleSettings } from '../../src/types/samples.ts';
import type { SampleProductLookup } from '../services/sample-fields.ts';
import type { searchSampleProducts } from '../services/sample-products.ts';
import { getSampleHistoryStore } from './sample-history.ts';

type AuthRequest = Request & { user: SampleActor };
type Store = ReturnType<typeof createSampleStore>;
const base = '/api/samples';

function sampleSettings(store: Store): SampleSettings {
  const users: SampleActor[] = listUsers();
  const config = store.configuration();
  const reviewerCandidates = store.options(users).engineers;
  const named = users.filter(user => user.status === 'active' && user.name?.trim() === SAMPLE_PRIMARY_REVIEWER_NAME);
  const primaryReviewer = config
    ? reviewerCandidates.find(user => user.id === config.reviewerId)
    : named.length === 1 ? reviewerCandidates.find(user => user.id === named[0].id) : undefined;
  const intakeCandidates = users.filter(user => user.permissions?.includes(SAMPLE_ACCESS) && sampleEngineer(user))
    .map(user => ({ id: user.id, name: personName(user) ?? user.id }))
    .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
  return {
    config, primaryReviewer: primaryReviewer ?? null, intakeCandidates, reviewerCandidates,
  };
}

function respond(action: (req: AuthRequest) => unknown) {
  return (req: Request, res: Response) => {
    try { res.json({ ok: true, data: action(req as AuthRequest) }); }
    catch (error) {
      const handled = error instanceof Error && 'status' in error && typeof error.status === 'number';
      if (!handled) console.error('[samples] 请求处理失败');
      res.status(handled ? error.status as number : 500).json({ error: handled ? error.message : '样品管理请求失败' });
    }
  };
}

interface ProductDirectory {
  sampleProduct: SampleProductLookup;
  sampleOptions: (search: string, page?: number) => ReturnType<typeof searchSampleProducts>;
}

export function registerSampleRoutes(app: Express, injectedStore?: Store, notify = createSampleReminderWorker,
  products?: ProductDirectory) {
  let store = injectedStore;
  if (!store) {
    mkdirSync(DATA_DIR, { recursive: true });
    const file = join(DATA_DIR, 'samples.db');
    try { closeSync(openSync(file, 'ax', 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const db = new Database(file);
    db.pragma('journal_mode=WAL');
    store = createSampleStore(db, getUserById, undefined, products?.sampleProduct, listUsers);
  }
  const samples = store;
  const worker = notify(samples, getUserById, { reportFailure: recordWecomFailure });
  registerSampleDelivery(app, samples, worker);
  app.use(base, jwtAuth, requirePermission(SAMPLE_ACCESS), (_req: Request, res: Response, next: () => void) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  registerSamplePending((user: SampleActor, view?: NotificationWindow) => samples.pending(user, view));
  app.get(base, respond(req => {
    const view = req.query.view ?? 'mine';
    if (view !== 'sales' && view !== 'engineering' && view !== 'mine') fail(400, '无效的清单视图');
    const page = Number(req.query.page ?? 1);
    const size = req.query.pageSize ?? '50';
    if (typeof size !== 'string' || !['20', '50', '100'].includes(size)) fail(400, '无效的每页条数');
    const pageSize = Number(size);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) fail(400, '无效的页码');
    const query = (key: string) => {
      const value = req.query[key];
      if (value === undefined) return undefined;
      if (typeof value !== 'string' || value.length > 160) fail(400, '查询条件无效');
      return value.trim();
    };
    const origin = query('origin') ?? 'all';
    if (!['all', 'current', 'history', 'registration', 'request'].includes(origin)) fail(400, '无效的样品来源筛选');
    const status = query('status');
    const filters = { view, page, pageSize, origin, customer: query('customer'), project: query('project'), model: query('model'), owner: query('owner'),
      status: status === 'historical' ? undefined : status, date: query('date'), from: query('from'), to: query('to'),
      pending: query('pending') === 'true' } as const;
    const current = samples.list(req.user, filters);
    const live = status === 'historical' || origin === 'history' ? { rows: [], total: 0 } : current;
    if (['current', 'registration', 'request'].includes(origin) || filters.pending || view === 'mine' || (status && status !== 'historical')) return live;
    const history = getSampleHistoryStore().list(req.user, {
      ...filters, limit: pageSize - live.rows.length, offset: Math.max(0, (page - 1) * pageSize - live.total),
    });
    return { rows: [...live.rows, ...history.rows], total: live.total + history.total };
  }));
  app.get(base + '/options', respond(() => samples.options(listUsers())));
  app.get(base + '/guide-contact', respond(() => {
    const owner = samples.db.prepare('SELECT userId FROM sample_shipment_owner').pluck().get() as string | undefined;
    const user = owner ? getUserById(owner) : null;
    return guideContact(owner ? user?.status === 'active' ? user.name : '' : '符立超') ?? null;
  }));
  app.get(base + '/draft', respond(req => samples.getDraft(req.user)));
  app.put(base + '/draft', respond(req => samples.saveDraft(req.user, req.body)));
  app.post(base + '/engineering-registration', respond(req => samples.registerShipment(req.user, req.body)));
  app.get(base + '/products', respond(req => {
    const search = req.query.q;
    if (typeof search !== 'string' || search.length > 120) fail(400, '商品搜索条件无效');
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000) fail(400, '商品页码无效');
    return products?.sampleOptions(search.trim(), page) ?? { items: [] };
  }));
  app.get(base + '/settings', adminAuth, respond(() => sampleSettings(samples)));
  app.put(base + '/settings', adminAuth, respond(req => {
    const body = obj(req.body);
    const { intakeCandidates, primaryReviewer, reviewerCandidates } = sampleSettings(samples);
    if (!intakeCandidates.some(person => person.id === body.intakeId)) {
      fail(400, '默认接单人须为已启用且拥有样品管理和样品工程清单权限的账号');
    }
    const reviewerId = body.reviewerId ?? primaryReviewer?.id;
    if (!reviewerCandidates.some(person => person.id === reviewerId)) {
      fail(400, '请选择已启用且拥有样品工程权限的主审核人');
    }
    return samples.configure(req.user, { ...body, reviewerId });
  }));
  app.post(base, respond(req => {
    const body = obj(req.body);
    const owners = body.salesId || body.sourceId ? [] : samples.options(listUsers()).sales.filter(person => person.name === SAMPLE_DEFAULT_SALES_NAME);
    const result = samples.create(req.user, { ...body, salesId: body.salesId || (owners.length === 1 ? owners[0].id : undefined) });
    worker.wake();
    return result;
  }));
  app.get(base + '/:id', respond(req => {
    const id = String(req.params.id);
    return id.startsWith('history-') ? getSampleHistoryStore().detail(req.user, id) : samples.detail(req.user, id);
  }));
  app.post(base + '/:id/actions', respond(req => {
    const result = samples.act(req.user, String(req.params.id), req.body);
    if (!result.engineeringRegistration && req.body.action !== 'editShipment') worker.wake();
    return result;
  }));
  app.get(base + '/:id/attachments/:fileId', (req: Request, res: Response) => {
    try {
      const { file, bytes } = samples.attachment((req as AuthRequest).user, String(req.params.id), String(req.params.fileId));
      res.set({ 'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(file.name) }).send(bytes);
    } catch (error) {
      const handled = error instanceof Error && 'status' in error && typeof error.status === 'number';
      if (!handled) console.error('[samples] 附件读取失败');
      res.status(handled ? error.status as number : 500).json({ error: handled ? error.message : '附件读取失败' });
    }
  });
  return { ...worker, samples };
}
