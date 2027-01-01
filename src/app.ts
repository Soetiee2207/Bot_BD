import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppContainer } from './container.js';
import { registerAdminUserRoutes } from './routes/admin-user.routes.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerEmployeeRoutes } from './routes/employee.routes.js';
import { registerHealthRoutes } from './routes/health.routes.js';
import { registerHrmSyncRoutes } from './routes/hrm-sync.routes.js';
import { registerLeaveLedgerRoutes } from './routes/leave-ledger.routes.js';
import { registerLeaveRequestRoutes } from './routes/leave-request.routes.js';
import { registerOvertimeRoutes } from './routes/overtime.routes.js';
import { registerRealtimeRoutes } from './routes/realtime.routes.js';
import { registerReportsRoutes } from './routes/reports.routes.js';
import { registerShiftRuleRoutes } from './routes/shift-rule.routes.js';
import { registerTimesheetRoutes } from './routes/timesheet.routes.js';
import { registerWeeklyMaintenanceRoutes } from './routes/weekly-maintenance.routes.js';
import { registerWorkReportRoutes } from './routes/work-report.routes.js';
import { registerWorkScheduleRoutes } from './routes/work-schedule.routes.js';
import { registerZaloBotRoutes } from './routes/zalo-bot.routes.js';
import { registerZaloGroupRoutes } from './routes/zalo-group.routes.js';
import { registerZaloWebhookRoutes } from './routes/zalo-webhook.routes.js';
import { AppError } from './shared/errors.js';
import { loggerOptions } from './shared/logger.js';

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveFrontendDistDir(): string | null {
  const candidate = path.resolve(process.cwd(), 'frontend', 'dist');
  const indexHtml = path.join(candidate, 'index.html');
  return fs.existsSync(indexHtml) ? candidate : null;
}

export async function buildApp(container: AppContainer): Promise<FastifyInstance> {
  await container.init();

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

  app.addHook('onSend', async (request, reply, payload) => {
    const rawPath = (request.url.split('?')[0] ?? '/').trim();
    if (
      (rawPath === '/api' || rawPath.startsWith('/api/')) &&
      reply.getHeader('cache-control') === undefined
    ) {
      reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
      reply.header('Pragma', 'no-cache');
    }
    return payload;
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

  const frontendDistDir = container.config.serveFrontend ? resolveFrontendDistDir() : null;

  app.setNotFoundHandler((request, reply) => {
    const rawPath = (request.url.split('?')[0] ?? '/').trim();
    const isApiOrHealth =
      rawPath === '/api' ||
      rawPath.startsWith('/api/') ||
      rawPath === '/health' ||
      rawPath.startsWith('/health/');

    if (frontendDistDir && (request.method === 'GET' || request.method === 'HEAD') && !isApiOrHealth) {
      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        decodedPath = '/';
      }
      const relative = decodedPath.replace(/^\/+/, '');
      const candidatePath = path.resolve(frontendDistDir, relative);
      const isInsideDist =
        candidatePath === frontendDistDir ||
        candidatePath.startsWith(`${frontendDistDir}${path.sep}`);

      let fileToServe: string | null = null;
      if (isInsideDist && relative.length > 0 && fs.existsSync(candidatePath)) {
        const stat = fs.statSync(candidatePath);
        if (stat.isFile()) {
          fileToServe = candidatePath;
        }
      }

      // SPA fallback: serve index.html for client-side routes (only when path has no file extension)
      if (!fileToServe && !path.extname(relative)) {
        fileToServe = path.join(frontendDistDir, 'index.html');
      }

      if (fileToServe && fs.existsSync(fileToServe)) {
        const ext = path.extname(fileToServe).toLowerCase();
        const contentType = STATIC_MIME_TYPES[ext] ?? 'application/octet-stream';
        if (relative.startsWith('assets/')) {
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (ext === '.html') {
          reply.header('Cache-Control', 'no-cache');
        }
        reply.type(contentType);
        return reply.code(200).send(fs.createReadStream(fileToServe));
      }
    }

    return reply.code(404).send({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: `Không tìm thấy đường dẫn ${request.method} ${request.url}.`,
      },
    });
  });

  registerHealthRoutes(app, container);
  registerHrmSyncRoutes(app, container);
  registerAuthRoutes(app, container);
  registerAdminUserRoutes(app, container);
  registerEmployeeRoutes(app, container);
  registerLeaveLedgerRoutes(app, container);
  registerLeaveRequestRoutes(app, container);
  registerOvertimeRoutes(app, container);
  registerRealtimeRoutes(app, container);
  registerReportsRoutes(app, container);
  registerShiftRuleRoutes(app, container);
  registerTimesheetRoutes(app, container);
  registerWeeklyMaintenanceRoutes(app, container);
  registerWorkReportRoutes(app, container);
  registerWorkScheduleRoutes(app, container);
  registerZaloBotRoutes(app, container);
  registerZaloGroupRoutes(app, container);
  registerZaloWebhookRoutes(app, container);

  return app;
}
