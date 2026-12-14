import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';

import { PatientDrawer } from '@/shared/components/journey';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import {
  fetchProtectedFileObjectUrl,
  isProtectedBackendFileUrl,
  openProtectedFile,
} from '@/shared/lib/protected-file';
import { Alert } from '@/shared/ui/alert';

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
  const isProtected = isProtectedBackendFileUrl(url);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !url || !isProtected) {
      setBlobUrl(null);
      setLoadError(null);
      setLoading(false);
      return;
    }

    let active = true;
    let revokeFn: (() => void) | null = null;
    setLoading(true);
    setLoadError(null);

    void fetchProtectedFileObjectUrl(url)
      .then(({ objectUrl, revoke }) => {
        if (!active) {
          revoke();
          return;
        }
        revokeFn = revoke;
        setBlobUrl(objectUrl);
      })
      .catch((error) => {
        if (active) {
          setLoadError(getErrorMessage(error, 'Không thể tải tệp kết quả cận lâm sàng.'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      revokeFn?.();
    };
  }, [open, url, isProtected]);

  const previewSrc = isProtected ? blobUrl : url;

  return (
    <PatientDrawer open={open} onClose={onClose} title={title} subtitle={subtitle}>
      {url ? (
        <div className="space-y-3" data-testid="workbench-pdf-drawer">
          {loadError ? <Alert tone="error">{loadError}</Alert> : null}
          {loading ? (
            <p className="text-xs text-sub" role="status">
              Đang tải tài liệu kết quả...
            </p>
          ) : null}
          {previewSrc ? (
            <iframe
              src={previewSrc}
              title="Tệp kết quả cận lâm sàng"
              className="h-[70vh] w-full rounded-lg border border-border bg-white"
            />
          ) : null}
          <button
            type="button"
            onClick={() => void openProtectedFile(url, subtitle ? `${subtitle}.pdf` : undefined)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary underline underline-offset-2"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Mở tệp trong tab mới
          </button>
        </div>
      ) : (
        <p className="text-xs text-sub">Chỉ định này chưa có tệp kết quả đính kèm.</p>
      )}
    </PatientDrawer>
  );
}
