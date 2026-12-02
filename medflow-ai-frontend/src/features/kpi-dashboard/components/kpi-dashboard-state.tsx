import axios from 'axios';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Spinner } from '@/shared/ui/spinner';

function isKpiEndpointUnavailable(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  return error.response?.status === 404 || error.response?.status === 501;
}

interface KpiErrorStateProps {
  error: unknown;
  endpoint: string;
  onRetry: () => void;
}

export function KpiErrorState({ error, endpoint, onRetry }: KpiErrorStateProps) {
  const unavailable = isKpiEndpointUnavailable(error);

  return (
    <Alert tone="error">
      <div className="space-y-2" data-testid="kpi-error-state">
        <p className="text-sm font-semibold">Không tải được dữ liệu KPI</p>
        <p>{getErrorMessage(error, 'Không thể tải dữ liệu KPI từ máy chủ.')}</p>
        {unavailable && (
          <p className="text-[11px]">
            Endpoint <code className="font-mono">{endpoint}</code> chưa sẵn sàng trên môi trường này
            (PROVISIONAL). Không hiển thị số liệu thay thế.
          </p>
        )}
        <Button variant="danger" size="sm" onClick={onRetry}>
          Thử lại
        </Button>
      </div>
    </Alert>
  );
}

interface KpiLoadingStateProps {
  label?: string;
}

export function KpiLoadingState({ label = 'Đang tải dữ liệu KPI...' }: KpiLoadingStateProps) {
  return (
    <Card
      className="flex items-center gap-3 p-6"
      role="status"
      aria-live="polite"
      data-testid="kpi-loading-state"
    >
      <Spinner className="h-5 w-5 text-primary" />
      <span className="text-sm text-sub">{label}</span>
    </Card>
  );
}
