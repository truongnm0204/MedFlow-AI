/**
 * Timeline chi tiết của một lượt khám ngoại trú.
 *
 * PROVISIONAL: contract BE `GET /api/v1/visits/{idOrCode}/timeline` chưa chốt. Tên field,
 * envelope (`stages` / `timeline` / array trần) và mã trạng thái con có thể đổi; mọi phụ thuộc
 * được gom vào `schemas/visit-timeline.schema.ts` để chỉ phải sửa một chỗ khi BE gửi contract thật.
 */

export type VisitTimelineStageState = 'DONE' | 'CURRENT' | 'UPCOMING' | 'SKIPPED';

export type VisitTimelineBadgeTone = 'sky' | 'emerald' | 'amber' | 'rose' | 'slate';

export interface VisitTimelineDiagnosticDto {
  /** PROVISIONAL: BE có thể trả số hoặc chuỗi; normalizer chuẩn hóa về chuỗi. */
  orderId: string | null;
  orderCode: string | null;
  serviceCode: string | null;
  serviceName: string;
  roomCode: string | null;
  roomName: string | null;
  roomLocation: string | null;
  /** Nhãn bước thanh toán; null khi BE không trả trạng thái thanh toán. */
  paymentLabel: string | null;
  paymentTone: VisitTimelineBadgeTone;
  /** Nhãn bước kỹ thuật: tiếp nhận / đang làm / xong kỹ thuật / có kết quả... */
  progressLabel: string;
  progressTone: VisitTimelineBadgeTone;
}

export interface VisitTimelineStageDto {
  code: string;
  label: string;
  state: VisitTimelineStageState;
  /** ISO 8601 hoặc null khi chưa bắt đầu. */
  startedAt: string | null;
  /** ISO 8601 hoặc null khi chưa hoàn tất. */
  completedAt: string | null;
  location: string | null;
  note: string | null;
  /** Chỉ giai đoạn CLS mới có mảng con; các giai đoạn khác rỗng. */
  diagnostics: VisitTimelineDiagnosticDto[];
}

export interface VisitTimelineDto {
  /** PROVISIONAL: có thể thiếu trong response; normalizer fallback về id/code trên URL. */
  visitCode: string;
  visitStatus: string | null;
  stages: VisitTimelineStageDto[];
  /** true khi mọi giai đoạn đã DONE/SKIPPED hoặc visit ở trạng thái kết thúc. */
  isTerminal: boolean;
}
