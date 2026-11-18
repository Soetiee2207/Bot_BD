import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { LeaveRequestController } from '../controllers/leave-request.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerLeaveRequestRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new LeaveRequestController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/leave-requests', controller.list);
    scope.get('/api/leave-requests/:id', controller.detail);
    scope.post('/api/leave-requests', controller.create);

    // Support both POST and PATCH for approve/reject
    scope.post('/api/leave-requests/:id/approve', controller.approve);
    scope.patch('/api/leave-requests/:id/approve', controller.approve);
    scope.post('/api/leave-requests/:id/reject', controller.reject);
    scope.patch('/api/leave-requests/:id/reject', controller.reject);
  });
}
