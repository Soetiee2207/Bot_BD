import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { AuthController } from '../controllers/auth.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerAuthRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new AuthController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  // Public login endpoint with strict rate limit per IP.
  // No public /register route exists (admin-managed accounts only).
  app.post(
    '/api/auth/login',
    {
      config: {
        rateLimit: {
          max: container.config.loginRateLimitMax,
          timeWindow: container.config.loginRateLimitWindowMs,
        },
      },
    },
    controller.login,
  );

  app.post('/api/auth/logout', { preHandler: [requireAdmin] }, controller.logout);
  app.get('/api/auth/me', { preHandler: [requireAdmin] }, controller.me);
  app.post(
    '/api/auth/change-password',
    {
      preHandler: [requireAdmin],
      config: {
        rateLimit: {
          max: Math.max(container.config.loginRateLimitMax, 10),
          timeWindow: container.config.loginRateLimitWindowMs,
        },
      },
    },
    controller.changePassword,
  );
}
