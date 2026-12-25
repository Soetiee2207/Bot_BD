import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import { sameDepartment } from '../domain/department.js';
import { getDepartmentScope } from '../security/http-auth.js';
import { ForbiddenError } from '../shared/errors.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';

export class AdminUserController {
  constructor(private readonly container: AppContainer) {}

  list = async (_request: FastifyRequest, reply: FastifyReply) => {
    const users = await this.container.services.adminUsers.list();
    return reply.code(200).send({ data: users });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const created = await this.container.services.adminUsers.create(request.body, request.actor!);
    return reply.code(201).send({ data: created });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const updated = await this.container.services.adminUsers.update(id, request.body, request.actor!);
    return reply.code(200).send({ data: updated });
  };

  resetPassword = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    await this.container.services.adminUsers.resetPassword(id, request.body, request.actor!);
    return reply.code(200).send({ data: { reset: true } });
  };

  remove = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    await this.container.services.adminUsers.delete(id, request.actor!);
    return reply.code(200).send({ ok: true });
  };

  listDepartments = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    if (scope) {
      return reply.code(200).send({ data: [scope] });
    }
    const departments = await this.container.services.adminUsers.listDepartments();
    return reply.code(200).send({ data: departments });
  };

  listPositions = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = (request.query ?? {}) as { department?: string };
    const requestedDept = typeof query.department === 'string' ? query.department.trim() : '';
    const scope = getDepartmentScope(request);
    if (scope) {
      if (requestedDept && !sameDepartment(scope, requestedDept)) {
        throw new ForbiddenError(
          'Bạn không có quyền truy cập chức vụ của phòng ban khác.',
          'DEPARTMENT_FORBIDDEN',
        );
      }
      const positions = await this.container.services.adminUsers.listPositions(scope);
      return reply.code(200).send({ data: positions });
    }
    const positions = await this.container.services.adminUsers.listPositions(requestedDept || undefined);
    return reply.code(200).send({ data: positions });
  };
}
