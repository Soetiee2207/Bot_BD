import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { ZaloWebhookController } from '../controllers/zalo-webhook.controller.js';

export function registerZaloWebhookRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new ZaloWebhookController(container);
  app.post('/api/v1/integrations/zalo/webhook', controller.handle);
  app.post('/api/v1/integrations/zalo/webhook/:botCode', controller.handle);
}
