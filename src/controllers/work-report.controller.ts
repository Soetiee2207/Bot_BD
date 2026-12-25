import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { idParamSchema, isoDateSchema, parseOrThrow } from '../validators/common.js';

const downloadQuerySchema = z.object({
  date: isoDateSchema,
  kind: z.enum(['DAILY_REPORT', 'DAILY_PLAN']),
});

const dailyViewQuerySchema = z.object({
  date: isoDateSchema.optional(),
});

export class WorkReportController {
  constructor(private readonly container: AppContainer) {}

  getDaily = async (request: FastifyRequest, reply: FastifyReply) => {
    const q = parseOrThrow(dailyViewQuerySchema, request.query ?? {});
    const data = await this.container.services.workReports.getDailyView(q.date);
    return reply.code(200).send({ data });
  };

  listTemplates = async (_request: FastifyRequest, reply: FastifyReply) => {
    const items = await this.container.services.workReports.listTemplates();
    return reply.code(200).send({ data: items });
  };

  uploadTemplate = async (request: FastifyRequest, reply: FastifyReply) => {
    const tpl = await this.container.services.workReports.uploadTemplate(request.body, request.actor!);
    return reply.code(201).send({ data: tpl });
  };

  deleteTemplate = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    await this.container.services.workReports.deleteTemplate(id);
    return reply.code(200).send({ ok: true });
  };

  createEntry = async (request: FastifyRequest, reply: FastifyReply) => {
    const entry = await this.container.services.workReports.createEntry(request.body, request.actor!);
    return reply.code(201).send({ data: entry });
  };

  updateEntry = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const entry = await this.container.services.workReports.updateEntry(id, request.body, request.actor!);
    return reply.code(200).send({ data: entry });
  };

  deleteEntry = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    await this.container.services.workReports.deleteEntry(id, request.actor!);
    return reply.code(200).send({ ok: true });
  };

  createPlanItem = async (request: FastifyRequest, reply: FastifyReply) => {
    const item = await this.container.services.workReports.createPlanItem(request.body, request.actor!);
    return reply.code(201).send({ data: item });
  };

  updatePlanItem = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const item = await this.container.services.workReports.updatePlanItem(
      id,
      request.body,
      request.actor!,
    );
    return reply.code(200).send({ data: item });
  };

  deletePlanItem = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    await this.container.services.workReports.deletePlanItem(id, request.actor!);
    return reply.code(200).send({ ok: true });
  };

  download = async (request: FastifyRequest, reply: FastifyReply) => {
    const q = parseOrThrow(downloadQuerySchema, request.query);
    const { fileName, buffer } = await this.container.services.workReports.getDownloadFile(
      q.date,
      q.kind,
    );
    reply.header(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    reply.header('Content-Disposition', `attachment; filename="${fileName}"`);
    return reply.code(200).send(buffer);
  };

  getDeadlineSettings = async (_request: FastifyRequest, reply: FastifyReply) => {
    const data = await this.container.services.workReports.getDeadlineSettings();
    return reply.code(200).send({ data });
  };

  updateDeadlineSettings = async (request: FastifyRequest, reply: FastifyReply) => {
    const data = await this.container.services.workReports.updateDeadlineSettings(
      request.body,
      request.actor!,
    );
    return reply.code(200).send({ data });
  };

  triggerDeadlineAlertCheck = async (request: FastifyRequest, reply: FastifyReply) => {
    const res = await this.container.integrations.workReportDeadlineScheduler.checkAndSendAlert({
      force: true,
      ctx: request.actor!,
    });
    return reply.code(200).send({ data: res });
  };
}
