import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { ReportsController } from '../controllers/reports.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerReportsRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new ReportsController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/reports/google-sheets/status', controller.googleSheetsStatus);
    scope.post('/api/reports/google-sheets/sync', controller.syncGoogleSheets);

    scope.get('/api/reports/weekly', controller.listWeeklyReports);
    scope.get('/api/reports/weekly/:id', controller.getWeeklyReportDetail);
    scope.get('/api/reports/weekly/:id/download', controller.downloadWeeklyReport);
  });
}
