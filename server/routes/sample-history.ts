import type { Express, Request, Response } from 'express';
import { DATA_DIR } from '../config.js';
import { jwtAuth, adminAuth } from '../middleware/jwt-auth.js';
import { getUserById } from '../services/users.js';
import { createSampleArchiveStore } from '../services/sample-archives.ts';
import { createSampleHistoryStore } from '../services/sample-history.ts';
import { field, obj } from '../services/engineering-change-rules.ts';
import type { SampleActor } from '../services/sample-workflow.ts';

let archives: ReturnType<typeof createSampleArchiveStore> | undefined;
let history: ReturnType<typeof createSampleHistoryStore> | undefined;
export function getSampleHistoryStore() {
  return history ??= createSampleHistoryStore(DATA_DIR, () => archives ??= createSampleArchiveStore(DATA_DIR),
    id => getUserById(id)?.name ?? id);
}

type Handler = (actor: SampleActor, input: Record<string, unknown>) => unknown;
function respond(handler: Handler) {
  return (req: Request, res: Response) => {
    res.set('Cache-Control', 'private, no-store');
    try { res.json({ ok: true, data: handler((req as Request & {user: SampleActor}).user, obj(req.body)) }); }
    catch (error) {
      const known = error instanceof Error && 'status' in error && typeof error.status === 'number';
      if (!known) console.error('[sample-history] 历史导入失败');
      res.status(known ? error.status as number : 500).json({ error: known ? error.message : '样品历史导入失败' });
    }
  };
}
function archiveIds(body: Record<string, unknown>) {
  return { engineeringId: field(body.engineeringId, '工程档案', 100), salesId: field(body.salesId, '业务档案', 100) };
}
export function registerSampleHistoryRoutes(app: Express) {
  app.post('/api/samples/history/preview', jwtAuth, adminAuth,
    respond((actor, body) => getSampleHistoryStore().preview(actor, archiveIds(body))));
  app.post('/api/samples/history/commit', jwtAuth, adminAuth, respond((actor, body) =>
    getSampleHistoryStore().commit(actor, archiveIds(body), body.selected,
      body.includeOthers === true, body.includeStandalone === true)));
}
