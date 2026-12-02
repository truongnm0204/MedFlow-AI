import { QrCode, RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';

import { RoleQueueList } from '@/shared/components/journey';
import { Button } from '@/shared/ui/button';
import { Pagination } from '@/shared/ui/pagination';

import { WebcamScanModal } from '@/features/scan/components/webcam-scan-modal';

import type {
  DiagnosticQueueEntryItemDto,
  DiagnosticResultEntryItemDto,
} from '../../types/diagnostic.types';
import type { MyRoomQueueTab } from '../../lib/diagnostic-my-room-queue';
import { WorkbenchQueueRows } from './workbench-queue-rows';
import { WorkbenchVerifyList } from './workbench-verify-list';

export type WorkbenchQueueTab = MyRoomQueueTab | 'verify';

export interface WorkbenchQueueTabView {
  id: WorkbenchQueueTab;
  label: string;
  count?: number;
}

interface WorkbenchQueuePanelProps {
  tabs: WorkbenchQueueTabView[];
  activeTab: WorkbenchQueueTab;
  onTabChange: (tab: WorkbenchQueueTab) => void;
  loading: boolean;
  errorText?: string;
  onRetry: () => void;
  entries: DiagnosticQueueEntryItemDto[];
  selectedOrderCode: string | null;
  onSelectOrder: (orderCode: string) => void;
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  keyword: string;
  onKeywordChange: (keyword: string) => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  verify: {
    items: DiagnosticResultEntryItemDto[];
    isLoading: boolean;
    error: unknown;
    onRetry: () => void;
  };
}

export function WorkbenchQueuePanel({
  tabs,
  activeTab,
  onTabChange,
  loading,
  errorText,
  onRetry,
  entries,
  selectedOrderCode,
  onSelectOrder,
  total,
  page,
  pageSize,
  onPageChange,
  keyword,
  onKeywordChange,
  onRefresh,
  isRefreshing,
  verify,
}: WorkbenchQueuePanelProps) {
  const [draftKeyword, setDraftKeyword] = useState(keyword);
  const [scanOpen, setScanOpen] = useState(false);
  const isVerifyTab = activeTab === 'verify';

  const handleScan = (code: string) => {
    const matched = entries.find(
      (entry) => entry.orderCode?.trim().toUpperCase() === code.trim().toUpperCase(),
    );
    if (matched?.orderCode) {
      onSelectOrder(matched.orderCode);
    } else {
      onKeywordChange(code);
      setDraftKeyword(code);
    }
    setScanOpen(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-navy">Hàng đợi phòng tôi</h2>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onRefresh}
          disabled={isRefreshing}
          aria-label="Làm mới hàng đợi phòng tôi"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Làm mới</span>
        </Button>
      </div>

      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          onKeywordChange(draftKeyword.trim());
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search
            className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sub"
            aria-hidden="true"
          />
          <input
            type="search"
            value={draftKeyword}
            onChange={(event) => setDraftKeyword(event.target.value)}
            placeholder="Tìm mã phiếu, số TT, tên BN..."
            aria-label="Tìm trong hàng đợi phòng tôi"
            className="h-8 w-full rounded-lg border border-border bg-white pl-8 pr-2 text-xs text-ink placeholder:text-sub focus:border-primary focus:outline-none"
          />
        </div>
        <Button type="submit" variant="secondary" size="sm">
          Tìm
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label="Quét mã QR"
          onClick={() => setScanOpen(true)}
        >
          <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </form>

      <RoleQueueList
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={(id) => onTabChange(id as WorkbenchQueueTab)}
        loading={isVerifyTab ? false : loading}
        errorText={isVerifyTab ? undefined : errorText}
        onRetry={isVerifyTab ? undefined : onRetry}
        emptyText={
          isVerifyTab
            ? 'Không có kết quả nào đang chờ bạn duyệt.'
            : 'Không có lượt nào trong nhóm trạng thái này.'
        }
      >
        {isVerifyTab ? (
          <WorkbenchVerifyList
            items={verify.items}
            selectedOrderCode={selectedOrderCode}
            isLoading={verify.isLoading}
            error={verify.error}
            onSelect={onSelectOrder}
            onRetry={verify.onRetry}
          />
        ) : entries.length > 0 ? (
          <WorkbenchQueueRows
            entries={entries}
            selectedOrderCode={selectedOrderCode}
            onSelect={onSelectOrder}
          />
        ) : null}
      </RoleQueueList>

      {!isVerifyTab ? (
        <Pagination
          totalItems={total}
          currentPage={page}
          pageSize={pageSize}
          onPageChange={onPageChange}
          itemLabel="lượt"
          className="rounded-lg border border-border bg-white"
        />
      ) : null}

      <WebcamScanModal open={scanOpen} onClose={() => setScanOpen(false)} onScan={handleScan} />
    </div>
  );
}
