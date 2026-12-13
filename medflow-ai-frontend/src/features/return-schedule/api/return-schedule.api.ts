import { apiClient } from '@/shared/lib/axios';

import type {
  ArriveVisitReturnScheduleRequest,
  CancelVisitReturnScheduleRequest,
  CreateVisitReturnScheduleRequest,
  GetVisitReturnSchedulesParams,
  MarkVisitReturnScheduleNoShowRequest,
  PrintVisitReturnScheduleTicketRequest,
  RescheduleVisitReturnScheduleRequest,
  VisitReturnScheduleDto,
  VisitReturnScheduleListResponseDto,
  VisitReturnScheduleTicketDto,
} from '../types/return-schedule.types';

// Tầng API phiếu hẹn trả kết quả CLS (G5 — #873/#874).
// Base canonical: `/visit-return-schedules` (apiClient đã gắn sẵn tiền tố /api/v1).

const BASE_PATH = '/visit-return-schedules';

function encodeIdOrCode(idOrCode: string): string {
  return encodeURIComponent(idOrCode.trim());
}

function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function toNullableText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function toIsoText(value: unknown, fallback = ''): string {
  if (typeof value === 'string' && value.length > 0) return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  return fallback;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

/** Ánh xạ phòng thủ DTO phiếu hẹn: backend trả camelCase; ép number/DateTime an toàn khi shape lệch. */
export function mapVisitReturnScheduleDto(raw: unknown): VisitReturnScheduleDto {
  const source = (raw ?? {}) as Record<string, unknown>;
  return {
    id: toNumber(source.id),
    scheduleCode: toText(source.scheduleCode),
    hospitalId: toNumber(source.hospitalId),
    visitId: toNumber(source.visitId),
    visitCode: toNullableText(source.visitCode),
    patientId: toNullableNumber(source.patientId),
    patientCode: toNullableText(source.patientCode),
    patientName: toNullableText(source.patientName),
    diagnosticOrderId: toNullableNumber(source.diagnosticOrderId),
    diagnosticOrderCode: toNullableText(source.diagnosticOrderCode),
    expectedResultAt: toIsoText(source.expectedResultAt),
    scheduledReturnAt: toIsoText(source.scheduledReturnAt),
    status: toText(source.status),
    statusLabel: toText(source.statusLabel),
    instructions: toNullableText(source.instructions),
    note: toNullableText(source.note),
    arrivedAt: toNullableText(source.arrivedAt),
    noShowAt: toNullableText(source.noShowAt),
    incompleteAt: toNullableText(source.incompleteAt),
    rescheduleCount: toNumber(source.rescheduleCount),
    createdAt: toIsoText(source.createdAt),
    createdByUserId: toNullableNumber(source.createdByUserId),
    createdByStaffName: toNullableText(source.createdByStaffName),
    lastStatusChangedAt: toNullableText(source.lastStatusChangedAt),
    version: toNumber(source.version),
    incompleteDeadline: toIsoText(source.incompleteDeadline),
    isIncompleteDue: source.isIncompleteDue === true,
    cancelledAt: toNullableText(source.cancelledAt),
    cancelReason: toNullableText(source.cancelReason),
  };
}

/** Ánh xạ phòng thủ dữ liệu in phiếu theo mẫu Baseline IX.4. */
export function mapVisitReturnScheduleTicketDto(raw: unknown): VisitReturnScheduleTicketDto {
  const source = (raw ?? {}) as Record<string, unknown>;
  return {
    ticketTitle: toText(source.ticketTitle, 'PHIẾU HẸN TRẢ KẾT QUẢ CẬN LÂM SÀNG'),
    scheduleCode: toText(source.scheduleCode),
    scanCode: toNullableText(source.scanCode),
    scanUrl: toNullableText(source.scanUrl),
    visitCode: toNullableText(source.visitCode),
    hospitalName: toText(source.hospitalName),
    hospitalAddress: toNullableText(source.hospitalAddress),
    departmentName: toNullableText(source.departmentName),
    patientCode: toText(source.patientCode),
    patientFullName: toText(source.patientFullName),
    dateOfBirth: toNullableText(source.dateOfBirth),
    gender: toNullableText(source.gender),
    phone: toNullableText(source.phone),
    doctorName: toNullableText(source.doctorName),
    doctorTitle: toNullableText(source.doctorTitle),
    orderCodes: toStringArray(source.orderCodes),
    serviceNames: toStringArray(source.serviceNames),
    expectedResultAt: toIsoText(source.expectedResultAt),
    scheduledReturnAt: toIsoText(source.scheduledReturnAt),
    incompleteDeadline: toIsoText(source.incompleteDeadline),
    status: toText(source.status),
    statusLabel: toText(source.statusLabel),
    instructions: toNullableText(source.instructions),
    note: toNullableText(source.note),
    returnLocation: toText(source.returnLocation, 'Quầy Tiếp Đón'),
    createdByStaffName: toNullableText(source.createdByStaffName),
    createdAt: toIsoText(source.createdAt),
    printedAt: toIsoText(source.printedAt),
    copies: Math.max(1, toNumber(source.copies, 1)),
  };
}

function buildListQueryParams(
  params?: GetVisitReturnSchedulesParams,
): Record<string, string | number> | undefined {
  if (!params) return undefined;
  const query: Record<string, string | number> = {};
  if (params.visitId?.trim()) query.visitId = params.visitId.trim();
  if (params.status?.trim()) query.status = params.status.trim();
  if (params.date?.trim()) query.date = params.date.trim();
  if (params.fromDate?.trim()) query.fromDate = params.fromDate.trim();
  if (params.toDate?.trim()) query.toDate = params.toDate.trim();
  if (typeof params.limit === 'number' && Number.isFinite(params.limit)) {
    query.limit = Math.trunc(params.limit);
  }
  return Object.keys(query).length > 0 ? query : undefined;
}

/**
 * Lập phiếu hẹn trả kết quả CLS (`POST /visit-return-schedules`).
 * Nghiệp vụ backend: scheduledReturnAt phải sau hiện tại; expectedResultAt <= scheduledReturnAt;
 * mỗi lượt khám chỉ có tối đa 1 phiếu hẹn ACTIVE.
 */
export async function createReturnSchedule(
  payload: CreateVisitReturnScheduleRequest,
): Promise<VisitReturnScheduleDto> {
  const { data } = await apiClient.post<VisitReturnScheduleDto>(BASE_PATH, payload);
  return mapVisitReturnScheduleDto(data);
}

/** Danh sách phiếu hẹn trả kết quả (`GET /visit-return-schedules`) — worklist màn hẹn. */
export async function fetchReturnSchedules(
  params?: GetVisitReturnSchedulesParams,
): Promise<VisitReturnScheduleListResponseDto> {
  const queryParams = buildListQueryParams(params);
  const { data } = await apiClient.get<VisitReturnScheduleListResponseDto>(
    BASE_PATH,
    queryParams ? { params: queryParams } : undefined,
  );
  const rawItems = Array.isArray(data?.items) ? data.items : [];
  return {
    items: rawItems.map((item) => mapVisitReturnScheduleDto(item)),
    total: toNumber(data?.total, rawItems.length),
  };
}

/** Chi tiết một phiếu hẹn (`GET /visit-return-schedules/{idOrCode}`). */
export async function fetchReturnSchedule(idOrCode: string): Promise<VisitReturnScheduleDto> {
  const { data } = await apiClient.get<VisitReturnScheduleDto>(
    `${BASE_PATH}/${encodeIdOrCode(idOrCode)}`,
  );
  return mapVisitReturnScheduleDto(data);
}

/** Đổi lịch hẹn quay lại (`PATCH /visit-return-schedules/{idOrCode}/reschedule`). */
export async function rescheduleReturnSchedule(
  idOrCode: string,
  payload: RescheduleVisitReturnScheduleRequest,
): Promise<VisitReturnScheduleDto> {
  const { data } = await apiClient.patch<VisitReturnScheduleDto>(
    `${BASE_PATH}/${encodeIdOrCode(idOrCode)}/reschedule`,
    payload,
  );
  return mapVisitReturnScheduleDto(data);
}

/** Ghi nhận bệnh nhân đã quay lại theo hẹn (`POST /visit-return-schedules/{idOrCode}/arrive`). */
export async function arriveReturnSchedule(
  idOrCode: string,
  note?: string,
): Promise<VisitReturnScheduleDto> {
  const payload: ArriveVisitReturnScheduleRequest = note?.trim() ? { note: note.trim() } : {};
  const { data } = await apiClient.post<VisitReturnScheduleDto>(
    `${BASE_PATH}/${encodeIdOrCode(idOrCode)}/arrive`,
    payload,
  );
  return mapVisitReturnScheduleDto(data);
}

/** Đánh dấu bệnh nhân không quay lại (`POST /visit-return-schedules/{idOrCode}/no-show`). */
export async function noShowReturnSchedule(
  idOrCode: string,
  reason?: string,
): Promise<VisitReturnScheduleDto> {
  const payload: MarkVisitReturnScheduleNoShowRequest = reason?.trim()
    ? { reason: reason.trim() }
    : {};
  const { data } = await apiClient.post<VisitReturnScheduleDto>(
    `${BASE_PATH}/${encodeIdOrCode(idOrCode)}/no-show`,
    payload,
  );
  return mapVisitReturnScheduleDto(data);
}

/** Dữ liệu in phiếu hẹn trả kết quả theo Baseline IX.4 (`GET /visit-return-schedules/{idOrCode}/ticket`). */
export async function fetchReturnScheduleTicket(
  idOrCode: string,
): Promise<VisitReturnScheduleTicketDto> {
  const { data } = await apiClient.get<VisitReturnScheduleTicketDto>(
    `${BASE_PATH}/${encodeIdOrCode(idOrCode)}/ticket`,
  );
  return mapVisitReturnScheduleTicketDto(data);
}

/**
 * Ghi audit in phiếu + nhận dữ liệu in (`POST /visit-return-schedules/{idOrCode}/print`).
 * Việc in phiếu KHÔNG tạo lịch hẹn khám mới và KHÔNG đóng lượt khám — đây thuần túy là chứng từ.
 * FE chỉ được gọi `window.print()` sau khi audit này thành công.
 */
export async function printReturnSchedule(
  idOrCode: string,
  copies?: number,
): Promise<VisitReturnScheduleTicketDto> {
  const payload: PrintVisitReturnScheduleTicketRequest =
    typeof copies === 'number' && Number.isFinite(copies) ? { copies: Math.trunc(copies) } : {};
  const { data } = await apiClient.post<VisitReturnScheduleTicketDto>(
    `${BASE_PATH}/${encodeIdOrCode(idOrCode)}/print`,
    payload,
  );
  return mapVisitReturnScheduleTicketDto(data);
}

/**
 * Huỷ phiếu hẹn trả kết quả (#1007 — `POST /visit-return-schedules/{idOrCode}/cancel`).
 * TODO-confirm: backend đợt 3 CHƯA chốt tên resource (`followup-slips` vs `visit-return-schedules`);
 * đang dùng canonical `/visit-return-schedules` theo controller hiện hữu — xác nhận lại với PM/BE.
 * Contract: chỉ huỷ được khi SCHEDULED/RESCHEDULED; 409 [INVALID_STATE] khi ARRIVED/CANCELLED/COMPLETED.
 */
export async function cancelReturnSchedule(
  idOrCode: string,
  payload: CancelVisitReturnScheduleRequest,
): Promise<VisitReturnScheduleDto> {
  const body: CancelVisitReturnScheduleRequest = {
    reason: payload.reason.trim(),
    ...(payload.note?.trim() ? { note: payload.note.trim() } : {}),
  };
  const { data } = await apiClient.post<VisitReturnScheduleDto>(
    `${BASE_PATH}/${encodeIdOrCode(idOrCode)}/cancel`,
    body,
  );
  return mapVisitReturnScheduleDto(data);
}
