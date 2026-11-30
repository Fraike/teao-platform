const QUERY_PATHS = new Set([
  "/api/production/report",
  "/api/production/report/records",
  "/api/production/entries",
  "/api/production/injection/entries",
  "/api/quotations",
  "/api/kingdee/materials",
  "/api/kingdee/production-materials",
  "/api/kingdee/outside-materials",
  "/api/kingdee/customers",
  "/api/kingdee/suppliers",
  "/api/standards",
  "/api/standards/categories",
  "/api/notifications",
  "/api/products",
  "/api/automation-data",
]);

function metricPath(path) {
  if (QUERY_PATHS.has(path)) return path;
  if (["/api/products/resolve", "/api/products/sync", "/api/products/imports"].includes(path)) return null;
  if (/^\/api\/products\/[^/]+\/files\/[^/]+\/content$/.test(path)) return "/api/products/:id/files/:fileId/content";
  if (/^\/api\/products\/[^/]+$/.test(path)) return "/api/products/:id";
  return null;
}

export function productionQueryMetrics(req, res, next) {
  if (req.method !== "GET") return next();
  const path = metricPath(req.path);
  if (!path) return next();
  const startedAt = performance.now();
  res.once("finish", () => {
    const responseBytes = res.locals?.responseBytes ?? Number(res.getHeader?.("content-length"));
    console.info(JSON.stringify({
      event: "api_query",
      path,
      status: res.statusCode,
      durationMs: Math.round(performance.now() - startedAt),
      error: res.statusCode >= 400,
      ...(Number.isFinite(res.locals?.responseRows) ? { responseRows: res.locals.responseRows } : {}),
      ...(Number.isFinite(responseBytes) ? { responseBytes } : {}),
    }));
  });
  next();
}
