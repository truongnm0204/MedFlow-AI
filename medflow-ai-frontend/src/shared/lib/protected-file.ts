import { apiClient } from './axios';

export interface DiagnosticResultFileItem {
  fileId: number;
  diagnosticOrderId: number;
  orderCode?: string | null;
  diagnosticResultId?: number | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256?: string | null;
  uploadedByUserId?: number | null;
  uploadedAt: string;
  status: string;
  note?: string | null;
}

export function buildDiagnosticResultFileContentUrl(fileId: number): string {
  return `/api/v1/diagnostic/result-files/${fileId}/content`;
}

export function isProtectedBackendFileUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith('/api/v1/diagnostic/result-files/') ||
    trimmed.startsWith('/diagnostic/result-files/') ||
    (trimmed.startsWith('/api/v1/diagnostic/results/') && trimmed.endsWith('/report-file')) ||
    (trimmed.startsWith('/diagnostic/results/') && trimmed.endsWith('/report-file')) ||
    (trimmed.startsWith('/api/v1/diagnostic/orders/') && trimmed.endsWith('/report-file')) ||
    (trimmed.startsWith('/diagnostic/orders/') && trimmed.endsWith('/report-file'))
  );
}

export function toApiClientPath(url: string): string {
  const trimmed = url.trim();
  if (trimmed.toLowerCase().startsWith('/api/v1/')) {
    return trimmed.slice('/api/v1'.length);
  }
  return trimmed;
}

export function formatFileSizeBytes(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return '0 B';
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function fetchProtectedFileObjectUrl(url: string): Promise<{
  objectUrl: string;
  mimeType: string;
  revoke: () => void;
}> {
  const response = await apiClient.get<Blob>(toApiClientPath(url), {
    responseType: 'blob',
  });
  const blob = response.data instanceof Blob ? response.data : new Blob([response.data]);
  const objectUrl = URL.createObjectURL(blob);
  return {
    objectUrl,
    mimeType: blob.type || 'application/octet-stream',
    revoke: () => URL.revokeObjectURL(objectUrl),
  };
}

export async function openProtectedFile(url: string, fileName?: string | null): Promise<void> {
  if (!isProtectedBackendFileUrl(url)) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  const { objectUrl, revoke } = await fetchProtectedFileObjectUrl(url);
  const opened = window.open(objectUrl, '_blank', 'noopener,noreferrer');
  if (!opened) {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName?.trim() || 'ket-qua-can-lam-sang';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
  window.setTimeout(revoke, 60_000);
}

export async function downloadProtectedFile(url: string, fileName?: string | null): Promise<void> {
  if (!isProtectedBackendFileUrl(url)) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  const { objectUrl, revoke } = await fetchProtectedFileObjectUrl(url);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName?.trim() || 'ket-qua-can-lam-sang';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(revoke, 60_000);
}
