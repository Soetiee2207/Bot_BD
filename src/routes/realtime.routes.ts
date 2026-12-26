import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerRealtimeRoutes(app: FastifyInstance, container: AppContainer): void {
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.get('/api/realtime/version', { preHandler: [requireAdmin] }, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    return reply.code(200).send({
      data: container.services.realtime.getSnapshot(),
    });
  });
}
