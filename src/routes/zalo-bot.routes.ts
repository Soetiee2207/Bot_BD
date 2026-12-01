import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { ZaloBotController } from '../controllers/zalo-bot.controller.js';
import { createRequireAdminHook, createRequireSuperAdminHook } from '../security/http-auth.js';

export function registerZaloBotRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new ZaloBotController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);
  const requireSuperAdmin = createRequireSuperAdminHook();

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);
    scope.addHook('preHandler', requireSuperAdmin);

    scope.get('/api/zalo-bots', controller.list);
    scope.get('/api/zalo-bots/:id', controller.detail);
    scope.post('/api/zalo-bots', controller.create);
    scope.patch('/api/zalo-bots/:id', controller.update);
    scope.put('/api/zalo-bots/:id', controller.update);
    scope.delete('/api/zalo-bots/:id', controller.remove);
    scope.post('/api/zalo-bots/:id/test-connection', controller.testConnection);

    scope.get('/api/zalo-bots/:id/templates', controller.listTemplates);
    scope.put('/api/zalo-bots/:id/templates/:key', controller.upsertTemplate);
    scope.post('/api/zalo-bots/:id/templates/reset', controller.resetTemplates);
    scope.get('/api/zalo-bots/:id/templates/export', controller.exportTemplates);
    scope.post('/api/zalo-bots/:id/templates/import', controller.importTemplates);
    scope.post('/api/zalo-bots/:id/templates/preview', controller.previewTemplate);
  });
}
