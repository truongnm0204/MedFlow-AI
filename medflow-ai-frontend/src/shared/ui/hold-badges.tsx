import { Clock } from 'lucide-react';

import {
  formatEstimatedCallLabel,
  formatHoldExpiresLabel,
  isHoldingNow,
} from '@/shared/lib/hold-display';
import { Badge } from '@/shared/ui/badge';

interface HoldBadgesProps {
  /** ISO nullable — giờ dự kiến được gọi (BE contract giữ chỗ). */
  estimatedCallAt?: string | null;
  /** ISO nullable — hết hạn giữ chỗ; đang giữ chỗ khi còn hạn. */
  holdExpiresAt?: string | null;
  /** Cỡ chữ nhỏ hơn cho bề mặt in/phiếu. Mặc định dùng Badge chuẩn. */
  compact?: boolean;
}

/**
 * Chip/badge giờ dự kiến được gọi + trạng thái "Đang giữ chỗ đến HH:mm".
 * Không render gì khi BE chưa trả field (null) hoặc giữ chỗ đã hết hạn.
 * Dùng giờ server qua `isHoldingNow` — KHÔNG `new Date()` thuần.
 */
export function HoldBadges({ estimatedCallAt, holdExpiresAt, compact = false }: HoldBadgesProps) {
  const estimatedLabel = formatEstimatedCallLabel(estimatedCallAt);
  const holding = isHoldingNow(holdExpiresAt);
  const holdLabel = holding ? formatHoldExpiresLabel(holdExpiresAt) : null;

  if (!estimatedLabel && !holdLabel) {
    return null;
  }

  const textSize = compact ? 'text-[10px] px-1.5' : '';

  return (
    <>
      {estimatedLabel && (
        <Badge tone="sky" className={textSize} data-testid="estimated-call-badge">
          Giờ dự kiến: {estimatedLabel}
        </Badge>
      )}
      {holdLabel && (
        <Badge tone="amber" className={textSize} data-testid="hold-active-badge">
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span className="ml-0.5">Đang giữ chỗ đến {holdLabel}</span>
        </Badge>
      )}
    </>
  );
}
