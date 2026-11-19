import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import type { Employee, LeaveRequest } from '../domain/entities.js';
import { formatApprovalDecisionMessage } from '../integrations/zalo/zalo.formatter.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';
import { presentLeaveRequest, presentTransaction } from './presenters.js';

export class LeaveRequestController {
  constructor(private readonly container: AppContainer) {}

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const { items, total, page, limit } = this.container.services.leaveRequests.list(request.query);
    const data = items.map((r) =>
      presentLeaveRequest(r, this.container.repositories.employees.findById(r.employeeId)),
    );
    return reply.code(200).send({
      data,
      meta: { total, page, limit },
    });
  };

  detail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const req = this.container.services.leaveRequests.getById(id);
    const emp = this.container.repositories.employees.findById(req.employeeId);
    const txs = this.container.repositories.balances.listTransactionsForRequest(req.id);
    return reply.code(200).send({
      data: {
        ...presentLeaveRequest(req, emp),
        transactions: txs.map(presentTransaction),
      },
    });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const result = this.container.services.leaveRequests.create(request.body, request.actor!);
    const emp = this.container.repositories.employees.findById(result.request.employeeId);
    const statusCode = result.outcome === 'DUPLICATE_MESSAGE' ? 200 : 201;
    return reply.code(statusCode).send({
      data: presentLeaveRequest(result.request, emp),
      meta: { outcome: result.outcome },
    });
  };

  approve = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const result = this.container.services.approvals.approve(id, request.actor!);
    const emp = this.container.repositories.employees.findById(result.request.employeeId);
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
    const rejected = this.container.services.approvals.reject(id, request.body, request.actor!);
    const emp = this.container.repositories.employees.findById(rejected.employeeId);
    await this.notifyZaloDecisionIfApplicable(request, rejected, emp);
    return reply.code(200).send({
      data: presentLeaveRequest(rejected, emp),
    });
  };

  private async notifyZaloDecisionIfApplicable(
    request: FastifyRequest,
    leaveReq: LeaveRequest,
    employee: Employee | null,
  ): Promise<void> {
    if (
      this.container.config.zalo.mode === 'disabled' ||
      leaveReq.source !== 'ZALO' ||
      !leaveReq.zaloGroupId
    ) {
      return;
    }
    try {
      const group = this.container.repositories.zaloGroups.findById(leaveReq.zaloGroupId);
      if (!group) return;
      const text = formatApprovalDecisionMessage(employee, leaveReq);
      await this.container.integrations.zaloClient.sendMessage({
        chat_id: group.zaloGroupId,
        text,
      });
    } catch (err) {
      request.log.warn(
        {
          leaveRequestId: leaveReq.id,
          err: err instanceof Error ? err.message : String(err),
        },
        'Failed to send Zalo decision notification (decision already committed in SQLite)',
      );
    }
  }
}
