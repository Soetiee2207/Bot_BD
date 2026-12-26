import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import type { Employee, LeaveRequest } from '../domain/entities.js';
import { formatApprovalDecisionMessage } from '../integrations/zalo/zalo.formatter.js';
import { assertDepartmentAccess, getDepartmentScope } from '../security/http-auth.js';
import { AppError } from '../shared/errors.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';
import { leaveBatchApproveSchema, leaveResetExportSchema } from '../validators/leave.validators.js';
import { presentLeaveRequest, presentTransaction } from './presenters.js';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export class LeaveRequestController {
  constructor(private readonly container: AppContainer) {}

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    const rawQuery =
      scope && typeof request.query === 'object' && request.query !== null
        ? { ...(request.query as Record<string, unknown>), department: scope }
        : scope
          ? { department: scope }
          : request.query;

    const { items, total, page, limit, counts } = await this.container.services.leaveRequests.list(rawQuery);
    const adminNamesById = new Map(
      (await this.container.repositories.admins.list()).map((a) => [a.id, a.fullName]),
    );
    const empCache = new Map<string, Employee | null>();
    const data: Array<ReturnType<typeof presentLeaveRequest>> = [];
    for (const r of items) {
      if (!empCache.has(r.employeeId)) {
        empCache.set(r.employeeId, await this.container.repositories.employees.findById(r.employeeId));
      }
      data.push(presentLeaveRequest(r, empCache.get(r.employeeId) ?? null, adminNamesById));
    }
    return reply.code(200).send({
      data,
      meta: { total, page, limit, counts },
    });
  };

  exportExcel = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    const adminNamesById = new Map(
      (await this.container.repositories.admins.list()).map((a) => [a.id, a.fullName]),
    );
    const file = await this.container.services.leaveRequests.exportApprovedExcel(request.query, {
      departmentScope: scope,
      adminNamesById,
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
    const { ids } = parseOrThrow(leaveResetExportSchema, request.body);
    const uniqueIds = Array.from(new Set(ids));
    for (const id of uniqueIds) {
      const current = await this.container.services.leaveRequests.getById(id);
      const currentEmp = await this.container.repositories.employees.findById(current.employeeId);
      assertDepartmentAccess(request, currentEmp?.department);
    }
    const resetCount = await this.container.services.leaveRequests.resetExportStatus(
      uniqueIds,
      request.actor!,
    );
    return reply.code(200).send({
      data: { resetCount },
    });
  };

  detail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const req = await this.container.services.leaveRequests.getById(id);
    const emp = await this.container.repositories.employees.findById(req.employeeId);
    assertDepartmentAccess(request, emp?.department);
    const txs = await this.container.repositories.balances.listTransactionsForRequest(req.id);
    const adminNamesById = new Map(
      (await this.container.repositories.admins.list()).map((a) => [a.id, a.fullName]),
    );
    return reply.code(200).send({
      data: {
        ...presentLeaveRequest(req, emp, adminNamesById),
        transactions: txs.map(presentTransaction),
      },
    });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    if (scope && typeof request.body === 'object' && request.body !== null) {
      const code = (request.body as Record<string, unknown>).employeeCode;
      if (typeof code === 'string' && code.trim().length > 0) {
        const emp = await this.container.repositories.employees.findByCode(code.trim());
        if (emp) {
          assertDepartmentAccess(request, emp.department);
        }
      }
    }
    const result = await this.container.services.leaveRequests.create(request.body, request.actor!);
    const emp = await this.container.repositories.employees.findById(result.request.employeeId);
    const statusCode = result.outcome === 'DUPLICATE_MESSAGE' ? 200 : 201;
    return reply.code(statusCode).send({
      data: presentLeaveRequest(result.request, emp),
      meta: { outcome: result.outcome },
    });
  };

  approve = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.leaveRequests.getById(id);
    const currentEmp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, currentEmp?.department);

    const result = await this.container.services.approvals.approve(id, request.actor!);
    const emp = await this.container.repositories.employees.findById(result.request.employeeId);
    await this.notifyZaloDecisionIfApplicable(request, result.request, emp);
    return reply.code(200).send({
      data: {
        ...presentLeaveRequest(result.request, emp),
        transactions: result.transactions.map(presentTransaction),
      },
    });
  };

  reject = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.leaveRequests.getById(id);
    const currentEmp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, currentEmp?.department);

    const rejected = await this.container.services.approvals.reject(id, request.body, request.actor!);
    const emp = await this.container.repositories.employees.findById(rejected.employeeId);
    await this.notifyZaloDecisionIfApplicable(request, rejected, emp);
    return reply.code(200).send({
      data: presentLeaveRequest(rejected, emp),
    });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.leaveRequests.getById(id);
    const emp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, emp?.department);

    const updated = await this.container.services.leaveRequests.updateByAdmin(id, request.body, request.actor!);
    return reply.code(200).send({
      data: presentLeaveRequest(updated, emp),
    });
  };

  cancel = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.leaveRequests.getById(id);
    const currentEmp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, currentEmp?.department);

    const bodyObj =
      typeof request.body === 'object' && request.body !== null
        ? (request.body as Record<string, unknown>)
        : {};
    const reason =
      typeof bodyObj.reason === 'string'
        ? bodyObj.reason
        : typeof bodyObj.cancelReason === 'string'
          ? bodyObj.cancelReason
          : null;

    const cancelled = await this.container.services.leaveRequests.cancelByAdmin(
      id,
      reason,
      request.actor!,
    );
    const adminNamesById = new Map(
      (await this.container.repositories.admins.list()).map((a) => [a.id, a.fullName]),
    );
    return reply.code(200).send({
      data: presentLeaveRequest(cancelled, currentEmp, adminNamesById),
    });
  };

  remove = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = await this.container.services.leaveRequests.getById(id);
    const emp = await this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, emp?.department);

    await this.container.services.leaveRequests.deleteByAdmin(id, request.actor!);
    return reply.code(200).send({ ok: true });
  };

  batchApprove = async (request: FastifyRequest, reply: FastifyReply) => {
    const { ids } = parseOrThrow(leaveBatchApproveSchema, request.body);
    const uniqueIds = Array.from(new Set(ids));
    const approved: Array<ReturnType<typeof presentLeaveRequest> & { transactions: ReturnType<typeof presentTransaction>[] }> = [];
    const failed: Array<{ id: string; code: string; message: string }> = [];

    for (const id of uniqueIds) {
      try {
        const current = await this.container.services.leaveRequests.getById(id);
        const currentEmp = await this.container.repositories.employees.findById(current.employeeId);
        assertDepartmentAccess(request, currentEmp?.department);

        const result = await this.container.services.approvals.approve(id, request.actor!);
        const emp = await this.container.repositories.employees.findById(result.request.employeeId);
        await this.notifyZaloDecisionIfApplicable(request, result.request, emp);
        approved.push({
          ...presentLeaveRequest(result.request, emp),
          transactions: result.transactions.map(presentTransaction),
        });
      } catch (err) {
        if (err instanceof AppError) {
          failed.push({ id, code: err.code, message: err.message });
        } else {
          failed.push({
            id,
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Lỗi không xác định khi duyệt đơn.',
          });
        }
      }
    }

    return reply.code(200).send({
      data: {
        approved,
        failed,
        approvedCount: approved.length,
        failedCount: failed.length,
      },
    });
  };

  private async notifyZaloDecisionIfApplicable(
    request: FastifyRequest,
    leaveReq: LeaveRequest,
    employee: Employee | null,
  ): Promise<void> {
    const botManager = this.container.integrations.zaloBotManager;
    const renderer = this.container.integrations.templateRenderer;

    const group =
      leaveReq.source === 'ZALO' && leaveReq.zaloGroupId
        ? await this.container.repositories.zaloGroups.findById(leaveReq.zaloGroupId)
        : null;

    const resolvedBot =
      (leaveReq.zaloBotId ? await botManager.getBot(leaveReq.zaloBotId) : null) ??
      (group?.botId ? await botManager.getBot(group.botId) : null) ??
      (employee?.department ? await botManager.findActiveBotByDepartment(employee.department) : null) ??
      (await botManager.getDefaultBot());

    const hasActiveBot = resolvedBot !== null && resolvedBot.isActive && resolvedBot.mode !== 'disabled';
    if (resolvedBot !== null && !hasActiveBot) {
      return;
    }
    if (!hasActiveBot && this.container.config.zalo.mode === 'disabled') {
      return;
    }

    const client = resolvedBot
      ? await botManager.getClient(resolvedBot.id)
      : this.container.integrations.zaloClient;
    if (resolvedBot) {
      await renderer.refreshBot(resolvedBot.id);
    }
    const botCtx = resolvedBot ? { bot: resolvedBot, renderer } : undefined;
    const text = formatApprovalDecisionMessage(employee, leaveReq, botCtx);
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
            leaveRequestId: leaveReq.id,
            botId: resolvedBot?.id ?? null,
            target: 'group',
            err: err instanceof Error ? err.message : String(err),
          },
          'Failed to send Zalo group decision notification (decision already committed in SQLite)',
        );
      }
    }

    // Also notify the employee directly via 1-1 chat if their Zalo user ID is linked for this bot
    const directZaloUserId = employee
      ? await this.container.services.employees.getZaloUserIdForBot(
          employee.id,
          resolvedBot?.id ?? leaveReq.zaloBotId ?? null,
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
            leaveRequestId: leaveReq.id,
            botId: resolvedBot?.id ?? null,
            target: 'direct',
            employeeId: employee.id,
            err: err instanceof Error ? err.message : String(err),
          },
          'Failed to send Zalo direct 1-1 decision notification (decision already committed in SQLite)',
        );
      }
    }
  }
}
