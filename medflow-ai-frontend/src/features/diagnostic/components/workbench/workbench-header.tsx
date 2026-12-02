import { ListFilter, Menu } from 'lucide-react';

interface WorkbenchPointOption {
  id: string;
  label: string;
  count?: number;
}

interface WorkbenchHeaderProps {
  facilityName: string;
  departmentName: string;
  points: WorkbenchPointOption[];
  pointValue: string;
  allPointsLabel: string;
  onPointChange: (value: string) => void;
  onOpenQueue: () => void;
}

export function WorkbenchHeader({
  facilityName,
  departmentName,
  points,
  pointValue,
  allPointsLabel,
  onPointChange,
  onOpenQueue,
}: WorkbenchHeaderProps) {
  return (
    <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-border bg-white px-4 py-2 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <div className="min-w-0">
          <h1 className="truncate text-sm font-bold text-navy">Bàn CLS</h1>
          <p className="truncate text-[11px] text-sub">
            {[facilityName, departmentName].filter(Boolean).join(' • ')}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onOpenQueue}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition-colors hover:bg-canvas xl:hidden"
          aria-label="Mở hàng đợi phòng tôi"
        >
          <Menu className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Hàng đợi</span>
        </button>

        {points.length > 1 ? (
          <div className="flex items-center gap-1.5">
            <ListFilter className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
            <label htmlFor="workbench-point-select" className="sr-only">
              Chọn phòng hoặc điểm phục vụ
            </label>
            <select
              id="workbench-point-select"
              aria-label="Chọn phòng hoặc điểm phục vụ"
              value={pointValue}
              onChange={(event) => onPointChange(event.target.value)}
              className="h-8 max-w-64 rounded-lg border border-border bg-canvas px-2 text-xs font-semibold text-navy focus:border-primary focus:bg-white focus:outline-none"
            >
              <option value="ALL">{allPointsLabel}</option>
              {points.map((point) => (
                <option key={point.id} value={point.id}>
                  {point.label}
                  {typeof point.count === 'number' ? ` • ${point.count} chờ` : ''}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
    </header>
  );
}
