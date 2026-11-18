import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';

export function registerHealthRoutes(app: FastifyInstance, container: AppContainer): void {
  const handler = async () => {
    const dbCheck = container.db.prepare('SELECT 1 AS ok').get() as { ok: number };
    const mig = container.db
      .prepare('SELECT MAX(version) AS v FROM schema_migrations')
      .get() as { v: number | null };
    return {
      status: 'ok',
      database: dbCheck.ok === 1 ? 'connected' : 'error',
      schemaVersion: mig.v ?? 0,
      timestamp: container.clock.now().toISOString(),
    };
  };

  app.get('/health', handler);
  app.get('/api/health', handler);
}
