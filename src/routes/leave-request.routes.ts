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
    scope.get('/api/leave-requests/export', controller.exportExcel);
    scope.get('/api/leave-requests/:id', controller.detail);
    scope.post('/api/leave-requests', controller.create);
    scope.patch('/api/leave-requests/:id', controller.update);
    scope.put('/api/leave-requests/:id', controller.update);
    scope.delete('/api/leave-requests/:id', controller.remove);
    scope.post('/api/leave-requests/batch-approve', controller.batchApprove);
    scope.post('/api/leave-requests/reset-export', controller.resetExport);

    // Support both POST and PATCH for approve/reject
    scope.post('/api/leave-requests/:id/approve', controller.approve);
    scope.patch('/api/leave-requests/:id/approve', controller.approve);
    scope.post('/api/leave-requests/:id/reject', controller.reject);
    scope.patch('/api/leave-requests/:id/reject', controller.reject);
    scope.post('/api/leave-requests/:id/cancel', controller.cancel);
    scope.patch('/api/leave-requests/:id/cancel', controller.cancel);
  });
}
