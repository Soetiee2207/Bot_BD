/**
 * Chính sách tạm hoãn quỹ giờ nghỉ bù (xnb).
 *
 * Trước ngày `COMP_HOURS_ENFORCEMENT_START_DATE`, các đơn nghỉ bù (COMPENSATORY)
 * được xử lý bình thường (tạo đơn / duyệt / sửa / hủy) nhưng KHÔNG kiểm tra và
 * KHÔNG trừ / giữ chỗ quỹ giờ nghỉ bù. Mốc so sánh là ngày bắt đầu nghỉ của đơn.
 *
 * Từ ngày này trở đi, quỹ giờ nghỉ bù được áp dụng trở lại như cũ.
 *
 * `OvertimeRepository.getBalance` cũng dùng mốc này để không tính giờ
 * "đang chờ duyệt" (giữ chỗ) cho các đơn trước mốc.
 */
export const COMP_HOURS_ENFORCEMENT_START_DATE = '2027-01-01';

/** `true` nếu đơn nghỉ bù bắt đầu từ `leaveStartDate` (YYYY-MM-DD) phải dùng quỹ giờ nghỉ bù. */
export function isCompHoursEnforced(leaveStartDate: string): boolean {
  return leaveStartDate >= COMP_HOURS_ENFORCEMENT_START_DATE;
}
