import axios from 'axios';

import { apiClient } from '@/shared/lib/axios';

import type {
  MarkNotCollectedPayload,
  NotCollectedActor,
  NotCollectedResult,
} from '../types/not-collected.types';

const PATH_BY_ACTOR: Record<NotCollectedActor, string> = {
  patient: '/patients/me/prescriptions',
  pharmacy: '/pharmacy/prescriptions',
};

export const REASON_REQUIRED_CODE = 'REASON_REQUIRED';
export const PRESCRIPTION_NOT_COLLECTABLE_CODE = 'PRESCRIPTION_NOT_COLLECTABLE';

export class NotCollectedError extends Error {
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'NotCollectedError';
    this.status = status;
    this.code = code;
  }
}

interface ProblemDetailsWithCode {
  code?: unknown;
  detail?: unknown;
  title?: unknown;
  message?: unknown;
}

function toNotCollectedError(error: unknown): NotCollectedError {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error
      ? new NotCollectedError(error.message)
      : new NotCollectedError('Không thể cập nhật trạng thái đơn thuốc.');
  }

  const status = error.response?.status;
  const body = error.response?.data as ProblemDetailsWithCode | undefined;
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : undefined;

  if (code === REASON_REQUIRED_CODE) {
    return new NotCollectedError(
      'Vui lòng nhập lý do không lấy thuốc (tối thiểu 5 ký tự).',
      status,
      code,
    );
  }
  if (code === PRESCRIPTION_NOT_COLLECTABLE_CODE) {
    return new NotCollectedError(
      'Đơn thuốc đã được phát hoặc đã đóng, không thể đánh dấu không lấy thuốc.',
      status,
      code,
    );
  }
  if (status === 403) {
    return new NotCollectedError('Bạn không có quyền thực hiện thao tác này.', status, code);
  }
  if (status === 404) {
    return new NotCollectedError('Không tìm thấy đơn thuốc.', status, code);
  }

  const detail =
    (typeof body?.detail === 'string' && body.detail.trim()) ||
    (typeof body?.message === 'string' && body.message.trim()) ||
    (typeof body?.title === 'string' && body.title.trim()) ||
    '';
  return new NotCollectedError(detail || 'Không thể cập nhật trạng thái đơn thuốc.', status, code);
}

/**
 * Đánh dấu bệnh nhân không lấy thuốc tại viện.
 * - Dược: `POST /pharmacy/prescriptions/{idOrCode}/not-collected`
 * - Bệnh nhân: `POST /patients/me/prescriptions/{idOrCode}/not-collected`
 */
export async function markPrescriptionNotCollected(
  actor: NotCollectedActor,
  idOrCode: string,
  payload: MarkNotCollectedPayload,
): Promise<NotCollectedResult> {
  const identifier = idOrCode.trim();
  if (!identifier) {
    throw new NotCollectedError('Mã đơn thuốc không hợp lệ.');
  }

  try {
    const { data } = await apiClient.post<NotCollectedResult>(
      `${PATH_BY_ACTOR[actor]}/${encodeURIComponent(identifier)}/not-collected`,
      {
        reason: payload.reason.trim(),
        note: payload.note?.trim() || null,
      },
    );
    return data;
  } catch (error) {
    throw toNotCollectedError(error);
  }
}

export function notCollectedErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : 'Không thể cập nhật trạng thái đơn thuốc.';
}
