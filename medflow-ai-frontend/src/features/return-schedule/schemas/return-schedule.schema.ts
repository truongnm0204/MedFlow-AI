import { z } from 'zod';

import { getNowMs } from '@/shared/lib/server-clock';

import type { GetVisitReturnSchedulesParams } from '../types/return-schedule.types';

// Schema nghiệp vụ phiếu hẹn trả kết quả CLS (G5 — #873).
// Đồng bộ với ràng buộc backend VisitReturnScheduleService:
//  - scheduledReturnAt phải SAU thời điểm hiện tại;
//  - expectedResultAt phải nhỏ hơn hoặc bằng scheduledReturnAt.

export const RETURN_SCHEDULE_ID_PATTERN = /^\d+$/;

function isValidDateTimeLocal(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) {
    return false;
  }
  return !Number.isNaN(new Date(value).getTime());
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function rejectsMarkup(value: string): boolean {
  return !value.includes('<') && !value.includes('>');
}

export const SCHEDULED_RETURN_IN_PAST_MESSAGE =
  'Thời gian hẹn quay lại phải sau thời điểm hiện tại.';
export const EXPECTED_AFTER_RETURN_MESSAGE =
  'Thời gian dự kiến có kết quả phải nhỏ hơn hoặc bằng thời gian hẹn quay lại.';

function validateScheduleTiming(
  expectedResultAt: string,
  scheduledReturnAt: string,
  ctx: z.RefinementCtx,
): void {
  const expected = new Date(expectedResultAt);
  const scheduled = new Date(scheduledReturnAt);

  if (scheduled.getTime() <= getNowMs()) {
    ctx.addIssue({
      code: 'custom',
      path: ['scheduledReturnAt'],
      message: SCHEDULED_RETURN_IN_PAST_MESSAGE,
    });
  }

  if (expected.getTime() > scheduled.getTime()) {
    ctx.addIssue({
      code: 'custom',
      path: ['expectedResultAt'],
      message: EXPECTED_AFTER_RETURN_MESSAGE,
    });
  }
}

const optionalIdField = (label: string) =>
  z
    .string()
    .trim()
    .max(20, `${label} không hợp lệ.`)
    .refine(
      (value) => value === '' || RETURN_SCHEDULE_ID_PATTERN.test(value),
      `${label} không hợp lệ (chỉ chấp nhận mã số).`,
    )
    .optional();

const optionalTextField = (label: string, maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength, `${label} không vượt quá ${maxLength} ký tự.`)
    .refine(rejectsMarkup, `${label} chứa ký tự không hợp lệ.`)
    .optional();

/** Biểu mẫu lập phiếu hẹn trả kết quả (POST /visit-return-schedules). */
export const createReturnScheduleSchema = z
  .object({
    visitId: z
      .string({ message: 'Vui lòng nhập mã lượt khám.' })
      .trim()
      .min(1, 'Vui lòng nhập mã lượt khám.')
      .max(20, 'Mã lượt khám không hợp lệ.')
      .refine(
        (value) => RETURN_SCHEDULE_ID_PATTERN.test(value),
        'Mã lượt khám không hợp lệ (chỉ chấp nhận mã số).',
      ),
    diagnosticOrderId: optionalIdField('Mã phiếu chỉ định CLS'),
    expectedResultAt: z
      .string({ message: 'Vui lòng chọn thời gian dự kiến có kết quả.' })
      .trim()
      .min(1, 'Vui lòng chọn thời gian dự kiến có kết quả.')
      .refine(isValidDateTimeLocal, 'Thời gian dự kiến có kết quả không hợp lệ.'),
    scheduledReturnAt: z
      .string({ message: 'Vui lòng chọn thời gian hẹn quay lại.' })
      .trim()
      .min(1, 'Vui lòng chọn thời gian hẹn quay lại.')
      .refine(isValidDateTimeLocal, 'Thời gian hẹn quay lại không hợp lệ.'),
    instructions: optionalTextField('Hướng dẫn chuẩn bị', 1000),
    note: optionalTextField('Ghi chú phiếu hẹn', 500),
  })
  .superRefine((values, ctx) => {
    if (!isValidDateTimeLocal(values.expectedResultAt)) return;
    if (!isValidDateTimeLocal(values.scheduledReturnAt)) return;
    validateScheduleTiming(values.expectedResultAt, values.scheduledReturnAt, ctx);
  });

export type CreateReturnScheduleFormValues = z.infer<typeof createReturnScheduleSchema>;

/** Biểu mẫu đổi lịch hẹn quay lại (PATCH /visit-return-schedules/{idOrCode}/reschedule). */
export const rescheduleReturnScheduleSchema = z
  .object({
    scheduledReturnAt: z
      .string({ message: 'Vui lòng chọn thời gian hẹn quay lại mới.' })
      .trim()
      .min(1, 'Vui lòng chọn thời gian hẹn quay lại mới.')
      .refine(isValidDateTimeLocal, 'Thời gian hẹn quay lại mới không hợp lệ.'),
    expectedResultAt: z
      .string()
      .trim()
      .refine(
        (value) => value === '' || isValidDateTimeLocal(value),
        'Thời gian dự kiến có kết quả không hợp lệ.',
      )
      .optional(),
    reason: optionalTextField('Lý do đổi lịch', 500),
  })
  .superRefine((values, ctx) => {
    if (!isValidDateTimeLocal(values.scheduledReturnAt)) return;

    const scheduled = new Date(values.scheduledReturnAt);
    if (scheduled.getTime() <= getNowMs()) {
      ctx.addIssue({
        code: 'custom',
        path: ['scheduledReturnAt'],
        message: SCHEDULED_RETURN_IN_PAST_MESSAGE,
      });
    }

    // Backend RescheduleAsync: nếu truyền expectedResultAt mới thì vẫn phải <= scheduledReturnAt.
    if (values.expectedResultAt && isValidDateTimeLocal(values.expectedResultAt)) {
      const expected = new Date(values.expectedResultAt);
      if (expected.getTime() > scheduled.getTime()) {
        ctx.addIssue({
          code: 'custom',
          path: ['expectedResultAt'],
          message: EXPECTED_AFTER_RETURN_MESSAGE,
        });
      }
    }
  });

export type RescheduleReturnScheduleFormValues = z.infer<typeof rescheduleReturnScheduleSchema>;

export const CANCEL_REASON_REQUIRED_MESSAGE = 'Vui lòng nhập lý do huỷ phiếu hẹn.';
export const CANCEL_REASON_MIN_LENGTH = 3;
export const CANCEL_REASON_MIN_MESSAGE = `Lý do huỷ phải có ít nhất ${CANCEL_REASON_MIN_LENGTH} ký tự.`;

/** Biểu mẫu huỷ phiếu hẹn (#1007 — POST /visit-return-schedules/{idOrCode}/cancel). Lý do BẮT BUỘC. */
export const cancelReturnScheduleSchema = z.object({
  reason: z
    .string({ message: CANCEL_REASON_REQUIRED_MESSAGE })
    .trim()
    .min(1, CANCEL_REASON_REQUIRED_MESSAGE)
    .min(CANCEL_REASON_MIN_LENGTH, CANCEL_REASON_MIN_MESSAGE)
    .max(500, 'Lý do huỷ không vượt quá 500 ký tự.')
    .refine(rejectsMarkup, 'Lý do huỷ chứa ký tự không hợp lệ.'),
  note: optionalTextField('Ghi chú', 500),
});

export type CancelReturnScheduleFormValues = z.infer<typeof cancelReturnScheduleSchema>;

/** Bộ lọc worklist phiếu hẹn trả kết quả. */
export const RETURN_SCHEDULE_STATUS_FILTERS = [
  'ALL',
  'SCHEDULED',
  'RESCHEDULED',
  'ARRIVED',
  'NO_SHOW',
  'INCOMPLETE',
  'CANCELLED',
] as const;

export type ReturnScheduleStatusFilter = (typeof RETURN_SCHEDULE_STATUS_FILTERS)[number];

export const returnScheduleFilterSchema = z
  .object({
    status: z.enum(RETURN_SCHEDULE_STATUS_FILTERS),
    date: z
      .string()
      .trim()
      .refine(
        (value) => value === '' || isValidIsoDate(value),
        'Ngày hẹn lọc không hợp lệ (định dạng YYYY-MM-DD).',
      ),
    fromDate: z
      .string()
      .trim()
      .refine(
        (value) => value === '' || isValidIsoDate(value),
        'Từ ngày không hợp lệ (định dạng YYYY-MM-DD).',
      ),
    toDate: z
      .string()
      .trim()
      .refine(
        (value) => value === '' || isValidIsoDate(value),
        'Đến ngày không hợp lệ (định dạng YYYY-MM-DD).',
      ),
    visitId: z
      .string()
      .trim()
      .max(20, 'Mã lượt khám lọc không hợp lệ.')
      .refine(
        (value) => value === '' || RETURN_SCHEDULE_ID_PATTERN.test(value),
        'Mã lượt khám lọc không hợp lệ (chỉ chấp nhận mã số).',
      ),
  })
  .superRefine((values, ctx) => {
    if (values.fromDate && values.toDate && values.fromDate > values.toDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['toDate'],
        message: 'Đến ngày phải lớn hơn hoặc bằng từ ngày.',
      });
    }
  });

export type ReturnScheduleFilterFormValues = z.infer<typeof returnScheduleFilterSchema>;

export const DEFAULT_RETURN_SCHEDULE_FILTERS: ReturnScheduleFilterFormValues = {
  status: 'ALL',
  date: '',
  fromDate: '',
  toDate: '',
  visitId: '',
};

export function toReturnScheduleQueryParams(
  filters: ReturnScheduleFilterFormValues,
): GetVisitReturnSchedulesParams {
  return {
    status: filters.status === 'ALL' ? undefined : filters.status,
    date: filters.date || undefined,
    fromDate: filters.date ? undefined : filters.fromDate || undefined,
    toDate: filters.date ? undefined : filters.toDate || undefined,
    visitId: filters.visitId || undefined,
  };
}
