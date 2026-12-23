import { jwtAuth, requirePermission, requireProductionImport } from "../middleware/jwt-auth.js";
import { previewProductionImport, confirmProductionImport } from "../services/production-import.js";
import { initDB, queryInjectionEntries, createInjectionEntry, updateInjectionEntry, deleteInjectionEntry, exportInjectionEntries, getHistory } from "../services/production-store.js";
import { getTrustedProductionProduct, resolveProductionProductUpdate } from "../services/production-product.js";
import {
  createProductionActorResolver,
  getProductionActorName,
  mapProductionHistoryActors,
  mapProductionQueryActors,
  mapProductionRecordActors,
} from "../services/production-actors.js";

initDB();

export function registerProductionEntryInjectionRoutes(app) {
  app.get("/api/production/injection/entries", jwtAuth, requirePermission("injection"), (req, res) => {
    try {
      const { dateFrom, dateTo, machine, product, batchNo, search, limit, offset } = req.query;
      if (batchNo !== undefined && typeof batchNo !== "string") return res.status(400).json({ error: "批号参数格式错误" });
      const result = queryInjectionEntries({
        dateFrom: dateFrom || undefined, dateTo: dateTo || undefined,
        machine: machine || undefined, product: product || undefined,
        batchNo: batchNo || undefined,
        search: search || undefined,
        limit: limit ? parseInt(limit, 10) : 10, offset: offset ? parseInt(offset, 10) : 0,
      });
      res.json({ ok: true, data: mapProductionQueryActors(result) });
    } catch (err) { res.status(500).json({ error: "查询失败", detail: err.message }); }
  });

  app.post("/api/production/injection/entries", jwtAuth, requirePermission("injection"), (req, res) => {
    try {
      const resolveActor = createProductionActorResolver();
      const user = getProductionActorName(req.user, resolveActor);
      const product = getTrustedProductionProduct("injection", req.body?.productId);
      const entry = createInjectionEntry({ ...req.body, ...product }, user);
      res.status(201).json({ ok: true, data: mapProductionRecordActors(entry, resolveActor) });
    } catch (err) { res.status(err.status || 500).json({ error: err.message || "新增失败" }); }
  });

  app.post("/api/production/injection/entries/import/preview", jwtAuth, requirePermission("injection"), requirePermission("injection_import"), requireProductionImport, (req, res) => {
    try {
      res.json({ ok: true, data: previewProductionImport("injection", req.body?.records, req.user.id) });
    } catch (err) { res.status(err.status || 500).json({ error: err.message || "预览失败" }); }
  });

  app.post("/api/production/injection/entries/import", jwtAuth, requirePermission("injection"), requirePermission("injection_import"), requireProductionImport, async (req, res) => {
    try {
      const resolveActor = createProductionActorResolver();
      const user = getProductionActorName(req.user, resolveActor);
      const result = await confirmProductionImport("injection", req.body?.records, req.body?.previewToken, req.user.id, user);
      res.json({ ok: true, ...result });
    } catch (err) {
      console.error("[production-entry] injection import error:", err);
      res.status(err.status || 500).json({ error: err.message || "导入失败" });
    }
  });

  app.get("/api/production/injection/entries/export", jwtAuth, requirePermission("injection"), requirePermission("injection_export"), (req, res) => {
    try {
      const { dateFrom, dateTo, machine, product, batchNo, search } = req.query;
      if (batchNo !== undefined && typeof batchNo !== "string") return res.status(400).json({ error: "批号参数格式错误" });
      const result = exportInjectionEntries({ dateFrom, dateTo, machine, product, batchNo, search });
      res.json({ ok: true, data: mapProductionQueryActors(result) });
    } catch (err) {
      res.status(500).json({ error: "导出数据查询失败", detail: err.message });
    }
  });

  app.put("/api/production/injection/entries/:id", jwtAuth, requirePermission("injection"), (req, res) => {
    try {
      const resolveActor = createProductionActorResolver();
      const user = getProductionActorName(req.user, resolveActor);
      const id = parseInt(req.params.id, 10);
      const entry = updateInjectionEntry(id, resolveProductionProductUpdate("injection", id, req.body), user);
      if (!entry) return res.status(404).json({ error: "记录不存在" });
      res.json({ ok: true, data: mapProductionRecordActors(entry, resolveActor) });
    } catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : "更新失败", detail: err.status ? undefined : err.message }); }
  });

  app.delete("/api/production/injection/entries/:id", jwtAuth, requirePermission("injection"), requirePermission("injection_delete"), (req, res) => {
    try {
      const resolveActor = createProductionActorResolver();
      const user = getProductionActorName(req.user, resolveActor);
      const ok = deleteInjectionEntry(parseInt(req.params.id, 10), user);
      if (!ok) return res.status(404).json({ error: "记录不存在" });
      res.json({ ok: true });
    } catch (err) { res.status(500).json({ error: "删除失败", detail: err.message }); }
  });

  app.get("/api/production/injection/entries/:id/history", jwtAuth, requirePermission("injection"), (req, res) => {
    try {
      const history = getHistory("injection", parseInt(req.params.id, 10));
      const resolveActor = createProductionActorResolver();
      res.json({ ok: true, data: mapProductionHistoryActors(history, resolveActor) });
    } catch (err) { res.status(500).json({ error: "查询历史失败", detail: err.message }); }
  });
}
