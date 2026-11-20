import { isoWeekKey, todayIn, yearOf } from '../../domain/calendar.js';
import type { LeaveRequest, ZaloInboxEvent } from '../../domain/entities.js';
import { WEEKLY_MAX_UNITS_PER_WEEK, durationUnits } from '../../domain/leave.js';
import type { ZaloInboxRepository } from '../../repositories/zalo-inbox.repository.js';
import type { EmployeeService } from '../../services/employee.service.js';
import type { LeaveBalanceService } from '../../services/leave-balance.service.js';
import type { CreateOutcome, LeaveRequestService } from '../../services/leave-request.service.js';
import type { ZaloGroupService } from '../../services/zalo-group.service.js';
import type { Clock } from '../../shared/clock.js';
import { AppError } from '../../shared/errors.js';
import {
  formatLeaveCreatedReply,
  formatZaloAmendReply,
  formatZaloAnnualExhaustedReject,
  formatZaloCancelReply,
  formatZaloErrorReply,
  formatZaloHelpReply,
  formatZaloIntroReply,
  formatZaloLookupReply,
  formatZaloRegistrationReply,
  type LeaveReplyContext,
} from './zalo.formatter.js';
import { parseZaloLeaveCommand } from './zalo.parser.js';
import type { ZaloClientPort, ZaloWebhookEvent } from './zalo.types.js';

export interface ZaloEventRouterDeps {
  zaloClient: ZaloClientPort;
  zaloGroups: ZaloGroupService;
  employees: EmployeeService;
  leaveRequests: LeaveRequestService;
  balances?: LeaveBalanceService;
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
    | 'REPLIED_HELP'
    | 'REPLIED_INTRO'
    | 'REPLIED_LOOKUP'
    | 'REPLIED_LOOKUP_ERROR'
    | 'REPLIED_REGISTER_SUCCESS'
    | 'REPLIED_REGISTER_ERROR'
    | 'REPLIED_UNLINKED_USER'
    | 'REPLIED_INACTIVE_EMPLOYEE'
    | 'REPLIED_EMPLOYEE_MISMATCH'
    | 'REPLIED_BUSINESS_ERROR'
    | 'DUPLICATE_LEAVE_REQUEST'
    | 'LEAVE_CREATED'
    | 'LEAVE_AMENDED'
    | 'LEAVE_CANCELLED';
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
      await this.sendReplyAndTrack(
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(parsed.message, true),
      );
      return { action: 'REPLIED_SYNTAX_ERROR' };
    }

    if (parsed.kind === 'HELP') {
      await this.sendReplyAndTrack(inboxEvent, message.chat.id, formatZaloHelpReply());
      return { action: 'REPLIED_HELP' };
    }

    if (parsed.kind === 'INTRO') {
      await this.sendReplyAndTrack(inboxEvent, message.chat.id, formatZaloIntroReply());
      return { action: 'REPLIED_INTRO' };
    }

    if (parsed.kind === 'LOOKUP') {
      const targetEmp = parsed.employeeCode
        ? this.deps.employees.findByCode(parsed.employeeCode)
        : this.deps.employees.findByZaloUserId(message.from.id);

      if (!targetEmp) {
        const msg = parsed.employeeCode
          ? `Không tìm thấy nhân viên có mã ${parsed.employeeCode}.`
          : 'Tài khoản Zalo chưa được liên kết. Vui lòng nhập "tracuu [Mã NV]" hoặc nhắn "dk [Mã NV] [Họ và Tên]".';
        await this.sendReplyAndTrack(inboxEvent, message.chat.id, formatZaloErrorReply(msg));
        return { action: 'REPLIED_LOOKUP_ERROR' };
      }

      const today = todayIn(this.deps.businessTimezone, this.deps.clock.now());
      const year = yearOf(today);
      const month = Number(today.slice(5, 7));
      const weekKey = isoWeekKey(today);
      const weeklyUsedUnits = this.deps.leaveRequests.getWeeklyUsedUnits(targetEmp.id, weekKey);
      const annualSummary = this.deps.balances?.getSummary(targetEmp.id, year) ?? null;
      const availableThroughMonthUnits =
        this.deps.balances?.getAvailableUnitsForMonth(targetEmp.id, year, month) ?? null;
      const pendingAnnualUnits = this.deps.leaveRequests.getPendingAnnualUnitsForYear(
        targetEmp.id,
        year,
      );
      const pendingRequestCount = this.deps.leaveRequests.countPendingForEmployee(targetEmp.id);

      await this.sendReplyAndTrack(
        inboxEvent,
        message.chat.id,
        formatZaloLookupReply({
          employee: targetEmp,
          year,
          month,
          weekKey,
          weeklyUsedUnits,
          weeklyMaxUnits: WEEKLY_MAX_UNITS_PER_WEEK,
          annualSummary,
          availableThroughMonthUnits,
          pendingAnnualUnits,
          pendingRequestCount,
        }),
      );
      return { action: 'REPLIED_LOOKUP' };
    }

    if (parsed.kind === 'REGISTER') {
      try {
        const reg = this.deps.employees.registerZaloUser(
          {
            employeeCode: parsed.employeeCode,
            fullName: parsed.fullName,
            zaloUserId: message.from.id,
          },
          { actorType: 'BOT', adminId: null, ipAddress: null },
        );
        await this.sendReplyAndTrack(
          inboxEvent,
          message.chat.id,
          formatZaloRegistrationReply(reg.employee, reg.alreadyLinked),
        );
        return { action: 'REPLIED_REGISTER_SUCCESS' };
      } catch (err) {
        if (err instanceof AppError) {
          await this.sendReplyAndTrack(inboxEvent, message.chat.id, formatZaloErrorReply(err.message));
          return { action: 'REPLIED_REGISTER_ERROR' };
        }
        throw err;
      }
    }

    const employee = this.deps.employees.findByZaloUserId(message.from.id);
    if (!employee) {
      await this.sendReplyAndTrack(
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(
          'Tài khoản Zalo của bạn chưa được liên kết với hồ sơ nhân viên.\nVui lòng nhắn "dk [Mã NV] [Họ và Tên]" để đăng ký (hoặc nhắn "hd" để xem hướng dẫn).',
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

    if (parsed.kind === 'AMEND') {
      try {
        const amendResult = this.deps.leaveRequests.amendSchedule(
          {
            employeeCode: employee.employeeCode,
            leaveType: parsed.leaveType,
            oldStartDate: parsed.oldStartDate,
            oldEndDate: parsed.oldEndDate,
            oldSession: parsed.oldSession,
            newStartDate: parsed.newStartDate,
            newEndDate: parsed.newEndDate,
            newSession: parsed.newSession,
          },
          { actorType: 'BOT', adminId: null, ipAddress: null },
        );
        await this.sendReplyAndTrack(
          inboxEvent,
          message.chat.id,
          formatZaloAmendReply(employee, amendResult),
        );
        return { action: 'LEAVE_AMENDED', leaveRequestId: amendResult.updated.id };
      } catch (err) {
        if (err instanceof AppError) {
          await this.sendReplyAndTrack(inboxEvent, message.chat.id, formatZaloErrorReply(err.message));
          return { action: 'REPLIED_BUSINESS_ERROR' };
        }
        throw err;
      }
    }

    if (parsed.kind === 'CANCEL') {
      try {
        const cancelResult = this.deps.leaveRequests.cancelRequest(
          {
            employeeCode: employee.employeeCode,
            leaveType: parsed.leaveType,
            startDate: parsed.startDate,
            endDate: parsed.endDate,
            session: parsed.session,
          },
          { actorType: 'BOT', adminId: null, ipAddress: null },
        );
        await this.sendReplyAndTrack(
          inboxEvent,
          message.chat.id,
          formatZaloCancelReply(employee, cancelResult),
        );
        return { action: 'LEAVE_CANCELLED', leaveRequestId: cancelResult.cancelled.id };
      } catch (err) {
        if (err instanceof AppError) {
          await this.sendReplyAndTrack(inboxEvent, message.chat.id, formatZaloErrorReply(err.message));
          return { action: 'REPLIED_BUSINESS_ERROR' };
        }
        throw err;
      }
    }

    if (parsed.leaveType === 'ANNUAL' && this.deps.balances) {
      const reqYear = yearOf(parsed.endDate);
      const reqMonth = Number(parsed.endDate.slice(5, 7));
      const availableForMonth = this.deps.balances.getAvailableUnitsForMonth(
        employee.id,
        reqYear,
        reqMonth,
      );
      if (availableForMonth !== null) {
        const pendingUnits = this.deps.leaveRequests.getPendingAnnualUnitsForYear(
          employee.id,
          reqYear,
        );
        const effectiveAvailable = Math.max(0, availableForMonth - pendingUnits);
        const requestedUnits = durationUnits(parsed.startDate, parsed.endDate, parsed.session);
        if (effectiveAvailable < requestedUnits) {
          const weeklyExhausted =
            this.deps.leaveRequests.getWeeklyUsedUnits(employee.id, isoWeekKey(parsed.startDate)) >=
            WEEKLY_MAX_UNITS_PER_WEEK;
          await this.sendReplyAndTrack(
            inboxEvent,
            message.chat.id,
            formatZaloAnnualExhaustedReject(employee, {
              startDate: parsed.startDate,
              endDate: parsed.endDate,
              session: parsed.session,
              availableUnits: effectiveAvailable,
              requestedUnits,
              weeklyExhausted,
            }),
          );
          return { action: 'REPLIED_BUSINESS_ERROR' };
        }
      }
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

      const buildContext = (req: LeaveRequest): LeaveReplyContext => {
        if (req.leaveType === 'WEEKLY' && req.weekKey) {
          const yr = yearOf(req.startDate);
          const mo = Number(req.startDate.slice(5, 7));
          const availableAnnual = this.deps.balances?.getAvailableUnitsForMonth(
            employee.id,
            yr,
            mo,
          );
          return {
            weeklyUsedUnits: this.deps.leaveRequests.getWeeklyUsedUnits(employee.id, req.weekKey),
            weeklyMaxUnits: WEEKLY_MAX_UNITS_PER_WEEK,
            annualRemainingUnits: availableAnnual ?? null,
          };
        }
        if (req.leaveType === 'ANNUAL') {
          const yr = yearOf(req.startDate);
          const mo = Number(req.startDate.slice(5, 7));
          const availableAnnual = this.deps.balances?.getAvailableUnitsForMonth(
            employee.id,
            yr,
            mo,
          );
          return {
            annualRemainingUnits: availableAnnual ?? null,
            annualPendingUnits: this.deps.leaveRequests.getPendingAnnualUnitsForYear(employee.id, yr),
          };
        }
        return {};
      };

      if (result.outcome === 'DUPLICATE_MESSAGE') {
        if (!inboxEvent.replySent) {
          const inferredOutcome = this.inferOutcomeFromExisting(result.request);
          await this.sendReplyAndTrack(
            inboxEvent,
            message.chat.id,
            formatLeaveCreatedReply(
              employee,
              { request: result.request, outcome: inferredOutcome },
              buildContext(result.request),
            ),
          );
          return { action: 'LEAVE_CREATED', leaveRequestId: result.request.id };
        }
        return { action: 'DUPLICATE_LEAVE_REQUEST', leaveRequestId: result.request.id };
      }

      await this.sendReplyAndTrack(
        inboxEvent,
        message.chat.id,
        formatLeaveCreatedReply(employee, result, buildContext(result.request)),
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
