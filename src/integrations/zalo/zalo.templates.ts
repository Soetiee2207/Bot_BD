import type { ZaloBot, ZaloBotScope } from '../../domain/entities.js';
import type { BotTemplateRepository } from '../../repositories/bot-template.repository.js';
import { ZALO_MAX_MESSAGE_LENGTH } from './zalo.client.js';

export const BOT_TEMPLATE_KEYS = [
  'intro',
  'help',
  'group_registered',
  'register_success',
  'register_already_linked',
  'leave_created_approved',
  'leave_created_pending',
  'leave_created_rejected',
  'leave_annual_exhausted',
  'leave_amended',
  'leave_cancelled',
  'leave_lookup',
  'approval_approved',
  'approval_rejected',
  'error_syntax',
  'error_business',
  'error_unlinked_user',
  'error_department_mismatch',
] as const;

export type BotTemplateKey = (typeof BOT_TEMPLATE_KEYS)[number];

export interface BotTemplateDefinition {
  key: BotTemplateKey;
  label: string;
  group: 'onboarding' | 'leave_intake' | 'leave_manage' | 'approval' | 'errors';
  description: string;
  availableVariables: string[];
  defaultContent: string;
}

export function buildLeaveHelpContent(headerLabel: string): string {
  return [
    `📌 HƯỚNG DẪN CÚ PHÁP NGHỈ PHÉP (${headerLabel})`,
    '💡 Nhập đầy đủ HỌ VÀ TÊN CÓ DẤU (không viết tắt/bỏ dấu) hoặc Mã NV.',
    '📅 BẮT BUỘC nhập đủ Ngày/Tháng/Năm (vd: 1/1/27 hoặc 01/01/2027).',
    '⏰ Buổi: "0,5 sáng/chiều" hoặc "Cả ngày" (bỏ trống = Cả ngày). Nhiều ngày: 30/12/26-02/01/27; 11/12/26,13/12/26 hoặc 11/12/26 0,5 chiều, 12/12/26 0,5 sáng. "Lý do" không cần ":".',
    '',
    '1. Định danh & Xem hướng dẫn:',
    '• dk [Họ và Tên] (hoặc dk [Mã NV] [Họ và Tên]) → vd: dk Nguyễn Thị Chinh',
    '• intro (giới thiệu bot) | hd (xem bảng cú pháp này)',
    '',
    '2. Xin nghỉ (xn = xin nghỉ; gửi nhiều dòng cùng lúc được):',
    '• xnt (Nghỉ tuần, chỉ cả ngày): xnt [Tên] [Ngày/Tháng/Năm] → vd: xnt Nguyễn Thị Chinh 1/1/27',
    '• xnp (Phép năm): xnp [Tên] [Ngày/Từ-Đến] [Buổi] Lý do: ... → vd: xnp Nguyễn Thị Chinh 25/11/26 0,5 sáng Lý do: Việc nhà',
    '• xnol (Không lương): xnol [Tên] [Ngày/Từ-Đến] [Buổi] Lý do: ... → vd: xnol Bùi Thị Hương 1/1/27 Lý do: Việc riêng',
    '• xnb (Nghỉ bù giờ): xnb [Tên] [Giờ] [Ngày/Tháng/Năm], ... [Lý do (tùy chọn)] → vd: xnb Nguyễn Thị Lê 2.5 6/10/26, 2,5 12/10/26, 3h 3/11/26',
    '• xnl (Nghỉ lễ, không cần lý do): xnl [Tên] [Ngày/Tháng/Năm] [Buổi] → vd: xnl Trần Thị Thơm A 1/1/27',
    '• xnbl (Bù lễ, không cần lý do): xnbl [Tên] [Ngày/Tháng/Năm] [Buổi] → vd: xnbl Lưu Văn Công 20/11/26',
    '• xnbt (Bù tuần, không cần lý do): xnbt [Tên] [Ngày/Tháng/Năm] [Buổi] → vd: xnbt Hoàng Văn Thiết 20/11/26',
    '• xnbh (BHXH): xnbh [Tên] [Ngày/Tháng/Năm] [Buổi] Lý do: ... → vd: xnbh Đỗ Thị Thủy 20/11/26 Lý do: Nghỉ ốm BHXH',
    '• xnts (Thai sản): xnts [Tên] [Từ-Đến] [Buổi] Lý do: ... → vd: xnts Nguyễn Thị Lê 20/11/26-25/11/26 Lý do: Thai sản',
    '• xnct (Công tác): xnct [Tên] [Ngày/Tháng/Năm] [Buổi] Lý do: ... → vd: xnct Nguyễn Nhật Minh 20/11/26 Lý do: Công tác HN',
    '(Mã cũ xl, xbl, xbt, xbh, xts, xct vẫn dùng bình thường)',
    '',
    '3. Sửa / Hủy / Tăng ca / Tra cứu:',
    '• dc [Tên] [Loại] [Ngày cũ (Buổi)] - [Ngày mới (Buổi)] → vd: dc Nguyễn Thị Chinh xnp 20/11/26 - 1/1/27 0,5 sáng',
    '• huy [Tên] [Loại] [Ngày/Tháng/Năm] [Buổi] → vd: huy Nguyễn Thị Chinh xnp 1/1/27',
    '• tc [Tên 1, Tên 2] [Ngày/Tháng/Năm] [Từ-Đến] [Công việc] → vd: tc Lưu Văn Công 28/11/26 17:00-21:00 Sửa máy',
    '• tracuu [Tên] (bỏ trống = tự tra cứu quỹ phép, nghỉ tuần, nghỉ bù)',
  ].join('\n');
}

export function buildWorkReportHelpContent(headerLabel: string): string {
  return [
    `📌 HƯỚNG DẪN BÁO CÁO & KẾ HOẠCH (${headerLabel})`,
    '💡 Ghi rõ [Tên Tổ] ở dòng đầu: Tổ Máy / Tổ Cảnh quan / Tổ BVTV / Tổ Tưới. Không cần báo quân số, hệ thống tự tổng hợp.',
    '📅 Nếu ghi ngày ở dòng đầu, BẮT BUỘC đủ Ngày/Tháng/Năm (vd: 28/12/26). Bỏ trống ngày sẽ tự lấy mặc định (báo cáo = hôm nay, kế hoạch = ngày mai).',
    '💡 Tên trùng trong cùng tổ ghi rõ họ đệm hoặc (bunker) / Nga A / Nga B.',
    '',
    '1. Định danh & Xem hướng dẫn:',
    '• dk [Họ và Tên] (hoặc dk [Mã NV] [Họ và Tên]) → vd: dk Nguyễn Thị Chinh',
    '• intro (giới thiệu bot) | hd (xem bảng cú pháp này)',
    '',
    '2. Báo cáo công việc (baocaongay / baocaongaybs / bc):',
    '• Cú pháp: baocaongay [Tên Tổ] [Ngày/Tháng/Năm]: (bổ sung dùng baocaongaybs [Tên Tổ] [Ngày/Tháng/Năm]:)',
    '• Mỗi dòng ghi 1 công việc theo mẫu (không cần ghi tên người):',
    '  [Công việc], [Phần trăm hoàn thành]',
    '  (Không ghi phần trăm → hệ thống tự điền 100%)',
    '  vd:',
    '  baocaongay Tổ Máy 28/12/26:',
    '  Cắt green 18 hố, 100',
    '  Cào mép bunker hố 1-18, 90',
    '  Thổi vệ sinh đường golf',
    '',
    '3. Kế hoạch ngày (kehoachngay / kehoachngaybs):',
    '• Cú pháp: kehoachngay [Tên Tổ] [Ngày/Tháng/Năm]: (bổ sung dùng kehoachngaybs [Tên Tổ] [Ngày/Tháng/Năm]:)',
    '• Mỗi nhóm người ghi đúng 1 dòng, tách các công việc bằng dấu chấm phẩy ";" (dấu phẩy "," dùng thoải mái trong mô tả):',
    '  [Người 1], [Người 2], [Người 3]: [Công việc 1]; [Công việc 2]; [Công việc 3]',
    '  vd: Minh, An: Cắt green 18 hố, 4 green tập; Cắt bc35 sườn hồ; Cào mép bunker',
    '• Quy tắc tự động điền 3 ca (áp dụng cho cả kehoachngay và kehoachngaybs):',
    '  - Nhập 1 công việc (không có ";") → tự điền cả ngày (cả 3 ca đều làm CV 1).',
    '  - Nhập 2 công việc (1 dấu ";") → Ca 1 (sáng) làm CV 1; Ca 2 & Ca 3 (chiều) làm CV 2.',
    '  - Nhập 3 công việc (2 dấu ";") → điền lần lượt vào 3 ca (CV 1, CV 2, CV 3).',
    '• ⚠️ Lưu ý bắt buộc: Phải có dấu hai chấm ":" ngay sau tên người làm, nếu thiếu ":" bot sẽ báo lỗi và không lưu.',
    '• Kế hoạch ngày mai tự động đồng bộ sang cột "KẾ HOẠCH NGÀY KẾ TIẾP" của báo cáo hôm nay.',
  ].join('\n');
}

export function buildDefaultHelpContent(headerLabel: string, scope: ZaloBotScope = 'BOTH'): string {
  if (scope === 'LEAVE') return buildLeaveHelpContent(headerLabel);
  if (scope === 'WORK_REPORT') return buildWorkReportHelpContent(headerLabel);
  return [
    `📌 HƯỚNG DẪN CÚ PHÁP (${headerLabel})`,
    '💡 Ghi đầy đủ HỌ TÊN CÓ DẤU hoặc Mã NV.',
    '📅 BẮT BUỘC đủ Ngày/Tháng/Năm (vd: 1/1/27, 01/01/2027).',
    '⏰ Buổi: "0,5 sáng/chiều" hoặc "Cả ngày" (trống = Cả ngày). Nhiều ngày: 30/12/26-02/01/27; 11/12/26,13/12/26. "Lý do" không cần ":".',
    '',
    '1. Định danh & Xem hướng dẫn:',
    '• dk [Họ và Tên] (vd: dk Nguyễn Thị Chinh) | intro | hd',
    '',
    '2. Xin nghỉ (gửi nhiều dòng cùng lúc được):',
    '• Không cần lý do: xnt (Nghỉ tuần) | xnl (Nghỉ lễ) | xnbl (Bù lễ) | xnbt (Bù tuần) → [Mã] [Tên] [Ngày/Tháng/Năm]',
    '• Cần lý do: [Mã] [Tên] [Ngày] [Buổi] Lý do: [Nội dung]',
    '  - xnp (Phép năm): xnp Nguyễn Thị Chinh 25/11/26 0,5 sáng Lý do: Việc nhà',
    '  - xnol (Không lương) | xnbh (BHXH) | xnts (Thai sản) | xnct (Công tác)',
    '  (mã cũ xl/xbl/xbt/xbh/xts/xct vẫn dùng được)',
    '• xnb [Tên] [Giờ] [Ngày/Tháng/Năm], ... [Lý do] → Nghỉ bù | vd: xnb Nguyễn Thị Lê 2.5 6/10/26, 3h 3/11/26',
    '',
    '3. Sửa / Hủy / Tăng ca / Tra cứu:',
    '• dc [Tên] [Loại] [Ngày cũ] - [Ngày mới] → vd: dc Nguyễn Thị Chinh xnp 20/11/26 - 1/1/27 0,5 sáng',
    '• huy [Tên] [Loại] [Ngày] [Buổi] → vd: huy Nguyễn Thị Chinh xnp 1/1/27',
    '• tc [Tên 1, Tên 2] [Ngày] [Từ-Đến] [CV] → vd: tc Lưu Văn Công 28/11/26 17:00-21:00 Sửa máy',
    '• tracuu [Tên] (bỏ trống = tự tra cứu)',
    '',
    '4. Báo cáo & Kế hoạch (bỏ trống ngày = hôm nay / ngày mai):',
    '• baocaongay / baocaongaybs / bc [Tổ] [Ngày]: [Công việc], [%] (mặc định 100%)',
    '• kehoachngay / kehoachngaybs / kh / khbs [Tổ] [Ngày]: bắt buộc có ":" sau tên',
    '  [Người 1, Người 2]: [CV1]; [CV2]; [CV3]',
  ].join('\n');
}

export function getDefaultTemplateContent(
  key: BotTemplateKey,
  scope: ZaloBotScope = 'BOTH',
): string {
  if (key === 'help') {
    return buildDefaultHelpContent('{{senderTitle}}', scope);
  }
  if (key === 'intro') {
    if (scope === 'LEAVE') {
      return [
        '👋 {{senderTitle}} (Bot Nghỉ phép) xin chào!',
        '• Nhân sự được cấp quyền dk nhắn: dk [Họ và Tên] để định danh.',
        '• Bot này chỉ nhận lệnh xin nghỉ (xnt, xnp, xnol, xnb, xnl, xnbl, xnbt, xnbh, xnts, xnct), sửa/hủy/tra cứu (dc, huy, tracuu) và tăng ca (tc).',
        '• Bắt buộc ghi đầy đủ HỌ VÀ TÊN CÓ DẤU (không viết tắt, không bỏ dấu) hoặc Mã NV.',
        '• Bắt buộc nhập đủ Ngày/Tháng/Năm (vd: 1/1/27 hoặc 01/01/2027).',
        '• Gõ "hd" để xem hướng dẫn chi tiết từng lệnh & ví dụ soạn tin.',
      ].join('\n');
    }
    if (scope === 'WORK_REPORT') {
      return [
        '👋 {{senderTitle}} (Bot Báo cáo công việc) xin chào!',
        '• Nhân sự được cấp quyền dk nhắn: dk [Họ và Tên] để định danh.',
        '• Bot này chỉ nhận báo cáo công việc (baocaongay / baocaongaybs) và kế hoạch ngày (kehoachngay / kehoachngaybs).',
        '• Gõ "hd" để xem hướng dẫn chi tiết cú pháp & ví dụ soạn tin.',
      ].join('\n');
    }
  }
  if (key === 'register_success') {
    if (scope === 'LEAVE') {
      return [
        '✅ Định danh thành công: {{employeeCode}} - {{employeeName}}.',
        '• Có thể nhắn lệnh xin nghỉ (xnt, xnp, xnol, xnb...), sửa/hủy/tra cứu hoặc tăng ca (tc). Gõ "hd" xem cú pháp.',
      ].join('\n');
    }
    if (scope === 'WORK_REPORT') {
      return [
        '✅ Định danh thành công: {{employeeCode}} - {{employeeName}}.',
        '• Có thể nhắn báo cáo (baocaongay / baocaongaybs) và kế hoạch (kehoachngay / kehoachngaybs). Gõ "hd" xem cú pháp.',
      ].join('\n');
    }
  }
  return BOT_TEMPLATE_DEFINITIONS[key].defaultContent;
}

export const BOT_TEMPLATE_DEFINITIONS: Record<BotTemplateKey, BotTemplateDefinition> = {
  intro: {
    key: 'intro',
    label: 'Giới thiệu Bot (intro)',
    group: 'onboarding',
    description: 'Tin nhắn hướng dẫn từng bước khi nhân viên gõ lệnh "intro".',
    availableVariables: ['senderTitle', 'department', 'footer'],
    defaultContent: [
      '👋 {{senderTitle}} xin chào!',
      '• Nhân sự được cấp quyền dk nhắn: dk [Họ và Tên] để định danh.',
      '• Nhắn lệnh xin nghỉ (xnt, xnp, xnol, xnb, xnl, xnbl, xnbt, xnbh, xnts, xnct), sửa/hủy/tra cứu (dc, huy, tracuu), tăng ca (tc) hoặc báo cáo/kế hoạch (baocaongay, baocaongaybs, kehoachngay, kehoachngaybs) bằng Họ và Tên.',
      '• Bắt buộc ghi đầy đủ HỌ VÀ TÊN CÓ DẤU (không viết tắt, không bỏ dấu) hoặc Mã NV.',
      '• Bắt buộc nhập đủ Ngày/Tháng/Năm (vd: 1/1/27 hoặc 01/01/2027).',
      '• Gõ "hd" để xem hướng dẫn chi tiết từng lệnh & ví dụ soạn tin.',
    ].join('\n'),
  },
  help: {
    key: 'help',
    label: 'Bảng cú pháp nhanh (hd)',
    group: 'onboarding',
    description: 'Tin nhắn tóm tắt toàn bộ cú pháp lệnh khi gõ "hd".',
    availableVariables: ['senderTitle', 'department', 'footer'],
    defaultContent: buildDefaultHelpContent('{{senderTitle}}'),
  },
  group_registered: {
    key: 'group_registered',
    label: 'Ghi nhận nhóm Zalo mới',
    group: 'onboarding',
    description: 'Tin nhắn chào mừng khi bot tự động ghi nhận nhóm Zalo mới.',
    availableVariables: ['senderTitle', 'department', 'introBody', 'footer'],
    defaultContent: [
      '✅ Đã ghi nhận nhóm vào hệ thống ({{department}}).',
      '',
      '{{introBody}}',
    ].join('\n'),
  },
  register_success: {
    key: 'register_success',
    label: 'Đăng ký liên kết thành công (dk)',
    group: 'onboarding',
    description: 'Phản hồi khi Tổ trưởng liên kết tài khoản Zalo với mã nhân viên thành công.',
    availableVariables: ['senderTitle', 'department', 'employeeName', 'employeeCode', 'footer'],
    defaultContent: [
      '✅ Định danh thành công: {{employeeCode}} - {{employeeName}}.',
      '• Có thể nhắn lệnh xin nghỉ, tăng ca (tc), báo cáo (baocaongay / kehoachngay). Gõ "hd" xem cú pháp.',
    ].join('\n'),
  },
  register_already_linked: {
    key: 'register_already_linked',
    label: 'Tài khoản Zalo đã liên kết sẵn',
    group: 'onboarding',
    description: 'Phản hồi khi gọi "dk" nhưng tài khoản đã liên kết từ trước.',
    availableVariables: ['senderTitle', 'department', 'employeeName', 'employeeCode', 'footer'],
    defaultContent: [
      '✅ Zalo đã liên kết sẵn Tổ trưởng: {{employeeCode}} - {{employeeName}}. Gõ "hd" xem cú pháp.',
    ].join('\n'),
  },
  leave_created_approved: {
    key: 'leave_created_approved',
    label: 'Đơn nghỉ được duyệt tự động',
    group: 'leave_intake',
    description: 'Phản hồi khi đơn nghỉ được tự động chấp thuận.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeName',
      'employeeCode',
      'leaveTypeLabel',
      'dateText',
      'sessionLabel',
      'durationText',
      'reasonLine',
      'statusLabel',
      'extraNotes',
      'footer',
    ],
    defaultContent: [
      '✅ {{employeeCode}} - {{employeeName}} | {{leaveTypeLabel}} {{dateText}} ({{durationText}})',
      '{{reasonLine}}',
      '• Trạng thái: ✅ {{statusLabel}}',
      '{{extraNotes}}',
    ].join('\n'),
  },
  leave_created_pending: {
    key: 'leave_created_pending',
    label: 'Đơn nghỉ đã ghi nhận, chờ duyệt',
    group: 'leave_intake',
    description: 'Phản hồi khi đơn nghỉ đã lưu và chờ trưởng bộ phận duyệt.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeName',
      'employeeCode',
      'leaveTypeLabel',
      'dateText',
      'sessionLabel',
      'durationText',
      'reasonLine',
      'statusLabel',
      'extraNotes',
      'footer',
    ],
    defaultContent: [
      '⏳ {{employeeCode}} - {{employeeName}} | {{leaveTypeLabel}} {{dateText}} ({{sessionLabel}} • {{durationText}})',
      '{{reasonLine}}',
      '• Trạng thái: {{statusLabel}}',
      '{{extraNotes}}',
    ].join('\n'),
  },
  leave_created_rejected: {
    key: 'leave_created_rejected',
    label: 'Đơn nghỉ bị từ chối tự động',
    group: 'leave_intake',
    description: 'Phản hồi khi nhân viên đã hết hạn mức nghỉ tuần.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeName',
      'employeeCode',
      'leaveTypeLabel',
      'dateText',
      'sessionLabel',
      'durationText',
      'reasonLine',
      'statusLabel',
      'rejectionReason',
      'extraNotes',
      'footer',
    ],
    defaultContent: [
      '❌ {{employeeCode}} - {{employeeName}} | {{leaveTypeLabel}} {{dateText}} ({{statusLabel}})',
      '• Lý do: {{rejectionReason}}',
      '{{extraNotes}}',
    ].join('\n'),
  },
  leave_annual_exhausted: {
    key: 'leave_annual_exhausted',
    label: 'Không đủ quỹ phép năm (xnp)',
    group: 'leave_intake',
    description: 'Phản hồi từ chối ngay khi gửi xnp nhưng hết hoặc không đủ quỹ phép năm.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeName',
      'employeeCode',
      'dateText',
      'shortDateText',
      'sessionLabel',
      'requestedText',
      'availableText',
      'suggestionLine',
      'footer',
    ],
    defaultContent: [
      '❌ {{employeeCode}} - {{employeeName}} | Không đủ phép năm ({{dateText}})',
      '• Còn: {{availableText}} | Yêu cầu: {{requestedText}}',
      '{{suggestionLine}}',
    ].join('\n'),
  },
  leave_amended: {
    key: 'leave_amended',
    label: 'Đính chính ngày nghỉ (dc)',
    group: 'leave_manage',
    description: 'Phản hồi khi đổi ngày/buổi nghỉ thành công.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeName',
      'employeeCode',
      'actionVerb',
      'leaveTypeLabel',
      'oldDateText',
      'oldSessionLabel',
      'newDateText',
      'newSessionLabel',
      'durationText',
      'statusIcon',
      'statusLabel',
      'footer',
    ],
    defaultContent: [
      '{{statusIcon}} [ĐÍNH CHÍNH] {{employeeCode}} - {{employeeName}}',
      '• {{leaveTypeLabel}}: {{oldDateText}} → {{newDateText}} ({{newSessionLabel}})',
      '• Trạng thái: {{statusLabel}}',
    ].join('\n'),
  },
  leave_cancelled: {
    key: 'leave_cancelled',
    label: 'Hủy buổi nghỉ (huy)',
    group: 'leave_manage',
    description: 'Phản hồi khi hủy đơn nghỉ qua Zalo.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeName',
      'employeeCode',
      'leaveTypeLabel',
      'dateText',
      'sessionLabel',
      'durationText',
      'extraNotes',
      'footer',
    ],
    defaultContent: [
      '✅ [ĐÃ HỦY] {{employeeCode}} - {{employeeName}} | {{leaveTypeLabel}} {{dateText}} ({{durationText}})',
      '{{extraNotes}}',
    ].join('\n'),
  },
  leave_lookup: {
    key: 'leave_lookup',
    label: 'Tra cứu quỹ nghỉ (tracuu)',
    group: 'leave_manage',
    description: 'Phản hồi thông tin quỹ nghỉ và giờ nghỉ bù khi gõ "tracuu".',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeName',
      'employeeCode',
      'lookupBody',
      'footer',
    ],
    defaultContent: [
      '📊 TRA CỨU: {{employeeCode}} - {{employeeName}}',
      '{{lookupBody}}',
    ].join('\n'),
  },
  approval_approved: {
    key: 'approval_approved',
    label: 'Thông báo duyệt đơn từ Web',
    group: 'approval',
    description: 'Tin nhắn gửi vào nhóm Zalo và 1-1 cho nhân viên khi Quản lý bấm Chấp thuận đơn.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeText',
      'leaveTypeLabel',
      'dateText',
      'sessionLabel',
      'durationText',
      'statusLabel',
      'footer',
    ],
    defaultContent: [
      '✅ [ĐÃ DUYỆT] {{employeeText}} | {{leaveTypeLabel}} {{dateText}} ({{durationText}})',
    ].join('\n'),
  },
  approval_rejected: {
    key: 'approval_rejected',
    label: 'Thông báo từ chối đơn từ Web',
    group: 'approval',
    description: 'Tin nhắn gửi vào nhóm Zalo và 1-1 cho nhân viên khi Quản lý bấm Từ chối đơn.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeText',
      'leaveTypeLabel',
      'dateText',
      'sessionLabel',
      'durationText',
      'statusLabel',
      'rejectionReasonLine',
      'footer',
    ],
    defaultContent: [
      '❌ [TỪ CHỐI] {{employeeText}} | {{leaveTypeLabel}} {{dateText}} ({{durationText}})',
      '{{rejectionReasonLine}}',
    ].join('\n'),
  },
  error_syntax: {
    key: 'error_syntax',
    label: 'Lỗi sai cú pháp lệnh',
    group: 'errors',
    description: 'Phản hồi khi nhập sai cú pháp lệnh Zalo.',
    availableVariables: ['senderTitle', 'department', 'errorMessage', 'footer'],
    defaultContent: [
      '⚠️ Sai cú pháp:',
      '{{errorMessage}}',
    ].join('\n'),
  },
  error_business: {
    key: 'error_business',
    label: 'Lỗi nghiệp vụ / xử lý',
    group: 'errors',
    description: 'Phản hồi khi đơn bị trùng lịch, quá hạn hoặc lỗi nghiệp vụ khác.',
    availableVariables: ['senderTitle', 'department', 'errorMessage', 'footer'],
    defaultContent: [
      '❌ Không xử lý được:',
      '{{errorMessage}}',
    ].join('\n'),
  },
  error_unlinked_user: {
    key: 'error_unlinked_user',
    label: 'Chưa liên kết tài khoản Zalo',
    group: 'errors',
    description: 'Nhắc Tổ trưởng nhắn "dk [Họ và Tên]" khi chưa liên kết Zalo.',
    availableVariables: ['senderTitle', 'department', 'footer'],
    defaultContent: [
      '❌ Zalo chưa định danh Tổ trưởng.',
      'Nhắn: dk [Họ và Tên] (hoặc "hd" xem cú pháp).',
    ].join('\n'),
  },
  error_department_mismatch: {
    key: 'error_department_mismatch',
    label: 'Gửi nhầm nhóm phòng ban khác',
    group: 'errors',
    description: 'Thông báo khi bật chế độ kiểm tra đúng phòng ban.',
    availableVariables: [
      'senderTitle',
      'department',
      'employeeName',
      'employeeCode',
      'employeeDepartment',
      'footer',
    ],
    defaultContent: [
      '❌ Nhân viên {{employeeCode}} ({{employeeName}}) không thuộc bộ phận {{department}}.',
    ].join('\n'),
  },
};

export function isValidBotTemplateKey(key: string): key is BotTemplateKey {
  return (BOT_TEMPLATE_KEYS as readonly string[]).includes(key);
}

export function renderTemplate(
  template: string,
  vars: Record<string, string | number | null | undefined>,
): string {
  const replaced = template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, varName: string) => {
    const val = vars[varName];
    return val === undefined || val === null ? '' : String(val);
  });

  // Clean up blank lines left behind by empty optional placeholder lines
  const normalized = replaced
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (normalized.length <= ZALO_MAX_MESSAGE_LENGTH) return normalized;
  return `${normalized.slice(0, ZALO_MAX_MESSAGE_LENGTH - 3)}...`;
}

export type BotTemplateContext = Pick<ZaloBot, 'id' | 'senderTitle' | 'footerText' | 'department'> & {
  botScope?: ZaloBotScope;
};

export class BotTemplateRenderer {
  private readonly cache = new Map<string, Map<string, { content: string; updatedAt: string }>>();

  constructor(private readonly templatesRepo: BotTemplateRepository) {}

  async refreshBot(botId: string): Promise<void> {
    const rows = await this.templatesRepo.listByBotId(botId);
    const botMap = new Map<string, { content: string; updatedAt: string }>();
    for (const row of rows) {
      botMap.set(row.templateKey, { content: row.content, updatedAt: row.updatedAt });
    }
    this.cache.set(botId, botMap);
  }

  invalidateBot(botId: string): void {
    this.cache.delete(botId);
  }

  async getEffectiveTemplate(
    bot: BotTemplateContext,
    key: BotTemplateKey,
  ): Promise<{ content: string; isCustomized: boolean; updatedAt: string | null }> {
    const custom = await this.templatesRepo.findByBotAndKey(bot.id, key);
    if (custom) {
      let botMap = this.cache.get(bot.id);
      if (!botMap) {
        botMap = new Map();
        this.cache.set(bot.id, botMap);
      }
      botMap.set(key, { content: custom.content, updatedAt: custom.updatedAt });
      return { content: custom.content, isCustomized: true, updatedAt: custom.updatedAt };
    }
    this.cache.get(bot.id)?.delete(key);
    return {
      content: getDefaultTemplateContent(key, bot.botScope ?? 'BOTH'),
      isCustomized: false,
      updatedAt: null,
    };
  }

  renderForBot(
    bot: BotTemplateContext,
    key: BotTemplateKey,
    vars: Record<string, string | number | null | undefined> = {},
    overrideContent?: string,
  ): string {
    const cached = this.cache.get(bot.id)?.get(key);
    const templateContent =
      overrideContent !== undefined
        ? overrideContent
        : (cached?.content ?? getDefaultTemplateContent(key, bot.botScope ?? 'BOTH'));

    return renderTemplate(templateContent, {
      senderTitle: bot.senderTitle,
      department: bot.department,
      footer: bot.footerText,
      ...vars,
    });
  }

  async preview(
    bot: BotTemplateContext,
    key: BotTemplateKey,
    customContent?: string,
  ): Promise<{ renderedText: string; length: number }> {
    await this.refreshBot(bot.id);
    const introBody = this.renderForBot(bot, 'intro');
    const sampleVars: Record<string, string> = {
      employeeName: 'Nguyễn Văn An',
      employeeCode: 'NV001',
      employeeDepartment: bot.department,
      employeeText: 'Nguyễn Văn An (NV001)',
      leaveTypeLabel: 'Nghỉ phép năm',
      dateText: '25/11/2026',
      shortDateText: '25/11',
      oldDateText: '20/11/2026',
      oldSessionLabel: '0,5 Sáng',
      newDateText: '21/11/2026',
      newSessionLabel: '0,5 Chiều',
      sessionLabel: 'Cả ngày',
      durationText: '1 ngày (2 buổi)',
      requestedText: '1 ngày / 2 buổi',
      availableText: '0 ngày / 0 buổi',
      reasonLine: '• Lý do: Việc gia đình',
      statusIcon: '⏳',
      statusLabel: key === 'leave_created_approved' ? 'Đã duyệt' : key === 'leave_created_rejected' ? 'Bị từ chối' : 'Chờ duyệt',
      actionVerb: 'đã ghi nhận yêu cầu điều chỉnh',
      rejectionReason: 'Đã sử dụng hết hạn mức nghỉ tuần (từ 23/11 đến 29/11/2026).',
      rejectionReasonLine: '• Lý do từ chối: Lịch công tác trùng ngày này.',
      suggestionLine: '⚠️ Quỹ phép năm không đủ! Anh/chị chỉ có thể xin nghỉ không lương.',
      extraNotes: '',
      errorMessage: 'Thiếu lý do nghỉ (bắt buộc đối với loại nghỉ này).',
      introBody,
      lookupBody: [
        '🗓️ Nghỉ tuần (từ 23/11 đến 29/11/2026):',
        '• Đã dùng: 0/2 buổi (0/1 ngày)',
        '• Còn lại tuần này: 2 buổi (1 ngày)',
        '',
        '📅 Nghỉ phép năm (2026):',
        '• Hạn mức năm: 15 ngày (2 ngày/tháng, cộng dồn)',
        '• Đã sử dụng: 3 ngày (6 buổi)',
        '• Khả dụng đến tháng 11/2026: 12 ngày (24 buổi)',
      ].join('\n'),
    };

    const renderedText = this.renderForBot(bot, key, sampleVars, customContent);
    return { renderedText, length: renderedText.length };
  }
}
