import { SendHorizonal } from 'lucide-react';

import { AI_CHAT_MESSAGE_MAX_LENGTH } from '../schemas/ai-chat.schemas';

interface AiChatComposerProps {
  value: string;
  isSending: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
}

/** Ô nhập tin nhắn: giới hạn 1..1000 ký tự client-side, Enter gửi / Shift+Enter xuống dòng. */
export function AiChatComposer({ value, isSending, onChange, onSend }: AiChatComposerProps) {
  const trimmedLength = value.trim().length;
  const canSend = !isSending && trimmedLength >= 1;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (canSend) onSend();
    }
  };

  return (
    <div className="border-t border-border bg-white p-3">
      <div className="flex items-end gap-2">
        <textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isSending}
          rows={2}
          maxLength={AI_CHAT_MESSAGE_MAX_LENGTH}
          placeholder="Nhập triệu chứng hoặc câu hỏi của bạn…"
          aria-label="Nhập tin nhắn cho trợ lý AI"
          className="max-h-28 min-h-11 flex-1 resize-none rounded-xl border border-border bg-canvas/50 px-3 py-2.5 text-sm leading-relaxed text-ink placeholder:text-sub/70 focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60"
        />
        <button
          type="button"
          onClick={onSend}
          disabled={!canSend}
          aria-label="Gửi tin nhắn"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-white transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <SendHorizonal className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5">
        <p className="text-[11px] text-sub">
          {isSending
            ? 'Trợ lý đang trả lời, vui lòng chờ…'
            : 'Enter để gửi • Shift+Enter để xuống dòng'}
        </p>
        <p
          className={`text-[11px] tabular-nums ${
            value.length >= AI_CHAT_MESSAGE_MAX_LENGTH ? 'font-bold text-danger' : 'text-sub'
          }`}
        >
          {value.length}/{AI_CHAT_MESSAGE_MAX_LENGTH}
        </p>
      </div>
    </div>
  );
}
