import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { TimesheetController } from '../controllers/timesheet.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerTimesheetRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new TimesheetController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/timesheets/view', controller.getView);
    scope.post(
      '/api/timesheets/templates',
      { bodyLimit: 15 * 1024 * 1024 },
      controller.uploadTemplate,
    );
    scope.post('/api/timesheets/sync', controller.syncPeriod);
    scope.put('/api/timesheets/cells', controller.setCellOverride);
    scope.delete('/api/timesheets/cells', controller.clearCellOverride);
    scope.post('/api/timesheets/batch-cells', controller.batchCells);
    scope.put('/api/timesheets/lock', controller.setLock);
    scope.get('/api/timesheets/audit-logs', controller.listAuditLogs);
    scope.get('/api/timesheets/export', controller.exportExcel);
  });
}
