import { z } from 'zod';

import type {
  VisitTimelineBadgeTone,
  VisitTimelineDiagnosticDto,
  VisitTimelineDto,
  VisitTimelineStageDto,
  VisitTimelineStageState,
} from '../types/visit-timeline.types';

/**
 * PROVISIONAL: contract timeline chưa chốt. Schema cố ý nhận nhiều biến thể tên field/envelope
 * (camelCase, `stages` | `timeline` | `items`, array trần, bọc `data`) để không vỡ màn hình khi
 * BE gửi contract thật. Khi contract chốt: siết schema, bỏ các alias và cập nhật dấu PROVISIONAL.
 */
const rawDiagnosticSchema = z
  .object({
    orderId: z.union([z.string(), z.number()]).nullish(),
    orderCode: z.string().nullish(),
    serviceId: z.union([z.string(), z.number()]).nullish(),
    serviceCode: z.string().nullish(),
    serviceName: z.string().nullish(),
    name: z.string().nullish(),
    label: z.string().nullish(),
    roomCode: z.string().nullish(),
    roomName: z.string().nullish(),
    roomLocation: z.string().nullish(),
    location: z.string().nullish(),
    orderStatus: z.string().nullish(),
    status: z.string().nullish(),
    progressStatus: z.string().nullish(),
    subState: z.string().nullish(),
    statusLabel: z.string().nullish(),
    progressLabel: z.string().nullish(),
    paymentStatus: z.string().nullish(),
    paymentState: z.string().nullish(),
    paymentStatusLabel: z.string().nullish(),
    paymentLabel: z.string().nullish(),
    hasResult: z.boolean().nullish(),
    resultAvailable: z.boolean().nullish(),
  })
  .passthrough();

const rawStageSchema = z
  .object({
    code: z.string().nullish(),
    stageCode: z.string().nullish(),
    step: z.string().nullish(),
    label: z.string().nullish(),
    name: z.string().nullish(),
    title: z.string().nullish(),
    state: z.string().nullish(),
    status: z.string().nullish(),
    startedAt: z.string().nullish(),
    startTime: z.string().nullish(),
    startedAtUtc: z.string().nullish(),
    completedAt: z.string().nullish(),
    endTime: z.string().nullish(),
    completedAtUtc: z.string().nullish(),
    location: z.string().nullish(),
    roomName: z.string().nullish(),
    roomLocation: z.string().nullish(),
    roomCode: z.string().nullish(),
    note: z.string().nullish(),
    description: z.string().nullish(),
    diagnostics: z.array(rawDiagnosticSchema).nullish(),
    children: z.array(rawDiagnosticSchema).nullish(),
    items: z.array(rawDiagnosticSchema).nullish(),
    orders: z.array(rawDiagnosticSchema).nullish(),
    pendingDiagnostics: z.array(rawDiagnosticSchema).nullish(),
  })
  .passthrough();

const rawTimelineEnvelopeSchema = z
  .object({
    visitCode: z.string().nullish(),
    visitStatus: z.string().nullish(),
    currentStep: z.string().nullish(),
    currentStageCode: z.string().nullish(),
    stages: z.array(rawStageSchema).nullish(),
    timeline: z.array(rawStageSchema).nullish(),
    items: z.array(rawStageSchema).nullish(),
    data: z.unknown().optional(),
  })
  .passthrough();

const rawTimelineResponseSchema = z.union([z.array(rawStageSchema), rawTimelineEnvelopeSchema]);

type RawStage = z.infer<typeof rawStageSchema>;
type RawDiagnostic = z.infer<typeof rawDiagnosticSchema>;

const TERMINAL_VISIT_STATUSES: Record<string, true> = {
  COMPLETED: true,
  DONE: true,
  CANCELLED: true,
  NO_SHOW: true,
};
const STAGE_STATE_SYNONYMS: Record<string, VisitTimelineStageState> = {
  DONE: 'DONE',
  COMPLETED: 'DONE',
  COMPLETE: 'DONE',
  FINISHED: 'DONE',
  CURRENT: 'CURRENT',
  ACTIVE: 'CURRENT',
  IN_PROGRESS: 'CURRENT',
  UPCOMING: 'UPCOMING',
  PENDING: 'UPCOMING',
  NOT_STARTED: 'UPCOMING',
  SKIPPED: 'SKIPPED',
  SKIP: 'SKIPPED',
};

/** PROVISIONAL: mã giai đoạn BE dự kiến; chỉ dùng khi response thiếu label. */
const STAGE_LABEL_BY_CODE: Record<string, string> = {
  BOOKED: 'Đặt lịch',
  CHECKED_IN: 'Check-in & thanh toán phí khám',
  WAITING_EXAM: 'Chờ khám',
  EXAM_1: 'Khám lần 1',
  CLS_PAYMENT: 'Thanh toán cận lâm sàng',
  CLS_EXECUTION: 'Thực hiện cận lâm sàng',
  WAITING_RESULT: 'Chờ kết quả',
  BACK_TO_DOCTOR: 'Quay lại bác sĩ đọc kết quả',
  CONCLUSION_PRESCRIBE: 'Kết luận & kê đơn',
  PHARMACY_PAYMENT: 'Thanh toán thuốc',
  PHARMACY_RECEIVE: 'Nhận thuốc',
  FOLLOW_UP: 'Hẹn tái khám',
  CHECK_IN: 'Tiếp nhận',
  RECEPTION: 'Tiếp nhận',
  WAITING_CONSULTATION: 'Chờ khám',
  IN_CONSULTATION: 'Đang khám',
  CLS: 'Cận lâm sàng',
  CLS_PAYMENT_PENDING: 'Chờ thanh toán cận lâm sàng',
  CLS_IN_PROGRESS: 'Đang làm cận lâm sàng',
  AWAITING_RESULTS: 'Chờ kết quả',
  RETURN_CONSULTATION: 'Quay lại phòng khám',
  PRESCRIPTION_PAYMENT_PENDING: 'Chờ thanh toán đơn thuốc',
  PHARMACY: 'Nhận thuốc tại nhà thuốc',
  COMPLETED: 'Hoàn tất lượt khám',
  CANCELLED: 'Đã hủy',
  NO_SHOW: 'Không đến khám',
};

const RESULT_READY_STATUSES: Record<string, true> = {
  RESULT_READY: true,
  RESULTED: true,
  HAS_RESULT: true,
  VERIFIED: true,
  FINALIZED: true,
  COMPLETED: true,
  DONE: true,
};
const IN_PROGRESS_STATUSES: Record<string, true> = {
  IN_PROGRESS: true,
  SERVING: true,
  PERFORMING: true,
  EXECUTING: true,
};
const RECEIVED_STATUSES: Record<string, true> = {
  RECEIVED: true,
  CHECKED_IN: true,
  ACCEPTED: true,
  READY: true,
  CALLED: true,
  WAITING: true,
  IN_QUEUE: true,
};
const CANCELLED_STATUSES: Record<string, true> = {
  CANCELLED: true,
  CANCELED: true,
  SKIPPED_AFTER_PAID: true,
  SKIPPED: true,
};

function textOf(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function isoOrNull(...values: Array<string | null | undefined>): string | null {
  const raw = textOf(...values);
  if (!raw) return null;
  return Number.isNaN(Date.parse(raw)) ? null : raw;
}

function normalizeStageState(raw: RawStage): VisitTimelineStageState {
  const state = textOf(raw.state, raw.status)?.toUpperCase();
  if (state && STAGE_STATE_SYNONYMS[state]) return STAGE_STATE_SYNONYMS[state];
  if (isoOrNull(raw.completedAt, raw.completedAtUtc, raw.endTime)) return 'DONE';
  if (isoOrNull(raw.startedAt, raw.startedAtUtc, raw.startTime)) return 'CURRENT';
  return 'UPCOMING';
}

function resolveStageLabel(raw: RawStage, code: string, index: number): string {
  const explicit = textOf(raw.label, raw.name, raw.title);
  if (explicit) return explicit;
  const mapped = STAGE_LABEL_BY_CODE[code.toUpperCase()];
  if (mapped) return mapped;
  if (code.toUpperCase().includes('CLS')) return 'Cận lâm sàng';
  return `Giai đoạn ${index + 1}`;
}

function resolveStageLocation(raw: RawStage): string | null {
  const explicit = textOf(raw.location);
  if (explicit) return explicit;
  const parts = [textOf(raw.roomName), textOf(raw.roomLocation), textOf(raw.roomCode)].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? parts.join(' • ') : null;
}

function collectRawDiagnostics(raw: RawStage): RawDiagnostic[] {
  return [
    ...(raw.diagnostics ?? []),
    ...(raw.children ?? []),
    ...(raw.items ?? []),
    ...(raw.orders ?? []),
    ...(raw.pendingDiagnostics ?? []),
  ];
}

function normalizePayment(raw: RawDiagnostic): {
  label: string | null;
  tone: VisitTimelineBadgeTone;
} {
  const subState = textOf(raw.subState)?.toUpperCase() ?? '';
  if (subState === 'UNPAID') {
    return {
      label: textOf(raw.paymentStatusLabel, raw.paymentLabel) ?? 'Chưa thanh toán',
      tone: 'amber',
    };
  }
  if (subState === 'PAID') {
    return {
      label: textOf(raw.paymentStatusLabel, raw.paymentLabel) ?? 'Đã thanh toán',
      tone: 'emerald',
    };
  }
  const status = textOf(raw.paymentStatus, raw.paymentState)?.toUpperCase() ?? '';
  const explicit = textOf(raw.paymentStatusLabel, raw.paymentLabel);
  if (status === 'PAID' || status === 'WAIVED') {
    return { label: explicit ?? 'Đã thanh toán', tone: 'emerald' };
  }
  if (status === 'PENDING' || status === 'UNPAID' || status === 'PAYMENT_PENDING') {
    return { label: explicit ?? 'Chưa thanh toán', tone: 'amber' };
  }
  if (Object.hasOwn(CANCELLED_STATUSES, status)) {
    return { label: explicit ?? 'Đã hủy', tone: 'slate' };
  }
  return { label: explicit, tone: explicit ? 'sky' : 'slate' };
}

function normalizeProgress(raw: RawDiagnostic): {
  label: string;
  tone: VisitTimelineBadgeTone;
} {
  const subState = textOf(raw.subState)?.toUpperCase() ?? '';
  const subStateProgress: Record<string, { label: string; tone: VisitTimelineBadgeTone }> = {
    PAID: { label: 'Chờ tiếp nhận', tone: 'sky' },
    RECEIVED: { label: 'Đã tiếp nhận', tone: 'sky' },
    IN_PROGRESS: { label: 'Đang làm', tone: 'sky' },
    TECH_DONE: { label: 'Xong kỹ thuật', tone: 'emerald' },
    RESULT_READY: { label: 'Có kết quả', tone: 'emerald' },
  };
  if (subState && subStateProgress[subState]) {
    const mapped = subStateProgress[subState];
    return { label: textOf(raw.progressLabel, raw.statusLabel) ?? mapped.label, tone: mapped.tone };
  }
  const status = textOf(raw.orderStatus, raw.status, raw.progressStatus)?.toUpperCase() ?? '';
  const explicitLabel = textOf(raw.progressLabel, raw.statusLabel);
  const hasResult = raw.hasResult === true || raw.resultAvailable === true;

  if (hasResult || Object.hasOwn(RESULT_READY_STATUSES, status)) {
    return { label: 'Có kết quả', tone: 'emerald' };
  }
  if (Object.hasOwn(CANCELLED_STATUSES, status)) {
    return { label: explicitLabel ?? 'Đã hủy', tone: 'slate' };
  }
  if (Object.hasOwn(IN_PROGRESS_STATUSES, status)) {
    return { label: explicitLabel ?? 'Đang làm', tone: 'sky' };
  }
  if (status === 'PERFORMED_AWAITING_RESULT') {
    return { label: explicitLabel ?? 'Xong kỹ thuật', tone: 'emerald' };
  }
  if (Object.hasOwn(RECEIVED_STATUSES, status)) {
    return { label: explicitLabel ?? 'Đã tiếp nhận', tone: 'sky' };
  }
  if (status === 'ORDERED' || status === 'PENDING') {
    return { label: explicitLabel ?? 'Chờ tiếp nhận', tone: 'amber' };
  }
  return { label: explicitLabel ?? 'Chờ xử lý', tone: 'slate' };
}

function normalizeDiagnostic(raw: RawDiagnostic): VisitTimelineDiagnosticDto {
  const payment = normalizePayment(raw);
  const progress = normalizeProgress(raw);
  return {
    orderId: textOf(raw.orderId),
    orderCode: textOf(raw.orderCode),
    serviceCode: textOf(raw.serviceCode),
    serviceName:
      textOf(raw.serviceName, raw.name, raw.label, raw.serviceCode, raw.orderCode) ??
      'Chỉ định cận lâm sàng',
    roomCode: textOf(raw.roomCode),
    roomName: textOf(raw.roomName),
    roomLocation: textOf(raw.roomLocation, raw.location),
    paymentLabel: payment.label,
    paymentTone: payment.tone,
    progressLabel: progress.label,
    progressTone: progress.tone,
  };
}

function normalizeStage(raw: RawStage, index: number): VisitTimelineStageDto {
  const code = textOf(raw.code, raw.stageCode, raw.step) ?? `STAGE_${index + 1}`;
  return {
    code,
    label: resolveStageLabel(raw, code, index),
    state: normalizeStageState(raw),
    startedAt: isoOrNull(raw.startedAt, raw.startedAtUtc, raw.startTime),
    completedAt: isoOrNull(raw.completedAt, raw.completedAtUtc, raw.endTime),
    location: resolveStageLocation(raw),
    note: textOf(raw.note, raw.description),
    diagnostics: collectRawDiagnostics(raw).map(normalizeDiagnostic),
  };
}

/**
 * Chuẩn hóa response timeline về DTO ổn định cho UI.
 *
 * PROVISIONAL: envelope/alias field xử lý tại đây; khi contract chốt thì xóa alias không dùng.
 */
export function normalizeVisitTimeline(input: unknown, fallbackVisitCode = ''): VisitTimelineDto {
  const parsed = rawTimelineResponseSchema.parse(input);

  if (!Array.isArray(parsed) && parsed.data !== undefined) {
    const hasDirectStages = Boolean(parsed.stages || parsed.timeline || parsed.items);
    if (!hasDirectStages) {
      const nested = normalizeVisitTimeline(parsed.data, fallbackVisitCode);
      return {
        ...nested,
        visitCode: nested.visitCode || textOf(parsed.visitCode) || fallbackVisitCode,
        visitStatus: nested.visitStatus ?? textOf(parsed.visitStatus, parsed.currentStep),
      };
    }
  }

  const rawStages = Array.isArray(parsed)
    ? parsed
    : (parsed.stages ?? parsed.timeline ?? parsed.items ?? []);
  const stages = rawStages.map(normalizeStage);
  const visitStatus = Array.isArray(parsed) ? null : textOf(parsed.visitStatus, parsed.currentStep);
  const normalizedVisitStatus = visitStatus?.toUpperCase() ?? null;
  const currentStageCode = Array.isArray(parsed) ? null : textOf(parsed.currentStageCode);
  const isTerminal =
    currentStageCode?.toUpperCase() === 'COMPLETED' ||
    (normalizedVisitStatus !== null &&
      Object.hasOwn(TERMINAL_VISIT_STATUSES, normalizedVisitStatus)) ||
    (stages.length > 0 &&
      stages.every((stage) => stage.state === 'DONE' || stage.state === 'SKIPPED'));

  return {
    visitCode: (Array.isArray(parsed) ? null : textOf(parsed.visitCode)) ?? fallbackVisitCode,
    visitStatus,
    stages,
    isTerminal,
  };
}
