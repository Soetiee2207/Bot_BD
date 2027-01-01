import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { createRequireAdminHook } from '../security/http-auth.js';

const SSE_HEARTBEAT_MS = 20_000;

export function registerRealtimeRoutes(app: FastifyInstance, container: AppContainer): void {
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.get('/api/realtime/version', { preHandler: [requireAdmin] }, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    return reply.code(200).send({
      data: container.services.realtime.getSnapshot(),
    });
  });

  app.get('/api/realtime/stream', { preHandler: [requireAdmin] }, async (request, reply) => {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const writeEvent = (event: string, data: unknown) => {
      if (raw.writableEnded || raw.destroyed) return;
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // Send initial version snapshot immediately on connect
    writeEvent('version', container.services.realtime.getSnapshot());

    const unsubscribe = container.services.realtime.subscribe((snapshot) => {
      writeEvent('version', snapshot);
    });

    const heartbeat = setInterval(() => {
      if (raw.writableEnded || raw.destroyed) return;
      writeEvent('ping', { ts: Date.now() });
    }, SSE_HEARTBEAT_MS);
    heartbeat.unref?.();

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!raw.writableEnded && !raw.destroyed) {
        raw.end();
      }
    };

    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
  });
}
