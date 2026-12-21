// Types khớp contract `POST /api/v1/ai/chat` (đã chốt, đọc camelCase defensive).

export interface AiChatRequest {
  message: string;
}

export type AiAnswerSource = 'llm' | 'fallback' | 'safety' | 'clarification';

export interface AiChatShiftSuggestion {
  /** yyyy-MM-dd */
  date: string;
  shiftId: string;
  title: string;
  timeRange: string;
  remainingCapacity: number;
}

export interface AiChatServiceSuggestion {
  departmentCode: string;
  departmentName: string;
  serviceId: string;
  serviceName: string;
  /** Tối đa 3 ca gợi ý; có thể rỗng. */
  shifts: AiChatShiftSuggestion[];
}

/**
 * Ca khám gợi ý kèm thẻ bác sĩ trong câu trả lời AI (contract BE chốt).
 * `shiftId` là STRING dùng thẳng cho `CreateAppointmentRequest.SlotOrShiftId` —
 * KHÔNG convert; `date` định dạng yyyy-MM-dd giống `BookingDateOptionDto.DateIso`.
 */
export interface AiChatDoctorShift {
  /** yyyy-MM-dd */
  date: string;
  shiftId: string;
  /** Nhãn khung giờ hiển thị, vd "17:00–21:00". */
  label: string;
  /** Số chỗ còn lại của ca. */
  remaining: number;
}

/**
 * Thẻ bác sĩ gợi ý trong câu trả lời AI — trường TUY CHỌN trên response.
 * `doctorId`/`serviceId` là STRING dùng thẳng trong luồng đặt lịch, KHÔNG convert.
 */
export interface AiChatDoctorCard {
  doctorId: string;
  doctorCode: string;
  fullName: string;
  title: string | null;
  departmentName: string;
  roomName: string | null;
  serviceId: string;
  /** Giá khám (VNĐ); null khi BE chưa có giá. */
  examinationPrice: number | null;
  /** Các ca khám gần nhất còn chỗ; có thể rỗng. */
  nextShifts: AiChatDoctorShift[];
}

export interface AiChatResponse {
  answer: string;
  answerSource: AiAnswerSource | null;
  /** true → banner đỏ khẩn cấp; suggestions luôn rỗng. */
  isUrgent: boolean;
  /** true → lượt sau ghép `<câu trước>\n<câu mới>` vì AI không nhớ hội thoại. */
  needsMoreInfo: boolean;
  suggestions: AiChatServiceSuggestion[];
  /** Thẻ bác sĩ gợi ý — tuỳ chọn: vắng/null/rỗng đều không render gì. */
  doctors?: AiChatDoctorCard[];
}

/**
 * Trạng thái một tin nhắn trong phiên chat — persist vào sessionStorage qua
 * `ai-chat.store` (riêng tin `isPending` không persist vì request đã chết khi reload).
 */
export interface AiChatMessage {
  id: string;
  role: 'patient' | 'assistant';
  /** Text hiển thị trên bong bóng chat (tin nhắn bệnh nhân là câu gốc, không gồm phần ghép). */
  text: string;
  /** true khi assistant đang trả lời (loading placeholder). */
  isPending?: boolean;
  /** true khi đây là bong bóng lỗi thay cho câu trả lời. */
  isError?: boolean;
  /** true khi câu trả lời được gắn cờ khẩn cấp — hiện banner đỏ. */
  isUrgent?: boolean;
  /** true khi AI yêu cầu làm rõ — lượt sau ghép `<câu trước>\n<câu mới>`. Không hiển thị thô. */
  needsMoreInfo?: boolean;
  /** Gợi ý đặt lịch (rỗng khi isUrgent). */
  suggestions?: AiChatServiceSuggestion[];
  /** Thẻ bác sĩ gợi ý đi kèm tin — persist cùng message trong sessionStorage. */
  doctors?: AiChatDoctorCard[];
}
