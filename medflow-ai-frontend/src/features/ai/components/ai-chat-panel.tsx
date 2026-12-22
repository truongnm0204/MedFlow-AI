import { Bot, Info, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';

import {
  composeAiChatMessage,
  composeAiChatMessageWithContext,
  isAiChatShortFollowUp,
} from '../api/ai-chat.api';
import { resolveAiChatErrorMessage } from '../api/ai-chat-error';
import { useAiChatMutation } from '../hooks/use-ai-chat';
import { AI_CHAT_MESSAGE_MAX_LENGTH } from '../schemas/ai-chat.schemas';
import { ensureAiChatOwner, useAiChatStore } from '../store/ai-chat.store';
import type { AiChatMessage } from '../types/ai-chat.types';
import { AiChatComposer } from './ai-chat-composer';
import { AiChatMessageList } from './ai-chat-message-list';

const SAMPLE_QUESTIONS = [
  'Tôi nên khám khoa nào?',
  'Đăng ký khám thế nào?',
  'Tôi cần chuẩn bị gì trước khi khám?',
];

const FALLBACK_ANSWER_MESSAGE =
  'Xin lỗi, trợ lý chưa có câu trả lời phù hợp. Bạn vui lòng thử diễn đạt lại cụ thể hơn.';

interface AiChatPanelProps {
  onClose: () => void;
}

function createMessageId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `msg-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Trích câu hỏi gốc của bệnh nhân nằm ngay trước lượt assistant cần làm rõ. */
function extractPreviousUserMessage(
  messages: AiChatMessage[],
  lastAssistant: AiChatMessage,
): string | null {
  const lastAssistantIndex = messages.lastIndexOf(lastAssistant);
  for (let i = lastAssistantIndex - 1; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (candidate?.role === 'patient') return candidate.text;
  }
  return null;
}

/** Tối đa 3 lượt người dùng gần nhất (theo thứ tự thời gian) làm ngữ cảnh cho câu bổ sung ngắn. */
const MAX_CONTEXT_USER_TURNS = 3;

/**
 * Lấy tối đa `limit` câu của bệnh nhân gần nhất trong phiên, theo thứ tự thời gian (cũ → mới).
 * Dùng khi câu mới là bổ sung ngắn: AI không nhớ hội thoại nên cần ghép các lượt trước.
 */
function extractRecentUserMessages(messages: AiChatMessage[], limit: number): string[] {
  return messages
    .filter((m) => m.role === 'patient')
    .slice(-limit)
    .map((m) => m.text);
}

/**
 * Khung chat trợ lý AI cho bệnh nhân. Tin nhắn giữ trong Zustand store persist vào
 * sessionStorage — đóng/mở panel hay reload trang trong cùng tab vẫn còn lịch sử;
 * đóng tab, đăng xuất hoặc đổi tài khoản thì xoá sạch (chống lộ PHI).
 */
export function AiChatPanel({ onClose }: AiChatPanelProps) {
  const messages = useAiChatStore((s) => s.messages);
  const addMessage = useAiChatStore((s) => s.addMessage);
  const replaceMessage = useAiChatStore((s) => s.replaceMessage);
  const reset = useAiChatStore((s) => s.reset);
  const currentUserId = useAuthStore((s) => s.user?.id ?? null);
  const [input, setInput] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const mutation = useAiChatMutation();

  const isSending = mutation.isPending;

  // Chống lộ chat cho người khác: đổi user trên cùng tab → xoá lịch sử của user trước.
  useEffect(() => {
    ensureAiChatOwner(currentUserId);
  }, [currentUserId]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [messages]);

  const handleSend = (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (isSending || text.length < 1 || text.length > AI_CHAT_MESSAGE_MAX_LENGTH) return;

    // AI không nhớ hội thoại: câu trả lời trước có needsMoreInfo → ghép `<câu trước>\n<câu mới>`.
    // Ngoài ra câu BỔ SUNG NGẮN ("còn sốt nữa", "ở bên trái") sau khi AI đã gợi ý khoa/hỏi
    // follow-up cũng trơ trọng y hệt → ghép tối đa 3 lượt người dùng gần nhất làm ngữ cảnh.
    // Câu dài hoặc chuyển chủ đề ("thôi hỏi chuyện khác: …") gửi nguyên văn.
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
    const isClarificationChain =
      lastAssistant !== undefined && !lastAssistant.isError && lastAssistant.needsMoreInfo === true;
    const previousUserText = isClarificationChain
      ? extractPreviousUserMessage(messages, lastAssistant)
      : null;
    const hasAssistantReply = messages.some((m) => m.role === 'assistant' && !m.isPending);
    const isShortFollowUp =
      previousUserText === null && hasAssistantReply && isAiChatShortFollowUp(text);
    const outgoing =
      previousUserText !== null
        ? composeAiChatMessage(previousUserText, text)
        : isShortFollowUp
          ? composeAiChatMessageWithContext(
              extractRecentUserMessages(messages, MAX_CONTEXT_USER_TURNS),
              text,
            )
          : text;

    const patientMessage: AiChatMessage = {
      id: createMessageId(),
      role: 'patient',
      text,
    };
    const pendingId = createMessageId();
    const pendingMessage: AiChatMessage = {
      id: pendingId,
      role: 'assistant',
      text: '',
      isPending: true,
    };

    addMessage(patientMessage);
    addMessage(pendingMessage);
    setInput('');

    mutation.mutate(outgoing, {
      onSuccess: (response) => {
        replaceMessage(pendingId, {
          ...pendingMessage,
          isPending: false,
          text: response.answer.trim() !== '' ? response.answer : FALLBACK_ANSWER_MESSAGE,
          isUrgent: response.isUrgent,
          suggestions: response.isUrgent ? [] : response.suggestions,
          doctors: response.isUrgent ? [] : (response.doctors ?? []),
          needsMoreInfo: response.needsMoreInfo,
        });
      },
      onError: (error) => {
        replaceMessage(pendingId, {
          ...pendingMessage,
          isPending: false,
          isError: true,
          text: resolveAiChatErrorMessage(error),
        });
      },
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Khung chat trợ lý AI"
      className="fixed bottom-20 right-3 z-40 flex h-[min(560px,calc(100dvh-6.5rem))] w-[min(400px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-border bg-canvas shadow-2xl shadow-navy/20 sm:bottom-24 sm:right-6"
    >
      <div className="flex items-center gap-2.5 border-b border-border bg-white px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-white">
          <Bot className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-extrabold text-ink">Trợ lý AI MedFlow</p>
          <p className="text-[11px] text-sub">Hỗ trợ chọn khoa &amp; đặt lịch khám</p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={reset}
            aria-label="Cuộc trò chuyện mới"
            title="Cuộc trò chuyện mới"
            className="rounded-lg p-2 text-sub transition-colors hover:bg-slate-100 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng khung chat"
          className="rounded-lg p-2 text-sub transition-colors hover:bg-slate-100 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div
        ref={scrollContainerRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-4"
      >
        {messages.length === 0 ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-2xl rounded-tl-sm border border-border bg-white px-3.5 py-3 text-sm leading-relaxed text-ink shadow-xs">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <p>
                Xin chào! Tôi là trợ lý AI của MedFlow. Hãy mô tả triệu chứng hoặc câu hỏi của bạn —
                tôi sẽ gợi ý chuyên khoa và ca khám phù hợp.
              </p>
            </div>
            <div className="space-y-2">
              <p className="px-1 text-[11px] font-bold uppercase tracking-wide text-sub">
                Câu hỏi gợi ý
              </p>
              <div className="flex flex-wrap gap-2">
                {SAMPLE_QUESTIONS.map((question) => (
                  <button
                    key={question}
                    type="button"
                    onClick={() => handleSend(question)}
                    disabled={isSending}
                    className="rounded-full border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-primary transition-colors hover:border-primary hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {question}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <AiChatMessageList messages={messages} />
        )}
      </div>

      <AiChatComposer
        value={input}
        isSending={isSending}
        onChange={setInput}
        onSend={() => handleSend()}
      />
    </div>
  );
}
