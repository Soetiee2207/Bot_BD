import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { WeeklyMaintenanceController } from '../controllers/weekly-maintenance.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerWeeklyMaintenanceRoutes(
  app: FastifyInstance,
  container: AppContainer,
): void {
  const controller = new WeeklyMaintenanceController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/weekly-maintenance/view', controller.getView);
    scope.post(
      '/api/weekly-maintenance/templates',
      { bodyLimit: 20 * 1024 * 1024 },
      controller.uploadTemplate,
    );
    scope.post('/api/weekly-maintenance/generate', controller.generate);
    scope.put('/api/weekly-maintenance/state', controller.saveState);
    scope.get('/api/weekly-maintenance/export', controller.exportExcel);
  });
}
