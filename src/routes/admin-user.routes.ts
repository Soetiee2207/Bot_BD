import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { AdminUserController } from '../controllers/admin-user.controller.js';
import { createRequireAdminHook, createRequireSuperAdminHook } from '../security/http-auth.js';

export function registerAdminUserRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new AdminUserController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);
  const requireSuperAdmin = createRequireSuperAdminHook();

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);
    scope.get('/api/departments', controller.listDepartments);
    scope.get('/api/positions', controller.listPositions);

    scope.register(async (superScope) => {
      superScope.addHook('preHandler', requireSuperAdmin);
      superScope.get('/api/admin-users', controller.list);
      superScope.post('/api/admin-users', controller.create);
      superScope.patch('/api/admin-users/:id', controller.update);
      superScope.put('/api/admin-users/:id', controller.update);
      superScope.delete('/api/admin-users/:id', controller.remove);
      superScope.post('/api/admin-users/:id/reset-password', controller.resetPassword);
    });
  });
}
