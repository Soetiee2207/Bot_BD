import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import type { Employee, EmployeeCompHoursSummary, OvertimeRecord } from '../domain/entities.js';
import { formatOvertimeDecisionMessage } from '../integrations/zalo/zalo.formatter.js';
import { assertDepartmentAccess, getDepartmentScope } from '../security/http-auth.js';
import { z } from 'zod';
import { ValidationError } from '../shared/errors.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';

const overtimeLockBodySchema = z.object({
  department: z.string().trim().min(1).max(100).optional(),
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  isLocked: z.boolean(),
  note: z.string().trim().max(255).nullish(),
});

const overtimeLocksQuerySchema = z.object({
  department: z.string().trim().max(100).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function presentOvertimeItem(
  item: OvertimeRecord,
  employee: Employee | null | undefined,
  adminNamesById?: Map<string, string>,
) {
  return {
    id: item.id,
    employeeId: item.employeeId,
    employee: employee
      ? {
          id: employee.id,
          employeeCode: employee.employeeCode,
          fullName: employee.fullName,
          position: employee.position,
          teamName: employee.teamName,
        }
      : null,
    workDate: item.workDate,
    startTime: item.startTime,
    endTime: item.endTime,
    hours: item.hours,
    workDescription: item.workDescription,
    status: item.status,
    decidedBy: item.decidedBy,
    decidedByName: item.decidedBy ? (adminNamesById?.get(item.decidedBy) ?? null) : null,
    decidedAt: item.decidedAt,
    rejectionReason: item.rejectionReason,
    exportedAt: item.exportedAt ?? null,
    exportedBy: item.exportedBy ?? null,
    exportedByName: item.exportedBy ? (adminNamesById?.get(item.exportedBy) ?? null) : null,
    recordedByEmployeeId: item.recordedByEmployeeId,
    source: item.source,
    createdAt: item.createdAt,
  };
}

export class OvertimeController {
  constructor(private readonly container: AppContainer) {}

  private async getAdminNamesMap(): Promise<Map<string, string>> {
    return new Map(
      (await this.container.repositories.admins.list()).map((a) => [a.id, a.fullName]),
    );
  }

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    const { items, total, page, limit, summary, pendingTotal } =
      await this.container.services.overtime.listRecords(request.query, {
        departmentScope: scope,
      });
    const adminNamesById = await this.getAdminNamesMap();

    return reply.code(200).send({
      data: items.map((item) => presentOvertimeItem(item, item.employee, adminNamesById)),
      meta: { total, page, limit, summary, pendingTotal },
    });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const rawRefs = Array.isArray(body.employeeCodes)
      ? body.employeeCodes
      : typeof body.employeeCode === 'string'
        ? [body.employeeCode]
        : [];
    const scope = getDepartmentScope(request);
    const resolvedCodes: string[] = [];

    for (const ref of rawRefs) {
      if (typeof ref !== 'string' || !ref.trim()) continue;
      const resolved = await this.container.services.employees.resolveEmployeeByRef(ref.trim());
      if (resolved.status !== 'MATCHED') {
        throw new ValidationError(resolved.message);
      }
      if (scope) {
        assertDepartmentAccess(request, resolved.employee.department);
      }
      resolvedCodes.push(resolved.employee.employeeCode);
    }

    const result = await this.container.services.overtime.recordBatch(
      {
        ...body,
        employeeCodes: resolvedCodes.length > 0 ? resolvedCodes : rawRefs,
        source: 'ADMIN',
      },
      request.actor!,
    );
    if (result.succeeded.length === 0 && result.failed.length > 0) {
      throw new ValidationError(result.failed.map((f) => f.reason).join('; '));
    }
    return reply.code(201).send({
      data: {
        succeeded: result.succeeded.map((s) => ({
          employeeId: s.employee.id,
          employeeCode: s.employee.employeeCode,
          fullName: s.employee.fullName,
          record: s.record,
          balance: s.balance,
        })),
        failed: result.failed,
      },
    });
  };

  approve = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.overtime.getById(id);
    const emp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, emp?.department);

    const result = await this.container.services.overtime.approveRecord(id, request.actor!);
    await this.notifyZaloOvertimeDecisionIfApplicable(
      request,
      result.record,
      result.employee,
      result.balance,
    );
    const adminNamesById = await this.getAdminNamesMap();
    return reply.code(200).send({
      data: {
        ...presentOvertimeItem(result.record, result.employee, adminNamesById),
        balance: result.balance,
      },
    });
  };

  reject = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.overtime.getById(id);
    const emp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, emp?.department);

    const result = await this.container.services.overtime.rejectRecord(id, request.body, request.actor!);
    await this.notifyZaloOvertimeDecisionIfApplicable(request, result.record, result.employee);
    const adminNamesById = await this.getAdminNamesMap();
    return reply.code(200).send({
      data: presentOvertimeItem(result.record, result.employee, adminNamesById),
    });
  };

  batchApprove = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    const result = await this.container.services.overtime.batchApprove(request.body, request.actor!, {
      departmentScope: scope,
    });
    const chunkSize = 5;
    for (let i = 0; i < result.approved.length; i += chunkSize) {
      const chunk = result.approved.slice(i, i + chunkSize);
      await Promise.allSettled(
        chunk.map((item) =>
          this.notifyZaloOvertimeDecisionIfApplicable(
            request,
            item.record,
            item.employee,
            item.balance,
          ),
        ),
      );
    }
    const adminNamesById = await this.getAdminNamesMap();
    return reply.code(200).send({
      data: {
        approved: result.approved.map((item) => ({
          ...presentOvertimeItem(item.record, item.employee, adminNamesById),
          balance: item.balance,
        })),
        failed: result.failed,
        approvedCount: result.approvedCount,
        failedCount: result.failedCount,
      },
    });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.overtime.getById(id);
    const emp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, emp?.department);
    const updated = await this.container.services.overtime.updateRecord(id, request.body, request.actor!);
    const adminNamesById = await this.getAdminNamesMap();
    return reply.code(200).send({
      data: presentOvertimeItem(updated, emp, adminNamesById),
    });
  };

  remove = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.overtime.getById(id);
    const emp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, emp?.department);
    await this.container.services.overtime.deleteRecord(id, request.actor!);
    return reply.code(200).send({ ok: true });
  };

  employeeDetail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const emp = await this.container.repositories.employees.findById(id);
    if (emp) assertDepartmentAccess(request, emp.department);
    const detail = await this.container.services.overtime.getEmployeeCompHourDetail(id);
    return reply.code(200).send({ data: detail });
  };

  adjustEmployee = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const emp = await this.container.repositories.employees.findById(id);
    if (emp) assertDepartmentAccess(request, emp.department);
    const result = await this.container.services.overtime.adjustCompHours(id, request.body, request.actor!);
    return reply.code(201).send({ data: result });
  };

  exportExcel = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    const file = await this.container.services.overtime.exportExcel(request.query, {
      departmentScope: scope,
      businessTimezone: this.container.config.businessTimezone,
      actorId: request.actor?.adminId ?? null,
    });

    return reply
      .code(200)
      .header('Content-Type', XLSX_MIME_TYPE)
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .header('X-Exported-Count', String(file.rowCount))
      .header('Access-Control-Expose-Headers', 'Content-Disposition, X-Exported-Count')
      .header('Content-Length', String(file.buffer.length))
      .send(file.buffer);
  };

  resetExport = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    const resetCount = await this.container.services.overtime.resetExportStatus(
      request.body,
      request.actor!,
      { departmentScope: scope },
    );
    return reply.code(200).send({
      data: { resetCount },
    });
  };

  listLocks = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(overtimeLocksQuerySchema, request.query ?? {});
    const scope = getDepartmentScope(request);
    const department = scope ?? query.department?.trim() ?? 'BD';
    const locks = await this.container.services.hrmLocks.listOvertimePeriodLocks(
      department,
      query.year,
    );
    return reply.code(200).send({ data: locks });
  };

  setLock = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(overtimeLockBodySchema, request.body);
    const scope = getDepartmentScope(request);
    const department = scope ?? body.department?.trim() ?? 'BD';
    if (scope && body.department?.trim()) {
      assertDepartmentAccess(request, body.department);
    }
    const lock = await this.container.services.hrmLocks.setOvertimePeriodLock(
      {
        department,
        year: body.year,
        month: body.month,
        isLocked: body.isLocked,
        note: body.note ?? null,
      },
      request.actor!,
    );
    return reply.code(200).send({ data: lock });
  };

  private async notifyZaloOvertimeDecisionIfApplicable(
    request: FastifyRequest,
    record: OvertimeRecord,
    employee: Employee | null,
    balance?: EmployeeCompHoursSummary | null,
  ): Promise<void> {
    const botManager = this.container.integrations.zaloBotManager;

    const group =
      record.source === 'ZALO' && record.zaloGroupId
        ? await this.container.repositories.zaloGroups.findById(record.zaloGroupId)
        : null;

    const resolvedBot =
      (record.zaloBotId ? await botManager.getBot(record.zaloBotId) : null) ??
      (group?.botId ? await botManager.getBot(group.botId) : null) ??
      (employee?.department ? await botManager.findActiveBotByDepartment(employee.department) : null) ??
      (await botManager.getDefaultBot());

    const hasActiveBot =
      resolvedBot !== null && resolvedBot.isActive && resolvedBot.mode !== 'disabled';
    if (resolvedBot !== null && !hasActiveBot) {
      return;
    }
    if (!hasActiveBot && this.container.config.zalo.mode === 'disabled') {
      return;
    }

    const client = resolvedBot
      ? await botManager.getClient(resolvedBot.id)
      : this.container.integrations.zaloClient;
    const text = formatOvertimeDecisionMessage(employee, record, balance);
    let sentGroupChatId: string | null = null;

    if (group) {
      try {
        sentGroupChatId = group.zaloGroupId;
        await client.sendMessage({
          chat_id: group.zaloGroupId,
          text,
        });
      } catch (err) {
        request.log.warn(
          {
            overtimeRecordId: record.id,
            botId: resolvedBot?.id ?? null,
            target: 'group',
            err: err instanceof Error ? err.message : String(err),
          },
          'Failed to send Zalo group overtime decision notification (decision already committed in SQLite)',
        );
      }
    }

    const directZaloUserId = employee
      ? await this.container.services.employees.getZaloUserIdForBot(
          employee.id,
          resolvedBot?.id ?? record.zaloBotId ?? null,
        )
      : null;
    if (employee && directZaloUserId && directZaloUserId !== sentGroupChatId) {
      try {
        await client.sendMessage({
          chat_id: directZaloUserId,
          text,
        });
      } catch (err) {
        request.log.warn(
          {
            overtimeRecordId: record.id,
            botId: resolvedBot?.id ?? null,
            target: 'direct',
            employeeId: employee.id,
            err: err instanceof Error ? err.message : String(err),
          },
          'Failed to send Zalo direct 1-1 overtime decision notification (decision already committed in SQLite)',
        );
      }
    }
  }
}
