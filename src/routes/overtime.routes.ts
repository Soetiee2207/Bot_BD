import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { OvertimeController } from '../controllers/overtime.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerOvertimeRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new OvertimeController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/overtime', controller.list);
    scope.post('/api/overtime', controller.create);
    scope.patch('/api/overtime/:id', controller.update);
    scope.put('/api/overtime/:id', controller.update);
    scope.delete('/api/overtime/:id', controller.remove);
    scope.get('/api/employees/:id/comp-hours', controller.employeeDetail);
    scope.post('/api/employees/:id/comp-hours/adjust', controller.adjustEmployee);
  });
}
