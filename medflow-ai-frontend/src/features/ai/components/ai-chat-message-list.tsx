import { AlertTriangle, Bot, TriangleAlert, User } from 'lucide-react';

import type { AiChatMessage } from '../types/ai-chat.types';
import { AiDoctorCards } from './ai-doctor-cards';
import { AiChatSuggestionCard } from './ai-chat-suggestion-card';

interface AiChatMessageListProps {
  messages: AiChatMessage[];
}

/** Danh sách tin nhắn phiên hiện tại: bong bóng bệnh nhân/trợ lý, banner khẩn cấp, card gợi ý. */
export function AiChatMessageList({ messages }: AiChatMessageListProps) {
  return (
    <div className="space-y-3.5">
      {messages.map((message) => {
        if (message.role === 'patient') {
          return (
            <div key={message.id} className="flex justify-end">
              <div className="flex max-w-[85%] items-end gap-2">
                <div className="rounded-2xl rounded-br-sm bg-primary px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-white shadow-sm">
                  {message.text}
                </div>
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky-100 text-primary"
                  aria-hidden="true"
                >
                  <User className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
            </div>
          );
        }

        return (
          <div key={message.id} className="flex justify-start">
            <div className="flex max-w-[92%] items-start gap-2">
              <span
                className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-white"
                aria-hidden="true"
              >
                <Bot className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1 space-y-2">
                {message.isUrgent && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border-2 border-rose-400 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-900"
                  >
                    <TriangleAlert
                      className="mt-0.5 h-4 w-4 shrink-0 text-danger"
                      aria-hidden="true"
                    />
                    <p>
                      <span className="font-extrabold text-rose-950">Cảnh báo khẩn cấp:</span> triệu
                      chứng của bạn có thể cần được xử lý y tế ngay. Hãy đến cơ sở y tế gần nhất
                      hoặc gọi cấp cứu 115, không nên chờ đặt lịch khám trực tuyến.
                    </p>
                  </div>
                )}

                {message.isPending ? (
                  <div
                    role="status"
                    aria-label="Trợ lý đang trả lời"
                    className="inline-flex items-center gap-2 rounded-2xl rounded-tl-sm border border-border bg-white px-3.5 py-2.5 text-sm text-sub shadow-xs"
                  >
                    <span className="flex gap-1" aria-hidden="true">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sub [animation-delay:-0.3s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sub [animation-delay:-0.15s]" />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sub" />
                    </span>
                    <span>Trợ lý đang trả lời…</span>
                  </div>
                ) : message.isError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-2xl rounded-tl-sm border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm leading-relaxed text-amber-900"
                  >
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                      aria-hidden="true"
                    />
                    <span>{message.text}</span>
                  </div>
                ) : (
                  <div className="rounded-2xl rounded-tl-sm border border-border bg-white px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-ink shadow-xs">
                    {message.text}
                  </div>
                )}

                {!message.isPending && !message.isError && !message.isUrgent && (
                  <AiDoctorCards doctors={message.doctors} />
                )}

                {!message.isPending &&
                  !message.isError &&
                  !message.isUrgent &&
                  message.suggestions &&
                  message.suggestions.length > 0 && (
                    <div className="space-y-2">
                      {message.suggestions.map((suggestion) => (
                        <AiChatSuggestionCard
                          key={`${suggestion.departmentCode}-${suggestion.serviceId}`}
                          suggestion={suggestion}
                        />
                      ))}
                    </div>
                  )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
