import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';

const botTemplateParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
  key: z.string().trim().min(1).max(100),
});

export class ZaloBotController {
  constructor(private readonly container: AppContainer) {}

  list = async (_request: FastifyRequest, reply: FastifyReply) => {
    const bots = await this.container.services.zaloBots.list();
    return reply.code(200).send({ data: bots });
  };

  detail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const bot = await this.container.services.zaloBots.getById(id);
    return reply.code(200).send({ data: bot });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const created = await this.container.services.zaloBots.create(request.body, request.actor!);
    return reply.code(201).send({ data: created });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const updated = await this.container.services.zaloBots.update(id, request.body, request.actor!);
    return reply.code(200).send({ data: updated });
  };

  remove = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    await this.container.services.zaloBots.delete(id, request.actor!);
    return reply.code(200).send({ data: { deleted: true } });
  };

  testConnection = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const result = await this.container.services.zaloBots.testConnection(id);
    return reply.code(200).send({ data: result });
  };

  listTemplates = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const templates = await this.container.services.zaloBots.listTemplates(id);
    return reply.code(200).send({ data: templates });
  };

  upsertTemplate = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id, key } = parseOrThrow(botTemplateParamSchema, request.params);
    const updated = await this.container.services.zaloBots.upsertTemplate(
      id,
      key,
      request.body,
      request.actor!,
    );
    return reply.code(200).send({ data: updated });
  };

  resetTemplates = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const templates = await this.container.services.zaloBots.resetTemplates(
      id,
      request.body,
      request.actor!,
    );
    return reply.code(200).send({ data: templates });
  };

  exportTemplates = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const exported = await this.container.services.zaloBots.exportTemplates(id);
    return reply.code(200).send({ data: exported });
  };

  importTemplates = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const templates = await this.container.services.zaloBots.importTemplates(
      id,
      request.body,
      request.actor!,
    );
    return reply.code(200).send({ data: templates });
  };

  previewTemplate = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const preview = await this.container.services.zaloBots.previewTemplate(id, request.body);
    return reply.code(200).send({ data: preview });
  };
}
