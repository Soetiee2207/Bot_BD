import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { sameDepartment } from '../domain/department.js';
import { getDepartmentScope } from '../security/http-auth.js';
import { ForbiddenError, ValidationError } from '../shared/errors.js';
import { isoDateSchema, parseOrThrow } from '../validators/common.js';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const periodKeySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Kỳ chấm công phải có định dạng YYYY-MM.');

const booleanQuerySchema = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    if (!val) return false;
    const norm = val.trim().toLowerCase();
    return norm === 'true' || norm === '1' || norm === 'yes';
  });

const timesheetViewQuerySchema = z.object({
  department: z.string().trim().max(100).optional(),
  periodKey: periodKeySchema.optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  fillFutureWorkdays: booleanQuerySchema,
});

const uploadTimesheetTemplateSchema = z.object({
  department: z.string().trim().max(100).optional(),
  name: z.string().trim().max(150).optional(),
  fileName: z.string().trim().min(1, 'Tên file là bắt buộc.').max(255),
  contentBase64: z.string().min(1, 'Nội dung file Excel là bắt buộc.'),
});

const syncTimesheetBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  periodKey: periodKeySchema.optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  fillFutureWorkdays: z.boolean().optional(),
});

const cellOverrideBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  employeeId: z.string().trim().min(1, 'employeeId là bắt buộc.').max(64),
  workDate: isoDateSchema,
  overrideValue: z.string().trim().min(1, 'Ký hiệu chấm công là bắt buộc.').max(20),
  sourceCode: z.string().trim().max(40).nullish(),
  note: z.string().trim().max(255).nullish(),
});

const cellResetQuerySchema = z.object({
  department: z.string().trim().max(100).optional(),
  employeeId: z.string().trim().min(1, 'employeeId là bắt buộc.').max(64),
  workDate: isoDateSchema,
});

function resolveDepartmentForTimesheet(
  request: FastifyRequest,
  requestedDepartment: string | undefined,
  fallbackDepartment?: string,
): string {
  const scope = getDepartmentScope(request);
  const trimmedReq = requestedDepartment?.trim();

  if (scope) {
    if (trimmedReq && !sameDepartment(scope, trimmedReq)) {
      throw new ForbiddenError(
        'Bạn không có quyền truy cập bảng chấm công của phòng ban khác.',
        'DEPARTMENT_FORBIDDEN',
      );
    }
    return scope;
  }

  if (trimmedReq) return trimmedReq;
  if (fallbackDepartment) return fallbackDepartment;

  throw new ValidationError('Vui lòng chọn phòng ban.', [
    { field: 'department', message: 'Phòng ban là bắt buộc.' },
  ]);
}

export class TimesheetController {
  constructor(private readonly container: AppContainer) {}

  private async pickDefaultDepartment(): Promise<string> {
    const activeTemplates = await this.container.repositories.timesheets.listActiveTemplates();
    if (activeTemplates[0]?.department) return activeTemplates[0].department;
    const scheduleTemplates = await this.container.services.workSchedules.listTemplates();
    if (scheduleTemplates[0]?.department) return scheduleTemplates[0].department;
    const depts = await this.container.services.adminUsers.listDepartments();
    return depts[0] ?? 'BD';
  }

  getView = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(timesheetViewQuerySchema, request.query);
    const department = resolveDepartmentForTimesheet(
      request,
      query.department,
      await this.pickDefaultDepartment(),
    );
    const data = await this.container.services.timesheets.getPeriodView({
      department,
      periodKey: query.periodKey,
      year: query.year,
      month: query.month,
      fillFutureWorkdays: query.fillFutureWorkdays,
    });
    return reply.code(200).send({ data });
  };

  uploadTemplate = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(uploadTimesheetTemplateSchema, request.body);
    const department = resolveDepartmentForTimesheet(
      request,
      body.department,
      await this.pickDefaultDepartment(),
    );
    const summary = await this.container.services.timesheets.uploadTemplate(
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

  syncPeriod = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(syncTimesheetBodySchema, request.body);
    const department = resolveDepartmentForTimesheet(
      request,
      body.department,
      await this.pickDefaultDepartment(),
    );
    const period = this.container.services.timesheets.resolvePeriod({
      periodKey: body.periodKey,
      year: body.year,
      month: body.month,
    });
    const synced = await this.container.services.timesheets.syncPeriodCopy(
      department,
      period.periodKey,
      request.actor!,
      { fillFutureWorkdays: body.fillFutureWorkdays },
    );
    return reply.code(200).send({
      data: {
        department,
        periodKey: period.periodKey,
        fileName: synced.fileName,
        lastSyncedAt: synced.lastSyncedAt,
      },
    });
  };

  setCellOverride = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(cellOverrideBodySchema, request.body);
    const department = resolveDepartmentForTimesheet(
      request,
      body.department,
      await this.pickDefaultDepartment(),
    );
    await this.container.services.timesheets.setCellOverride(
      {
        department,
        employeeId: body.employeeId,
        workDate: body.workDate,
        overrideValue: body.overrideValue,
        sourceCode: body.sourceCode ?? null,
        note: body.note ?? null,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: { ok: true } });
  };

  clearCellOverride = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(cellResetQuerySchema, request.query);
    const department = resolveDepartmentForTimesheet(
      request,
      query.department,
      await this.pickDefaultDepartment(),
    );
    await this.container.services.timesheets.clearCellOverride(
      {
        department,
        employeeId: query.employeeId,
        workDate: query.workDate,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: { ok: true } });
  };

  exportExcel = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(timesheetViewQuerySchema, request.query);
    const department = resolveDepartmentForTimesheet(
      request,
      query.department,
      await this.pickDefaultDepartment(),
    );
    const file = await this.container.services.timesheets.exportPeriodExcel({
      department,
      periodKey: query.periodKey,
      year: query.year,
      month: query.month,
      fillFutureWorkdays: query.fillFutureWorkdays,
    });

    return reply
      .code(200)
      .header('Content-Type', XLSX_MIME_TYPE)
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .header('Content-Length', String(file.buffer.length))
      .send(file.buffer);
  };
}
