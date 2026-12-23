import { jwtAuth } from "../middleware/jwt-auth.js";
import { getUserById } from "../services/users.js";
import { listNotificationsPage } from "../services/notifications.js";

export function registerNotificationRoutes(app) {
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
