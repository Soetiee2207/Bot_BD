import { isoWeekKey, todayIn, yearOf } from '../../domain/calendar.js';
import { formatLateDurationVn } from '../../domain/work-report-deadline.js';
import { sameDepartment } from '../../domain/department.js';
import {
  WORK_REPORT_TEAM_LABELS,
  type Employee,
  type LeaveRequest,
  type ZaloBot,
  type ZaloGroup,
  type ZaloInboxEvent,
} from '../../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_TYPE_LABELS,
  WEEKLY_MAX_UNITS_PER_WEEK,
  durationUnits,
  formatCompHoursNumber,
  unitsToDays,
} from '../../domain/leave.js';
import type { ZaloInboxRepository } from '../../repositories/zalo-inbox.repository.js';
import type { EmployeeService } from '../../services/employee.service.js';
import type { LeaveBalanceService } from '../../services/leave-balance.service.js';
import type { CreateOutcome, LeaveRequestService } from '../../services/leave-request.service.js';
import type { OvertimeService } from '../../services/overtime.service.js';
import { inferTeamKeyFromText, type WorkReportService } from '../../services/work-report.service.js';
import type { ZaloGroupService } from '../../services/zalo-group.service.js';
import type { Clock } from '../../shared/clock.js';
import { AppError } from '../../shared/errors.js';
import type { ZaloBotManager } from './zalo.bot-manager.js';
import { splitZaloMessageChunks } from './zalo.client.js';
import {
  formatLeaveCreatedReply,
  formatZaloAmendReply,
  formatZaloAnnualExhaustedReject,
  formatZaloBatchReply,
  formatZaloCancelReply,
  formatZaloDepartmentMismatchReply,
  formatZaloErrorReply,
  formatZaloGroupRegisteredReply,
  formatZaloHelpReply,
  formatZaloIntroReply,
  formatZaloLookupReply,
  formatZaloRegistrationReply,
  formatZaloUnlinkedUserReply,
  type BotFormatterContext,
  type LeaveReplyContext,
} from './zalo.formatter.js';
import {
  parseZaloLeaveCommand,
  parseZaloMultiLineMessage,
  stripBotMentionPrefix,
  type ParsedZaloAmendCommand,
  type ParsedZaloCancelCommand,
  type ParsedZaloLeaveCommand,
  type ParsedZaloLookupCommand,
  type ParsedZaloRegisterCommand,
  type ZaloParseResult,
} from './zalo.parser.js';
import type { BotTemplateRenderer } from './zalo.templates.js';
import type { ZaloClientPort, ZaloWebhookEvent } from './zalo.types.js';

export interface ZaloEventRouterDeps {
  zaloClient: ZaloClientPort;
  zaloGroups: ZaloGroupService;
  employees: EmployeeService;
  leaveRequests: LeaveRequestService;
  balances?: LeaveBalanceService;
  overtime?: OvertimeService;
  workReports?: WorkReportService;
  inbox?: Pick<ZaloInboxRepository, 'markReplySent'>;
  clock: Clock;
  businessTimezone: string;
  botNames: string[];
  autoRegisterGroups?: boolean;
  botManager?: ZaloBotManager;
  templateRenderer?: BotTemplateRenderer;
}

export interface ZaloRouteOutcome {
  action:
    | 'IGNORED_BOT_OR_EMPTY'
    | 'IGNORED_UNSUPPORTED_EVENT'
    | 'IGNORED_PRIVATE_CHAT'
    | 'IGNORED_UNAUTHORIZED_GROUP'
    | 'IGNORED_NOT_A_COMMAND'
    | 'REPLIED_GROUP_REGISTERED'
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
    | 'LEAVE_CANCELLED'
    | 'OVERTIME_RECORDED'
    | 'WORK_REPORT_SAVED'
    | 'DAILY_PLAN_SAVED';
  leaveRequestId?: string;
}

const WORK_REPORT_COMMAND_SET = new Set([
  'bc',
  'baocaongay',
  'baocaongaybs',
  'kh',
  'khbs',
  'kehoachngay',
  'kehoachngaybs',
]);
const SHARED_BOT_COMMAND_SET = new Set(['dk', 'hd', 'intro']);

function getBotScopeRejectionMessage(
  botScope: ZaloBot['botScope'] | undefined,
  command: string,
): string | null {
  if (!botScope || botScope === 'BOTH') return null;
  const cmd = command.toLowerCase();
  if (SHARED_BOT_COMMAND_SET.has(cmd)) return null;
  const isWorkReportCmd = WORK_REPORT_COMMAND_SET.has(cmd);
  if (botScope === 'LEAVE' && isWorkReportCmd) {
    return 'Bot này là Bot Nghỉ phép — chỉ nhận lệnh xin nghỉ (xnt, xnp, xnol, xnb, xnl, xnbl, xnbt, xnbh, xnts, xnct), sửa/hủy/tra cứu và tăng ca (tc). Vui lòng nhắn báo cáo/kế hoạch công việc sang Bot Báo cáo công việc.';
  }
  if (botScope === 'WORK_REPORT' && !isWorkReportCmd) {
    return 'Bot này là Bot Báo cáo công việc — chỉ nhận lệnh baocaongay, baocaongaybs, kehoachngay, kehoachngaybs. Vui lòng nhắn đơn xin nghỉ / tăng ca sang Bot Nghỉ phép.';
  }
  return null;
}

function truncateInlinePreview(text: string, maxLen = 120): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 3)}...`;
}

function formatCommandPreview(rawText: string, botNames: string[], maxLen = 120): string {
  const stripped = stripBotMentionPrefix(rawText, botNames);
  return truncateInlinePreview(stripped, maxLen);
}

function formatFullDateVn(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function formatShortDateRangeVn(startIso: string, endIso: string): string {
  const start = formatFullDateVn(startIso);
  if (startIso === endIso) return start;
  return `${start} - ${formatFullDateVn(endIso)}`;
}

export class ZaloEventRouter {
  constructor(private readonly deps: ZaloEventRouterDeps) {}

  setBotManager(botManager: ZaloBotManager): void {
    this.deps.botManager = botManager;
  }

  private async sendReplyAndTrack(
    client: ZaloClientPort,
    inboxEvent: ZaloInboxEvent,
    chatId: string,
    text: string,
  ): Promise<void> {
    if (inboxEvent.replySent) return;
    const chunks = splitZaloMessageChunks(text);
    for (const chunk of chunks) {
      await client.sendMessage({ chat_id: chatId, text: chunk });
    }
    await this.deps.inbox?.markReplySent(inboxEvent.id, this.deps.clock.now().toISOString());
    inboxEvent.replySent = true;
  }

  private async resolveBotContext(inboxEvent: ZaloInboxEvent): Promise<{
    bot: ZaloBot | null;
    client: ZaloClientPort;
    botNames: string[];
    autoRegisterGroups: boolean;
    botCtx?: BotFormatterContext;
  }> {
    const manager = this.deps.botManager;
    const renderer = this.deps.templateRenderer;

    let bot: ZaloBot | null = null;
    if (manager) {
      bot = inboxEvent.botId
        ? await manager.getBot(inboxEvent.botId)
        : await manager.getDefaultBot();
    }

    const client =
      bot && manager
        ? await manager.getClient(bot.id)
        : this.deps.zaloClient;
    const botNames = bot
      ? bot.botName
        ? [bot.botName]
        : []
      : this.deps.botNames;
    const autoRegisterGroups = bot
      ? bot.autoRegisterGroups
      : Boolean(this.deps.autoRegisterGroups);
    if (bot && renderer) {
      await renderer.refreshBot(bot.id);
    }
    const botCtx = bot && renderer ? { bot, renderer } : undefined;

    return { bot, client, botNames, autoRegisterGroups, botCtx };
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

    const { bot, client, botNames, autoRegisterGroups, botCtx } =
      await this.resolveBotContext(inboxEvent);

    let group = await this.deps.zaloGroups.findActiveByZaloGroupId(message.chat.id);
    let newlyRegisteredGroup = false;
    if (!group && autoRegisterGroups) {
      const ensured = await this.deps.zaloGroups.ensureAutoRegistered(
        message.chat.id,
        {
          actorType: 'BOT',
          adminId: null,
          ipAddress: null,
        },
        bot?.id ?? null,
      );
      if (ensured) {
        group = ensured.group;
        newlyRegisteredGroup = ensured.created;
      }
    }
    if (!group) {
      return { action: 'IGNORED_UNAUTHORIZED_GROUP' };
    }
    if (bot && group.botId && group.botId !== bot.id) {
      return { action: 'IGNORED_UNAUTHORIZED_GROUP' };
    }

    const multi = parseZaloMultiLineMessage(message.text ?? '', {
      botNames,
      businessTimezone: this.deps.businessTimezone,
      now: this.deps.clock.now(),
    });

    if (multi.kind === 'NOT_A_COMMAND') {
      if (newlyRegisteredGroup) {
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          message.chat.id,
          formatZaloGroupRegisteredReply(botCtx),
        );
        return { action: 'REPLIED_GROUP_REGISTERED' };
      }
      return { action: 'IGNORED_NOT_A_COMMAND' };
    }

    if (multi.kind === 'BATCH') {
      return this.handleBatchCommands({
        items: multi.items,
        inboxEvent,
        zaloUserId: message.from.id,
        chatId: message.chat.id,
        messageId: message.message_id,
        group,
        bot,
        client,
        botCtx,
      });
    }

    const parsed = multi.result;
    const cmdPreview = formatCommandPreview(message.text ?? '', botNames);

    const botScopeReject = getBotScopeRejectionMessage(bot?.botScope, parsed.command);
    if (botScopeReject) {
      const msgWithCtx = cmdPreview ? `• Lệnh: "${cmdPreview}"\n${botScopeReject}` : botScopeReject;
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(msgWithCtx, false, botCtx),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    if (parsed.kind === 'INVALID_SYNTAX') {
      const msgWithCtx = cmdPreview ? `• Lệnh: "${cmdPreview}"\n${parsed.message}` : parsed.message;
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(msgWithCtx, true, botCtx),
      );
      return { action: 'REPLIED_SYNTAX_ERROR' };
    }

    if (parsed.kind === 'HELP') {
      await this.sendReplyAndTrack(client, inboxEvent, message.chat.id, formatZaloHelpReply(botCtx));
      return { action: 'REPLIED_HELP' };
    }

    if (parsed.kind === 'INTRO') {
      await this.sendReplyAndTrack(client, inboxEvent, message.chat.id, formatZaloIntroReply(botCtx));
      return { action: 'REPLIED_INTRO' };
    }

    if (parsed.kind === 'LOOKUP') {
      if (group.groupType === 'WORK_REPORT') {
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          message.chat.id,
          formatZaloErrorReply(
            'Nhóm Làm Việc chỉ nhận báo cáo/kế hoạch công việc (baocaongay, baocaongaybs, kehoachngay, kehoachngaybs). Vui lòng tra cứu nghỉ phép tại Nhóm Lịch Nghỉ.',
            false,
            botCtx,
          ),
        );
        return { action: 'REPLIED_BUSINESS_ERROR' };
      }
      return this.handleLookupCommand({
        parsed,
        senderZaloUserId: message.from.id,
        chatId: message.chat.id,
        inboxEvent,
        bot,
        client,
        botCtx,
      });
    }

    if (parsed.kind === 'REGISTER') {
      return this.handleRegisterCommand({
        parsed,
        senderZaloUserId: message.from.id,
        chatId: message.chat.id,
        inboxEvent,
        bot,
        client,
        botCtx,
      });
    }

    const senderCheck = await this.resolveAuthorizedSender({
      zaloUserId: message.from.id,
      chatId: message.chat.id,
      inboxEvent,
      bot,
      client,
      botCtx,
    });
    if ('outcome' in senderCheck) {
      return senderCheck.outcome;
    }
    const senderEmployee = senderCheck.senderEmployee;

    if (parsed.kind === 'OVERTIME') {
      if (group.groupType === 'WORK_REPORT') {
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          message.chat.id,
          formatZaloErrorReply(
            'Nhóm Làm Việc chỉ nhận báo cáo/kế hoạch công việc (baocaongay, baocaongaybs, kehoachngay). Vui lòng nhắn lệnh tăng ca tại Nhóm Lịch Nghỉ.',
            false,
            botCtx,
          ),
        );
        return { action: 'REPLIED_BUSINESS_ERROR' };
      }
      return this.handleOvertimeCommand({
        parsed,
        senderEmployee,
        inboxEvent,
        chatId: message.chat.id,
        messageId: message.message_id,
        group,
        bot,
        client,
        botCtx,
      });
    }

    if (parsed.kind === 'WORK_REPORT') {
      if (group.groupType === 'LEAVE') {
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          message.chat.id,
          formatZaloErrorReply(
            'Nhóm Lịch Nghỉ không nhận báo cáo công việc (baocaongay / baocaongaybs). Vui lòng nhắn tại Nhóm Làm Việc.',
            false,
            botCtx,
          ),
        );
        return { action: 'REPLIED_BUSINESS_ERROR' };
      }
      return this.handleWorkReportCommand({
        parsed,
        senderEmployee,
        inboxEvent,
        chatId: message.chat.id,
        messageId: message.message_id,
        client,
        botCtx,
      });
    }

    if (parsed.kind === 'DAILY_PLAN') {
      if (group.groupType === 'LEAVE') {
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          message.chat.id,
          formatZaloErrorReply(
            'Nhóm Lịch Nghỉ không nhận kế hoạch công việc (kehoachngay). Vui lòng nhắn tại Nhóm Làm Việc.',
            false,
            botCtx,
          ),
        );
        return { action: 'REPLIED_BUSINESS_ERROR' };
      }
      return this.handleDailyPlanCommand({
        parsed,
        senderEmployee,
        inboxEvent,
        chatId: message.chat.id,
        messageId: message.message_id,
        client,
        botCtx,
      });
    }

    if (group.groupType === 'WORK_REPORT') {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(
          'Nhóm Làm Việc chỉ nhận lệnh baocaongay / baocaongaybs / kehoachngay. Vui lòng nhắn đơn xin nghỉ tại Nhóm Lịch Nghỉ.',
          false,
          botCtx,
        ),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    if (parsed.kind === 'COMP_LEAVE') {
      return this.handleCompLeaveCommand({
        parsed,
        senderEmployee,
        inboxEvent,
        chatId: message.chat.id,
        messageId: message.message_id,
        rawText: message.text ?? '',
        group,
        bot,
        client,
        botCtx,
      });
    }

    const resolvedEmployee = await this.deps.employees.resolveEmployeeByRef(parsed.employeeRef, {
      senderTeamName: senderEmployee.teamName,
    });
    if (resolvedEmployee.status !== 'MATCHED') {
      const msgWithCtx = cmdPreview
        ? `• Lệnh: "${cmdPreview}"\n${resolvedEmployee.message}`
        : resolvedEmployee.message;
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(msgWithCtx, false, botCtx),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }
    const employee = resolvedEmployee.employee;

    if (!employee.isActive) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        message.chat.id,
        formatZaloErrorReply(
          `Nhân viên ${employee.employeeCode} - ${employee.fullName} đang ngừng hoạt động.`,
          false,
          botCtx,
        ),
      );
      return { action: 'REPLIED_INACTIVE_EMPLOYEE' };
    }

    if (bot?.restrictToDepartment && !sameDepartment(employee.department, bot.department)) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        message.chat.id,
        formatZaloDepartmentMismatchReply(employee, botCtx),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    if (parsed.kind === 'AMEND') {
      return this.handleAmendCommand({
        parsed,
        employee,
        inboxEvent,
        chatId: message.chat.id,
        client,
        botCtx,
      });
    }

    if (parsed.kind === 'CANCEL') {
      return this.handleCancelCommand({
        parsed,
        employee,
        inboxEvent,
        chatId: message.chat.id,
        client,
        botCtx,
      });
    }

    return this.handleSingleLeaveCommand({
      parsed,
      employee,
      inboxEvent,
      chatId: message.chat.id,
      messageId: message.message_id,
      rawText: message.text ?? null,
      group,
      bot,
      client,
      botCtx,
    });
  }

  private async resolveAuthorizedSender(params: {
    zaloUserId: string;
    chatId: string;
    inboxEvent: ZaloInboxEvent;
    bot: ZaloBot | null;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<{ senderEmployee: Employee } | { outcome: ZaloRouteOutcome }> {
    const { zaloUserId, chatId, inboxEvent, bot, client, botCtx } = params;
    const senderEmployee = await this.deps.employees.findByZaloUserId(zaloUserId, bot?.id ?? null);
    if (!senderEmployee) {
      await this.sendReplyAndTrack(client, inboxEvent, chatId, formatZaloUnlinkedUserReply(botCtx));
      return { outcome: { action: 'REPLIED_UNLINKED_USER' } };
    }
    if (!senderEmployee.isActive) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply(
          `Tài khoản ${senderEmployee.employeeCode} đang ngừng hoạt động.`,
          false,
          botCtx,
        ),
      );
      return { outcome: { action: 'REPLIED_INACTIVE_EMPLOYEE' } };
    }
    if (!senderEmployee.canRegisterZalo) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply(
          'Chỉ Tổ trưởng được cấp quyền định danh mới được gửi lệnh trên nhóm.',
          false,
          botCtx,
        ),
      );
      return { outcome: { action: 'REPLIED_BUSINESS_ERROR' } };
    }
    return { senderEmployee };
  }

  private async handleLookupCommand(params: {
    parsed: ParsedZaloLookupCommand;
    senderZaloUserId: string;
    chatId: string;
    inboxEvent: ZaloInboxEvent;
    bot: ZaloBot | null;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, senderZaloUserId, chatId, inboxEvent, bot, client, botCtx } = params;
    const senderForContext = await this.deps.employees.findByZaloUserId(senderZaloUserId, bot?.id ?? null);
    let targetEmp: Employee | null = null;
    if (parsed.employeeRef) {
      const resolved = await this.deps.employees.resolveEmployeeByRef(parsed.employeeRef, {
        senderTeamName: senderForContext?.teamName ?? null,
      });
      if (resolved.status !== 'MATCHED') {
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          chatId,
          formatZaloErrorReply(resolved.message, false, botCtx),
        );
        return { action: 'REPLIED_LOOKUP_ERROR' };
      }
      targetEmp = resolved.employee;
    } else {
      targetEmp = senderForContext;
    }

    if (!targetEmp) {
      const msg =
        'Tài khoản Zalo chưa được liên kết. Vui lòng nhập "tracuu [Họ và Tên]" hoặc nhắn "dk [Họ và Tên]".';
      await this.sendReplyAndTrack(client, inboxEvent, chatId, formatZaloErrorReply(msg, false, botCtx));
      return { action: 'REPLIED_LOOKUP_ERROR' };
    }

    const today = todayIn(this.deps.businessTimezone, this.deps.clock.now());
    const year = yearOf(today);
    const month = Number(today.slice(5, 7));
    const weekKey = isoWeekKey(today);
    const weeklyUsedUnits = await this.deps.leaveRequests.getWeeklyUsedUnits(targetEmp.id, weekKey);
    const annualSummary = (await this.deps.balances?.getSummary(targetEmp.id, year)) ?? null;
    const availableThroughMonthUnits =
      (await this.deps.balances?.getAvailableUnitsForMonth(targetEmp.id, year, month)) ?? null;
    const pendingAnnualUnits = await this.deps.leaveRequests.getPendingAnnualUnitsForYear(targetEmp.id, year);
    const pendingRequestCount = await this.deps.leaveRequests.countPendingForEmployee(targetEmp.id);
    const compHoursSummary = (await this.deps.overtime?.getBalance(targetEmp.id)) ?? null;

    await this.sendReplyAndTrack(
      client,
      inboxEvent,
      chatId,
      formatZaloLookupReply(
        {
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
          compHoursSummary,
        },
        botCtx,
      ),
    );
    return { action: 'REPLIED_LOOKUP' };
  }

  private async handleRegisterCommand(params: {
    parsed: ParsedZaloRegisterCommand;
    senderZaloUserId: string;
    chatId: string;
    inboxEvent: ZaloInboxEvent;
    bot: ZaloBot | null;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, senderZaloUserId, chatId, inboxEvent, bot, client, botCtx } = params;
    try {
      const reg = await this.deps.employees.registerZaloUser(
        {
          employeeCode: parsed.employeeCode,
          fullName: parsed.fullName,
          zaloUserId: senderZaloUserId,
          botId: bot?.id ?? null,
          isDefaultBot: bot?.isDefault ?? true,
        },
        { actorType: 'BOT', adminId: null, ipAddress: null },
      );
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloRegistrationReply(reg.employee, reg.alreadyLinked, botCtx),
      );
      return { action: 'REPLIED_REGISTER_SUCCESS' };
    } catch (err) {
      if (err instanceof AppError) {
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          chatId,
          formatZaloErrorReply(err.message, false, botCtx),
        );
        return { action: 'REPLIED_REGISTER_ERROR' };
      }
      throw err;
    }
  }

  private async handleAmendCommand(params: {
    parsed: ParsedZaloAmendCommand;
    employee: Employee;
    inboxEvent: ZaloInboxEvent;
    chatId: string;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, employee, inboxEvent, chatId, client, botCtx } = params;
    try {
      const amendResult = await this.deps.leaveRequests.amendSchedule(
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
        client,
        inboxEvent,
        chatId,
        formatZaloAmendReply(employee, amendResult, botCtx),
      );
      return { action: 'LEAVE_AMENDED', leaveRequestId: amendResult.updated.id };
    } catch (err) {
      if (err instanceof AppError) {
        const oldDt = formatShortDateRangeVn(parsed.oldStartDate, parsed.oldEndDate);
        const newDt = formatShortDateRangeVn(parsed.newStartDate, parsed.newEndDate);
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          chatId,
          formatZaloErrorReply(
            `• Đơn: ${employee.employeeCode} - ${employee.fullName} | Đính chính ${LEAVE_TYPE_LABELS[parsed.leaveType]} (${oldDt} → ${newDt})\n${err.message}`,
            false,
            botCtx,
          ),
        );
        return { action: 'REPLIED_BUSINESS_ERROR' };
      }
      throw err;
    }
  }

  private async handleCancelCommand(params: {
    parsed: ParsedZaloCancelCommand;
    employee: Employee;
    inboxEvent: ZaloInboxEvent;
    chatId: string;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, employee, inboxEvent, chatId, client, botCtx } = params;
    try {
      const cancelResult = await this.deps.leaveRequests.cancelRequest(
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
        client,
        inboxEvent,
        chatId,
        formatZaloCancelReply(employee, cancelResult, botCtx),
      );
      return { action: 'LEAVE_CANCELLED', leaveRequestId: cancelResult.cancelled.id };
    } catch (err) {
      if (err instanceof AppError) {
        const dt = formatShortDateRangeVn(parsed.startDate, parsed.endDate);
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          chatId,
          formatZaloErrorReply(
            `• Đơn: ${employee.employeeCode} - ${employee.fullName} | Hủy ${LEAVE_TYPE_LABELS[parsed.leaveType]} ${dt}\n${err.message}`,
            false,
            botCtx,
          ),
        );
        return { action: 'REPLIED_BUSINESS_ERROR' };
      }
      throw err;
    }
  }

  private async handleSingleLeaveCommand(params: {
    parsed: ParsedZaloLeaveCommand;
    employee: Employee;
    inboxEvent: ZaloInboxEvent;
    chatId: string;
    messageId: string;
    rawText: string | null;
    group: ZaloGroup;
    bot: ZaloBot | null;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, employee, inboxEvent, chatId, messageId, rawText, group, bot, client, botCtx } = params;

    // Multi-date comma-separated leave (e.g. "xnp Nguyễn Minh 11/12,13/12 lý do: bận việc nhà")
    if (parsed.dateRanges && parsed.dateRanges.length > 1) {
      const actor = { actorType: 'BOT' as const, adminId: null, ipAddress: null };
      const formatDateShort = (s: string, e: string) => formatShortDateRangeVn(s, e);
      const lines: string[] = [];
      let firstLeaveRequestId: string | undefined;
      let createdCount = 0;
      const reasonSuffix = parsed.reason ? ` (${parsed.reason})` : '';

      for (let idx = 0; idx < parsed.dateRanges.length; idx += 1) {
        const range = parsed.dateRanges[idx]!;
        const rangeSession = range.session ?? parsed.session;
        const sessionSuffix =
          rangeSession === 'FULL_DAY' ? '' : ` (${LEAVE_SESSION_LABELS[rangeSession]})`;
        const dt = formatDateShort(range.startDate, range.endDate);
        if (parsed.leaveType === 'ANNUAL' && this.deps.balances) {
          const reqYear = yearOf(range.endDate);
          const reqMonth = Number(range.endDate.slice(5, 7));
          const availableForMonth = await this.deps.balances.getAvailableUnitsForMonth(
            employee.id,
            reqYear,
            reqMonth,
          );
          if (availableForMonth !== null) {
            const pendingUnits = await this.deps.leaveRequests.getPendingAnnualUnitsForYear(employee.id, reqYear);
            const effectiveAvailable = Math.max(0, availableForMonth - pendingUnits);
            const requestedUnits = durationUnits(range.startDate, range.endDate, rangeSession);
            if (effectiveAvailable < requestedUnits) {
              lines.push(
                `❌ ${employee.employeeCode} - ${employee.fullName} (${dt}) | Không đủ phép năm (còn ${unitsToDays(effectiveAvailable)} ngày, xin ${unitsToDays(requestedUnits)} ngày)`,
              );
              continue;
            }
          }
        }

        try {
          const res = await this.deps.leaveRequests.create(
            {
              employeeCode: employee.employeeCode,
              leaveType: parsed.leaveType,
              session: rangeSession,
              startDate: range.startDate,
              endDate: range.endDate,
              reason: parsed.reason,
              source: 'ZALO',
              sourceMessageId: `${messageId}#${idx + 1}`,
              rawMessage: rawText,
              zaloGroupId: group.id,
              zaloBotId: bot?.id ?? null,
            },
            actor,
          );
          if (!firstLeaveRequestId) firstLeaveRequestId = res.request.id;
          if (res.outcome !== 'DUPLICATE_MESSAGE') createdCount += 1;
          const statusText = res.request.status === 'APPROVED' ? 'Đã duyệt' : 'Chờ duyệt';
          lines.push(
            `✅ ${employee.employeeCode} - ${employee.fullName} | ${LEAVE_TYPE_LABELS[res.request.leaveType]} ${dt}${sessionSuffix}${reasonSuffix} (${statusText})`,
          );
        } catch (err) {
          if (err instanceof AppError) {
            lines.push(`❌ ${employee.employeeCode} - ${employee.fullName} (${dt}) | ${err.message}`);
          } else {
            throw err;
          }
        }
      }

      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloBatchReply(lines, `📋 KẾT QUẢ ${LEAVE_TYPE_LABELS[parsed.leaveType].toUpperCase()}`),
      );
      return createdCount > 0
        ? { action: 'LEAVE_CREATED', leaveRequestId: firstLeaveRequestId }
        : { action: 'REPLIED_BUSINESS_ERROR', leaveRequestId: firstLeaveRequestId };
    }

    if (parsed.leaveType === 'ANNUAL' && this.deps.balances) {
      const reqYear = yearOf(parsed.endDate);
      const reqMonth = Number(parsed.endDate.slice(5, 7));
      const availableForMonth = await this.deps.balances.getAvailableUnitsForMonth(
        employee.id,
        reqYear,
        reqMonth,
      );
      if (availableForMonth !== null) {
        const pendingUnits = await this.deps.leaveRequests.getPendingAnnualUnitsForYear(employee.id, reqYear);
        const effectiveAvailable = Math.max(0, availableForMonth - pendingUnits);
        const requestedUnits = durationUnits(parsed.startDate, parsed.endDate, parsed.session);
        if (effectiveAvailable < requestedUnits) {
          const weeklyExhausted =
            (await this.deps.leaveRequests.getWeeklyUsedUnits(employee.id, isoWeekKey(parsed.startDate))) >=
            WEEKLY_MAX_UNITS_PER_WEEK;
          await this.sendReplyAndTrack(
            client,
            inboxEvent,
            chatId,
            formatZaloAnnualExhaustedReject(
              employee,
              {
                startDate: parsed.startDate,
                endDate: parsed.endDate,
                session: parsed.session,
                availableUnits: effectiveAvailable,
                requestedUnits,
                weeklyExhausted,
              },
              botCtx,
            ),
          );
          return { action: 'REPLIED_BUSINESS_ERROR' };
        }
      }
    }

    try {
      const result = await this.deps.leaveRequests.create(
        {
          employeeCode: employee.employeeCode,
          leaveType: parsed.leaveType,
          session: parsed.session,
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          reason: parsed.reason,
          source: 'ZALO',
          sourceMessageId: messageId,
          rawMessage: rawText,
          zaloGroupId: group.id,
          zaloBotId: bot?.id ?? null,
        },
        { actorType: 'BOT', adminId: null, ipAddress: null },
      );

      const buildContext = async (req: LeaveRequest): Promise<LeaveReplyContext> => {
        if (req.leaveType === 'WEEKLY' && req.weekKey) {
          const yr = yearOf(req.startDate);
          const mo = Number(req.startDate.slice(5, 7));
          const availableAnnual = await this.deps.balances?.getAvailableUnitsForMonth(employee.id, yr, mo);
          return {
            weeklyUsedUnits: await this.deps.leaveRequests.getWeeklyUsedUnits(employee.id, req.weekKey),
            weeklyMaxUnits: WEEKLY_MAX_UNITS_PER_WEEK,
            annualRemainingUnits: availableAnnual ?? null,
          };
        }
        if (req.leaveType === 'ANNUAL') {
          const yr = yearOf(req.startDate);
          const mo = Number(req.startDate.slice(5, 7));
          const availableAnnual = await this.deps.balances?.getAvailableUnitsForMonth(employee.id, yr, mo);
          return {
            annualRemainingUnits: availableAnnual ?? null,
            annualPendingUnits: await this.deps.leaveRequests.getPendingAnnualUnitsForYear(employee.id, yr),
          };
        }
        return {};
      };

      if (result.outcome === 'DUPLICATE_MESSAGE') {
        if (!inboxEvent.replySent) {
          const inferredOutcome = this.inferOutcomeFromExisting(result.request);
          await this.sendReplyAndTrack(
            client,
            inboxEvent,
            chatId,
            formatLeaveCreatedReply(
              employee,
              { request: result.request, outcome: inferredOutcome },
              await buildContext(result.request),
              botCtx,
            ),
          );
          return { action: 'LEAVE_CREATED', leaveRequestId: result.request.id };
        }
        return { action: 'DUPLICATE_LEAVE_REQUEST', leaveRequestId: result.request.id };
      }

      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatLeaveCreatedReply(employee, result, await buildContext(result.request), botCtx),
      );

      return { action: 'LEAVE_CREATED', leaveRequestId: result.request.id };
    } catch (err) {
      if (err instanceof AppError) {
        const dt = formatShortDateRangeVn(parsed.startDate, parsed.endDate);
        await this.sendReplyAndTrack(
          client,
          inboxEvent,
          chatId,
          formatZaloErrorReply(
            `• Đơn: ${employee.employeeCode} - ${employee.fullName} | ${LEAVE_TYPE_LABELS[parsed.leaveType]} ${dt}\n${err.message}`,
            false,
            botCtx,
          ),
        );
        return { action: 'REPLIED_BUSINESS_ERROR' };
      }
      throw err;
    }
  }

  private async handleBatchCommands(params: {
    items: Array<{ lineNumber: number; rawLine: string; parsed: ZaloParseResult }>;
    inboxEvent: ZaloInboxEvent;
    zaloUserId: string;
    chatId: string;
    messageId: string;
    group: ZaloGroup;
    bot: ZaloBot | null;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { items, inboxEvent, zaloUserId, chatId, messageId, group, bot, client, botCtx } = params;

    const senderCheck = await this.resolveAuthorizedSender({
      zaloUserId,
      chatId,
      inboxEvent,
      bot,
      client,
      botCtx,
    });
    if ('outcome' in senderCheck) {
      return senderCheck.outcome;
    }
    const senderEmployee = senderCheck.senderEmployee;
    if (bot?.botScope === 'WORK_REPORT') {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply(
          'Bot này là Bot Báo cáo công việc — chỉ nhận lệnh baocaongay, baocaongaybs, kehoachngay, kehoachngaybs. Vui lòng nhắn đơn xin nghỉ / tăng ca sang Bot Nghỉ phép.',
          false,
          botCtx,
        ),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }
    if (group.groupType === 'WORK_REPORT') {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply(
          'Nhóm Làm Việc chỉ nhận lệnh baocaongay / baocaongaybs / kehoachngay / kehoachngaybs. Vui lòng nhắn đơn xin nghỉ tại Nhóm Lịch Nghỉ.',
          false,
          botCtx,
        ),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    const summaryLines: string[] = [];
    let firstLeaveRequestId: string | undefined;
    let createdCount = 0;
    let duplicateCount = 0;

    for (const item of items) {
      const { lineNumber, rawLine, parsed } = item;
      if (parsed.kind === 'NOT_A_COMMAND') {
        summaryLines.push(
          `❌ Dòng ${lineNumber} ("${truncateInlinePreview(rawLine, 60)}"): Không nhận diện được lệnh`,
        );
        continue;
      }
      if (parsed.kind === 'INVALID_SYNTAX') {
        const firstLineErr = parsed.message.split('\n')[0] ?? 'Sai cú pháp.';
        summaryLines.push(
          `❌ Dòng ${lineNumber} ("${truncateInlinePreview(rawLine, 60)}"): ${firstLineErr}`,
        );
        continue;
      }
      if (parsed.kind === 'HELP' || parsed.kind === 'INTRO' || parsed.kind === 'REGISTER' || parsed.kind === 'LOOKUP') {
        summaryLines.push(`ℹ️ Dòng ${lineNumber}: Vui lòng gửi riêng lệnh "${parsed.command}".`);
        continue;
      }

      const lineSourceId = `${messageId}#L${lineNumber}`;

      if (parsed.kind === 'OVERTIME') {
        const otRes = await this.executeOvertimeLines(parsed, senderEmployee, lineSourceId, group, bot);
        summaryLines.push(...otRes.lines);
        if (otRes.succeededCount > 0) createdCount++;
        continue;
      }

      if (parsed.kind === 'COMP_LEAVE') {
        const compRes = await this.executeCompLeaveLines({
          parsed,
          senderEmployee,
          rawLine,
          group,
          bot,
          baseSourceId: lineSourceId,
        });
        summaryLines.push(...compRes.lines);
        if (compRes.firstLeaveRequestId && !firstLeaveRequestId) {
          firstLeaveRequestId = compRes.firstLeaveRequestId;
        }
        createdCount += compRes.createdCount;
        continue;
      }

      if (parsed.kind === 'WORK_REPORT' || parsed.kind === 'DAILY_PLAN') {
        if (bot?.botScope === 'LEAVE') {
          summaryLines.push(
            `❌ Dòng ${lineNumber}: Bot Nghỉ phép không nhận lệnh báo cáo/kế hoạch ("${parsed.command}").`,
          );
          continue;
        }
        summaryLines.push(`ℹ️ Dòng ${lineNumber}: Vui lòng gửi riêng lệnh "${parsed.command}".`);
        continue;
      }

      const resolvedTarget = await this.deps.employees.resolveEmployeeByRef(parsed.employeeRef, {
        senderTeamName: senderEmployee.teamName,
      });
      if (resolvedTarget.status !== 'MATCHED') {
        summaryLines.push(
          `❌ Dòng ${lineNumber} ("${truncateInlinePreview(rawLine, 60)}"): ${resolvedTarget.message}`,
        );
        continue;
      }
      const target = resolvedTarget.employee;
      if (!target.isActive) {
        summaryLines.push(`❌ Dòng ${lineNumber} (${target.employeeCode} - ${target.fullName}): Đang ngừng hoạt động`);
        continue;
      }
      if (bot?.restrictToDepartment && !sameDepartment(target.department, bot.department)) {
        summaryLines.push(`❌ Dòng ${lineNumber} (${target.employeeCode} - ${target.fullName}): Không thuộc phòng ${bot.department}`);
        continue;
      }

      const lineOutcome = await this.executeSingleActionInBatch({
        lineNumber,
        rawLine,
        parsed,
        employee: target,
        group,
        bot,
        lineSourceId,
      });
      summaryLines.push(lineOutcome.summaryLine);
      if (lineOutcome.leaveRequestId && !firstLeaveRequestId) {
        firstLeaveRequestId = lineOutcome.leaveRequestId;
      }
      if (lineOutcome.created) createdCount++;
      if (lineOutcome.duplicate) duplicateCount++;
    }

    if (duplicateCount === items.length && inboxEvent.replySent) {
      return { action: 'DUPLICATE_LEAVE_REQUEST', leaveRequestId: firstLeaveRequestId };
    }

    await this.sendReplyAndTrack(client, inboxEvent, chatId, formatZaloBatchReply(summaryLines));
    return createdCount > 0
      ? { action: 'LEAVE_CREATED', leaveRequestId: firstLeaveRequestId }
      : { action: 'REPLIED_BUSINESS_ERROR', leaveRequestId: firstLeaveRequestId };
  }

  private async executeSingleActionInBatch(params: {
    lineNumber: number;
    rawLine: string;
    parsed: Exclude<
      ZaloParseResult,
      | { kind: 'NOT_A_COMMAND' }
      | { kind: 'INVALID_SYNTAX' }
      | { kind: 'HELP' }
      | { kind: 'INTRO' }
      | { kind: 'LOOKUP' }
      | { kind: 'REGISTER' }
      | { kind: 'OVERTIME' }
      | { kind: 'COMP_LEAVE' }
      | { kind: 'WORK_REPORT' }
      | { kind: 'DAILY_PLAN' }
    >;
    employee: Employee;
    group: ZaloGroup;
    bot: ZaloBot | null;
    lineSourceId: string;
  }): Promise<{ summaryLine: string; leaveRequestId?: string; created?: boolean; duplicate?: boolean }> {
    const { lineNumber, rawLine, parsed, employee, group, bot, lineSourceId } = params;
    const actor = { actorType: 'BOT' as const, adminId: null, ipAddress: null };
    const formatDateShort = (s: string, e: string) => formatShortDateRangeVn(s, e);

    try {
      if (parsed.kind === 'AMEND') {
        const res = await this.deps.leaveRequests.amendSchedule(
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
          actor,
        );
        const dt = formatDateShort(res.updated.startDate, res.updated.endDate);
        return {
          summaryLine: `✅ ${employee.employeeCode} - ${employee.fullName} | Đính chính ${LEAVE_TYPE_LABELS[res.updated.leaveType]} → ${dt}`,
          leaveRequestId: res.updated.id,
          created: true,
        };
      }

      if (parsed.kind === 'CANCEL') {
        const res = await this.deps.leaveRequests.cancelRequest(
          {
            employeeCode: employee.employeeCode,
            leaveType: parsed.leaveType,
            startDate: parsed.startDate,
            endDate: parsed.endDate,
            session: parsed.session,
          },
          actor,
        );
        const dt = formatDateShort(res.cancelled.startDate, res.cancelled.endDate);
        return {
          summaryLine: `✅ ${employee.employeeCode} - ${employee.fullName} | Đã hủy ${LEAVE_TYPE_LABELS[res.cancelled.leaveType]} ${dt}`,
          leaveRequestId: res.cancelled.id,
          created: true,
        };
      }

      const ranges =
        parsed.dateRanges && parsed.dateRanges.length > 1
          ? parsed.dateRanges
          : [{ startDate: parsed.startDate, endDate: parsed.endDate }];

      const subLines: string[] = [];
      let firstLeaveRequestId: string | undefined;
      let anyCreated = false;
      let allDuplicate = true;

      for (let idx = 0; idx < ranges.length; idx += 1) {
        const range = ranges[idx]!;
        const rangeSession = range.session ?? parsed.session;
        const dt = formatDateShort(range.startDate, range.endDate);
        if (parsed.leaveType === 'ANNUAL' && this.deps.balances) {
          const reqYear = yearOf(range.endDate);
          const reqMonth = Number(range.endDate.slice(5, 7));
          const availableForMonth = await this.deps.balances.getAvailableUnitsForMonth(
            employee.id,
            reqYear,
            reqMonth,
          );
          if (availableForMonth !== null) {
            const pendingUnits = await this.deps.leaveRequests.getPendingAnnualUnitsForYear(employee.id, reqYear);
            const effectiveAvailable = Math.max(0, availableForMonth - pendingUnits);
            const requestedUnits = durationUnits(range.startDate, range.endDate, rangeSession);
            if (effectiveAvailable < requestedUnits) {
              subLines.push(
                `❌ ${employee.employeeCode} - ${employee.fullName} (${dt}) | Không đủ phép năm (còn ${unitsToDays(effectiveAvailable)} ngày, xin ${unitsToDays(requestedUnits)} ngày)`,
              );
              allDuplicate = false;
              continue;
            }
          }
        }

        const itemSourceId = ranges.length === 1 ? lineSourceId : `${lineSourceId}#${idx + 1}`;
        try {
          const result = await this.deps.leaveRequests.create(
            {
              employeeCode: employee.employeeCode,
              leaveType: parsed.leaveType,
              session: rangeSession,
              startDate: range.startDate,
              endDate: range.endDate,
              reason: parsed.reason,
              source: 'ZALO',
              sourceMessageId: itemSourceId,
              rawMessage: rawLine,
              zaloGroupId: group.id,
              zaloBotId: bot?.id ?? null,
            },
            actor,
          );

          const sessionSuffix =
            result.request.session === 'FULL_DAY' ? '' : ` (${LEAVE_SESSION_LABELS[result.request.session]})`;
          const reasonSuffix = result.request.reason ? ` (${result.request.reason})` : '';

          if (!firstLeaveRequestId) firstLeaveRequestId = result.request.id;

          if (result.outcome === 'WEEKLY_AUTO_REJECTED') {
            subLines.push(
              `❌ ${employee.employeeCode} - ${employee.fullName} | ${LEAVE_TYPE_LABELS[parsed.leaveType]} ${dt}: ${result.request.rejectionReason ?? 'Hết hạn mức nghỉ tuần'}`,
            );
            allDuplicate = false;
            continue;
          }

          if (result.outcome !== 'DUPLICATE_MESSAGE') {
            anyCreated = true;
            allDuplicate = false;
          }

          const statusText = result.request.status === 'APPROVED' ? 'Đã duyệt' : 'Chờ duyệt';
          subLines.push(
            `✅ ${employee.employeeCode} - ${employee.fullName} | ${LEAVE_TYPE_LABELS[result.request.leaveType]} ${dt}${sessionSuffix}${reasonSuffix} (${statusText})`,
          );
        } catch (err) {
          if (err instanceof AppError) {
            subLines.push(
              `❌ Dòng ${lineNumber} (${employee.employeeCode} - ${employee.fullName} | ${LEAVE_TYPE_LABELS[parsed.leaveType]} ${dt}): ${err.message}`,
            );
            allDuplicate = false;
          } else {
            throw err;
          }
        }
      }

      return {
        summaryLine: subLines.join('\n'),
        leaveRequestId: firstLeaveRequestId,
        created: anyCreated,
        duplicate: allDuplicate && subLines.length > 0,
      };
    } catch (err) {
      if (err instanceof AppError) {
        return {
          summaryLine: `❌ Dòng ${lineNumber} (${employee.employeeCode} - ${employee.fullName}): ${err.message}`,
        };
      }
      throw err;
    }
  }

  private async executeOvertimeLines(
    parsed: Extract<ZaloParseResult, { kind: 'OVERTIME' }>,
    senderEmployee: Employee,
    sourceMessageId: string,
    group?: ZaloGroup | null,
    bot?: ZaloBot | null,
  ): Promise<{ lines: string[]; succeededCount: number }> {
    if (!this.deps.overtime) {
      return { lines: ['❌ Hệ thống chưa kích hoạt tính năng tăng ca.'], succeededCount: 0 };
    }

    const lines: string[] = [];
    const matchedCodes: string[] = [];
    const seenIds = new Set<string>();

    for (const ref of parsed.employeeRefs) {
      const resolved = await this.deps.employees.resolveEmployeeByRef(ref, {
        senderTeamName: senderEmployee.teamName,
      });
      if (resolved.status !== 'MATCHED') {
        lines.push(resolved.message);
        continue;
      }
      const emp = resolved.employee;
      if (seenIds.has(emp.id)) continue;
      seenIds.add(emp.id);
      if (!emp.isActive) {
        lines.push(`❌ ${emp.employeeCode} - ${emp.fullName} | Đang ngừng hoạt động.`);
        continue;
      }
      if (bot?.restrictToDepartment && !sameDepartment(emp.department, bot.department)) {
        lines.push(`❌ ${emp.employeeCode} - ${emp.fullName} | Không thuộc phòng ${bot.department}.`);
        continue;
      }
      matchedCodes.push(emp.employeeCode);
    }

    let succeededCount = 0;
    if (matchedCodes.length > 0) {
      const batch = await this.deps.overtime.recordBatch(
        {
          employeeCodes: matchedCodes,
          workDate: parsed.workDate,
          startTime: parsed.startTime,
          endTime: parsed.endTime,
          hours: parsed.hours,
          workDescription: parsed.workDescription,
          recordedByEmployeeId: senderEmployee.id,
          source: 'ZALO',
          sourceMessageId,
          zaloGroupId: group?.id ?? null,
          zaloBotId: bot?.id ?? null,
        },
        { actorType: 'BOT', adminId: null, ipAddress: null },
      );

      const dateDdMm = formatFullDateVn(parsed.workDate);
      const timeRangeLabel = `${parsed.startTime}-${parsed.endTime}`;
      const successLines: string[] = [];
      let hasPending = false;
      for (const s of batch.succeeded) {
        succeededCount += 1;
        const recRange =
          s.record.startTime && s.record.endTime
            ? `${s.record.startTime}-${s.record.endTime}`
            : timeRangeLabel;
        if (s.record.status === 'PENDING') {
          hasPending = true;
          successLines.push(
            `⏳ ${s.employee.employeeCode} - ${s.employee.fullName} | Tăng ca ${dateDdMm} (${recRange}): +${formatCompHoursNumber(s.record.hours)}h (Chờ duyệt • Quỹ hiện có: ${formatCompHoursNumber(s.balance.availableHours)}h)`,
          );
        } else {
          successLines.push(
            `✅ ${s.employee.employeeCode} - ${s.employee.fullName} | Tăng ca ${dateDdMm} (${recRange}): +${formatCompHoursNumber(s.record.hours)}h (Quỹ: ${formatCompHoursNumber(s.balance.availableHours)}h)`,
          );
        }
      }
      for (const f of batch.failed) {
        successLines.push(`❌ ${f.employeeCode} | ${f.reason}`);
      }
      lines.unshift(...successLines);
      if (hasPending) {
        lines.push('ℹ️ Giờ nghỉ bù sẽ được cộng sau khi Quản lý duyệt trên Web.');
      }
    }

    return { lines, succeededCount };
  }

  private async executeCompLeaveLines(params: {
    parsed: Extract<ZaloParseResult, { kind: 'COMP_LEAVE' }>;
    senderEmployee: Employee;
    rawLine: string;
    group: ZaloGroup;
    bot: ZaloBot | null;
    baseSourceId: string;
  }): Promise<{ lines: string[]; firstLeaveRequestId?: string; createdCount: number }> {
    const { parsed, senderEmployee, rawLine, group, bot, baseSourceId } = params;
    const actor = { actorType: 'BOT' as const, adminId: null, ipAddress: null };
    const entries =
      parsed.entries && parsed.entries.length > 0
        ? parsed.entries
        : [
            {
              compHours: parsed.compHours,
              startDate: parsed.startDate,
              endDate: parsed.endDate,
              session: parsed.session,
            },
          ];
    const lines: string[] = [];
    let firstLeaveRequestId: string | undefined;
    let createdCount = 0;
    const seenIds = new Set<string>();

    for (const ref of parsed.employeeRefs) {
      const resolved = await this.deps.employees.resolveEmployeeByRef(ref, {
        senderTeamName: senderEmployee.teamName,
      });
      if (resolved.status !== 'MATCHED') {
        lines.push(resolved.message);
        continue;
      }
      const target = resolved.employee;
      if (seenIds.has(target.id)) continue;
      seenIds.add(target.id);

      if (!target.isActive) {
        lines.push(`❌ ${target.employeeCode} - ${target.fullName} | Đang ngừng hoạt động.`);
        continue;
      }
      if (bot?.restrictToDepartment && !sameDepartment(target.department, bot.department)) {
        lines.push(`❌ ${target.employeeCode} - ${target.fullName} | Không thuộc phòng ${bot.department}.`);
        continue;
      }

      for (let entryIdx = 0; entryIdx < entries.length; entryIdx += 1) {
        const entry = entries[entryIdx]!;
        const dateDdMm = formatFullDateVn(entry.startDate);
        const hrsLabel = formatCompHoursNumber(entry.compHours);
        const itemSourceId =
          parsed.employeeRefs.length === 1 && entries.length === 1
            ? baseSourceId
            : entries.length === 1
              ? `${baseSourceId}#${target.employeeCode}`
              : `${baseSourceId}#${target.employeeCode}#${entryIdx + 1}`;
        try {
          const res = await this.deps.leaveRequests.create(
            {
              employeeCode: target.employeeCode,
              leaveType: 'COMPENSATORY',
              session: entry.session,
              startDate: entry.startDate,
              endDate: entry.endDate,
              compHours: entry.compHours,
              reason: parsed.reason,
              source: 'ZALO',
              sourceMessageId: itemSourceId,
              rawMessage: rawLine,
              zaloGroupId: group.id,
              zaloBotId: bot?.id ?? null,
            },
            actor,
          );
          if (!firstLeaveRequestId) firstLeaveRequestId = res.request.id;
          if (res.outcome !== 'DUPLICATE_MESSAGE') createdCount++;
          lines.push(
            `✅ ${target.employeeCode} - ${target.fullName} | Nghỉ bù ${hrsLabel}h ngày ${dateDdMm} (NB-${hrsLabel} - Chờ duyệt)`,
          );
        } catch (err) {
          if (err instanceof AppError) {
            lines.push(`❌ ${target.employeeCode} - ${target.fullName} (${dateDdMm}) | ${err.message}`);
          } else {
            throw err;
          }
        }
      }
    }

    return { lines, firstLeaveRequestId, createdCount };
  }

  private async handleOvertimeCommand(params: {
    parsed: Extract<ZaloParseResult, { kind: 'OVERTIME' }>;
    senderEmployee: Employee;
    inboxEvent: ZaloInboxEvent;
    chatId: string;
    messageId: string;
    group: ZaloGroup;
    bot: ZaloBot | null;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, senderEmployee, inboxEvent, chatId, messageId, group, bot, client, botCtx } = params;
    if (!this.deps.overtime) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply('Hệ thống chưa kích hoạt tính năng tăng ca.', false, botCtx),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    const res = await this.executeOvertimeLines(parsed, senderEmployee, messageId, group, bot);
    const dateDdMm = formatFullDateVn(parsed.workDate);
    await this.sendReplyAndTrack(
      client,
      inboxEvent,
      chatId,
      formatZaloBatchReply(
        res.lines,
        `⏱️ TĂNG CA NGÀY ${dateDdMm} (${parsed.startTime}-${parsed.endTime}) — ${parsed.workDescription}`,
      ),
    );
    return res.succeededCount > 0
      ? { action: 'OVERTIME_RECORDED' }
      : { action: 'REPLIED_BUSINESS_ERROR' };
  }

  private async handleCompLeaveCommand(params: {
    parsed: Extract<ZaloParseResult, { kind: 'COMP_LEAVE' }>;
    senderEmployee: Employee;
    inboxEvent: ZaloInboxEvent;
    chatId: string;
    messageId: string;
    rawText: string;
    group: ZaloGroup;
    bot: ZaloBot | null;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, senderEmployee, inboxEvent, chatId, messageId, rawText, group, bot, client } = params;
    const res = await this.executeCompLeaveLines({
      parsed,
      senderEmployee,
      rawLine: rawText,
      group,
      bot,
      baseSourceId: messageId,
    });
    await this.sendReplyAndTrack(
      client,
      inboxEvent,
      chatId,
      formatZaloBatchReply(res.lines, '📋 KẾT QUẢ NGHỈ BÙ'),
    );
    return res.createdCount > 0
      ? { action: 'LEAVE_CREATED', leaveRequestId: res.firstLeaveRequestId }
      : { action: 'REPLIED_BUSINESS_ERROR', leaveRequestId: res.firstLeaveRequestId };
  }

  private async handleWorkReportCommand(params: {
    parsed: Extract<ZaloParseResult, { kind: 'WORK_REPORT' }>;
    senderEmployee: Employee;
    inboxEvent: ZaloInboxEvent;
    chatId: string;
    messageId: string;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, senderEmployee, inboxEvent, chatId, messageId, client, botCtx } = params;
    if (!this.deps.workReports) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply('Hệ thống chưa kích hoạt tính năng báo cáo công việc.', false, botCtx),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    const teamKey =
      inferTeamKeyFromText(parsed.teamHint) ??
      inferTeamKeyFromText(senderEmployee.teamName) ??
      inferTeamKeyFromText(senderEmployee.position);

    if (!teamKey) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply(
          'Không xác định được Tổ. Vui lòng cập nhật Tổ cho người gửi hoặc ghi rõ: baocaongay Tổ Máy / Tổ Cảnh quan / Tổ Phun tưới.',
          true,
          botCtx,
        ),
      );
      return { action: 'REPLIED_SYNTAX_ERROR' };
    }

    const resolvedPerItem: Employee[][] = [];
    const resolveErrors: string[] = [];
    const effectiveTeamContext = WORK_REPORT_TEAM_LABELS[teamKey] ?? parsed.teamHint ?? senderEmployee.teamName;

    for (let idx = 0; idx < parsed.doneItems.length; idx += 1) {
      const item = parsed.doneItems[idx]!;
      const resolvedEmps: Employee[] = [];
      for (const ref of item.employeeRefs) {
        const res = await this.deps.employees.resolveEmployeeByRef(ref, {
          senderTeamName: effectiveTeamContext,
        });
        if (res.status !== 'MATCHED') {
          resolveErrors.push(`Dòng ${idx + 1}: ${res.message}`);
        } else if (!resolvedEmps.some((e) => e.id === res.employee.id)) {
          resolvedEmps.push(res.employee);
        }
      }
      resolvedPerItem.push(resolvedEmps);
    }

    if (resolveErrors.length > 0) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply(
          `Không thể lưu báo cáo vì có tên nhân viên chưa nhận dạng được hoặc bị trùng:\n\n${resolveErrors.join('\n\n')}`,
          false,
          botCtx,
        ),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    const formattedDoneItems = parsed.doneItems.map((item, idx) => {
      const resolvedEmps = resolvedPerItem[idx] ?? [];
      const codePrefix =
        resolvedEmps.length > 0
          ? `[${resolvedEmps.map((e) => `${e.fullName} (${e.employeeCode})`).join(', ')}] `
          : '';
      const timeSuffix = item.timeRange ? ` (${item.timeRange})` : '';
      return {
        content: `${codePrefix}${item.content}${timeSuffix}`,
        completionPct: item.completionPct,
        adjustmentNote: item.adjustmentNote,
      };
    });

    const res = await this.deps.workReports.submitReportFromZalo(
      {
        reportDate: parsed.reportDate,
        teamKey,
        isSupplement: parsed.isSupplement,
        doneItems: formattedDoneItems,
        nextPlanItems: parsed.nextPlanItems,
        submittedByEmployeeId: senderEmployee.id,
        sourceMessageId: messageId,
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );

    const dateDdMm = formatFullDateVn(res.reportDate);
    const teamLabel = WORK_REPORT_TEAM_LABELS[res.teamKey];
    const headerTitle = parsed.isSupplement
      ? `✅ Đã ghi nhận Báo cáo bổ sung ngày ${dateDdMm} — ${teamLabel}`
      : `✅ Đã ghi nhận Báo cáo ngày ${dateDdMm} — ${teamLabel}`;
    const replyLines: string[] = [headerTitle];
    if (parsed.doneItems.length > 0) {
      replyLines.push(
        parsed.isSupplement
          ? `📋 Công việc bổ sung đã thêm (${parsed.doneItems.length} mục):`
          : `📋 Công việc đã ghi nhận (${parsed.doneItems.length} mục):`,
      );
      parsed.doneItems.forEach((item, idx) => {
        const resolvedEmps = resolvedPerItem[idx] ?? [];
        const who =
          resolvedEmps.length > 0
            ? `[${resolvedEmps.map((e) => `${e.employeeCode} (${e.fullName})`).join(', ')}] `
            : '';
        const meta: string[] = [];
        if (item.timeRange) meta.push(item.timeRange);
        if (item.completionPct) meta.push(item.completionPct);
        if (item.adjustmentNote) meta.push(item.adjustmentNote);
        const suffix = meta.length > 0 ? ` (${meta.join(' • ')})` : '';
        replyLines.push(`${idx + 1}. ${who}${item.content}${suffix}`);
      });
    }
    if (parsed.nextPlanItems.length > 0) {
      replyLines.push(`📌 Kế hoạch ngày kế tiếp (${parsed.nextPlanItems.length} mục):`);
      parsed.nextPlanItems.forEach((item, idx) => {
        replyLines.push(`${idx + 1}. ${item.content}`);
      });
    }
    if (res.lateSeconds > 0) {
      replyLines.push(
        `⏰ Lưu ý: Nộp muộn ${formatLateDurationVn(res.lateSeconds)} (so với mốc ${res.deadlineTime}).`,
      );
    }

    await this.sendReplyAndTrack(client, inboxEvent, chatId, replyLines.join('\n'));
    return { action: 'WORK_REPORT_SAVED' };
  }

  private async handleDailyPlanCommand(params: {
    parsed: Extract<ZaloParseResult, { kind: 'DAILY_PLAN' }>;
    senderEmployee: Employee;
    inboxEvent: ZaloInboxEvent;
    chatId: string;
    messageId: string;
    client: ZaloClientPort;
    botCtx?: BotFormatterContext;
  }): Promise<ZaloRouteOutcome> {
    const { parsed, senderEmployee, inboxEvent, chatId, messageId, client, botCtx } = params;
    if (!this.deps.workReports) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply('Hệ thống chưa kích hoạt tính năng kế hoạch công việc.', false, botCtx),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    const teamKey =
      inferTeamKeyFromText(parsed.teamHint) ??
      inferTeamKeyFromText(senderEmployee.teamName) ??
      inferTeamKeyFromText(senderEmployee.position);

    if (!teamKey) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply(
          'Không xác định được Tổ của người gửi. Vui lòng cập nhật Tổ cho Tổ trưởng hoặc ghi rõ tên Tổ (vd: kehoachngay Tổ Máy 29/11:).',
          true,
          botCtx,
        ),
      );
      return { action: 'REPLIED_SYNTAX_ERROR' };
    }

    const resolveErrors: string[] = [];
    const effectiveTeamContext = WORK_REPORT_TEAM_LABELS[teamKey] ?? parsed.teamHint ?? senderEmployee.teamName;
    const normalizedRows: typeof parsed.rows = [];
    for (let idx = 0; idx < parsed.rows.length; idx += 1) {
      const row = parsed.rows[idx]!;
      const ref = row.employeeRef.trim();
      if (!ref) {
        normalizedRows.push(row);
        continue;
      }
      const resolved = await this.deps.employees.resolveEmployeeByRef(ref, {
        senderTeamName: effectiveTeamContext,
      });
      if (resolved.status !== 'MATCHED') {
        resolveErrors.push(`Dòng ${idx + 1}: ${resolved.message}`);
        normalizedRows.push(row);
        continue;
      }
      normalizedRows.push({
        ...row,
        employeeRef: resolved.employee.employeeCode,
      });
    }

    if (resolveErrors.length > 0) {
      await this.sendReplyAndTrack(
        client,
        inboxEvent,
        chatId,
        formatZaloErrorReply(
          `Không thể lưu kế hoạch vì có tên nhân viên chưa nhận dạng được hoặc bị trùng:\n\n${resolveErrors.join('\n\n')}`,
          false,
          botCtx,
        ),
      );
      return { action: 'REPLIED_BUSINESS_ERROR' };
    }

    const res = await this.deps.workReports.submitDailyPlanFromZalo(
      {
        planDate: parsed.planDate,
        defaultTeamKey: teamKey,
        isSupplement: Boolean(parsed.isSupplement),
        rows: normalizedRows,
        submittedByEmployeeId: senderEmployee.id,
        sourceMessageId: messageId,
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );

    const dateDdMm = formatFullDateVn(res.planDate);
    const teamLabel = WORK_REPORT_TEAM_LABELS[res.teamKey];
    const headerTitle = parsed.isSupplement
      ? `✅ Đã bổ sung Kế hoạch ngày ${dateDdMm} — ${teamLabel}`
      : `✅ Đã ghi nhận Kế hoạch ngày ${dateDdMm} — ${teamLabel}`;
    const replyLines: string[] = [
      headerTitle,
      `📋 Danh sách công việc đã ghi nhận (${res.savedCount} mục):`,
      ...res.recordedLines,
    ];
    if (res.approvedLeaveSummary.length > 0) {
      replyLines.push(`🏖️ Nhân sự đã duyệt nghỉ: ${res.approvedLeaveSummary.join(', ')}`);
    }
    if (res.weeklyScheduleMismatchSummary && res.weeklyScheduleMismatchSummary.length > 0) {
      replyLines.push(
        `⚠️ Lưu ý chênh lệch lịch: ${res.weeklyScheduleMismatchSummary.join(', ')} đang để nghỉ tuần (NT) trên lịch nhưng kế hoạch có phân công đi làm — hệ thống giữ nguyên kế hoạch công việc, vui lòng cập nhật lại lịch làm việc nếu cần.`,
      );
    }
    if (res.lateSeconds > 0) {
      replyLines.push(
        `⏰ Lưu ý: Nộp muộn ${formatLateDurationVn(res.lateSeconds)} (so với mốc ${res.deadlineTime}).`,
      );
    }

    await this.sendReplyAndTrack(client, inboxEvent, chatId, replyLines.join('\n'));
    return { action: 'DAILY_PLAN_SAVED' };
  }
}
