import type { LeaveRequest, ZaloInboxEvent } from '../../domain/entities.js';
import type { ZaloInboxRepository } from '../../repositories/zalo-inbox.repository.js';
import type { EmployeeService } from '../../services/employee.service.js';
import type { CreateOutcome, LeaveRequestService } from '../../services/leave-request.service.js';
import type { ZaloGroupService } from '../../services/zalo-group.service.js';
import type { Clock } from '../../shared/clock.js';
import { AppError } from '../../shared/errors.js';
import { formatLeaveCreatedReply, formatZaloErrorReply } from './zalo.formatter.js';
import { parseZaloLeaveCommand } from './zalo.parser.js';
import type { ZaloClientPort, ZaloWebhookEvent } from './zalo.types.js';

export interface ZaloEventRouterDeps {
  zaloClient: ZaloClientPort;
  zaloGroups: ZaloGroupService;
  employees: EmployeeService;
  leaveRequests: LeaveRequestService;
  inbox?: Pick<ZaloInboxRepository, 'markReplySent'>;
  clock: Clock;
  businessTimezone: string;
  botNames: string[];
}

export interface ZaloRouteOutcome {
  action:
    | 'IGNORED_BOT_OR_EMPTY'
    | 'IGNORED_UNSUPPORTED_EVENT'
    | 'IGNORED_PRIVATE_CHAT'
    | 'IGNORED_UNAUTHORIZED_GROUP'
    | 'IGNORED_NOT_A_COMMAND'
    | 'REPLIED_SYNTAX_ERROR'
    | 'REPLIED_UNLINKED_USER'
    | 'REPLIED_INACTIVE_EMPLOYEE'
    | 'REPLIED_EMPLOYEE_MISMATCH'
    | 'REPLIED_BUSINESS_ERROR'
    | 'DUPLICATE_LEAVE_REQUEST'
    | 'LEAVE_CREATED';
  leaveRequestId?: string;
}

export class ZaloEventRouter {
  constructor(private readonly deps: ZaloEventRouterDeps) {}

  private async sendReplyAndTrack(
    inboxEvent: ZaloInboxEvent,
    chatId: string,
    text: string,
  ): Promise<void> {
    if (inboxEvent.replySent) return;
    await this.deps.zaloClient.sendMessage({ chat_id: chatId, text });
    this.deps.inbox?.markReplySent(inboxEvent.id, this.deps.clock.now().toISOString());
  }

  private inferOutcomeFromExisting(request: LeaveRequest): CreateOutcome {
    if (request.leaveType === 'WEEKLY' && request.status === 'APPROVED') {
      return 'WEEKLY_AUTO_APPROVED';
    }
    if (request.leaveType === 'WEEKLY' && request.status === 'REJECTED') {
      return 'WEEKLY_AUTO_REJECTED';
    }
    return 'PENDING_APPROVAL';
  }

  async handleInboxEvent(inboxEvent: ZaloInboxEvent): Promise<ZaloRouteOutcome> {
    const payload = JSON.parse(inboxEvent.payloadJson) as ZaloWebhookEvent;
    const message = payload.message;

    if (!message || !message.chat || !message.from || !message.message_id?.trim()) {
      return { action: 'IGNORED_BOT_OR_EMPTY' };
    }

    if (message.from.is_bot === true) {
      return { action: 'IGNORED_BOT_OR_EMPTY' };
    }

    if (payload.event_name !== 'message.text.received') {
      return { action: 'IGNORED_UNSUPPORTED_EVENT' };
    }

    if (message.chat.chat_type !== 'GROUP') {
      return { action: 'IGNORED_PRIVATE_CHAT' };
    }

    const group = this.deps.zaloGroups.findActiveByZaloGroupId(message.chat.id);
    if (!group) {
      return { action: 'IGNORED_UNAUTHORIZED_GROUP' };
    }

    const parsed = parseZaloLeaveCommand(message.text ?? '', {
      botNames: this.deps.botNames,
      businessTimezone: this.deps.businessTimezone,
      now: this.deps.clock.now(),
    });

    if (parsed.kind === 'NOT_A_COMMAND') {
      return { action: 'IGNORED_NOT_A_COMMAND' };
    }

    if (parsed.kind === 'INVALID_SYNTAX') {
      await this.sendReplyAndTrack(inboxEvent, message.chat.id, formatZaloErrorReply(parsed.message));
      return { action: 'REPLIED_SYNTAX_ERROR' };
    }

    const employee = this.deps.employees.findByZaloUserId(message.from.id);
    if (!employee) {
      await this.sendReplyAndTrack(
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(
          'Tài khoản Zalo của bạn chưa được liên kết với hồ sơ nhân viên. Vui lòng liên hệ HCNS để cập nhật.',
        ),
      );
      return { action: 'REPLIED_UNLINKED_USER' };
    }

    if (!employee.isActive) {
      await this.sendReplyAndTrack(
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(`Nhân viên ${employee.employeeCode} đang ở trạng thái không hoạt động.`),
      );
      return { action: 'REPLIED_INACTIVE_EMPLOYEE' };
    }

    if (employee.employeeCode.toLowerCase() !== parsed.employeeCode.toLowerCase()) {
      await this.sendReplyAndTrack(
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(
          `Mã nhân viên "${parsed.employeeCode}" không khớp với tài khoản Zalo đang gửi đơn (${employee.employeeCode}).`,
        ),
      );
      return { action: 'REPLIED_EMPLOYEE_MISMATCH' };
    }

    try {
      const result = this.deps.leaveRequests.create(
        {
          employeeCode: employee.employeeCode,
          leaveType: parsed.leaveType,
          session: parsed.session,
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          reason: parsed.reason,
          source: 'ZALO',
          sourceMessageId: message.message_id,
          rawMessage: message.text ?? null,
          zaloGroupId: group.id,
        },
        { actorType: 'BOT', adminId: null, ipAddress: null },
      );

      if (result.outcome === 'DUPLICATE_MESSAGE') {
        if (!inboxEvent.replySent) {
          const inferredOutcome = this.inferOutcomeFromExisting(result.request);
          await this.sendReplyAndTrack(
            inboxEvent,
            message.chat.id,
            formatLeaveCreatedReply(employee, { request: result.request, outcome: inferredOutcome }),
          );
          return { action: 'LEAVE_CREATED', leaveRequestId: result.request.id };
        }
        return { action: 'DUPLICATE_LEAVE_REQUEST', leaveRequestId: result.request.id };
      }

      await this.sendReplyAndTrack(
        inboxEvent,
        message.chat.id,
        formatLeaveCreatedReply(employee, result),
      );

      return { action: 'LEAVE_CREATED', leaveRequestId: result.request.id };
    } catch (err) {
      if (err instanceof AppError) {
        await this.sendReplyAndTrack(inboxEvent, message.chat.id, formatZaloErrorReply(err.message));
        return { action: 'REPLIED_BUSINESS_ERROR' };
      }
      throw err;
    }
  }
}
