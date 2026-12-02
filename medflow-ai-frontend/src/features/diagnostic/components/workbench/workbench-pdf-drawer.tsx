import { ExternalLink } from 'lucide-react';

import { PatientDrawer } from '@/shared/components/journey';

interface WorkbenchPdfDrawerProps {
  open: boolean;
  url: string;
  title?: string;
  subtitle?: string;
  onClose: () => void;
}

export function WorkbenchPdfDrawer({
  open,
  url,
  title = 'Tài liệu kết quả',
  subtitle,
  onClose,
}: WorkbenchPdfDrawerProps) {
  return (
    <PatientDrawer open={open} onClose={onClose} title={title} subtitle={subtitle}>
      {url ? (
        <div className="space-y-3" data-testid="workbench-pdf-drawer">
          <iframe
            src={url}
            title="Tệp kết quả cận lâm sàng"
            className="h-[70vh] w-full rounded-lg border border-border bg-white"
          />
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary underline underline-offset-2"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Mở tệp trong tab mới
          </a>
        </div>
      ) : (
        <p className="text-xs text-sub">Chỉ định này chưa có tệp kết quả đính kèm.</p>
      )}
    </PatientDrawer>
  );
}
