import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppContainer } from './container.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerEmployeeRoutes } from './routes/employee.routes.js';
import { registerHealthRoutes } from './routes/health.routes.js';
import { registerLeaveRequestRoutes } from './routes/leave-request.routes.js';
import { registerReportsRoutes } from './routes/reports.routes.js';
import { registerZaloGroupRoutes } from './routes/zalo-group.routes.js';
import { registerZaloWebhookRoutes } from './routes/zalo-webhook.routes.js';
import { AppError } from './shared/errors.js';
import { loggerOptions } from './shared/logger.js';

export async function buildApp(container: AppContainer): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(container.config.logLevel),
    trustProxy: container.config.trustProxy,
  });

  await app.register(cookie);
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      code: 'RATE_LIMITED',
      message: `Thao tác quá nhiều lần. Vui lòng thử lại sau ${Math.ceil(context.ttl / 1000)} giây.`,
    }),
  });

  // Allow empty body when Content-Type: application/json is sent on action endpoints
  // (e.g. POST/PATCH /api/leave-requests/:id/approve or POST /api/auth/logout).
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const str = typeof body === 'string' ? body.trim() : '';
    if (str.length === 0) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(str));
    } catch (err) {
      const syntaxErr = err as Error & { statusCode?: number; code?: string };
      syntaxErr.statusCode = 400;
      syntaxErr.code = 'FST_ERR_CTP_INVALID_JSON_BODY';
      done(syntaxErr, undefined);
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, request, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      });
    }

    if (err.statusCode === 429) {
      return reply.code(429).send({
        error: {
          code: 'RATE_LIMITED',
          message: err.message,
        },
      });
    }

    if (err.statusCode === 400 || err.code === 'FST_ERR_CTP_INVALID_JSON_BODY') {
      return reply.code(400).send({
        error: {
          code: 'BAD_REQUEST',
          message: 'Payload JSON không hợp lệ.',
        },
      });
    }

    request.log.error({ err }, 'Unhandled application error');
    return reply.code(500).send({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Lỗi hệ thống nội bộ.',
      },
    });
  });

  app.setNotFoundHandler((request, reply) => {
    return reply.code(404).send({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: `Không tìm thấy đường dẫn ${request.method} ${request.url}.`,
      },
    });
  });

  registerHealthRoutes(app, container);
  registerAuthRoutes(app, container);
  registerEmployeeRoutes(app, container);
  registerLeaveRequestRoutes(app, container);
  registerReportsRoutes(app, container);
  registerZaloGroupRoutes(app, container);
  registerZaloWebhookRoutes(app, container);

  return app;
}
