import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';

export class ZaloGroupController {
  constructor(private readonly container: AppContainer) {}

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const groups = this.container.services.zaloGroups.list(request.query);
    return reply.code(200).send({ data: groups });
  };

  detail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const group = this.container.services.zaloGroups.getById(id);
    return reply.code(200).send({ data: group });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const group = this.container.services.zaloGroups.create(request.body, request.actor!);
    return reply.code(201).send({ data: group });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const group = this.container.services.zaloGroups.update(id, request.body, request.actor!);
    return reply.code(200).send({ data: group });
  };
}
