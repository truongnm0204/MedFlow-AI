import { z } from 'zod';

import type {
  AiChatDoctorCard,
  AiChatDoctorShift,
  AiChatServiceSuggestion,
  AiChatShiftSuggestion,
  AiChatResponse,
} from '../types/ai-chat.types';

export const AI_CHAT_MESSAGE_MAX_LENGTH = 1000;

const trimToString = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim() : value;

const safeTrimmedString = z.preprocess(trimToString, z.string().catch('')).catch('');

/**
 * Schema defensive: mọi field đều `.catch` — field lạ/sai kiểu không crash parse.
 * `shifts`/`suggestions` giữ nguyên mảng (phần tử hỏng được lọc ở `parseAiChatResponse`).
 */
export const aiChatShiftSchema = z.object({
  date: safeTrimmedString,
  shiftId: safeTrimmedString,
  title: safeTrimmedString,
  timeRange: safeTrimmedString,
  remainingCapacity: z.number().int().min(0).catch(0),
});

export const aiChatServiceSuggestionSchema = z.object({
  departmentCode: safeTrimmedString,
  departmentName: safeTrimmedString,
  serviceId: safeTrimmedString,
  serviceName: safeTrimmedString,
  shifts: z.array(z.unknown()).catch([]),
});

const answerSourceSchema = z
  .enum(['llm', 'fallback', 'safety', 'clarification'])
  .nullable()
  .catch(null);

export const aiChatResponseSchema = z.object({
  answer: safeTrimmedString,
  answerSource: answerSourceSchema.catch(null),
  isUrgent: z.boolean().catch(false),
  needsMoreInfo: z.boolean().catch(false),
  suggestions: z.array(z.unknown()).catch([]),
  // doctors là trường TUY CHỌN: vắng/null/sai kiểu → rỗng (FE cũ vẫn chạy).
  doctors: z.array(z.unknown()).nullish().catch([]),
});

const nullableTrimmedString = z
  .preprocess(trimToString, z.string().nullable().catch(null))
  .catch(null);

export const aiChatDoctorShiftSchema = z.object({
  date: safeTrimmedString,
  shiftId: safeTrimmedString,
  label: safeTrimmedString,
  remaining: z.number().int().min(0).catch(0),
});

export const aiChatDoctorCardSchema = z.object({
  doctorId: safeTrimmedString,
  doctorCode: safeTrimmedString,
  fullName: safeTrimmedString,
  title: nullableTrimmedString,
  departmentName: safeTrimmedString,
  roomName: nullableTrimmedString,
  serviceId: safeTrimmedString,
  examinationPrice: z.number().min(0).nullable().catch(null),
  nextShifts: z.array(z.unknown()).catch([]),
});

function parseShift(raw: unknown): AiChatShiftSuggestion | null {
  const parsed = aiChatShiftSchema.safeParse(raw);
  if (!parsed.success) return null;
  return parsed.data;
}

function parseSuggestion(raw: unknown): AiChatServiceSuggestion | null {
  const parsed = aiChatServiceSuggestionSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  return {
    departmentCode: data.departmentCode,
    departmentName: data.departmentName,
    serviceId: data.serviceId,
    serviceName: data.serviceName,
    shifts: data.shifts
      .map(parseShift)
      .filter((shift): shift is AiChatShiftSuggestion => shift !== null)
      .slice(0, 3),
  };
}

function parseDoctorShift(raw: unknown): AiChatDoctorShift | null {
  const parsed = aiChatDoctorShiftSchema.safeParse(raw);
  if (!parsed.success) return null;
  return parsed.data;
}

function parseDoctorCard(raw: unknown): AiChatDoctorCard | null {
  const parsed = aiChatDoctorCardSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  return {
    doctorId: data.doctorId,
    doctorCode: data.doctorCode,
    fullName: data.fullName,
    title: data.title?.trim() ? data.title : null,
    departmentName: data.departmentName,
    roomName: data.roomName?.trim() ? data.roomName : null,
    serviceId: data.serviceId,
    examinationPrice: data.examinationPrice,
    nextShifts: data.nextShifts
      .map(parseDoctorShift)
      .filter((shift): shift is AiChatDoctorShift => shift !== null)
      .slice(0, 3),
  };
}

/**
 * Parse response `/ai/chat` an toàn: lọc phần tử sai shape, cắt shifts ≤ 3,
 * ép `suggestions` rỗng khi `isUrgent` (phòng BE trả thiếu nhất quán).
 */
export function parseAiChatResponse(raw: unknown): AiChatResponse {
  const parsed = aiChatResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      answer: '',
      answerSource: null,
      isUrgent: false,
      needsMoreInfo: false,
      suggestions: [],
    };
  }

  const data = parsed.data;
  const suggestions = data.isUrgent
    ? []
    : data.suggestions
        .map(parseSuggestion)
        .filter((item): item is AiChatServiceSuggestion => item !== null && item.serviceId !== '');

  const doctors = data.isUrgent
    ? []
    : (data.doctors ?? [])
        .map(parseDoctorCard)
        .filter(
          (card): card is AiChatDoctorCard =>
            card !== null && card.doctorId !== '' && card.serviceId !== '',
        );

  return {
    answer: data.answer,
    answerSource: data.answerSource,
    isUrgent: data.isUrgent,
    needsMoreInfo: data.needsMoreInfo,
    suggestions,
    doctors,
  };
}
