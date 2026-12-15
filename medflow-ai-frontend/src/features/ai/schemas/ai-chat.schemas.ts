import { z } from 'zod';

import type {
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

  return {
    answer: data.answer,
    answerSource: data.answerSource,
    isUrgent: data.isUrgent,
    needsMoreInfo: data.needsMoreInfo,
    suggestions,
  };
}
