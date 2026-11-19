import type { Employee, LeaveRequest } from '../../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  unitsToDays,
} from '../../domain/leave.js';
import type { CreateLeaveResult } from '../../services/leave-request.service.js';
import { ZALO_MAX_MESSAGE_LENGTH } from './zalo.client.js';

function formatIsoDateVn(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function truncateZaloText(text: string): string {
  if (text.length <= ZALO_MAX_MESSAGE_LENGTH) return text;
  return `${text.slice(0, ZALO_MAX_MESSAGE_LENGTH - 3)}...`;
}

export function formatLeaveCreatedReply(employee: Employee, result: CreateLeaveResult): string {
  const r = result.request;
  const dateText =
    r.startDate === r.endDate
      ? formatIsoDateVn(r.startDate)
      : `${formatIsoDateVn(r.startDate)} - ${formatIsoDateVn(r.endDate)}`;
  const durationText =
    r.leaveType === 'WEEKLY'
      ? `${r.durationUnits} buổi`
      : `${unitsToDays(r.durationUnits)} ngày`;
  const statusLabel = LEAVE_STATUS_LABELS[r.status];

  const lines: string[] = [
    `[${LEAVE_STATUS_LABELS.SUBMITTED}] Đơn ${LEAVE_TYPE_LABELS[r.leaveType]} - ${employee.fullName} (${employee.employeeCode})`,
    `• Thời gian: ${dateText} (${LEAVE_SESSION_LABELS[r.session]} - ${durationText})`,
  ];

  if (r.reason) {
    lines.push(`• Lý do: ${r.reason}`);
  }

  lines.push(`• Trạng thái: ${statusLabel}`);

  if (result.outcome === 'WEEKLY_AUTO_REJECTED' && r.rejectionReason) {
    lines.push(`• Ghi chú: ${r.rejectionReason}`);
  } else if (result.outcome === 'PENDING_APPROVAL') {
    lines.push('• Đơn đang chờ Trưởng phòng HCNS xét duyệt.');
  }

  return truncateZaloText(lines.join('\n'));
}

export function formatZaloErrorReply(message: string): string {
  return truncateZaloText(`Không thể xử lý yêu cầu:\n${message}`);
}

export function formatApprovalDecisionMessage(
  employee: Employee | null | undefined,
  r: LeaveRequest,
): string {
  const dateText =
    r.startDate === r.endDate
      ? formatIsoDateVn(r.startDate)
      : `${formatIsoDateVn(r.startDate)} - ${formatIsoDateVn(r.endDate)}`;
  const durationText =
    r.leaveType === 'WEEKLY'
      ? `${r.durationUnits} buổi`
      : `${unitsToDays(r.durationUnits)} ngày`;
  const empText = employee ? `${employee.fullName} (${employee.employeeCode})` : r.employeeId;
  const statusLabel = LEAVE_STATUS_LABELS[r.status];

  const lines: string[] = [
    `[KẾT QUẢ DUYỆT ĐƠN] ${LEAVE_TYPE_LABELS[r.leaveType]} - ${empText}`,
    `• Thời gian: ${dateText} (${LEAVE_SESSION_LABELS[r.session]} - ${durationText})`,
    `• Trạng thái: ${statusLabel}`,
  ];

  if (r.status === 'REJECTED' && r.rejectionReason) {
    lines.push(`• Lý do từ chối: ${r.rejectionReason}`);
  }

  return truncateZaloText(lines.join('\n'));
}
