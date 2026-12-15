import { apiClient } from '@/shared/lib/axios';

import { AI_CHAT_MESSAGE_MAX_LENGTH, parseAiChatResponse } from '../schemas/ai-chat.schemas';
import type { AiChatResponse } from '../types/ai-chat.types';

/**
 * Ghép câu hỏi mới với câu trả lời trước cần làm rõ (`needsMoreInfo`):
 * AI không nhớ hội thoại → gửi `<câu trước>\n<câu mới>`, cắt đúng 1000 ký tự (theo đơn vị
 * UTF-16, khớp maxlength/validation phía server).
 */
export function composeAiChatMessage(previousUserMessage: string, newMessage: string): string {
  const separator = '\n';
  const roomForPrevious = AI_CHAT_MESSAGE_MAX_LENGTH - newMessage.length - separator.length;
  if (roomForPrevious <= 0) return newMessage;
  const keptPrevious = previousUserMessage.slice(0, roomForPrevious);
  return `${keptPrevious}${separator}${newMessage}`;
}

/**
 * POST /api/v1/ai/chat — response parse defensive, field lạ/sai shape không crash UI.
 * Timeout riêng 40s: backend chờ ai-service tới ~35s nên không dùng default 15s của apiClient.
 */
export async function postAiChatMessageApi(message: string): Promise<AiChatResponse> {
  const { data } = await apiClient.post('/ai/chat', { message }, { timeout: 40000 });
  return parseAiChatResponse(data);
}
