import type { Express, Request } from 'express';
import { jwtAuth } from '../middleware/jwt-auth.js';
import { getDashboardSummary } from '../services/dashboard-summary.ts';

type DashboardRequest = Request & { user: Parameters<typeof getDashboardSummary>[0] };

export function registerDashboardRoutes(app: Express) {
  app.get('/api/dashboard/summary', jwtAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(getDashboardSummary((req as DashboardRequest).user));
  });
}
