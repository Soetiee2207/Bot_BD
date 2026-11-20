import type { LeaveSession } from '../../domain/leave.js';
import type { Employee, LeaveBalanceSummary, LeaveRequest } from '../../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  WEEKLY_MAX_UNITS_PER_WEEK,
  unitsToDays,
} from '../../domain/leave.js';
import type { AmendScheduleResult, CancelRequestResult, CreateLeaveResult } from '../../services/leave-request.service.js';
import { ZALO_MAX_MESSAGE_LENGTH } from './zalo.client.js';

function formatIsoDateVn(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function truncateZaloText(text: string): string {
  if (text.length <= ZALO_MAX_MESSAGE_LENGTH) return text;
  return `${text.slice(0, ZALO_MAX_MESSAGE_LENGTH - 3)}...`;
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
}

export function formatLeaveCreatedReply(
  employee: Employee,
  result: CreateLeaveResult,
  context?: LeaveReplyContext,
): string {
  const r = result.request;
  const dateText =
    r.startDate === r.endDate
      ? formatIsoDateVn(r.startDate)
      : `${formatIsoDateVn(r.startDate)} - ${formatIsoDateVn(r.endDate)}`;
  const durationText = `${unitsToDays(r.durationUnits)} ngày (${r.durationUnits} buổi)`;
  const statusLabel = LEAVE_STATUS_LABELS[r.status];

  const headerIcon = r.status === 'REJECTED' ? '➖' : '✅';
  const statusIcon = r.status === 'APPROVED' ? '✅' : r.status === 'REJECTED' ? '➖' : '⏳';

  const lines: string[] = [
    `${headerIcon} [${LEAVE_STATUS_LABELS.SUBMITTED}] Đơn ${LEAVE_TYPE_LABELS[r.leaveType]} - ${employee.fullName} (${employee.employeeCode})`,
    `• Thời gian: ${dateText} (${LEAVE_SESSION_LABELS[r.session]} - ${durationText})`,
  ];

  if (r.reason) {
    lines.push(`• Lý do: ${r.reason}`);
  }

  lines.push(`• Trạng thái: ${statusIcon} ${statusLabel}`);

  if (result.outcome === 'WEEKLY_AUTO_REJECTED' && r.rejectionReason) {
    lines.push(`• Ghi chú: ${r.rejectionReason}`);
    if (context?.annualRemainingUnits !== undefined && context.annualRemainingUnits !== null) {
      if (context.annualRemainingUnits <= 0) {
        lines.push(
          `⚠️ Cảnh báo thành viên ${employee.fullName} (${employee.employeeCode}): Bạn đã hết cả nghỉ tuần lẫn phép năm! Hiện chỉ có thể xin nghỉ không lương.`,
          `👉 Vui lòng soạn lại đơn bằng cú pháp: xnol ${employee.employeeCode} ${r.startDate.slice(8, 10)}/${r.startDate.slice(5, 7)} Lý do: [Nội dung]`,
        );
      } else {
        lines.push(
          `💡 Thành viên ${employee.fullName} (${employee.employeeCode}) đã hết nghỉ tuần tuần này (còn ${unitsToDays(context.annualRemainingUnits)} ngày phép khả dụng). Có thể soạn lại bằng xnp hoặc xnol.`,
        );
      }
    }
  } else if (result.outcome === 'PENDING_APPROVAL') {
    lines.push('• Đơn đang chờ Trưởng phòng HCNS xét duyệt.');
  }

  // Balance & near-exhaustion warnings
  if (r.leaveType === 'WEEKLY' && r.status === 'APPROVED' && context?.weeklyUsedUnits !== undefined) {
    const maxUnits = context.weeklyMaxUnits ?? WEEKLY_MAX_UNITS_PER_WEEK;
    const remainingUnits = Math.max(0, maxUnits - context.weeklyUsedUnits);
    if (remainingUnits === 0) {
      lines.push(`⚠️ Lưu ý: Bạn đã dùng hết hạn mức nghỉ tuần này (${context.weeklyUsedUnits}/${maxUnits} buổi).`);
    } else if (remainingUnits === 1) {
      lines.push(`⚠️ Lưu ý: Tuần này bạn chỉ còn ${remainingUnits} buổi nghỉ tuần.`);
    }
  } else if (r.leaveType === 'ANNUAL' && r.status === 'PENDING' && context?.annualRemainingUnits !== undefined) {
    if (context.annualRemainingUnits === null) {
      lines.push('⚠️ Cảnh báo: Nhân viên chưa được cấu hình quỹ phép năm.');
    } else {
      const totalPending = context.annualPendingUnits ?? r.durationUnits;
      const projectedAfter = context.annualRemainingUnits - totalPending;
      if (projectedAfter < 0) {
        lines.push(
          `⚠️ Cảnh báo thiếu quỹ phép: Còn ${unitsToDays(context.annualRemainingUnits)} ngày (${context.annualRemainingUnits} buổi), tổng số buổi sắp nghỉ là ${totalPending} buổi!`,
        );
      } else if (projectedAfter === 0) {
        lines.push('⚠️ Cảnh báo suýt soát: Sau khi duyệt các đơn hiện có, quỹ phép năm của bạn sẽ về 0 buổi.');
      } else if (projectedAfter <= 4) {
        lines.push(
          `⚠️ Cảnh báo suýt soát: Quỹ phép năm chỉ còn ${unitsToDays(projectedAfter)} ngày (${projectedAfter} buổi) nếu các đơn chờ đều được duyệt.`,
        );
      }
    }
  }

  return truncateZaloText(lines.join('\n'));
}

export function formatZaloErrorReply(message: string, isSyntaxError = false): string {
  const title = isSyntaxError ? '⚠️ Sai cú pháp:' : '⚠️ Không thể xử lý yêu cầu:';
  return truncateZaloText(`${title}\n${message}`);
}

export function formatZaloHelpReply(): string {
  const lines = [
    '📋 HƯỚNG DẪN CÚ PHÁP BOT XIN NGHỈ:',
    '',
    '1. Đăng ký liên kết Zalo (lần đầu):',
    'dk [Mã NV] [Họ và Tên]',
    'Ví dụ: dk 3012 Nguyễn Nhật Minh',
    '',
    '2. Tra cứu số buổi nghỉ còn lại:',
    'tracuu [Mã NV]',
    'Ví dụ: tracuu 3012 (hoặc gõ tracuu nếu đã liên kết)',
    '',
    '3. Xin nghỉ tuần (chỉ nghỉ cả ngày, tối đa 1 ngày/tuần):',
    'xnt [Mã NV] [Ngày/Tháng]',
    'Ví dụ: xnt 3012 20/11',
    '',
    '4. Xin nghỉ phép năm (không nhập buổi = Cả ngày; nửa buổi = 0,5 Sáng/Chiều):',
    'xnp [Mã NV] [Ngày hoặc Từ-Đến] [0,5 Sáng/Chiều hoặc Cả ngày] Lý do: [Nội dung]',
    'Ví dụ: xnp 3012 25/11 0,5 sáng Lý do: Việc gia đình',
    '',
    '5. Xin nghỉ không lương (không nhập buổi = Cả ngày):',
    'xnol [Mã NV] [Ngày/Tháng] [0,5 Sáng/Chiều] Lý do: [Nội dung]',
    'Ví dụ: xnol 3012 20/11 Lý do: Việc cá nhân',
    '',
    '6. Xin nghỉ bù (không nhập buổi = Cả ngày):',
    'xnb [Mã NV] [Ngày/Tháng] [0,5 Sáng/Chiều] Lý do: [Nội dung]',
    'Ví dụ: xnb 3012 21/11 Lý do: Làm thêm cuối tuần',
    '',
    '7. Đính chính ngày nghỉ:',
    'dc [Mã NV] [xnt/xnp/xnol/xnb] [Ngày cũ (Buổi)] - [Ngày mới (Buổi)]',
    'Ví dụ: dc 3012 xnp 20/11 0,5 sáng - 21/11 0,5 chiều',
    '',
    '8. Hủy buổi nghỉ (được chấp thuận ngay):',
    'huy [Mã NV] [xnt/xnp/xnol/xnb] [Ngày/Tháng]',
    'Ví dụ: huy 3012 xnp 20/11',
    '',
    '9. Xem hướng dẫn: hd (hoặc intro cho người mới)',
  ];
  return truncateZaloText(lines.join('\n'));
}

export function formatZaloIntroReply(): string {
  const lines = [
    '👋 CHÀO MỪNG BẠN ĐẾN VỚI BOT QUẢN LÝ LỊCH NGHỈ HRMB!',
    'Dưới đây là hướng dẫn từng bước cho người mới bắt đầu:',
    '',
    '📌 BƯỚC 1: Đăng ký liên kết Zalo (chỉ làm 1 lần đầu)',
    '• Nhắn: dk [Mã NV] [Họ và Tên]',
    '• Ví dụ: dk 3012 Nguyễn Nhật Minh',
    '• Lưu ý: Nhập đúng Mã NV và Họ tên theo hồ sơ nhân sự HCNS.',
    '',
    '📌 BƯỚC 2: Tra cứu quỹ nghỉ hiện có',
    '• Nhắn: tracuu (hoặc tracuu [Mã NV])',
    '• Dùng để kiểm tra số buổi nghỉ tuần và số ngày phép năm còn lại.',
    '',
    '📌 BƯỚC 3: Gửi đơn xin nghỉ',
    '• Nghỉ tuần (cả ngày, tối đa 1 ngày/tuần, tự động duyệt):',
    '  xnt [Mã NV] [dd/mm]  (VD: xnt 3012 20/11)',
    '• Nghỉ phép năm (chờ HCNS duyệt):',
    '  xnp [Mã NV] [dd/mm] [0,5 sáng/chiều hoặc bỏ trống = cả ngày] Lý do: [Nội dung]',
    '  VD: xnp 3012 25/11 0,5 sáng Lý do: Việc gia đình',
    '• Nghỉ không lương / Nghỉ bù:',
    '  xnol [Mã NV] [dd/mm] Lý do: ...  |  xnb [Mã NV] [dd/mm] Lý do: ...',
    '',
    '📌 BƯỚC 4: Đổi lịch hoặc Hủy đơn khi có thay đổi',
    '• Đính chính: dc [Mã NV] [xnt/xnp/xnol/xnb] [Ngày cũ] - [Ngày mới]',
    '• Hủy buổi nghỉ (chấp thuận ngay): huy [Mã NV] [xnt/xnp/xnol/xnb] [dd/mm]',
    '',
    '💡 Mẹo: Nhắn hd bất cứ lúc nào để xem nhanh bảng cú pháp.',
  ];
  return truncateZaloText(lines.join('\n'));
}

export function formatZaloAmendReply(employee: Employee, result: AmendScheduleResult): string {
  const { previous, updated } = result;
  const oldDateText =
    previous.startDate === previous.endDate
      ? formatIsoDateVn(previous.startDate)
      : `${formatIsoDateVn(previous.startDate)} - ${formatIsoDateVn(previous.endDate)}`;
  const newDateText =
    updated.startDate === updated.endDate
      ? formatIsoDateVn(updated.startDate)
      : `${formatIsoDateVn(updated.startDate)} - ${formatIsoDateVn(updated.endDate)}`;
  const durationText = `${unitsToDays(updated.durationUnits)} ngày (${updated.durationUnits} buổi)`;
  const statusIcon = updated.status === 'APPROVED' ? '✅' : '⏳';

  const lines = [
    `✅ [ĐÍNH CHÍNH NGÀY NGHỈ] ${LEAVE_TYPE_LABELS[updated.leaveType]} - ${employee.fullName} (${employee.employeeCode})`,
    `• Thời gian cũ: ${oldDateText} (${LEAVE_SESSION_LABELS[previous.session]})`,
    `• Thời gian mới: ${newDateText} (${LEAVE_SESSION_LABELS[updated.session]} - ${durationText})`,
    `• Trạng thái: ${statusIcon} ${LEAVE_STATUS_LABELS[updated.status]}`,
  ];
  return truncateZaloText(lines.join('\n'));
}

export function formatZaloRegistrationReply(employee: Employee, alreadyLinked: boolean): string {
  if (alreadyLinked) {
    return truncateZaloText(
      `✅ Tài khoản Zalo của bạn đã được liên kết sẵn với nhân viên ${employee.fullName} (${employee.employeeCode}). Bạn có thể gửi đơn xin nghỉ ngay (nhắn hd để xem cú pháp).`,
    );
  }
  const lines = [
    '✅ Đăng ký liên kết Zalo thành công!',
    `• Nhân viên: ${employee.fullName} (${employee.employeeCode})`,
    '• Bây giờ bạn có thể gửi đơn xin nghỉ bằng xnt, xnp, xnol, xnb hoặc tracuu (nhắn hd để xem hướng dẫn).',
  ];
  return truncateZaloText(lines.join('\n'));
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
): string {
  const dateText =
    params.startDate === params.endDate
      ? formatIsoDateVn(params.startDate)
      : `${formatIsoDateVn(params.startDate)} - ${formatIsoDateVn(params.endDate)}`;
  const shortDateText =
    params.startDate === params.endDate
      ? `${params.startDate.slice(8, 10)}/${params.startDate.slice(5, 7)}`
      : `${params.startDate.slice(8, 10)}/${params.startDate.slice(5, 7)}-${params.endDate.slice(8, 10)}/${params.endDate.slice(5, 7)}`;

  const lines: string[] = [
    `➖ [Bị từ chối] Đơn Nghỉ phép năm - ${employee.fullName} (${employee.employeeCode})`,
    `• Thời gian yêu cầu: ${dateText} (${LEAVE_SESSION_LABELS[params.session]} - ${unitsToDays(params.requestedUnits)} ngày / ${params.requestedUnits} buổi)`,
    '• Trạng thái: ➖ Bị từ chối',
    `• Lý do: Thành viên ${employee.fullName} (${employee.employeeCode}) đã hết hoặc không đủ quỹ phép năm khả dụng (còn ${unitsToDays(params.availableUnits)} ngày / ${params.availableUnits} buổi).`,
    params.weeklyExhausted
      ? '⚠️ Cảnh báo: Bạn đã hết cả nghỉ tuần và quỹ phép năm, hiện chỉ có thể xin nghỉ không lương!'
      : '⚠️ Quỹ phép năm không đủ! Bạn chỉ có thể xin nghỉ không lương (hoặc nghỉ tuần nếu còn hạn mức).',
    `👉 Vui lòng soạn lại đơn bằng cú pháp: xnol ${employee.employeeCode} ${shortDateText} Lý do: [Nội dung]`,
  ];

  return truncateZaloText(lines.join('\n'));
}

export function formatZaloLookupReply(data: EmployeeLeaveLookupData): string {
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
  } = data;

  const weeklyRemaining = Math.max(0, weeklyMaxUnits - weeklyUsedUnits);
  const deptText = employee.department ? ` - ${employee.department}` : '';
  const lines: string[] = [
    `📊 TRA CỨU QUỸ NGHỈ - ${employee.fullName} (${employee.employeeCode}${deptText})`,
    '',
    `🗓️ Nghỉ tuần (${weekKey}):`,
    `• Đã dùng: ${weeklyUsedUnits}/${weeklyMaxUnits} buổi (${unitsToDays(weeklyUsedUnits)}/${unitsToDays(weeklyMaxUnits)} ngày)`,
    `• Còn lại tuần này: ${weeklyRemaining} buổi (${unitsToDays(weeklyRemaining)} ngày)`,
    '',
    `📅 Nghỉ phép năm (${year}):`,
  ];

  if (annualSummary) {
    const effectiveAvailable = availableThroughMonthUnits ?? annualSummary.remainingAnnualUnits;
    const projectedAfter = effectiveAvailable - pendingAnnualUnits;
    lines.push(
      `• Hạn mức năm: ${unitsToDays(annualSummary.annualLimitUnits)} ngày (${unitsToDays(annualSummary.monthlyLimitUnits)} ngày/tháng, cộng dồn)`,
      `• Đã sử dụng: ${unitsToDays(annualSummary.usedAnnualUnits)} ngày (${annualSummary.usedAnnualUnits} buổi)`,
      `• Tổng dư cả năm: ${unitsToDays(annualSummary.remainingAnnualUnits)} ngày (${annualSummary.remainingAnnualUnits} buổi)`,
      `• Khả dụng đến tháng ${month}/${year}: ${unitsToDays(effectiveAvailable)} ngày (${effectiveAvailable} buổi)`,
      `• Đang chờ duyệt: ${unitsToDays(pendingAnnualUnits)} ngày (${pendingAnnualUnits} buổi)`,
      `• Dự kiến còn sau duyệt: ${unitsToDays(projectedAfter)} ngày (${projectedAfter} buổi)`,
    );
  } else {
    lines.push(`• Chưa cấu hình quỹ phép năm ${year}.`);
  }

  lines.push(
    '',
    `📌 Thống kê khác năm ${year}:`,
    `• Nghỉ không lương đã duyệt: ${unitsToDays(annualSummary?.usedUnpaidUnits ?? 0)} ngày (${annualSummary?.usedUnpaidUnits ?? 0} buổi)`,
    `• Nghỉ bù đã duyệt: ${unitsToDays(annualSummary?.usedCompensatoryUnits ?? 0)} ngày (${annualSummary?.usedCompensatoryUnits ?? 0} buổi)`,
    `• Đơn đang chờ HCNS duyệt: ${pendingRequestCount} đơn`,
  );

  // Near-exhaustion warnings
  if (weeklyRemaining === 0) {
    lines.push(`⚠️ Cảnh báo: Tuần ${weekKey} đã hết hạn mức nghỉ tuần.`);
  } else if (weeklyRemaining === 1) {
    lines.push(`⚠️ Lưu ý: Tuần ${weekKey} chỉ còn 1 buổi nghỉ tuần.`);
  }

  if (annualSummary) {
    const projectedAfter = annualSummary.remainingAnnualUnits - pendingAnnualUnits;
    if (projectedAfter < 0) {
      lines.push(
        `⚠️ Cảnh báo thiếu quỹ phép: Tổng số buổi sắp nghỉ (${pendingAnnualUnits} buổi) vượt quá phép còn lại (${annualSummary.remainingAnnualUnits} buổi)!`,
      );
    } else if (projectedAfter <= 4) {
      lines.push(
        `⚠️ Cảnh báo suýt soát: Quỹ phép năm ${year} chỉ còn ${unitsToDays(projectedAfter)} ngày (${projectedAfter} buổi) nếu duyệt hết các đơn đang chờ.`,
      );
    }
  }

  return truncateZaloText(lines.join('\n'));
}

export function formatApprovalDecisionMessage(
  employee: Employee | null | undefined,
  r: LeaveRequest,
): string {
  const dateText =
    r.startDate === r.endDate
      ? formatIsoDateVn(r.startDate)
      : `${formatIsoDateVn(r.startDate)} - ${formatIsoDateVn(r.endDate)}`;
  const durationText = `${unitsToDays(r.durationUnits)} ngày (${r.durationUnits} buổi)`;
  const empText = employee ? `${employee.fullName} (${employee.employeeCode})` : r.employeeId;
  const statusLabel = LEAVE_STATUS_LABELS[r.status];
  const icon = r.status === 'APPROVED' ? '✅' : '➖';

  const lines: string[] = [
    `${icon} [KẾT QUẢ DUYỆT ĐƠN] ${LEAVE_TYPE_LABELS[r.leaveType]} - ${empText}`,
    `• Thời gian: ${dateText} (${LEAVE_SESSION_LABELS[r.session]} - ${durationText})`,
    `• Trạng thái: ${icon} ${statusLabel}`,
  ];

  if (r.status === 'REJECTED' && r.rejectionReason) {
    lines.push(`• Lý do từ chối: ${r.rejectionReason}`);
  }

  return truncateZaloText(lines.join('\n'));
}

export function formatZaloCancelReply(employee: Employee, result: CancelRequestResult): string {
  const { previous, cancelled } = result;
  const dateText =
    cancelled.startDate === cancelled.endDate
      ? formatIsoDateVn(cancelled.startDate)
      : `${formatIsoDateVn(cancelled.startDate)} - ${formatIsoDateVn(cancelled.endDate)}`;
  const durationText = `${unitsToDays(cancelled.durationUnits)} ngày (${cancelled.durationUnits} buổi)`;

  const lines = [
    `✅ [ĐÃ HỦY BUỔI NGHỈ] ${LEAVE_TYPE_LABELS[cancelled.leaveType]} - ${employee.fullName} (${employee.employeeCode})`,
    `• Thời gian đã hủy: ${dateText} (${LEAVE_SESSION_LABELS[cancelled.session]} - ${durationText})`,
    '• Trạng thái: ✅ Hủy đơn được chấp thuận ngay',
  ];
  if (previous.status === 'APPROVED' && cancelled.leaveType === 'ANNUAL') {
    lines.push(`• Quỹ phép năm: Đã hoàn lại ${unitsToDays(cancelled.durationUnits)} ngày (${unitsToDays(cancelled.durationUnits) === 1 ? '2 buổi' : `${cancelled.durationUnits} buổi`}).`);
  }
  return truncateZaloText(lines.join('\n'));
}
