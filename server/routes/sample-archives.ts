import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { DATA_DIR } from '../config.js';
import { adminAuth, jwtAuth, requirePermission } from '../middleware/jwt-auth.js';
import { SAMPLE_ACCESS } from '../shared/sample-access.ts';
import { createSampleArchiveStore, SAMPLE_ARCHIVE_MAX_BYTES } from '../services/sample-archives.ts';
import { field } from '../services/engineering-change-rules.ts';

const base = '/api/samples/archives';
type Store = ReturnType<typeof createSampleArchiveStore>;
type ArchiveRequest = Request & { user: Parameters<Store['list']>[0] };

function archiveResponse(action: (req: ArchiveRequest, res: Response) => void) {
  return (req: Request, res: Response) => {
    try { action(req as ArchiveRequest, res); }
    catch (error) {
      const handled = error instanceof Error && 'status' in error && typeof error.status === 'number';
      if (!handled) console.error('[sample-archives] 请求处理失败');
      res.status(handled ? error.status as number : 500).json({ error: handled ? error.message : '档案请求失败，请稍后重试' });
    }
  };
}

const rawUpload = express.raw({ type: 'application/octet-stream', limit: SAMPLE_ARCHIVE_MAX_BYTES, inflate: false });

function receiveWorkbook(req: Request, res: Response, next: NextFunction) {
  rawUpload(req, res, error => {
    if (error) {
      const oversized = error.status === 413;
      res.status(oversized ? 413 : 400).json({ error: oversized ? 'Excel 文件不能超过 64 MiB' : '无法接收文件，请重新上传工作簿' });
    } else next();
  });
}

export function registerSampleArchiveRoutes(app: Express, injectedStore?: Store) {
  let archiveStore = injectedStore;
  const store = () => archiveStore ??= createSampleArchiveStore(DATA_DIR);
  app.use(base, (_req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  }, jwtAuth, requirePermission(SAMPLE_ACCESS));
  app.get(base, archiveResponse((req, res) => { res.json({ ok: true, data: store().list(req.user) }); }));
  app.post(base, adminAuth, receiveWorkbook, archiveResponse((req, res) => {
    const data = store().upload(req.user, field(req.query.department, '归档部门', 20),
      field(req.query.fileName, '文件名', 200), req.body);
    res.status(201).json({ ok: true, data });
  }));
  app.get(base + '/:id/rows', archiveResponse((req, res) => {
    const data = store().rows(req.user, String(req.params.id), field(req.query.sheet, '工作表', 40),
      field(req.query.customer, '客户', 160, true), field(req.query.model, '型号', 160, true), Number(req.query.page ?? 1));
    res.json({ ok: true, data });
  }));
  app.get(base + '/:id/download', archiveResponse((req, res) => {
    const { fileName, bytes } = store().download(req.user, String(req.params.id));
    const encoded = encodeURIComponent(fileName).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16));
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': "attachment; filename=\"sample-archive.xlsx\"; filename*=UTF-8''" + encoded,
      'X-Content-Type-Options': 'nosniff',
    }).send(bytes);
  }));
}
