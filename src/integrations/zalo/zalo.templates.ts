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
    '💡 Nhập bằng Họ và Tên (không dấu/thiếu đệm được; trùng tên ghi rõ họ đệm).',
    '⏰ Buổi: "0,5 sáng" hoặc "0,5 chiều" (bỏ trống = Cả ngày). Nhiều ngày: DD/MM-DD/MM.',
    '',
    '1. Định danh & Xem hướng dẫn:',
    '• dk [Họ và Tên] (hoặc dk [Mã NV] [Họ và Tên]) → vd: dk Nguyễn Thị Chinh',
    '• intro (giới thiệu bot) | hd (xem bảng cú pháp này)',
    '',
    '2. Xin nghỉ (xn = xin nghỉ; gửi nhiều dòng cùng lúc được):',
    '• xnt (Nghỉ tuần, chỉ cả ngày): xnt [Tên] [Ngày] → vd: xnt Nguyễn Thị Chinh 20/11',
    '• xnp (Phép năm): xnp [Tên] [Ngày/Từ-Đến] [Buổi] Lý do: ... → vd: xnp Nguyễn Thị Chinh 25/11 0,5 sáng Lý do: Việc nhà',
    '• xnol (Không lương): xnol [Tên] [Ngày/Từ-Đến] [Buổi] Lý do: ... → vd: xnol Bùi Thị Hương 20/11 Lý do: Việc riêng',
    '• xnb (Nghỉ bù giờ): xnb [Tên 1, Tên 2] [Giờ] [Ngày] [Lý do] → vd: xnb Bùi Thị Luyến, Lỗ Bá Luật 4 30/11',
    '• xnl (Nghỉ lễ): xnl [Tên] [Ngày] [Buổi] Lý do: ... → vd: xnl Trần Thị Thơm A 02/09 Lý do: Nghỉ lễ',
    '• xnbl (Bù lễ): xnbl [Tên] [Ngày] [Buổi] Lý do: ... → vd: xnbl Lưu Văn Công 20/11 Lý do: Bù lễ 2/9',
    '• xnbt (Bù tuần trực): xnbt [Tên] [Ngày] [Buổi] Lý do: ... → vd: xnbt Hoàng Văn Thiết 20/11 Lý do: Bù tuần trực',
    '• xnbh (BHXH): xnbh [Tên] [Ngày] [Buổi] Lý do: ... → vd: xnbh Đỗ Thị Thủy 20/11 Lý do: Nghỉ ốm BHXH',
    '• xnts (Thai sản): xnts [Tên] [Từ-Đến] [Buổi] Lý do: ... → vd: xnts Nguyễn Thị Lê 20/11-25/11 Lý do: Thai sản',
    '• xnct (Công tác): xnct [Tên] [Ngày] [Buổi] Lý do: ... → vd: xnct Nguyễn Nhật Minh 20/11 Lý do: Công tác HN',
    '(Mã cũ xl, xbl, xbt, xbh, xts, xct vẫn dùng bình thường)',
    '',
    '3. Sửa / Hủy / Tăng ca / Tra cứu:',
    '• dc [Tên] [Loại] [Ngày cũ (Buổi)] - [Ngày mới (Buổi)] → vd: dc Nguyễn Thị Chinh xnp 20/11 - 21/11 0,5 sáng',
    '• huy [Tên] [Loại] [Ngày] [Buổi] → vd: huy Nguyễn Thị Chinh xnp 20/11',
    '• tc [Tên 1, Tên 2] [Ngày] [Giờ] [Công việc] → vd: tc Lưu Văn Công 28/11 4 Sửa máy',
    '• tracuu [Tên] (bỏ trống = tự tra cứu quỹ phép, nghỉ tuần, nghỉ bù)',
  ].join('\n');
}

export function buildWorkReportHelpContent(headerLabel: string): string {
  return [
    `📌 HƯỚNG DẪN BÁO CÁO & KẾ HOẠCH (${headerLabel})`,
    '💡 Ghi rõ [Tên Tổ] ở dòng đầu (Tổ Lái Máy / Tổ Cảnh quan / Tổ Phun tưới). Không cần báo quân số, hệ thống tự tổng hợp.',
    '💡 Tên trùng trong cùng tổ ghi rõ họ đệm hoặc (green) / (bunker) / A / B.',
    '',
    '1. Định danh & Xem hướng dẫn:',
    '• dk [Họ và Tên] (hoặc dk [Mã NV] [Họ và Tên]) → vd: dk Nguyễn Thị Chinh',
    '• intro (giới thiệu bot) | hd (xem bảng cú pháp này)',
    '',
    '2. Báo cáo công việc (baocaongay / baocaongaybs / bc):',
    '• Cú pháp: baocaongay [Tên Tổ] [Ngày]: (bổ sung không ghi đè dùng baocaongaybs)',
    '• Việc chung: - Việc chung: [Nội dung] (hoặc - [Nội dung])',
    '• Theo người: - Theo người [Tên 1, Tên 2]: [Công việc] [Từ giờ - đến giờ] Hoàn thành: [Số] Ghi chú: [Nội dung]',
    '  (Hoàn thành không cần ghi %; có thể bỏ chữ "Theo người" hoặc bỏ Hoàn thành/Ghi chú nếu không có)',
    '  vd: - Lưu Văn Công, Hoàng Văn Thiết: Cắt green 1-9 4h30 - 9h30 Hoàn thành: 100 Ghi chú: Đạt',
    '',
    '3. Kế hoạch ngày mai (kehoachngay / kehoachngaybs / kh / khbs):',
    '• Cú pháp: kehoachngay [Tên Tổ] [Ngày]: (tách tin dài hoặc bổ sung dùng kehoachngaybs)',
    '• Việc chung: - Việc chung: [Nội dung] (hoặc - [Nội dung])',
    '• Theo người: - Theo người: [Tên 1, Tên 2]: [Công việc 1] | [Công việc 2] | [Công việc 3]',
    '  (có thể bỏ chữ "Theo người:"; hoặc chia ca bằng dòng "Cắt green xong:", "Buổi chiều:")',
    '• Kế hoạch ngày mai tự động đồng bộ sang cột "KẾ HOẠCH NGÀY KẾ TIẾP" của báo cáo hôm nay.',
  ].join('\n');
}

export function buildDefaultHelpContent(headerLabel: string, scope: ZaloBotScope = 'BOTH'): string {
  if (scope === 'LEAVE') return buildLeaveHelpContent(headerLabel);
  if (scope === 'WORK_REPORT') return buildWorkReportHelpContent(headerLabel);
  return [
    `📌 HƯỚNG DẪN CÚ PHÁP (${headerLabel})`,
    '💡 Nhập bằng Họ và Tên (không dấu/thiếu đệm được; trùng tên ghi rõ họ đệm hoặc (green)/(bunker)/A/B).',
    '⏰ Buổi: "0,5 sáng" hoặc "0,5 chiều" (bỏ trống = Cả ngày). Nhiều ngày: DD/MM-DD/MM.',
    '',
    '1. Định danh & Xem hướng dẫn:',
    '• dk [Họ và Tên] (hoặc dk [Mã NV] [Họ và Tên]) → vd: dk Nguyễn Thị Chinh',
    '• intro (giới thiệu bot) | hd (xem bảng cú pháp này)',
    '',
    '2. Xin nghỉ (xn = xin nghỉ; gửi nhiều dòng cùng lúc được):',
    '• xnt [Tên] [Ngày] → Nghỉ tuần (cả ngày) | vd: xnt Nguyễn Thị Chinh 20/11',
    '• [Mã] [Tên] [Ngày/Từ-Đến] [0,5 sáng/chiều] Lý do: [Nội dung]',
    '  - xnp (Phép năm): xnp Nguyễn Thị Chinh 25/11 0,5 sáng Lý do: Việc nhà',
    '  - xnol (Không lương) | xnl (Nghỉ lễ) | xnbl (Bù lễ) | xnbt (Bù tuần trực)',
    '  - xnbh (BHXH) | xnts (Thai sản) | xnct (Công tác) (mã cũ xl/xbl/xbt/xbh/xts/xct vẫn dùng được)',
    '• xnb [Tên 1, Tên 2] [Giờ] [Ngày] [Lý do] → Nghỉ bù giờ | vd: xnb Bùi Thị Luyến, Lỗ Bá Luật 4 30/11',
    '',
    '3. Sửa / Hủy / Tăng ca / Tra cứu:',
    '• dc [Tên] [Loại] [Ngày cũ (Buổi)] - [Ngày mới (Buổi)] → vd: dc Nguyễn Thị Chinh xnp 20/11 - 21/11 0,5 sáng',
    '• huy [Tên] [Loại] [Ngày] [Buổi] → vd: huy Nguyễn Thị Chinh xnp 20/11',
    '• tc [Tên 1, Tên 2] [Ngày] [Giờ] [Công việc] → vd: tc Lưu Văn Công 28/11 4 Sửa máy',
    '• tracuu [Tên] (bỏ trống = tự tra cứu quỹ phép, nghỉ tuần, nghỉ bù)',
    '',
    '4. Nhóm Làm Việc (baocaongay / baocaongaybs / kehoachngay / kehoachngaybs):',
    '• Báo cáo: baocaongay [Tên Tổ] [Ngày]: (bổ sung: baocaongaybs, tắt: bc; không cần báo quân số)',
    '  - Việc chung: [Nội dung] | - Theo người [Tên 1, Tên 2]: [Việc] [Giờ] Hoàn thành: [Số] Ghi chú: [Nội dung]',
    '• Kế hoạch: kehoachngay [Tên Tổ] [Ngày]: (bổ sung: kehoachngaybs, tắt: kh/khbs)',
    '  - Việc chung: [Nội dung] | - Theo người: [Tên 1, Tên 2]: [CV1] | [CV2] (hoặc "Cắt green xong:", "Buổi chiều:")',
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
        '• Gõ không dấu hoặc thiếu chữ đệm đều được; nếu trùng tên cần ghi đủ họ tên.',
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
      '• Gõ không dấu hoặc thiếu chữ đệm đều được; nếu trùng tên cần ghi đủ họ tên.',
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
  constructor(private readonly templatesRepo: BotTemplateRepository) {}

  getEffectiveTemplate(
    bot: BotTemplateContext,
    key: BotTemplateKey,
  ): { content: string; isCustomized: boolean; updatedAt: string | null } {
    const custom = this.templatesRepo.findByBotAndKey(bot.id, key);
    if (custom) {
      return { content: custom.content, isCustomized: true, updatedAt: custom.updatedAt };
    }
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
    const templateContent =
      overrideContent !== undefined ? overrideContent : this.getEffectiveTemplate(bot, key).content;

    return renderTemplate(templateContent, {
      senderTitle: bot.senderTitle,
      department: bot.department,
      footer: bot.footerText,
      ...vars,
    });
  }

  preview(
    bot: BotTemplateContext,
    key: BotTemplateKey,
    customContent?: string,
  ): { renderedText: string; length: number } {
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
      rejectionReason: 'Đã sử dụng hết hạn mức nghỉ tuần trong tuần 2026-W48.',
      rejectionReasonLine: '• Lý do từ chối: Lịch công tác trùng ngày này.',
      suggestionLine: '⚠️ Quỹ phép năm không đủ! Anh/chị chỉ có thể xin nghỉ không lương.',
      extraNotes: '',
      errorMessage: 'Thiếu lý do nghỉ (bắt buộc đối với loại nghỉ này).',
      introBody,
      lookupBody: [
        '🗓️ Nghỉ tuần (2026-W48):',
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
