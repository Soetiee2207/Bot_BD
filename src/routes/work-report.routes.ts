import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { WorkReportController } from '../controllers/work-report.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerWorkReportRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new WorkReportController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/work-reports', controller.getDaily);
    scope.get('/api/work-reports/download', controller.download);
    scope.get('/api/work-reports/deadline-settings', controller.getDeadlineSettings);
    scope.put('/api/work-reports/deadline-settings', controller.updateDeadlineSettings);
    scope.post('/api/work-reports/deadline-alert/check', controller.triggerDeadlineAlertCheck);

    scope.get('/api/work-reports/templates', controller.listTemplates);
    scope.post('/api/work-reports/templates', { bodyLimit: 25 * 1024 * 1024 }, controller.uploadTemplate);
    scope.delete('/api/work-reports/templates/:id', controller.deleteTemplate);

    scope.post('/api/work-reports/entries', controller.createEntry);
    scope.patch('/api/work-reports/entries/:id', controller.updateEntry);
    scope.delete('/api/work-reports/entries/:id', controller.deleteEntry);

    scope.post('/api/work-reports/plans', controller.createPlanItem);
    scope.patch('/api/work-reports/plans/:id', controller.updatePlanItem);
    scope.delete('/api/work-reports/plans/:id', controller.deletePlanItem);
  });
}
