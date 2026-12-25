import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';

export function registerHealthRoutes(app: FastifyInstance, container: AppContainer): void {
  const handler = async () => {
    const dbCheck = await container.db.queryOne<{ ok: number }>('SELECT 1 AS ok');
    const mig = await container.db.queryOne<{ v: number | null }>(
      'SELECT MAX(version) AS v FROM schema_migrations',
    );
    return {
      status: 'ok',
      database: Number(dbCheck?.ok) === 1 ? 'connected' : 'error',
      dialect: container.db.dialect,
      schemaVersion: mig?.v ?? 0,
      timestamp: container.clock.now().toISOString(),
    };
  };

  app.get('/health', handler);
  app.get('/api/health', handler);
}
