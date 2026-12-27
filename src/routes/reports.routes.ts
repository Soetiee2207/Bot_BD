import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { ReportsController } from '../controllers/reports.controller.js';
import { createRequireAdminHook, createRequireSuperAdminHook } from '../security/http-auth.js';

export function registerReportsRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new ReportsController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);
  const requireSuperAdmin = createRequireSuperAdminHook();

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);
    scope.get('/api/reports/drive-link', controller.driveLink);
    scope.post('/api/reports/google-drive/sync-all', controller.syncGoogleDriveAll);
    scope.get('/api/reports/public-link', controller.publicLinkStatus);
    scope.post('/api/reports/public-link/start', controller.startPublicLink);
    scope.post('/api/reports/public-link/stop', controller.stopPublicLink);
  });

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);
    scope.addHook('preHandler', requireSuperAdmin);

    scope.get('/api/reports/google-sheets/status', controller.googleSheetsStatus);
    scope.post('/api/reports/google-sheets/sync', controller.syncGoogleSheets);

    scope.get('/api/reports/weekly', controller.listWeeklyReports);
    scope.get('/api/reports/weekly/:id', controller.getWeeklyReportDetail);
    scope.get('/api/reports/weekly/:id/download', controller.downloadWeeklyReport);

    scope.get('/api/reports/backups/status', controller.backupStatus);
    scope.post('/api/reports/backups/run', controller.runBackupNow);
    scope.post('/api/reports/backups/cleanup', controller.runRetentionNow);
    scope.get('/api/reports/backups/:fileName/download', controller.downloadBackup);
  });
}
