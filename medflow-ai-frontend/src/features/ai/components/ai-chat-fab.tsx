import { Sparkles, X } from 'lucide-react';

interface AiChatFabProps {
  isOpen: boolean;
  onToggle: () => void;
}

/** Nút nổi "Hỏi trợ lý" góc phải-dưới, mở/đóng khung chat (mobile-friendly, hit area ≥44px). */
export function AiChatFab({ isOpen, onToggle }: AiChatFabProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      aria-label={isOpen ? 'Đóng khung chat trợ lý AI' : 'Mở khung chat trợ lý AI'}
      className={`fixed bottom-5 right-5 z-40 inline-flex min-h-11 items-center gap-2 rounded-full px-5 py-3 text-sm font-bold text-white shadow-xl shadow-sky-900/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 sm:bottom-6 sm:right-6 ${
        isOpen ? 'bg-navy hover:bg-navy/90' : 'bg-primary hover:bg-primary-dark'
      }`}
    >
      {isOpen ? (
        <X className="h-5 w-5" aria-hidden="true" />
      ) : (
        <Sparkles className="h-5 w-5" aria-hidden="true" />
      )}
      <span>{isOpen ? 'Đóng' : 'Hỏi trợ lý'}</span>
    </button>
  );
}
