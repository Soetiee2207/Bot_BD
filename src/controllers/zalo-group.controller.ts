import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import type { ZaloGroup } from '../domain/entities.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';

export class ZaloGroupController {
  constructor(private readonly container: AppContainer) {}

  private async presentGroup(group: ZaloGroup) {
    const bot = group.botId ? await this.container.repositories.zaloBots.findById(group.botId) : null;
    return {
      ...group,
      botName: bot?.name ?? null,
      botDepartment: bot?.department ?? null,
      botCode: bot?.code ?? null,
    };
  }

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const groups = await this.container.services.zaloGroups.list(request.query);
    return reply.code(200).send({
      data: await Promise.all(groups.map((g) => this.presentGroup(g))),
    });
  };

  detail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const group = await this.container.services.zaloGroups.getById(id);
    return reply.code(200).send({ data: await this.presentGroup(group) });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const group = await this.container.services.zaloGroups.create(request.body, request.actor!);
    return reply.code(201).send({ data: await this.presentGroup(group) });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const group = await this.container.services.zaloGroups.update(id, request.body, request.actor!);
    return reply.code(200).send({ data: await this.presentGroup(group) });
  };

  remove = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    await this.container.services.zaloGroups.delete(id, request.actor!);
    return reply.code(200).send({ ok: true });
  };
}
