import { registerBusinessOwners } from "./routes/business-owners.ts";
import { registerDashboardRoutes } from "./routes/dashboard.ts";
import { registerAiRoutes } from './routes/ai.ts';
import { registerStartupDiagnostics } from "./routes/startup-diagnostics.ts";
import express from "express";
import { registerProductRoutes } from "./routes/products.ts";
import cron from "node-cron";
import { PORT, readConfig } from "./config.js";
import { getDB as getStandardDB } from "./services/standard-store.js";
import { createPublicationWorker } from "./services/standard-publication-outbox.js";
import { registerHistoryRoutes } from "./routes/history.js";
import { registerAssemblySchedulingRoutes } from "./routes/assembly-scheduling.ts";
import { generateScheduledDraft } from "./services/assembly-scheduling.ts";
import { registerProductionRoutes } from "./routes/production.js";
import { initDefaultAdmin } from "./services/users.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { initEmployeeData } from "./services/employees.js";
import { registerEmployeeRoutes } from "./routes/employees.js";
import { registerKingdeeRoutes } from "./routes/kingdee.js";
import { registerProductionEntryRoutes } from "./routes/production-entry.js";
import { registerProductionEntryInjectionRoutes } from "./routes/production-entry-injection.js";
import { registerQuotationRoutes } from "./routes/quotations.js";
import { registerStandardRoutes } from "./routes/standards.js";
import { registerOrganizationRoutes } from "./routes/organization.ts";
import { registerEngineeringChangeRoutes } from "./routes/engineering-changes.ts";
import { registerInventoryCountRoutes } from "./routes/inventory-counts.ts";
import { registerSampleRoutes } from "./routes/samples.ts";
import { registerSampleArchiveRoutes } from "./routes/sample-archives.ts";
import { registerSampleHistoryRoutes } from "./routes/sample-history.ts";
import { registerNotificationRoutes } from "./routes/notifications.js";
import { registerSystemSettingsRoutes } from "./routes/system-settings.js";
import { registerCustomerAccountRoutes } from "./routes/customer-system-accounts.ts";
import { registerFeedbackRoutes } from "./routes/feedback.js";
import { createProductionScheduler } from "./services/production-report-scheduler.js";
import { createStandardReviewReminders } from "./services/standard-review-reminders.js";
import { productionQueryMetrics } from "./middleware/request-metrics.js";
import { productionRecoveryLock } from "./middleware/production-recovery-lock.js";

import { startAutomationWorker } from "./services/automation-supervisor.ts";
import { registerAutomationDataRoutes } from "./routes/automation-data.ts";

const app = express();
// The production API listens on loopback behind Nginx, which overwrites X-Forwarded-For.
if (process.env.NODE_ENV === "production") app.set("trust proxy", "loopback");
const assemblySchedulingAvailable = process.env.NODE_ENV === "development";
registerCustomerAccountRoutes(app);
registerStartupDiagnostics(app);
// Warehouse confirmation can include two base64-encoded 8 MB files.
app.post("/api/engineering-changes/:id/actions", express.json({ limit: "24mb" }));
app.use(express.json({ limit: "20mb" }));
app.use(productionQueryMetrics);
app.use(productionRecoveryLock);
app.get("/api/health", (_req, res) => res.json({ ok: true, service: "teao-api" }));

// ---- routes ----

registerAiRoutes(app);
registerDashboardRoutes(app);
registerHistoryRoutes(app);
registerQuotationRoutes(app);
registerProductionRoutes(app);
registerAutomationDataRoutes(app);
if (assemblySchedulingAvailable) registerAssemblySchedulingRoutes(app);
registerAuthRoutes(app);
registerAdminRoutes(app);
registerEmployeeRoutes(app);
registerKingdeeRoutes(app);
registerProductionEntryRoutes(app);
registerProductionEntryInjectionRoutes(app);
registerStandardRoutes(app);
registerNotificationRoutes(app);
const engineeringChangeWorker = registerEngineeringChangeRoutes(app);
registerOrganizationRoutes(app);
registerFeedbackRoutes(app);
registerSystemSettingsRoutes(app);
const productServices = registerProductRoutes(app);
registerSampleArchiveRoutes(app);
registerSampleHistoryRoutes(app);
const inventoryCountWorker = registerInventoryCountRoutes(app);
const sampleWorker = registerSampleRoutes(app, undefined, undefined, productServices);

const owners = registerBusinessOwners(app, sampleWorker.samples, productServices.missingDrawings);

// ---- cron: daily push ----

const productionScheduler = createProductionScheduler(cron);
const standardReviewReminders = createStandardReviewReminders();
const standardPublicationWorker = createPublicationWorker(getStandardDB(), readConfig);

// ---- start ----

(async () => {
  try {
    await initDefaultAdmin();
    await initEmployeeData();
  } catch (err) {
    console.error(`[startup] ${err.message}`);
    process.exit(1);
  }

  app.listen(PORT, "127.0.0.1", (error) => {
    if (error) {
      console.error(`[startup] ${error.code || "LISTEN_FAILED"}`);
      process.exit(1);
    }
    console.log(`teao-api running on port ${PORT}`);
    productionScheduler.start();
    startAutomationWorker();
    if (assemblySchedulingAvailable) {
      cron.schedule("* * * * *", () => {
        try { generateScheduledDraft(); }
        catch { console.error("[assembly-scheduling] 次日草案生成失败"); }
      });
    }
    productServices.start(cron);
    standardReviewReminders.start(cron);
    standardPublicationWorker.start(cron);
    engineeringChangeWorker.wake();
    cron.schedule("* * * * *", engineeringChangeWorker.wake);
    inventoryCountWorker.wake();
    cron.schedule("* * * * *", inventoryCountWorker.wake);
    owners.wake();
    cron.schedule("* * * * *", owners.wake);
    sampleWorker.wake();
    cron.schedule("* * * * *", sampleWorker.wake);
  });
})();
