import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import {
  SESSION_COOKIE_NAME,
  clearAuthCookies,
  setAuthCookies,
} from '../security/http-auth.js';

export class AuthController {
  constructor(private readonly container: AppContainer) {}

  login = async (request: FastifyRequest, reply: FastifyReply) => {
    const userAgent =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null;
    const result = await this.container.services.auth.login(request.body, {
      ipAddress: request.ip ?? null,
      userAgent,
    });
    setAuthCookies(
      reply,
      this.container.config,
      result.sessionToken,
      result.csrfToken,
      result.expiresAt,
    );
    return reply.code(200).send({
      data: {
        user: result.admin,
        csrfToken: result.csrfToken,
        expiresAt: result.expiresAt,
      },
    });
  };

  logout = async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies[SESSION_COOKIE_NAME];
    await this.container.services.auth.logout(token, request.actor!);
    clearAuthCookies(reply, this.container.config);
    return reply.code(200).send({ data: { loggedOut: true } });
  };

  me = async (request: FastifyRequest, reply: FastifyReply) => {
    const auth = request.auth!;
    return reply.code(200).send({
      data: {
        user: auth.admin,
        csrfToken: auth.session.csrfToken,
        expiresAt: auth.session.expiresAt,
      },
    });
  };

  changePassword = async (request: FastifyRequest, reply: FastifyReply) => {
    const auth = request.auth!;
    await this.container.services.auth.changePassword(
      auth.admin.id,
      request.body,
      request.actor!,
    );
    clearAuthCookies(reply, this.container.config);
    return reply.code(200).send({
      data: {
        changed: true,
        requiresRelogin: true,
      },
    });
  };
}
