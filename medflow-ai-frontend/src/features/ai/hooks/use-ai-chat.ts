import { useMutation, type UseMutationOptions } from '@tanstack/react-query';

import { postAiChatMessageApi } from '../api/ai-chat.api';
import type { AiChatResponse } from '../types/ai-chat.types';

/**
 * Mutation gửi tin nhắn tới `/ai/chat`. Không dùng React Query cache —
 * tin nhắn sống trong `ai-chat.store` (Zustand persist vào sessionStorage,
 * tự mất khi đóng tab và bị xoá khi đăng xuất/đổi phiên).
 */
export function useAiChatMutation(
  options?: Pick<
    UseMutationOptions<AiChatResponse, unknown, string>,
    'onSuccess' | 'onError' | 'onSettled'
  >,
) {
  return useMutation<AiChatResponse, unknown, string>({
    mutationFn: postAiChatMessageApi,
    ...options,
  });
}
