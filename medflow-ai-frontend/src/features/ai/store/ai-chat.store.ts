import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { AiChatMessage } from '../types/ai-chat.types';

/** Key sessionStorage — tự xoá khi đóng tab, không lưu lâu như localStorage. */
export const AI_CHAT_STORAGE_KEY = 'medflow-ai-chat';

/** Giới hạn cứng số tin giữ lại (mới nhất) cả khi add lẫn khi persist/hydrate. */
export const AI_CHAT_MESSAGE_LIMIT = 50;

interface AiChatState {
  messages: AiChatMessage[];
  /**
   * Id (string) của user sở hữu cuộc trò chuyện — chống lộ chat khi đổi tài khoản
   * trên cùng tab (persist là per-tab nên không lo rò rỉ chéo tab).
   */
  ownerUserId: string | null;
  addMessage: (message: AiChatMessage) => void;
  /** Thay thế 1 tin (vd tin đang chờ) bằng bản mới — dùng cho kết quả/lỗi của mutation. */
  replaceMessage: (id: string, next: AiChatMessage) => void;
  reset: () => void;
}

function clampMessages(messages: AiChatMessage[]): AiChatMessage[] {
  return messages.length > AI_CHAT_MESSAGE_LIMIT
    ? messages.slice(-AI_CHAT_MESSAGE_LIMIT)
    : messages;
}

export const useAiChatStore = create<AiChatState>()(
  persist(
    (set) => ({
      messages: [],
      ownerUserId: null,

      addMessage: (message) => {
        set((state) => ({ messages: clampMessages([...state.messages, message]) }));
      },

      replaceMessage: (id, next) => {
        set((state) => ({
          messages: state.messages.map((message) => (message.id === id ? next : message)),
        }));
      },

      reset: () => {
        set({ messages: [], ownerUserId: null });
      },
    }),
    {
      name: AI_CHAT_STORAGE_KEY,
      // sessionStorage: mất khi đóng tab — ranh giới đúng của một phiên chat y tế.
      storage: createJSONStorage(() =>
        typeof sessionStorage !== 'undefined'
          ? sessionStorage
          : {
              getItem: () => null,
              setItem: () => undefined,
              removeItem: () => undefined,
            },
      ),
      partialize: (state) => ({
        // Tin đang chờ (isPending) không được persist: khi reload trang request đã chết,
        // khôi phục nó sẽ treo bong bóng loading vĩnh viễn.
        messages: clampMessages(state.messages.filter((message) => !message.isPending)),
        ownerUserId: state.ownerUserId,
      }),
      merge: (persisted, current) => {
        const p = persisted as Partial<AiChatState> | undefined;
        const messages = Array.isArray(p?.messages)
          ? clampMessages(p.messages.filter((message) => !message.isPending))
          : current.messages;
        return {
          ...current,
          messages,
          ownerUserId: typeof p?.ownerUserId === 'string' ? p.ownerUserId : null,
        };
      },
    },
  ),
);

/**
 * Dọn sạch lịch sử chat AI — gọi trong luồng dọn PHI khi đăng xuất / đổi phiên.
 * Export module-level (không qua hook) để auth.store gọi được mà không tạo import vòng:
 * auth.store chỉ import type + hàm thuần, ai-chat.store không import auth.store.
 */
export function resetAiChatSession(): void {
  useAiChatStore.getState().reset();
}

/**
 * Chống lộ chat khi đổi user trên cùng tab: nếu owner trong store khác user hiện tại
 * (kể cả store cũ không có owner) thì xoá toàn bộ trước khi panel render/gửi tin.
 * Trả về true nếu đã reset (test assert trực tiếp).
 */
export function ensureAiChatOwner(userId: number | string | null): boolean {
  if (userId === null) return false;
  const ownerKey = String(userId);
  const { ownerUserId } = useAiChatStore.getState();
  if (ownerUserId !== ownerKey) {
    useAiChatStore.setState({ messages: [], ownerUserId: ownerKey });
    return true;
  }
  return false;
}
