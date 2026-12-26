import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import { sameDepartment } from '../domain/department.js';
import { getDepartmentScope } from '../security/http-auth.js';
import { ForbiddenError, ValidationError } from '../shared/errors.js';
import { parseOrThrow } from '../validators/common.js';
import {
  uploadTemplateBodySchema,
  workScheduleBatchCellsBodySchema,
  workScheduleBulkFillBodySchema,
  workScheduleCellBodySchema,
  workScheduleExportQuerySchema,
  workScheduleImportWeekBodySchema,
  workScheduleRowFillBodySchema,
  workScheduleSyncBodySchema,
  workScheduleTemplatesQuerySchema,
  workScheduleWeekLockBodySchema,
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

  setCell = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(workScheduleCellBodySchema, request.body);
    const fallbackDept = (await this.container.services.workSchedules.listTemplates())[0]?.department ?? 'BD';
    const department = resolveDepartmentForAction(request, body.department, {
      allowFallbackForSuperAdmin: true,
      fallbackDepartment: fallbackDept,
    });
    const res = await this.container.services.workSchedules.setCellOverride(
      {
        department,
        employeeId: body.employeeId,
        workDate: body.workDate,
        shiftCode: body.shiftCode,
        cellNote: body.cellNote ?? null,
        hasLunch: body.hasLunch ?? null,
        hasDinner: body.hasDinner ?? null,
        isManualMealOverride: body.isManualMealOverride,
        resetToTemplate: body.resetToTemplate,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: res });
  };

  batchCells = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(workScheduleBatchCellsBodySchema, request.body);
    const fallbackDept = (await this.container.services.workSchedules.listTemplates())[0]?.department ?? 'BD';
    const department = resolveDepartmentForAction(request, body.department, {
      allowFallbackForSuperAdmin: true,
      fallbackDepartment: fallbackDept,
    });
    const res = await this.container.services.workSchedules.batchSetCells(
      {
        department,
        items: body.items,
        shiftCode: body.shiftCode,
        cellNote: body.cellNote ?? null,
        resetToTemplate: body.resetToTemplate,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: res });
  };

  rowFill = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(workScheduleRowFillBodySchema, request.body);
    const fallbackDept = (await this.container.services.workSchedules.listTemplates())[0]?.department ?? 'BD';
    const department = resolveDepartmentForAction(request, body.department, {
      allowFallbackForSuperAdmin: true,
      fallbackDepartment: fallbackDept,
    });
    const res = await this.container.services.workSchedules.rowFill(
      {
        department,
        employeeId: body.employeeId,
        weekKey: body.weekKey,
        mode: body.mode,
        workShiftCode: body.workShiftCode,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: res });
  };

  bulkFill = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(workScheduleBulkFillBodySchema, request.body);
    const fallbackDept = (await this.container.services.workSchedules.listTemplates())[0]?.department ?? 'BD';
    const department = resolveDepartmentForAction(request, body.department, {
      allowFallbackForSuperAdmin: true,
      fallbackDepartment: fallbackDept,
    });
    const res = await this.container.services.workSchedules.bulkFill(
      {
        department,
        weekKey: body.weekKey,
        mode: body.mode,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: res });
  };

  setWeekLock = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(workScheduleWeekLockBodySchema, request.body);
    const fallbackDept = (await this.container.services.workSchedules.listTemplates())[0]?.department ?? 'BD';
    const department = resolveDepartmentForAction(request, body.department, {
      allowFallbackForSuperAdmin: true,
      fallbackDepartment: fallbackDept,
    });
    const res = await this.container.services.workSchedules.setWeekLock(
      {
        department,
        weekKey: body.weekKey,
        isLocked: body.isLocked,
        reason: body.reason ?? null,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: res });
  };

  listAuditLogs = async (request: FastifyRequest, reply: FastifyReply) => {
    const q = request.query as Record<string, string | undefined>;
    const fallbackDept = (await this.container.services.workSchedules.listTemplates())[0]?.department ?? 'BD';
    const department = resolveDepartmentForAction(request, q.department, {
      allowFallbackForSuperAdmin: true,
      fallbackDepartment: fallbackDept,
    });
    const limit = q.limit ? Math.min(200, Math.max(10, Number(q.limit) || 100)) : 100;
    const logs = await this.container.services.workSchedules.listAuditLogs(
      department,
      q.weekKey || undefined,
      limit,
    );
    const admins = await this.container.repositories.admins.list();
    const adminMap = new Map(admins.map((a) => [a.id, a.fullName]));
    return reply.code(200).send({
      data: logs.map((l) => ({
        ...l,
        adminName: l.adminId ? (adminMap.get(l.adminId) ?? l.adminId) : 'Hệ thống',
      })),
    });
  };

  importWeek = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(workScheduleImportWeekBodySchema, request.body);
    const fallbackDept = (await this.container.services.workSchedules.listTemplates())[0]?.department ?? 'BD';
    const department = resolveDepartmentForAction(request, body.department, {
      allowFallbackForSuperAdmin: true,
      fallbackDepartment: fallbackDept,
    });
    const base64Clean = body.contentBase64.includes(',')
      ? body.contentBase64.split(',').pop()!.trim()
      : body.contentBase64.trim();
    const buffer = Buffer.from(base64Clean, 'base64');
    const res = await this.container.services.workSchedules.importWeekFromExcel(
      {
        department,
        weekKey: body.weekKey,
        fileName: body.fileName,
        buffer,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: res });
  };
}
