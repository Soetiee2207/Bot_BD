import fs from 'node:fs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export class ReportsController {
  constructor(private readonly container: AppContainer) {}

  googleSheetsStatus = async (_request: FastifyRequest, reply: FastifyReply) => {
    const snapshot = this.container.integrations.googleSheetsSync.getStatus();
    return reply.code(200).send({ data: snapshot });
  };

  syncGoogleSheets = async (request: FastifyRequest, reply: FastifyReply) => {
    const snapshot = await this.container.integrations.googleSheetsSync.syncNow(request.actor!);
    return reply.code(200).send({ data: snapshot });
  };

  listWeeklyReports = async (_request: FastifyRequest, reply: FastifyReply) => {
    const reports = this.container.integrations.weeklyReports.listReports();
    return reply.code(200).send({ data: reports });
  };

  getWeeklyReportDetail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const report = this.container.integrations.weeklyReports.getReportById(id);
    return reply.code(200).send({ data: report });
  };

  downloadWeeklyReport = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const file = this.container.integrations.weeklyReports.getDownloadableFile(id);
    const buffer = fs.readFileSync(file.filePath);

    return reply
      .code(200)
      .header('Content-Type', XLSX_MIME_TYPE)
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .header('Content-Length', String(buffer.length))
      .send(buffer);
  };
}
