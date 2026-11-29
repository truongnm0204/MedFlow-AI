import { apiClient } from '@/shared/lib/axios';

import type {
  CollectCashPaymentRequest,
  CollectCashPaymentResponse,
  GenerateQrPaymentResponse,
  VisitChargesResponse,
} from '@/features/payment/types/payment.types';

import { extractPharmacyApiError } from './pharmacy.api';

export interface GeneratePharmacyQrPaymentRequest {
  visitChargeIds: number[];
  idempotencyKey?: string | null;
}

function visitChargesPath(visitIdOrCode: string): string {
  return `/pharmacy/visits/${encodeURIComponent(visitIdOrCode.trim())}/charges`;
}

/**
 * Thu tiền tại quầy thuốc — `GET /pharmacy/visits/{idOrCode}/charges`.
 * Dòng `chargeType === 'MEDICINE'` mang thêm thông tin thuốc; `unitPrice` là tổng tiền dòng.
 */
export async function fetchPharmacyVisitChargesApi(
  visitIdOrCode: string,
): Promise<VisitChargesResponse> {
  const trimmed = visitIdOrCode.trim();
  if (!trimmed) {
    throw new Error('Mã lượt khám không được để trống.');
  }
  try {
    const { data } = await apiClient.get<VisitChargesResponse>(visitChargesPath(trimmed));
    return data;
  } catch (error) {
    throw extractPharmacyApiError(error, 'Không thể tải danh sách khoản thu tiền thuốc.');
  }
}

/**
 * Thu tiền mặt tại quầy — `POST /pharmacy/visits/{idOrCode}/payments/cash`.
 * 201 = đã thu; 200 + `isIdempotentReplay = true` = phát lại (vẫn thành công).
 */
export async function collectPharmacyCashPaymentApi(
  visitIdOrCode: string,
  payload: CollectCashPaymentRequest,
): Promise<CollectCashPaymentResponse> {
  const trimmed = visitIdOrCode.trim();
  if (!trimmed) {
    throw new Error('Mã lượt khám không được để trống.');
  }
  if (!payload.visitChargeIds || payload.visitChargeIds.length === 0) {
    throw new Error('Chưa chọn khoản thu tiền thuốc để thanh toán.');
  }
  try {
    const { data } = await apiClient.post<CollectCashPaymentResponse>(
      `/pharmacy/visits/${encodeURIComponent(trimmed)}/payments/cash`,
      {
        visitChargeIds: payload.visitChargeIds,
        idempotencyKey: payload.idempotencyKey,
        ...(payload.notes ? { notes: payload.notes } : {}),
      },
    );
    return data;
  } catch (error) {
    throw extractPharmacyApiError(error, 'Không thể thu tiền mặt tiền thuốc tại quầy.');
  }
}

/**
 * Tạo mã VietQR tại quầy — `POST /pharmacy/visits/{idOrCode}/payments/qr`.
 * 200 = REUSED/ADOPTED, 201 = CREATED.
 */
export async function generatePharmacyQrPaymentApi(
  visitIdOrCode: string,
  payload: GeneratePharmacyQrPaymentRequest,
): Promise<GenerateQrPaymentResponse> {
  const trimmed = visitIdOrCode.trim();
  if (!trimmed) {
    throw new Error('Mã lượt khám không được để trống.');
  }
  if (!payload.visitChargeIds || payload.visitChargeIds.length === 0) {
    throw new Error('Chưa chọn khoản thu tiền thuốc để tạo mã QR.');
  }
  try {
    const { data } = await apiClient.post<GenerateQrPaymentResponse>(
      `/pharmacy/visits/${encodeURIComponent(trimmed)}/payments/qr`,
      {
        visitChargeIds: payload.visitChargeIds,
        ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {}),
      },
    );
    return data;
  } catch (error) {
    throw extractPharmacyApiError(error, 'Không thể tạo mã QR thanh toán tiền thuốc.');
  }
}
