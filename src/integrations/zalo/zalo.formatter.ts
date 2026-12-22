import { formatIsoWeekRangeVn } from '../../domain/calendar.js';
import type { LeaveSession } from '../../domain/leave.js';
import type {
  Employee,
  EmployeeCompHoursSummary,
  LeaveBalanceSummary,
  LeaveRequest,
  OvertimeRecord,
} from '../../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  WEEKLY_MAX_UNITS_PER_WEEK,
  formatCompHoursNumber,
  unitsToDays,
} from '../../domain/leave.js';
import type {
  AmendScheduleResult,
  CancelRequestResult,
  CreateLeaveResult,
} from '../../services/leave-request.service.js';
import { ZALO_MAX_MESSAGE_LENGTH } from './zalo.client.js';
import {
  buildDefaultHelpContent,
  type BotTemplateContext,
  type BotTemplateRenderer,
} from './zalo.templates.js';

export interface BotFormatterContext {
  bot: BotTemplateContext;
  renderer: BotTemplateRenderer;
}

function formatIsoDateVn(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function formatShortDateVn(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

function truncateZaloText(text: string): string {
  if (text.length <= ZALO_MAX_MESSAGE_LENGTH) return text;
  return `${text.slice(0, ZALO_MAX_MESSAGE_LENGTH - 3)}...`;
}

function finalizeZaloReply(lines: string[]): string {
  return truncateZaloText(lines.filter((l) => l !== undefined).join('\n').trim());
}

export interface LeaveReplyContext {
  weeklyUsedUnits?: number;
  weeklyMaxUnits?: number;
  annualRemainingUnits?: number | null;
  annualPendingUnits?: number;
}

export interface EmployeeLeaveLookupData {
  employee: Employee;
  year: number;
  month: number;
  weekKey: string;
  weeklyUsedUnits: number;
  weeklyMaxUnits: number;
  annualSummary: LeaveBalanceSummary | null;
  availableThroughMonthUnits: number | null;
  pendingAnnualUnits: number;
  pendingRequestCount: number;
  compHoursSummary?: EmployeeCompHoursSummary | null;
}

export function formatZaloBatchReply(
  lines: string[],
  header = '📋 KẾT QUẢ GHI NHẬN',
): string {
  return truncateZaloText([header, ...lines].join('\n'));
}

export function formatLeaveCreatedReply(
  employee: Employee,
  result: CreateLeaveResult,
  context?: LeaveReplyContext,
  botCtx?: BotFormatterContext,
): string {
  const r = result.request;
  const dateText =
    r.startDate === r.endDate
      ? formatShortDateVn(r.startDate)
      : `${formatShortDateVn(r.startDate)}-${formatShortDateVn(r.endDate)}`;
  const durationText =
    r.leaveType === 'COMPENSATORY' && r.compHours
      ? `${formatCompHoursNumber(r.compHours)}h (NB-${formatCompHoursNumber(r.compHours)})`
      : `${unitsToDays(r.durationUnits)} ngày`;
  const statusLabel = LEAVE_STATUS_LABELS[r.status];

  const extraLines: string[] = [];
  if (result.outcome === 'WEEKLY_AUTO_REJECTED' && r.rejectionReason) {
    if (!botCtx) {
      extraLines.push(`• Lý do: ${r.rejectionReason}`);
    }
    if (context?.annualRemainingUnits !== undefined && context.annualRemainingUnits !== null) {
      if (context.annualRemainingUnits <= 0) {
        extraLines.push(
          `👉 Hết nghỉ tuần & phép năm. Dùng: xnol ${employee.fullName} ${formatShortDateVn(r.startDate)} Lý do: ...`,
        );
      } else {
        extraLines.push(
          `💡 Còn ${unitsToDays(context.annualRemainingUnits)} ngày phép năm (dùng xnp hoặc xnol).`,
        );
      }
    }
  }

  if (r.leaveType === 'WEEKLY' && r.status === 'APPROVED' && context?.weeklyUsedUnits !== undefined) {
    const maxUnits = context.weeklyMaxUnits ?? WEEKLY_MAX_UNITS_PER_WEEK;
    const remainingUnits = Math.max(0, maxUnits - context.weeklyUsedUnits);
    if (remainingUnits === 0) {
      extraLines.push(`⚠️ Tuần này đã hết hạn mức nghỉ tuần.`);
    }
  } else if (r.leaveType === 'ANNUAL' && r.status === 'PENDING' && context?.annualRemainingUnits !== undefined) {
    if (context.annualRemainingUnits === null) {
      extraLines.push('⚠️ Chưa cấu hình quỹ phép năm.');
    } else {
      const totalPending = context.annualPendingUnits ?? r.durationUnits;
      const projectedAfter = context.annualRemainingUnits - totalPending;
      if (projectedAfter < 0) {
        extraLines.push(
          `⚠️ Quỹ phép không đủ nếu duyệt hết đơn chờ (còn ${unitsToDays(context.annualRemainingUnits)} ngày, chờ ${unitsToDays(totalPending)} ngày).`,
        );
      } else if (projectedAfter <= 4) {
        extraLines.push(`⚠️ Quỹ phép dự kiến còn ${unitsToDays(projectedAfter)} ngày sau duyệt.`);
      }
    }
  }

  if (botCtx) {
    const templateKey =
      result.outcome === 'WEEKLY_AUTO_APPROVED'
        ? 'leave_created_approved'
        : result.outcome === 'WEEKLY_AUTO_REJECTED'
          ? 'leave_created_rejected'
          : 'leave_created_pending';

    return botCtx.renderer.renderForBot(botCtx.bot, templateKey, {
      employeeName: employee.fullName,
      employeeCode: employee.employeeCode,
      leaveTypeLabel: LEAVE_TYPE_LABELS[r.leaveType],
      dateText,
      sessionLabel: LEAVE_SESSION_LABELS[r.session],
      durationText,
      reasonLine: r.reason ? `• Lý do: ${r.reason}` : '',
      statusLabel,
      rejectionReason: r.rejectionReason ?? '',
      extraNotes: extraLines.join('\n'),
    });
  }

  const icon = r.status === 'REJECTED' ? '❌' : r.status === 'APPROVED' ? '✅' : '⏳';
  const sessionNote = r.session === 'FULL_DAY' ? '' : ` • ${LEAVE_SESSION_LABELS[r.session]}`;
  const reasonNote = r.reason ? ` • Lý do: ${r.reason}` : '';

  const lines: string[] = [
    `${icon} ${employee.employeeCode} - ${employee.fullName} | ${LEAVE_TYPE_LABELS[r.leaveType]} ${dateText}${sessionNote} (${durationText})`,
    `• Trạng thái: ${statusLabel}${reasonNote}`,
    ...extraLines,
  ];

  return finalizeZaloReply(lines);
}

export function formatZaloErrorReply(
  message: string,
  isSyntaxError = false,
  botCtx?: BotFormatterContext,
): string {
  if (botCtx) {
    return botCtx.renderer.renderForBot(
      botCtx.bot,
      isSyntaxError ? 'error_syntax' : 'error_business',
      { errorMessage: message },
    );
  }
  const title = isSyntaxError ? '⚠️ Sai cú pháp:' : '❌ Không xử lý được:';
  return finalizeZaloReply([title, message]);
}

export function formatZaloUnlinkedUserReply(botCtx?: BotFormatterContext): string {
  if (botCtx) {
    return botCtx.renderer.renderForBot(botCtx.bot, 'error_unlinked_user');
  }
  return formatZaloErrorReply(
    'Zalo chưa định danh Tổ trưởng.\nNhắn: dk [Họ và Tên] (hoặc "hd" xem cú pháp).',
  );
}

export function formatZaloDepartmentMismatchReply(
  employee: Employee,
  botCtx?: BotFormatterContext,
): string {
  if (botCtx) {
    return botCtx.renderer.renderForBot(botCtx.bot, 'error_department_mismatch', {
      employeeName: employee.fullName,
      employeeCode: employee.employeeCode,
      employeeDepartment: employee.department ?? 'Chưa phân bộ phận',
    });
  }
  return formatZaloErrorReply(
    `Nhân viên ${employee.employeeCode} (${employee.fullName}) không thuộc phòng Bảo Dưỡng.`,
  );
}

export function formatZaloGroupRegisteredReply(botCtx?: BotFormatterContext): string {
  if (botCtx) {
    const introBody = botCtx.renderer.renderForBot(botCtx.bot, 'intro');
    return botCtx.renderer.renderForBot(botCtx.bot, 'group_registered', { introBody });
  }
  return `✅ Đã ghi nhận nhóm vào hệ thống Bảo Dưỡng.\n\n${formatZaloHelpReply()}`;
}

export function formatZaloHelpReply(botCtx?: BotFormatterContext): string {
  if (botCtx) {
    return botCtx.renderer.renderForBot(botCtx.bot, 'help');
  }
  return finalizeZaloReply([buildDefaultHelpContent('Tag @Bot trước lệnh')]);
}

export function formatZaloIntroReply(botCtx?: BotFormatterContext): string {
  if (botCtx) {
    return botCtx.renderer.renderForBot(botCtx.bot, 'intro');
  }
  return finalizeZaloReply([
    '👋 Bot Phòng Bảo Dưỡng xin chào!',
    '• Nhân sự được cấp quyền dk nhắn: dk [Họ và Tên] để định danh.',
    '• Bắt buộc ghi đầy đủ HỌ VÀ TÊN CÓ DẤU (không viết tắt, không bỏ dấu) hoặc Mã NV (vd: Nguyễn Thị Lê, Nguyễn Thị Lệ).',
    '• Sau đó nhắn các lệnh xin nghỉ (xnt, xnp, xnol, xnb, xnl, xnbl, xnbt, xnbh, xnts, xnct), tăng ca (tc) hoặc báo cáo (baocaongay / kehoachngay).',
    '• Gõ "hd" bất kỳ lúc nào để xem hướng dẫn chi tiết từng lệnh & ví dụ soạn tin.',
  ]);
}

export function formatZaloAmendReply(
  employee: Employee,
  result: AmendScheduleResult,
  botCtx?: BotFormatterContext,
): string {
  const { previous, updated } = result;
  const oldDateText =
    previous.startDate === previous.endDate
      ? formatShortDateVn(previous.startDate)
      : `${formatShortDateVn(previous.startDate)}-${formatShortDateVn(previous.endDate)}`;
  const newDateText =
    updated.startDate === updated.endDate
      ? formatShortDateVn(updated.startDate)
      : `${formatShortDateVn(updated.startDate)}-${formatShortDateVn(updated.endDate)}`;
  const durationText = `${unitsToDays(updated.durationUnits)} ngày`;
  const statusIcon = updated.status === 'APPROVED' ? '✅' : '⏳';

  if (botCtx) {
    return botCtx.renderer.renderForBot(botCtx.bot, 'leave_amended', {
      employeeName: employee.fullName,
      employeeCode: employee.employeeCode,
      actionVerb: updated.status === 'APPROVED' ? 'đã cập nhật' : 'đã ghi nhận đính chính',
      leaveTypeLabel: LEAVE_TYPE_LABELS[updated.leaveType],
      oldDateText,
      oldSessionLabel: LEAVE_SESSION_LABELS[previous.session],
      newDateText,
      newSessionLabel: LEAVE_SESSION_LABELS[updated.session],
      durationText,
      statusIcon,
      statusLabel: LEAVE_STATUS_LABELS[updated.status],
    });
  }

  return finalizeZaloReply([
    `${statusIcon} [ĐÍNH CHÍNH] ${employee.employeeCode} - ${employee.fullName}`,
    `• ${LEAVE_TYPE_LABELS[updated.leaveType]}: ${oldDateText} → ${newDateText} (${LEAVE_SESSION_LABELS[updated.session]})`,
    `• Trạng thái: ${LEAVE_STATUS_LABELS[updated.status]}`,
  ]);
}

export function formatZaloRegistrationReply(
  employee: Employee,
  alreadyLinked: boolean,
  botCtx?: BotFormatterContext,
): string {
  if (botCtx) {
    return botCtx.renderer.renderForBot(
      botCtx.bot,
      alreadyLinked ? 'register_already_linked' : 'register_success',
      {
        employeeName: employee.fullName,
        employeeCode: employee.employeeCode,
      },
    );
  }
  if (alreadyLinked) {
    return finalizeZaloReply([
      `✅ Zalo đã liên kết sẵn Tổ trưởng: ${employee.employeeCode} - ${employee.fullName}. Nhắn "hd" để xem cú pháp.`,
    ]);
  }
  return finalizeZaloReply([
    `✅ Định danh thành công: ${employee.employeeCode} - ${employee.fullName}.`,
    '• Có thể nhắn lệnh xin nghỉ, tăng ca (tc), báo cáo (baocaongay / kehoachngay) lên nhóm. Gõ "hd" để xem cú pháp.',
  ]);
}

export function formatZaloAnnualExhaustedReject(
  employee: Employee,
  params: {
    startDate: string;
    endDate: string;
    session: LeaveSession;
    availableUnits: number;
    requestedUnits: number;
    weeklyExhausted: boolean;
  },
  botCtx?: BotFormatterContext,
): string {
  const dateText =
    params.startDate === params.endDate
      ? formatShortDateVn(params.startDate)
      : `${formatShortDateVn(params.startDate)}-${formatShortDateVn(params.endDate)}`;
  const suggestionLine = params.weeklyExhausted
    ? '👉 Hết nghỉ tuần & phép năm — chuyển sang: xnol'
    : '👉 Quỹ phép năm không đủ — chuyển sang: xnol hoặc xnt';

  if (botCtx) {
    return botCtx.renderer.renderForBot(botCtx.bot, 'leave_annual_exhausted', {
      employeeName: employee.fullName,
      employeeCode: employee.employeeCode,
      dateText,
      shortDateText: dateText,
      sessionLabel: LEAVE_SESSION_LABELS[params.session],
      requestedText: `${unitsToDays(params.requestedUnits)} ngày`,
      availableText: `${unitsToDays(params.availableUnits)} ngày`,
      suggestionLine,
    });
  }

  return finalizeZaloReply([
    `❌ ${employee.employeeCode} - ${employee.fullName} | Không đủ phép năm (${dateText})`,
    `• Còn: ${unitsToDays(params.availableUnits)} ngày | Yêu cầu: ${unitsToDays(params.requestedUnits)} ngày`,
    suggestionLine,
  ]);
}

export function formatZaloLookupReply(
  data: EmployeeLeaveLookupData,
  botCtx?: BotFormatterContext,
): string {
  const {
    employee,
    year,
    month,
    weekKey,
    weeklyUsedUnits,
    weeklyMaxUnits,
    annualSummary,
    availableThroughMonthUnits,
    pendingAnnualUnits,
    pendingRequestCount,
    compHoursSummary,
  } = data;

  const weeklyRemaining = Math.max(0, weeklyMaxUnits - weeklyUsedUnits);
  const compAvail = formatCompHoursNumber(compHoursSummary?.availableHours ?? 0);
  const compPending = formatCompHoursNumber(compHoursSummary?.pendingHours ?? 0);

  const bodyLines: string[] = [
    `• Nghỉ tuần (${formatIsoWeekRangeVn(weekKey)}): đã dùng ${unitsToDays(weeklyUsedUnits)}/${unitsToDays(weeklyMaxUnits)} ngày (còn ${unitsToDays(weeklyRemaining)} ngày)`,
  ];

  if (annualSummary) {
    const effectiveAvailable = availableThroughMonthUnits ?? annualSummary.remainingAnnualUnits;
    const projectedAfter = effectiveAvailable - pendingAnnualUnits;
    bodyLines.push(
      `• Phép năm ${year} (T${month}): khả dụng ${unitsToDays(effectiveAvailable)} ngày | chờ duyệt ${unitsToDays(pendingAnnualUnits)} ngày | còn ${unitsToDays(projectedAfter)} ngày`,
    );
  } else {
    bodyLines.push(`• Phép năm ${year}: chưa cấu hình`);
  }

  bodyLines.push(
    `• Quỹ nghỉ bù: ${compAvail}h (đang chờ duyệt: ${compPending}h)`,
    `• Đơn đang chờ duyệt: ${pendingRequestCount} đơn`,
  );

  if (botCtx) {
    return botCtx.renderer.renderForBot(botCtx.bot, 'leave_lookup', {
      employeeName: employee.fullName,
      employeeCode: employee.employeeCode,
      lookupBody: bodyLines.join('\n'),
    });
  }

  return finalizeZaloReply([
    `📊 TRA CỨU: ${employee.employeeCode} - ${employee.fullName}`,
    ...bodyLines,
  ]);
}

export function formatApprovalDecisionMessage(
  employee: Employee | null | undefined,
  r: LeaveRequest,
  botCtx?: BotFormatterContext,
): string {
  const dateText =
    r.startDate === r.endDate
      ? formatIsoDateVn(r.startDate)
      : `${formatIsoDateVn(r.startDate)} - ${formatIsoDateVn(r.endDate)}`;
  const durationText =
    r.leaveType === 'COMPENSATORY' && r.compHours
      ? `${formatCompHoursNumber(r.compHours)}h (NB-${formatCompHoursNumber(r.compHours)})`
      : `${unitsToDays(r.durationUnits)} ngày`;
  const empText = employee ? `${employee.employeeCode} - ${employee.fullName}` : r.employeeId;
  const statusLabel = LEAVE_STATUS_LABELS[r.status];

  if (botCtx) {
    return botCtx.renderer.renderForBot(
      botCtx.bot,
      r.status === 'APPROVED' ? 'approval_approved' : 'approval_rejected',
      {
        employeeText: empText,
        leaveTypeLabel: LEAVE_TYPE_LABELS[r.leaveType],
        dateText,
        sessionLabel: LEAVE_SESSION_LABELS[r.session],
        durationText,
        statusLabel,
        rejectionReasonLine:
          r.status === 'REJECTED' && r.rejectionReason ? `• Lý do: ${r.rejectionReason}` : '',
      },
    );
  }

  const icon = r.status === 'APPROVED' ? '✅' : '❌';
  const lines: string[] = [
    `${icon} [${r.status === 'APPROVED' ? 'ĐÃ DUYỆT' : 'TỪ CHỐI'}] ${empText} | ${LEAVE_TYPE_LABELS[r.leaveType]} ${dateText} (${durationText})`,
  ];
  if (r.status === 'REJECTED' && r.rejectionReason) {
    lines.push(`• Lý do: ${r.rejectionReason}`);
  }
  return finalizeZaloReply(lines);
}

export function formatZaloCancelReply(
  employee: Employee,
  result: CancelRequestResult,
  botCtx?: BotFormatterContext,
): string {
  const { previous, cancelled } = result;
  const dateText =
    cancelled.startDate === cancelled.endDate
      ? formatShortDateVn(cancelled.startDate)
      : `${formatShortDateVn(cancelled.startDate)}-${formatShortDateVn(cancelled.endDate)}`;
  const durationText =
    cancelled.leaveType === 'COMPENSATORY' && cancelled.compHours
      ? `${formatCompHoursNumber(cancelled.compHours)}h`
      : `${unitsToDays(cancelled.durationUnits)} ngày`;

  let extraNote = '';
  if (previous.status === 'APPROVED' && cancelled.leaveType === 'ANNUAL') {
    extraNote = `• Đã hoàn ${unitsToDays(cancelled.durationUnits)} ngày phép năm.`;
  } else if (previous.status === 'APPROVED' && cancelled.leaveType === 'COMPENSATORY' && cancelled.compHours) {
    extraNote = `• Đã hoàn ${formatCompHoursNumber(cancelled.compHours)}h nghỉ bù.`;
  }

  if (botCtx) {
    return botCtx.renderer.renderForBot(botCtx.bot, 'leave_cancelled', {
      employeeName: employee.fullName,
      employeeCode: employee.employeeCode,
      leaveTypeLabel: LEAVE_TYPE_LABELS[cancelled.leaveType],
      dateText,
      sessionLabel: LEAVE_SESSION_LABELS[cancelled.session],
      durationText,
      extraNotes: extraNote,
    });
  }

  const lines = [
    `✅ [ĐÃ HỦY] ${employee.employeeCode} - ${employee.fullName} | ${LEAVE_TYPE_LABELS[cancelled.leaveType]} ${dateText} (${durationText})`,
  ];
  if (extraNote) lines.push(extraNote);
  return finalizeZaloReply(lines);
}

export function formatOvertimeDecisionMessage(
  employee: Employee | null | undefined,
  record: OvertimeRecord,
  balance?: EmployeeCompHoursSummary | null,
): string {
  const empText = employee ? `${employee.employeeCode} - ${employee.fullName}` : record.employeeId;
  const dateVn = formatIsoDateVn(record.workDate);
  const hoursStr = formatCompHoursNumber(record.hours);
  const timeRange =
    record.startTime && record.endTime ? `${record.startTime}-${record.endTime} • ` : '';

  if (record.status === 'APPROVED') {
    const lines = [
      '✅ TĂNG CA ĐÃ ĐƯỢC DUYỆT',
      `• Nhân viên: ${empText}`,
      `• Ngày: ${dateVn} (${timeRange}+${hoursStr}h)`,
      `• Công việc: ${record.workDescription}`,
    ];
    if (balance) {
      lines.push(`• Quỹ giờ nghỉ bù mới: ${formatCompHoursNumber(balance.availableHours)}h`);
    }
    return finalizeZaloReply(lines);
  }

  const lines = [
    '❌ TĂNG CA BỊ TỪ CHỐI',
    `• Nhân viên: ${empText}`,
    `• Ngày: ${dateVn} (${timeRange}${hoursStr}h)`,
    `• Lý do từ chối: ${record.rejectionReason?.trim() || 'Không có lý do cụ thể'}`,
  ];
  return finalizeZaloReply(lines);
}
