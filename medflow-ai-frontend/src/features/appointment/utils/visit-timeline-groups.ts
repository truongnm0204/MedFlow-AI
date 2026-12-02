import type { VisitTimelineStageDto, VisitTimelineStageState } from '../types/visit-timeline.types';

/**
 * Gom 12 bước lộ trình thành 4 cụm vận hành để thanh tiến trình ngang chỉ còn
 * icon + nhãn ngắn. Mã bước lấy đúng từ `VisitTimelinePhases` của BE.
 */
export type TimelineClusterId = 'INTAKE' | 'CONSULT' | 'DIAGNOSTIC' | 'MEDICATION' | 'OTHER';

export interface TimelineClusterDefinition {
  id: TimelineClusterId;
  label: string;
  /** Mô tả ngắn dùng trong panel chi tiết cụm. */
  description: string;
}

export const TIMELINE_CLUSTER_ORDER: readonly TimelineClusterId[] = [
  'INTAKE',
  'CONSULT',
  'DIAGNOSTIC',
  'MEDICATION',
  'OTHER',
];

export const TIMELINE_CLUSTER_BY_ID: Record<TimelineClusterId, TimelineClusterDefinition> = {
  INTAKE: {
    id: 'INTAKE',
    label: 'Tiếp nhận',
    description: 'Đặt lịch, check-in, thanh toán phí khám và chờ khám.',
  },
  CONSULT: {
    id: 'CONSULT',
    label: 'Khám',
    description: 'Khám lần 1, quay lại đọc kết quả và kết luận của bác sĩ.',
  },
  DIAGNOSTIC: {
    id: 'DIAGNOSTIC',
    label: 'Cận lâm sàng',
    description: 'Thanh toán, thực hiện và chờ kết quả cận lâm sàng.',
  },
  MEDICATION: {
    id: 'MEDICATION',
    label: 'Thuốc & hoàn tất',
    description: 'Thanh toán thuốc, nhận thuốc, hoàn tất và hẹn tái khám.',
  },
  OTHER: {
    id: 'OTHER',
    label: 'Khác',
    description: 'Các bước chưa được xếp vào cụm chuẩn.',
  },
};

/** Mã bước BE -> cụm. Mã lạ rơi vào OTHER, không bao giờ bị bỏ khỏi timeline. */
const CLUSTER_BY_STAGE_CODE: Record<string, TimelineClusterId> = {
  BOOKED: 'INTAKE',
  CHECKED_IN: 'INTAKE',
  EXAM_PAYMENT_PENDING: 'INTAKE',
  WAITING_EXAM: 'INTAKE',
  EXAM_1: 'CONSULT',
  BACK_TO_DOCTOR: 'CONSULT',
  CONCLUSION_PRESCRIBE: 'CONSULT',
  CLS_PAYMENT: 'DIAGNOSTIC',
  CLS_EXECUTION: 'DIAGNOSTIC',
  WAITING_RESULT: 'DIAGNOSTIC',
  PHARMACY_PAYMENT: 'MEDICATION',
  PHARMACY_RECEIVE: 'MEDICATION',
  COMPLETED: 'MEDICATION',
  FOLLOW_UP: 'MEDICATION',
};

/** Nhãn ngắn trên thanh ngang; nhãn đầy đủ luôn hiện ở tooltip/panel. */
const SHORT_LABEL_BY_STAGE_CODE: Record<string, string> = {
  BOOKED: 'Đặt lịch',
  CHECKED_IN: 'Check-in',
  EXAM_PAYMENT_PENDING: 'Trả phí khám',
  WAITING_EXAM: 'Chờ khám',
  EXAM_1: 'Khám lần 1',
  CLS_PAYMENT: 'TT CLS',
  CLS_EXECUTION: 'Làm CLS',
  WAITING_RESULT: 'Chờ KQ',
  BACK_TO_DOCTOR: 'Quay lại BS',
  CONCLUSION_PRESCRIBE: 'Kết luận',
  PHARMACY_PAYMENT: 'TT thuốc',
  PHARMACY_RECEIVE: 'Nhận thuốc',
  COMPLETED: 'Hoàn tất',
  FOLLOW_UP: 'Tái khám',
};

export interface TimelineStageItem {
  stage: VisitTimelineStageDto;
  /** Vị trí gốc trong mảng thời gian của BE. */
  index: number;
}

export interface TimelineCluster {
  id: TimelineClusterId;
  label: string;
  description: string;
  /** Bước còn hiệu lực, giữ nguyên thứ tự thời gian. */
  items: TimelineStageItem[];
  /** Bước bị bỏ qua — chỉ gộp vào chip "Bỏ qua N bước". */
  skipped: TimelineStageItem[];
  doneCount: number;
  totalCount: number;
  state: VisitTimelineStageState;
}

export function resolveClusterId(code: string): TimelineClusterId {
  return CLUSTER_BY_STAGE_CODE[code?.toUpperCase?.() ?? ''] ?? 'OTHER';
}

export function resolveShortLabel(stage: VisitTimelineStageDto): string {
  return SHORT_LABEL_BY_STAGE_CODE[stage.code?.toUpperCase?.() ?? ''] ?? stage.label;
}

/**
 * Nhóm theo cụm nhưng giữ nguyên thứ tự gốc của từng bước trong cụm.
 * Cụm không còn bước hiệu lực sẽ không được trả về; bước SKIPPED nằm ở `skipped`.
 */
export function groupTimelineStages(stages: VisitTimelineStageDto[]): TimelineCluster[] {
  const buckets = new Map<TimelineClusterId, TimelineCluster>();

  stages.forEach((stage, index) => {
    const id = resolveClusterId(stage.code);
    let cluster = buckets.get(id);
    if (!cluster) {
      const definition = TIMELINE_CLUSTER_BY_ID[id];
      cluster = {
        id,
        label: definition.label,
        description: definition.description,
        items: [],
        skipped: [],
        doneCount: 0,
        totalCount: 0,
        state: 'UPCOMING',
      };
      buckets.set(id, cluster);
    }
    const item = { stage, index };
    if (stage.state === 'SKIPPED') {
      cluster.skipped.push(item);
    } else {
      cluster.items.push(item);
      cluster.totalCount += 1;
      if (stage.state === 'DONE') cluster.doneCount += 1;
    }
  });

  return TIMELINE_CLUSTER_ORDER.flatMap((id) => {
    const cluster = buckets.get(id);
    if (!cluster || cluster.items.length === 0) return [];
    cluster.state = cluster.items.some((item) => item.stage.state === 'CURRENT')
      ? 'CURRENT'
      : cluster.doneCount === cluster.totalCount
        ? 'DONE'
        : 'UPCOMING';
    return [cluster];
  });
}

/**
 * Chỉ bước hiện tại và bước kế tiếp được hiện địa điểm trên thanh/mobile.
 * Trả về mã bước (mã duy nhất trong timeline BE).
 */
export function resolveFocusStageCodes(stages: VisitTimelineStageDto[]): Set<string> {
  const focus = new Set<string>();
  const currentIndex = stages.findIndex((stage) => stage.state === 'CURRENT');
  if (currentIndex >= 0) {
    focus.add(stages[currentIndex].code);
    const next = stages.slice(currentIndex + 1).find((stage) => stage.state === 'UPCOMING');
    if (next) focus.add(next.code);
    return focus;
  }
  const firstUpcoming = stages.find((stage) => stage.state === 'UPCOMING');
  if (firstUpcoming) focus.add(firstUpcoming.code);
  return focus;
}

export function shouldShowLocation(stage: VisitTimelineStageDto, focusCodes: Set<string>) {
  return focusCodes.has(stage.code) && Boolean(stage.location);
}

export function collectSkippedStages(stages: VisitTimelineStageDto[]): VisitTimelineStageDto[] {
  return stages.filter((stage) => stage.state === 'SKIPPED');
}
