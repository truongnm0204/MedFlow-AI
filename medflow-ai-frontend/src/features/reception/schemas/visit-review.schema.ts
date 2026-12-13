import { z } from 'zod';

import type {
  PendingVisitReviewItemDto,
  PendingVisitReviewResponseDto,
  VisitReviewQueueTicketDto,
} from '../types/visit-review.types';

/**
 * Parse defensive response `GET /visits/review/pending` (#1006).
 * BE endpoint chưa merge (PR #1020): field thiếu/sai kiểu → null, KHÔNG crash, không bịa.
 * Số có thể về dạng chuỗi decimal → coerce an toàn; key thiếu → catch fallback.
 */
const numberOrNull = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((value) => {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  })
  .catch(null);

const numberOrZero = z
  .union([z.number(), z.string()])
  .transform((value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  })
  .catch(0);

const positiveNumber = (fallback: number) =>
  z
    .union([z.number(), z.string()])
    .transform((value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    })
    .catch(fallback);

const nullableText = z.string().nullable().catch(null);

const queueTicketSchema: z.ZodType<VisitReviewQueueTicketDto | null> = z
  .object({
    queueEntryId: numberOrNull,
    ticketNo: nullableText,
    queueNumber: numberOrNull,
    queueType: nullableText,
    status: nullableText,
    queueDate: nullableText,
    servicePointName: nullableText,
    roomCode: nullableText,
    roomName: nullableText,
  })
  .nullable()
  .catch(null);

export const pendingVisitReviewItemSchema: z.ZodType<PendingVisitReviewItemDto> = z.object({
  visitId: numberOrNull,
  visitCode: nullableText,
  patientId: numberOrNull,
  patientCode: nullableText,
  patientName: nullableText,
  status: nullableText,
  statusLabel: nullableText,
  presenceState: nullableText,
  checkedInAt: nullableText,
  lastActivityAt: nullableText,
  daysPending: numberOrNull,
  assignedDoctorName: nullableText,
  examinationRoomName: nullableText,
  queueTicket: queueTicketSchema,
});

const EMPTY_RESPONSE: PendingVisitReviewResponseDto = {
  items: [],
  total: 0,
  page: 1,
  pageSize: 20,
  thresholdDays: null,
  generatedAt: null,
};

const responseSchema: z.ZodType<PendingVisitReviewResponseDto> = z.object({
  items: z.array(pendingVisitReviewItemSchema).catch([]),
  total: numberOrZero,
  page: positiveNumber(1),
  pageSize: positiveNumber(20),
  thresholdDays: numberOrNull,
  generatedAt: nullableText,
});

/** Parse an toàn: payload không đúng shape trả object rỗng thay vì throw. */
export function parsePendingVisitReviewResponse(raw: unknown): PendingVisitReviewResponseDto {
  const result = responseSchema.safeParse(raw);
  return result.success ? result.data : EMPTY_RESPONSE;
}
