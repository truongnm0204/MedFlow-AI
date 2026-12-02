import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

export interface RoleQueueTab {
  id: string;
  label: string;
  count?: number;
}

export interface RoleQueueListProps {
  tabs: RoleQueueTab[];
  activeTab: string;
  onTabChange: (id: string) => void;
  children?: ReactNode;
  emptyText?: string;
  loading?: boolean;
  errorText?: string;
  onRetry?: () => void;
}

/**
 * Khung cột trái "hàng đợi của tôi": tab trạng thái + số đếm, trạng thái rỗng/lỗi thật.
 * Không tự sinh dữ liệu khi API lỗi hoặc chưa có lượt.
 */
export function RoleQueueList({
  tabs,
  activeTab,
  onTabChange,
  children,
  emptyText = 'Không có lượt nào trong hàng đợi.',
  loading = false,
  errorText,
  onRetry,
}: RoleQueueListProps) {
  const hasChildren = children !== null && children !== undefined;

  return (
    <section
      aria-label="Hàng đợi của tôi"
      data-testid="role-queue-list"
      className="rounded-2xl border border-border bg-white shadow-sm"
    >
      <div
        role="tablist"
        aria-label="Hàng đợi của tôi"
        className="flex gap-1 overflow-x-auto border-b border-border px-2 pt-2"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`queue-tab-${tab.id}`}
              aria-selected={isActive}
              aria-controls="queue-tab-panel"
              data-testid={`queue-tab-${tab.id}`}
              onClick={() => onTabChange(tab.id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-t-lg border-b-2 px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                isActive
                  ? 'border-primary text-primary'
                  : 'border-transparent text-sub hover:bg-canvas hover:text-ink'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' ? (
                <Badge tone={isActive ? 'sky' : 'slate'}>{tab.count}</Badge>
              ) : null}
            </button>
          );
        })}
      </div>

      <div
        id="queue-tab-panel"
        role="tabpanel"
        aria-labelledby={`queue-tab-${activeTab}`}
        className="p-4"
      >
        {loading ? (
          <div
            role="status"
            data-testid="role-queue-loading"
            className="rounded-xl border border-border bg-canvas px-4 py-6 text-center text-xs font-medium text-sub"
          >
            Đang tải hàng đợi...
          </div>
        ) : errorText ? (
          <div className="space-y-2">
            <Alert tone="error">{errorText}</Alert>
            {onRetry ? (
              <Button variant="secondary" size="md" type="button" onClick={onRetry}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Thử lại</span>
              </Button>
            ) : null}
          </div>
        ) : hasChildren ? (
          children
        ) : (
          <p
            data-testid="role-queue-empty"
            className="rounded-xl border border-dashed border-border bg-canvas px-4 py-6 text-center text-xs text-sub"
          >
            {emptyText}
          </p>
        )}
      </div>
    </section>
  );
}
