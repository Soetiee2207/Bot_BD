import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import { sameDepartment } from '../domain/department.js';
import { getDepartmentScope } from '../security/http-auth.js';
import { ForbiddenError, ValidationError } from '../shared/errors.js';
import { parseOrThrow } from '../validators/common.js';
import {
  uploadTemplateBodySchema,
  workScheduleExportQuerySchema,
  workScheduleSyncBodySchema,
  workScheduleTemplatesQuerySchema,
  workScheduleWeekQuerySchema,
} from '../validators/work-schedule.validators.js';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function resolveDepartmentForAction(
  request: FastifyRequest,
  requestedDepartment: string | undefined,
  options?: { allowFallbackForSuperAdmin?: boolean; fallbackDepartment?: string },
): string {
  const scope = getDepartmentScope(request);
  const trimmedReq = requestedDepartment?.trim();

  if (scope) {
    if (trimmedReq && !sameDepartment(scope, trimmedReq)) {
      throw new ForbiddenError(
        'Bạn không có quyền truy cập lịch làm việc của phòng ban khác.',
        'DEPARTMENT_FORBIDDEN',
      );
    }
    return scope;
  }

  if (trimmedReq) {
    return trimmedReq;
  }

  if (options?.allowFallbackForSuperAdmin && options.fallbackDepartment) {
    return options.fallbackDepartment;
  }

  throw new ValidationError('Vui lòng chọn phòng ban.', [
    { field: 'department', message: 'Phòng ban là bắt buộc.' },
  ]);
}

export class WorkScheduleController {
  constructor(private readonly container: AppContainer) {}

  listTemplates = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(workScheduleTemplatesQuerySchema, request.query);
    const scope = getDepartmentScope(request);
    if (scope && query.department?.trim() && !sameDepartment(scope, query.department)) {
      throw new ForbiddenError(
        'Bạn không có quyền truy cập lịch làm việc của phòng ban khác.',
        'DEPARTMENT_FORBIDDEN',
      );
    }
    const effectiveDept = scope ?? (query.department?.trim() || undefined);
    const templates = await this.container.services.workSchedules.listTemplates(effectiveDept);
    return reply.code(200).send({ data: templates });
  };

  uploadTemplate = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(uploadTemplateBodySchema, request.body);
    const department = resolveDepartmentForAction(request, body.department);
    const summary = await this.container.services.workSchedules.uploadTemplate(
      {
        department,
        name: body.name,
        fileName: body.fileName,
        contentBase64: body.contentBase64,
      },
      request.actor!,
    );
    return reply.code(201).send({ data: summary });
  };

  getWeek = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(workScheduleWeekQuerySchema, request.query);
    const availableDepts = await this.container.services.adminUsers.listDepartments();
    const fallbackDept =
      (await this.container.services.workSchedules.listTemplates())[0]?.department ??
      availableDepts[0] ??
      '';

    const scope = getDepartmentScope(request);
    if (!scope && !query.department?.trim() && !fallbackDept) {
      const weekRange = this.container.services.workSchedules.resolveWeekRange({
        weekKey: query.weekKey,
        date: query.date,
      });
      return reply.code(200).send({
        data: {
          hasTemplate: false,
          department: '',
          weekRange,
          template: null,
          header: null,
          rows: [],
          positions: [],
          legend: null,
          lastSyncedAt: null,
        },
      });
    }

    const department = resolveDepartmentForAction(request, query.department, {
      allowFallbackForSuperAdmin: true,
      fallbackDepartment: fallbackDept,
    });

    const data = await this.container.services.workSchedules.getWeekView({
      department,
      weekKey: query.weekKey,
      date: query.date,
    });
    return reply.code(200).send({ data });
  };

  syncWeek = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(workScheduleSyncBodySchema, request.body);
    const department = resolveDepartmentForAction(request, body.department);
    const synced = await this.container.services.workSchedules.syncWeekCopy(
      department,
      body.weekKey,
      request.actor!,
    );
    return reply.code(200).send({
      data: {
        department,
        weekKey: body.weekKey,
        fileName: synced.fileName,
        lastSyncedAt: synced.lastSyncedAt,
      },
    });
  };

  exportWeek = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(workScheduleExportQuerySchema, request.query);
    const department = resolveDepartmentForAction(request, query.department);
    const file = await this.container.services.workSchedules.exportWeekExcel({
      department,
      weekKey: query.weekKey,
      date: query.date,
    });

    return reply
      .code(200)
      .header('Content-Type', XLSX_MIME_TYPE)
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .header('Content-Length', String(file.buffer.length))
      .send(file.buffer);
  };
}
