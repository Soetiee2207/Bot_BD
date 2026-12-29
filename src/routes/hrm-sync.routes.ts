import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { createRequireAdminHook, createRequireSuperAdminHook } from '../security/http-auth.js';
import { UnauthorizedError, ValidationError } from '../shared/errors.js';
import { isoDateSchema, parseOrThrow } from '../validators/common.js';
import { syncBatchBodySchema, verifySyncSecretConstantTime } from '../integrations/hrm-sync/hrm-sync.types.js';

const reconcileBodySchema = z.object({
  from: isoDateSchema,
  to: isoDateSchema,
});

export function registerHrmSyncRoutes(app: FastifyInstance, container: AppContainer): void {
  const requireAdmin = createRequireAdminHook(container.services.auth);
  const requireSuperAdmin = createRequireSuperAdminHook();

  // Server-to-server inbound sync endpoint from HRM_System (secret header auth, NO session cookie)
  app.post('/api/integrations/hrm/sync', { bodyLimit: 5 * 1024 * 1024 }, async (request, reply) => {
    const expectedSecret = container.integrations.hrmSync.getSecret();
    const provided = request.headers['x-sync-secret'];
    if (!verifySyncSecretConstantTime(provided, expectedSecret)) {
      throw new UnauthorizedError('X-Sync-Secret không hợp lệ.', 'INVALID_SYNC_SECRET');
    }

    const body = parseOrThrow(syncBatchBodySchema, request.body);
    const results = await container.integrations.hrmSync.handleInboundEvents(body.events);
    const hasLocked = results.some((r) => r.status === 'LOCKED');
    const allDuplicate = results.length > 0 && results.every((r) => r.status === 'DUPLICATE');
    const statusCode = results.length === 1 && hasLocked ? 423 : 200;

    return reply.code(statusCode).send({
      ok: statusCode === 200,
      duplicate: allDuplicate,
      data: { results },
    });
  });

  // Admin monitoring & manual reconcile endpoints
  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/integrations/hrm/status', async (_request, reply) => {
      const status = await container.integrations.hrmSync.getStatus();
      return reply.code(200).send({ data: status });
    });

    scope.post(
      '/api/integrations/hrm/reconcile',
      { preHandler: requireSuperAdmin },
      async (request, reply) => {
        const body = parseOrThrow(reconcileBodySchema, request.body);
        if (body.from > body.to) {
          throw new ValidationError('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
        }
        const summary = await container.integrations.hrmSync.reconcileFromHrm(body);
        return reply.code(200).send({ data: summary });
      },
    );

    scope.post(
      '/api/integrations/hrm/flush',
      { preHandler: requireSuperAdmin },
      async (_request, reply) => {
        const result = await container.integrations.hrmSync.flushOutbox(50);
        return reply.code(200).send({ data: result });
      },
    );
  });
}
