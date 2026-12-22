import { apiClient } from '@/shared/lib/axios';

import { AI_CHAT_MESSAGE_MAX_LENGTH, parseAiChatResponse } from '../schemas/ai-chat.schemas';
import type { AiChatResponse } from '../types/ai-chat.types';

/**
 * Ghép câu hỏi mới với câu trả lời trước cần làm rõ (`needsMoreInfo`):
 * AI không nhớ hội thoại → gửi `<câu trước>\n<câu mới>`, cắt đúng 1000 ký tự (theo đơn vị
 * UTF-16, khớp maxlength/validation phía server). Câu mới luôn nằm cuối payload.
 */
export function composeAiChatMessage(previousUserMessage: string, newMessage: string): string {
  return composeAiChatMessageWithContext([previousUserMessage], newMessage);
}

/**
 * Câu bổ sung ngắn — dưới bao nhiêu từ thì xem là tiếp nối câu trước, cần ghép ngữ cảnh.
 * Tiếng Việt: 8 từ đủ cho "có liên quan đến ăn uống" / "còn sốt nữa" / "ở bên trái".
 */
export const AI_CHAT_SHORT_FOLLOWUP_MAX_WORDS = 8;

/** Ngân sách ký tự (UTF-16) cho toàn bộ phần ngữ cảnh ghép trước câu mới. */
export const AI_CHAT_CONTEXT_BUDGET = 400;

/**
 * Cụm mở đầu báo người dùng chủ động CHUYỂN CHỦ ĐỀ — không ghép ngữ cảnh triệu chứng.
 * Cố tình tối thiểu: "khỏi"/"bỏ qua" không nằm trong list vì "khỏi rồi" (hết bệnh) hay
 * "bỏ qua bữa sáng" là câu BỔ SUNG y khoa hợp lệ, không phải chuyển chủ đề.
 */
const AI_CHAT_TOPIC_SHIFT_MARKERS = [
  'thôi',
  'hỏi chuyện khác',
  'chuyện khác',
  'chủ đề khác',
  'chuyển chủ đề',
];

/**
 * Quyết định câu mới có phải CÂU BỔ SUNG NGẮN cần ghép ngữ cảnh hội thoại không.
 * - Câu mở đầu bằng cụm chuyển chủ đề ("thôi hỏi chuyện khác: …") → KHÔNG ghép.
 * - Câu dưới `AI_CHAT_SHORT_FOLLOWUP_MAX_WORDS` từ → GHÉP (bổ sung/tiếp nối).
 * - Câu dài (mô tả triệu chứng mới đầy đủ hoặc chủ đề mới) → KHÔNG ghép.
 */
export function isAiChatShortFollowUp(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (normalized === '') return false;
  if (AI_CHAT_TOPIC_SHIFT_MARKERS.some((marker) => normalized.startsWith(marker))) return false;
  const wordCount = normalized.split(/\s+/).filter((w) => w.length > 0).length;
  return wordCount < AI_CHAT_SHORT_FOLLOWUP_MAX_WORDS;
}

/**
 * Ghép các lượt người dùng gần nhất (mảng theo thứ tự thời gian, mới nhất cuối) đặt TRƯỚC
 * câu mới: `<cũ nhất>\n…\n<mới nhất>\n<câu mới>`. Phần ngữ cảnh giữ trong
 * `AI_CHAT_CONTEXT_BUDGET` ký tự — câu cũ hơn bị đánh rơi trước, câu gần nhất bị cắt đầu
 * nếu một mình nó vẫn vượt ngân sách. Tổng payload không vượt AI_CHAT_MESSAGE_MAX_LENGTH
 * UTF-16; câu mới luôn nằm cuối và không bao giờ bị cắt.
 */
export function composeAiChatMessageWithContext(
  previousUserMessages: readonly string[],
  newMessage: string,
): string {
  const separator = '\n';
  const roomForContext = Math.min(
    AI_CHAT_CONTEXT_BUDGET,
    AI_CHAT_MESSAGE_MAX_LENGTH - newMessage.length - separator.length,
  );
  if (roomForContext <= 0) return newMessage;

  const kept: string[] = [];
  let budget = roomForContext;
  for (let i = previousUserMessages.length - 1; i >= 0; i -= 1) {
    const message = previousUserMessages[i] ?? '';
    if (message === '') continue;
    const cost = message.length + (kept.length > 0 ? separator.length : 0);
    if (cost <= budget) {
      kept.unshift(message);
      budget -= cost;
    } else {
      const room = budget - (kept.length > 0 ? separator.length : 0);
      if (room > 0) {
        // Cắt đầu câu giữ phần cuối (gần câu mới nhất); xoá dấu câu lẻ ở mép cắt.
        kept.unshift(message.slice(-room).replace(/^[.,!?;:\s]+/, ''));
      }
      break;
    }
  }

  if (kept.length === 0) return newMessage;
  return `${kept.join(separator)}${separator}${newMessage}`;
}

/**
 * POST /api/v1/ai/chat — response parse defensive, field lạ/sai shape không crash UI.
 * Timeout riêng 40s: backend chờ ai-service tới ~35s nên không dùng default 15s của apiClient.
 */
export async function postAiChatMessageApi(message: string): Promise<AiChatResponse> {
  const { data } = await apiClient.post('/ai/chat', { message }, { timeout: 40000 });
  return parseAiChatResponse(data);
}
