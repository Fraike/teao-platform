import { adminAuth, jwtAuth, requirePermission } from "../middleware/jwt-auth.js";
import {
  initQuotationDB,
  listQuotations,
  getQuotation,
  createQuotation,
  updateQuotation,
  deleteQuotation,
  migrateLegacyHistory,
  previewQuotationProjectCodes,
  applyQuotationProjectCodes,
} from "../services/quotation-store.js";
import { readData } from "../config.js";
import { getUserById } from "../services/users.js";

initQuotationDB();
const migratedCount = migrateLegacyHistory(readData());
if (migratedCount > 0) console.log(`[quotations] migrated ${migratedCount} legacy history records`);

function requireMarket(req,res,next) {
  const market = req.body?.market;
  if (market !== "domestic" && market !== "international") return res.status(400).json({error:"报价类型无效"});
  return requirePermission(market)(req,res,next);
}

function canAccessQuotation(quotation, user) {
  return user?.role === "admin" || quotation?.createdBy === user?.username;
}

export function registerQuotationRoutes(app) {
  app.get("/api/quotations", jwtAuth, requirePermission("quotes"), (req, res) => {
    try {
      const createdBy = req.user?.role === "admin" ? "" : req.user?.username || "__no_access__";
      res.json({ ok: true, ...listQuotations({ ...req.query, createdBy }) });
    } catch (err) {
      console.error("[quotations] list error:", err);
      res.status(500).json({ error: "报价查询失败" });
    }
  });

  app.get("/api/quotations/project-code-backfill", jwtAuth, adminAuth, (_req, res) => {
    try {
      res.set("Cache-Control", "no-store");
      res.json({ ok: true, data: previewQuotationProjectCodes() });
    } catch {
      res.status(500).json({ error: "无法读取项目代号候选" });
    }
  });

  app.post("/api/quotations/project-code-backfill", jwtAuth, adminAuth, (req, res) => {
    try {
      res.json({ ok: true, ...applyQuotationProjectCodes(req.body?.selections, req.user?.username) });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.status === 400 ? err.message : "项目代号回填失败" });
    }
  });

  app.get("/api/quotations/:id", jwtAuth, requirePermission("quotes"), (req, res) => {
    try {
      const quotation = getQuotation(req.params.id);
      if (!quotation || !canAccessQuotation(quotation, req.user)) return res.status(404).json({ error: "报价记录不存在" });
      res.json({ ok: true, data: quotation });
    } catch (err) {
      console.error("[quotations] get error:", err);
      res.status(500).json({ error: "报价读取失败" });
    }
  });

  app.post("/api/quotations", jwtAuth, requireMarket, (req, res) => {
    try {
      const currentUser = getUserById(req.user?.id);
      const quotation = createQuotation(req.body, {
        username: req.user?.username,
        actualQuoterName: currentUser?.name || req.user?.username || "",
      });
      res.status(201).json({ ok: true, data: quotation });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || "报价提交失败" });
    }
  });

  app.put("/api/quotations/:id", jwtAuth, requireMarket, (req, res) => {
    try {
      const existing = getQuotation(req.params.id);
      if (!existing || !canAccessQuotation(existing, req.user)) return res.status(404).json({ error: "报价记录不存在" });
      if (existing.market !== req.body.market) return res.status(400).json({error:"不能更改报价类型"});
      const quotation = updateQuotation(req.params.id, req.body, req.user?.username);
      if (!quotation) return res.status(404).json({ error: "报价记录不存在" });
      res.json({ ok: true, data: quotation });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || "报价更新失败" });
    }
  });

  app.delete("/api/quotations/:id", jwtAuth, requirePermission("quotes"), requirePermission("quote_delete"), (req, res) => {
    try {
      const existing = getQuotation(req.params.id);
      if (!existing || !canAccessQuotation(existing, req.user)) return res.status(404).json({ error: "报价记录不存在" });
      const deleted = deleteQuotation(req.params.id, req.user?.username);
      if (!deleted) return res.status(404).json({ error: "报价记录不存在" });
      res.json({ ok: true });
    } catch (err) {
      console.error("[quotations] delete error:", err);
      res.status(500).json({ error: "报价删除失败" });
    }
  });
}
