import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { ZaloGroupController } from '../controllers/zalo-group.controller.js';
import { createRequireAdminHook, createRequireSuperAdminHook } from '../security/http-auth.js';

export function registerZaloGroupRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new ZaloGroupController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);
  const requireSuperAdmin = createRequireSuperAdminHook();

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);
    scope.addHook('preHandler', requireSuperAdmin);

    scope.get('/api/zalo-groups', controller.list);
    scope.get('/api/zalo-groups/:id', controller.detail);
    scope.post('/api/zalo-groups', controller.create);
    scope.patch('/api/zalo-groups/:id', controller.update);
    scope.put('/api/zalo-groups/:id', controller.update);
    scope.delete('/api/zalo-groups/:id', controller.remove);
  });
}
