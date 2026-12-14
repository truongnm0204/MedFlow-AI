import { Eye, FileDown, FileText, Trash2, Upload } from 'lucide-react';
import { useId, useRef, useState } from 'react';

import { getErrorMessage } from '@/shared/lib/get-error-message';
import {
  buildDiagnosticResultFileContentUrl,
  downloadProtectedFile,
  formatFileSizeBytes,
  openProtectedFile,
} from '@/shared/lib/protected-file';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';

import {
  useDeleteDiagnosticResultFile,
  useDiagnosticResultFiles,
  useUploadDiagnosticResultFiles,
} from '../hooks/use-diagnostic-result-entry';
import type { DiagnosticResultFileDto } from '../types/diagnostic-result-entry.types';

const MAX_FILES_PER_UPLOAD = 5;
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_EXTENSIONS = /\.(pdf|jpe?g|png)$/i;

export interface DiagnosticResultFileUploaderProps {
  orderCode: string;
  initialFiles?: DiagnosticResultFileDto[] | null;
  legacyReportFileUrl?: string | null;
  disabled?: boolean;
  label?: string;
  helperText?: string;
  onSyncReportFileUrl?: (nextUrl: string) => void;
}

function validateSelectedFiles(files: File[]): string | null {
  if (files.length === 0) return null;
  if (files.length > MAX_FILES_PER_UPLOAD) {
    return `Mỗi lượt chỉ được tải lên tối đa ${MAX_FILES_PER_UPLOAD} tệp.`;
  }
  for (const file of files) {
    const mimeValid = file.type ? ALLOWED_MIME_TYPES.has(file.type.toLowerCase()) : false;
    const extValid = ALLOWED_EXTENSIONS.test(file.name);
    if (!mimeValid && !extValid) {
      return `Tệp "${file.name}" không phải định dạng PDF, JPG hoặc PNG hợp lệ.`;
    }
    if (file.size <= 0) {
      return `Tệp "${file.name}" rỗng.`;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      return `Tệp "${file.name}" vượt quá dung lượng tối đa 10 MB.`;
    }
  }
  return null;
}

export function DiagnosticResultFileUploader({
  orderCode,
  initialFiles,
  legacyReportFileUrl,
  disabled = false,
  label = 'Tệp kết quả đính kèm (PDF/JPG/PNG — tùy chọn)',
  helperText,
  onSyncReportFileUrl,
}: DiagnosticResultFileUploaderProps) {
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const filesQuery = useDiagnosticResultFiles(orderCode, Boolean(orderCode));
  const uploadMutation = useUploadDiagnosticResultFiles();
  const deleteMutation = useDeleteDiagnosticResultFile();

  const files = filesQuery.data?.files ?? initialFiles ?? [];
  const isBusy = disabled || uploadMutation.isPending || deleteMutation.isPending;

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (selected.length === 0) return;

    const validationError = validateSelectedFiles(selected);
    if (validationError) {
      setLocalError(validationError);
      return;
    }

    setLocalError(null);
    try {
      const response = await uploadMutation.mutateAsync({ idOrCode: orderCode, files: selected });
      const latest = response.files[0] ?? files[0];
      if (latest) {
        onSyncReportFileUrl?.(buildDiagnosticResultFileContentUrl(latest.fileId));
      }
    } catch (error) {
      setLocalError(getErrorMessage(error, 'Không thể tải tệp kết quả cận lâm sàng lên hệ thống.'));
    }
  };

  const handleDelete = async (file: DiagnosticResultFileDto) => {
    setLocalError(null);
    try {
      await deleteMutation.mutateAsync({ fileId: file.fileId, orderCode });
      const remaining = files.filter((item) => item.fileId !== file.fileId);
      const nextLatest = remaining[0];
      onSyncReportFileUrl?.(
        nextLatest ? buildDiagnosticResultFileContentUrl(nextLatest.fileId) : '',
      );
    } catch (error) {
      setLocalError(getErrorMessage(error, 'Không thể xóa tệp kết quả đính kèm lúc này.'));
    }
  };

  const handleOpenOrDownload = async (url: string, fileName: string, mode: 'open' | 'download') => {
    setLocalError(null);
    try {
      if (mode === 'open') {
        await openProtectedFile(url, fileName);
      } else {
        await downloadProtectedFile(url, fileName);
      }
    } catch (error) {
      setLocalError(getErrorMessage(error, 'Không thể tải tệp kết quả cận lâm sàng.'));
    }
  };

  const hasLegacyOnlyUrl =
    files.length === 0 &&
    Boolean(legacyReportFileUrl?.trim()) &&
    !legacyReportFileUrl!.trim().toLowerCase().startsWith('/api/v1/diagnostic/result-files/');

  return (
    <div className="space-y-2" data-testid="diagnostic-result-file-uploader">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={inputId} className="block text-[11px] font-semibold text-navy">
          {label}
          {helperText ? <span className="font-normal text-sub"> {helperText}</span> : null}
        </label>
        <span className="text-[10px] text-sub">Tối đa 5 tệp/lượt • 10 MB/tệp</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border bg-white px-3 py-2.5">
        <input
          ref={fileInputRef}
          id={inputId}
          type="file"
          aria-label="Tải tệp kết quả đính kèm"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          multiple
          disabled={isBusy}
          onChange={(event) => void handleFileChange(event)}
          className="sr-only"
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={uploadMutation.isPending}
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
          data-testid="upload-result-file-button"
        >
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{uploadMutation.isPending ? 'Đang tải tệp...' : 'Chọn tệp để tải lên'}</span>
        </Button>
        <span className="text-[11px] text-sub">
          Hỗ trợ PDF, JPG, PNG. Tệp được đồng bộ cho Bác sĩ &amp; Bệnh nhân sau khi duyệt kết quả.
        </span>
      </div>

      {localError ? <Alert tone="error">{localError}</Alert> : null}

      {files.length > 0 ? (
        <ul className="space-y-1.5" data-testid="uploaded-result-files-list">
          {files.map((file) => {
            const contentUrl = buildDiagnosticResultFileContentUrl(file.fileId);
            return (
              <li
                key={file.fileId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-white px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-navy">{file.fileName}</p>
                    <p className="text-[10px] text-sub">
                      {formatFileSizeBytes(file.sizeBytes)} • {file.mimeType}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleOpenOrDownload(contentUrl, file.fileName, 'open')}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas px-2 py-1 text-[11px] font-medium text-navy transition-colors hover:bg-slate-100"
                    aria-label={`Xem tệp ${file.fileName}`}
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Xem</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenOrDownload(contentUrl, file.fileName, 'download')}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas px-2 py-1 text-[11px] font-medium text-navy transition-colors hover:bg-slate-100"
                    aria-label={`Tải xuống tệp ${file.fileName}`}
                  >
                    <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tải</span>
                  </button>
                  {!disabled ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(file)}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60"
                      aria-label={`Xóa tệp ${file.fileName}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Xóa</span>
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : hasLegacyOnlyUrl ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-white px-3 py-2 text-xs">
          <span className="truncate font-mono text-[11px] text-sub">
            Tệp đính kèm hiện có: {legacyReportFileUrl}
          </span>
          <button
            type="button"
            onClick={() =>
              void handleOpenOrDownload(
                legacyReportFileUrl!,
                `ket-qua-${orderCode}.pdf`,
                'download',
              )
            }
            className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas px-2 py-1 text-[11px] font-medium text-navy hover:bg-slate-100"
          >
            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tải tệp</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
