import fs from 'node:fs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export class ReportsController {
  constructor(private readonly container: AppContainer) {}

  googleSheetsStatus = async (_request: FastifyRequest, reply: FastifyReply) => {
    const snapshot = await this.container.integrations.googleSheetsSync.getStatus();
    return reply.code(200).send({ data: snapshot });
  };

  syncGoogleSheets = async (request: FastifyRequest, reply: FastifyReply) => {
    const snapshot = await this.container.integrations.googleSheetsSync.syncNow(request.actor!);
    return reply.code(200).send({ data: snapshot });
  };

  listWeeklyReports = async (_request: FastifyRequest, reply: FastifyReply) => {
    const reports = await this.container.integrations.weeklyReports.listReports();
    return reply.code(200).send({ data: reports });
  };

  getWeeklyReportDetail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const report = await this.container.integrations.weeklyReports.getReportById(id);
    return reply.code(200).send({ data: report });
  };

  downloadWeeklyReport = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const file = await this.container.integrations.weeklyReports.getDownloadableFile(id);
    const buffer = fs.readFileSync(file.filePath);

    return reply
      .code(200)
      .header('Content-Type', XLSX_MIME_TYPE)
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .header('Content-Length', String(buffer.length))
      .send(buffer);
  };

  driveLink = async (_request: FastifyRequest, reply: FastifyReply) => {
    const status = await this.container.integrations.backup.getStatus();
    return reply.code(200).send({
      data: {
        googleDriveApiEnabled: status.googleDriveApiEnabled,
        googleDriveFolderId: status.googleDriveFolderId,
        googleDriveFolderUrl: status.googleDriveFolderUrl,
        lastDriveSyncAt: status.lastDriveSyncAt,
        lastDriveSyncCount: status.lastDriveSyncCount,
        lastDriveSyncError: status.lastDriveSyncError,
      },
    });
  };

  syncGoogleDriveAll = async (request: FastifyRequest, reply: FastifyReply) => {
    const result = await this.container.integrations.syncAllTablesToDrive(request.actor);
    return reply.code(200).send({ data: result });
  };

  publicLinkStatus = async (_request: FastifyRequest, reply: FastifyReply) => {
    const status = this.container.integrations.publicTunnel.getStatus();
    return reply.code(200).send({ data: status });
  };

  startPublicLink = async (_request: FastifyRequest, reply: FastifyReply) => {
    const status = await this.container.integrations.publicTunnel.start();
    return reply.code(200).send({ data: status });
  };

  stopPublicLink = async (_request: FastifyRequest, reply: FastifyReply) => {
    const status = await this.container.integrations.publicTunnel.stop();
    return reply.code(200).send({ data: status });
  };

  backupStatus = async (_request: FastifyRequest, reply: FastifyReply) => {
    const status = await this.container.integrations.backup.getStatus();
    return reply.code(200).send({ data: status });
  };

  runBackupNow = async (request: FastifyRequest, reply: FastifyReply) => {
    const info = await this.container.integrations.backup.runBackupNow(request.actor!);
    return reply.code(200).send({ data: info });
  };

  runRetentionNow = async (_request: FastifyRequest, reply: FastifyReply) => {
    const res = await this.container.integrations.backup.runRetentionCleanup();
    return reply.code(200).send({ data: res });
  };

  downloadBackup = async (request: FastifyRequest, reply: FastifyReply) => {
    const params = request.params as { fileName?: string };
    const file = await this.container.integrations.backup.getDownloadableBackup(
      params.fileName ?? '',
    );
    const buffer = fs.readFileSync(file.filePath);
    return reply
      .code(200)
      .header('Content-Type', 'application/x-sqlite3')
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .header('Content-Length', String(buffer.length))
      .send(buffer);
  };
}
