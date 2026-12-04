import type { Express } from 'express';
import { adminAuth, jwtAuth, requirePermission } from '../middleware/jwt-auth.js';
import { enqueueAutomationTrend } from '../services/automation-trend-queue.ts';
import { parseAutomationTrendQuery } from '../services/automation-trend.ts';
import { createAutomationStore } from '../services/automation-data.ts';
import { machineState } from '../services/automation-device.ts';
import { automationConfig, automationStorage, minimumFreeBytes } from '../services/automation-runtime.ts';

import { YUNPLC_WEBSITE_URL } from '../services/yunplc.ts';

const root = '/api/automation-data';
const production = requirePermission('production');

function day(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function registerAutomationDataRoutes(app: Express) {
  const { devices, filename, enabled } = automationConfig();
  let store: ReturnType<typeof createAutomationStore> | undefined;

  const findDevice = (id: unknown) => id === undefined ? devices[0] : devices.find(device => device.id === id);

  app.post(root + '/source/password', jwtAuth, adminAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const device = findDevice(req.query.device);
    if (!device?.password) {
      res.status(404).json({ error: '尚未配置云 PLC 密码' });
      return;
    }
    res.json({ password: device.password });
  });

  app.get(root + '/trend', jwtAuth, production, async (req, res) => {
    const device = findDevice(req.query.device);
    if (!device) {
      res.status(404).json({ error: '找不到所选设备' });
      return;
    }
    const query = parseAutomationTrendQuery(req.query.from, req.query.to, req.query.metric, req.query.view);
    if (!query) {
      res.status(400).json({ error: '请选择有效起止时间，单次最多查询 7 天' });
      return;
    }
    const controller = new AbortController();
    const job = enqueueAutomationTrend(filename, device.serial, query, controller.signal);
    if (!job) {
      res.status(503).json({ error: '趋势查询繁忙，请稍后重试' });
      return;
    }
    const abort = () => controller.abort();
    res.once('close', abort);
    try {
      const trend = await job;
      if (!controller.signal.aborted) res.json(trend);
    } catch {
      if (!controller.signal.aborted) res.status(500).json({ error: '无法读取力值趋势，请重试' });
    } finally {
      res.removeListener('close', abort);
    }
  });

  app.get(root, jwtAuth, production, (req, res) => {
    const selected = findDevice(req.query.device);
    if (!selected) {
      res.status(404).json({ error: '找不到所选设备' });
      return;
    }
    const { id, serial, label, password } = selected;
    const deviceEnabled = enabled && Boolean(password);
    const { from, to, kind = 'test', page: pageValue = '1', includeEmpty = '0' } = req.query;
    const start = day(from);
    const end = day(to);
    const page = typeof pageValue === 'string' && /^\d{1,6}$/.test(pageValue) ? Number(pageValue) : 0;
    if (!start || !end || end < start || end.getTime() - start.getTime() >= 366 * 86400000
      || !page || (kind !== 'test' && kind !== 'counts') || (includeEmpty !== '0' && includeEmpty !== '1')) {
      res.status(400).json({ error: '请选择有效日期（最多 366 天）和记录类型' });
      return;
    }

    try {
      const storage = automationStorage(filename);
      if (storage.databaseExists) store ??= createAutomationStore(filename, true);
      const db = storage.databaseExists ? store : undefined;
      const first = start.toISOString().slice(0, 10).replaceAll('-', '') + '000000';
      const last = end.toISOString().slice(0, 10).replaceAll('-', '') + '235959';
      const snapshot = db?.latestDevice(serial) ?? null;
      res.json({
        devices: devices.map(({ id, label }) => ({ id, label })),
        source: { url: YUNPLC_WEBSITE_URL, account: serial || null, passwordConfigured: Boolean(password) },
        device: { id, label, snapshot, state: machineState(snapshot, deviceEnabled) },
        status: {
          lastSuccess: null, lastFailure: null, gap: null, ...db?.status(serial), enabled: deviceEnabled,
          storage: { ...storage, paused: storage.freeBytes < minimumFreeBytes },
        },
        summary: db?.summary(serial, first, last) ?? {
          coverage: null, counterDiscontinuity: false, total: null, ok: null, ng: null, yieldRate: null, stations: [],
        },
        records: db?.records(serial, kind, first, last, page, includeEmpty === '1') ?? { total: 0, rows: [] },
      });
    } catch {
      res.status(500).json({ error: '无法读取自动化数据' });
    }
  });

}
