import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { WorkScheduleController } from '../controllers/work-schedule.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerWorkScheduleRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new WorkScheduleController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/work-schedules/templates', controller.listTemplates);
    scope.post(
      '/api/work-schedules/templates/upload',
      { bodyLimit: 15 * 1024 * 1024 },
      controller.uploadTemplate,
    );
    scope.get('/api/work-schedules/week', controller.getWeek);
    scope.post('/api/work-schedules/week/sync', controller.syncWeek);
    scope.get('/api/work-schedules/week/export', controller.exportWeek);
    scope.put('/api/work-schedules/cell', controller.setCell);
    scope.post('/api/work-schedules/batch-cells', controller.batchCells);
    scope.post('/api/work-schedules/row-fill', controller.rowFill);
    scope.post('/api/work-schedules/bulk-fill', controller.bulkFill);
    scope.put('/api/work-schedules/week-lock', controller.setWeekLock);
    scope.get('/api/work-schedules/audit-logs', controller.listAuditLogs);
    scope.post(
      '/api/work-schedules/import-week',
      { bodyLimit: 15 * 1024 * 1024 },
      controller.importWeek,
    );
  });
}
