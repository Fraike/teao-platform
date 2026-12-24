import { jwtAuth } from "../middleware/jwt-auth.js";
import { getUserById } from "../services/users.js";
import { listNotificationsPage } from "../services/notifications.js";
import { acknowledgeWecomFailures } from "../services/wecom-delivery-alerts.ts";
import { deliveryDetails } from "../services/wecom-delivery-details.ts";

export function registerNotificationRoutes(app) {
  for (const action of ['details', 'retry']) {
    app.post('/api/notifications/wecom/' + action, jwtAuth, (req, res) => {
      const id = req.body?.id;
      if (typeof id !== 'string' || !id.startsWith('wecom_delivery:')) return res.status(400).json({ error: '无效提醒' });
      try {
        const user = getUserById(req.user.id);
        if (!user || user.status !== 'active') return res.status(403).json({ error: '账号不可用' });
        res.set('Cache-Control', 'private, no-store');
        res.json({ ok: true, data: deliveryDetails(app, user, id, action === 'retry') });
      } catch (error) {
        if ([403, 404, 409].includes(error.status)) return res.status(error.status).json({ error: error.message });
        console.error('[notifications] delivery:', error);
        res.status(500).json({ error: '企微提醒处理失败，请刷新后重试' });
      }
    });
  }

  app.post("/api/notifications/wecom/acknowledge", jwtAuth, (req, res) => {
    const { id, title, through } = req.body ?? {};
    const single = typeof id === "string" && id.startsWith("wecom_delivery:") && title === undefined && through === undefined;
    const group = id === undefined && typeof title === "string" && title.trim() && title.length <= 300
      && Number.isSafeInteger(through) && through > 0;
    if (!single && !group) return res.status(400).json({ error: "请选择企微提醒或提醒分组" });
    try {
      const user = getUserById(req.user.id);
      if (!user) return res.status(403).json({ error: "账号不可用" });
      const changed = acknowledgeWecomFailures(user, single ? { id } : { title, through });
      res.json({ ok: true, changed });
    } catch (err) {
      console.error("[notifications] acknowledge error:", err);
      res.status(500).json({ error: "未能标记已知晓，请重试" });
    }
  });

  app.get("/api/notifications", jwtAuth, (req, res) => {
    try {
      const user = getUserById(req.user.id);
      const { type, title, offset = '0' } = req.query;
      let view = req.query.groups === 'true' ? 'groups' : undefined;
      if (type !== undefined) {
        if (typeof type !== 'string' || !type || typeof title !== 'string' || !title || title.length > 300 ||
          typeof offset !== 'string' || !/^\d{1,8}$/.test(offset)) {
          return res.status(400).json({ error: '通知分组或页码无效' });
        }
        view = { type, title, offset: Number(offset) };
      }
      const { data, total } = listNotificationsPage(user, view);
      const body = { ok: true, data, total };
      res.locals.responseRows = data.length;
      res.locals.responseBytes = Buffer.byteLength(JSON.stringify(body));
      res.json(body);
    } catch (err) {
      console.error("[notifications] error:", err);
      res.status(500).json({ error: "获取通知失败", detail: err.message });
    }
  });
}
