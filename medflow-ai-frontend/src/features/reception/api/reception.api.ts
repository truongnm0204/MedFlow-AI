import axios from 'axios';

import { apiClient } from '@/shared/lib/axios';
import { isValidIsoDate, parseVnToIso } from '@/shared/lib/dob';

import type { VisitPurpose } from '../constants/visit-purpose';
import type {
  AssignDoctorPayload,
  AssignDoctorResult,
  DoctorWorkloadItem,
  VisitPatientSummary,
} from '../types/assign-doctor.types';
import type { AvailableRoomItem } from '../types/assign-room.types';
import type {
  CheckInExaminationFee,
  CheckInFormData,
  CheckInSuccessResult,
  ReceptionAppointmentDetail,
} from '../types/checkin.types';
import type { PatientSearchResultItem } from '../types/patient-search.types';
import { isElevatedPriority, isPriorityCode } from '@/shared/lib/priority';
import type {
  ReceptionStats,
  ReceptionUpcomingAppointment,
  ReceptionUpcomingAppointmentsResponse,
} from '../types/reception.types';
import type {
  ClinicalPriority,
  CreatedWalkInVisitResult,
  PaymentMethod,
  WalkInDepartment,
  WalkInPatient,
} from '../types/walk-in-visit.types';

// --- Search ----------------------------------------------------------------

interface TodayAppointmentDto {
  id: number;
  time: string;
  /** Contract A4 dự kiến; API hiện tại có thể chưa trả. */
  appointmentDate?: string | null;
  scheduledAt?: string | null;
  isLate?: boolean;
  lateMinutes?: number | null;
  lateAfter?: string | null;
  slotEndsAt?: string | null;
  checkInOpensAt?: string | null;
  checkInClosesAt?: string | null;
  checkInWindowClosed?: boolean | null;
  timeRange?: string | null;
  doctorName: string;
  department: string;
  roomName: string;
  status: string;
}

interface PatientSearchItemDto {
  id: number;
  patientCode: string;
  fullName: string;
  gender: string | null;
  dateOfBirth: string | null;
  identityCardMasked: string | null;
  phone: string | null;
  address: string | null;
  todayAppointment: TodayAppointmentDto | null;
  totalPastVisits: number;
}

interface ReceptionDashboardSummaryDto {
  waitingCheckIn: number;
  inQueue: number;
  inConsultation: number;
  completedToday: number;
}

interface SearchPatientsResponseDto {
  items: PatientSearchItemDto[];
  totalCount: number;
  page: number;
  pageSize: number;
  counts: { all: number; hasAppointment: number; checkedIn: number; noAppointment: number };
  dashboardSummary?: ReceptionDashboardSummaryDto | null;
}

export interface ReceptionSearchParams {
  query?: string;
  tab?: string;
  page?: number;
  pageSize?: number;
}

export interface ReceptionSearchResult {
  items: PatientSearchResultItem[];
  counts: { all: number; hasAppointment: number; checkedIn: number; noAppointment: number };
  totalCount: number;
  dashboardSummary: ReceptionStats | null;
}

function mapDashboardSummary(
  raw?: Partial<ReceptionDashboardSummaryDto> | null,
): ReceptionStats | null {
  if (
    !raw ||
    typeof raw.waitingCheckIn !== 'number' ||
    typeof raw.inQueue !== 'number' ||
    typeof raw.inConsultation !== 'number' ||
    typeof raw.completedToday !== 'number'
  ) {
    return null;
  }

  return {
    waitingCheckIn: raw.waitingCheckIn,
    inQueue: raw.inQueue,
    inConsultation: raw.inConsultation,
    completedToday: raw.completedToday,
  };
}

const APPOINTMENT_STATUS_MAP: Record<
  string,
  'BOOKED' | 'CHECKED_IN' | 'CANCELLED' | 'IN_CONSULTATION'
> = {
  BOOKED: 'BOOKED',
  CONFIRMED: 'BOOKED',
  PENDING: 'BOOKED',
  CHECKED_IN: 'CHECKED_IN',
  CANCELLED: 'CANCELLED',
  NO_SHOW: 'CANCELLED',
  IN_CONSULTATION: 'IN_CONSULTATION',
  IN_PROGRESS: 'IN_CONSULTATION',
};

export function mapSearchItem(dto: PatientSearchItemDto): PatientSearchResultItem {
  const appointment = dto.todayAppointment;
  return {
    id: String(dto.id),
    patientCode: dto.patientCode,
    fullName: dto.fullName,
    gender: dto.gender === 'MALE' || dto.gender === 'FEMALE' ? dto.gender : 'OTHER',
    dateOfBirth: dto.dateOfBirth ?? '',
    identityCard: dto.identityCardMasked ?? '',
    phoneNumber: dto.phone ?? '',
    healthInsuranceNumber: undefined,
    address: dto.address ?? '',
    totalPastVisits: dto.totalPastVisits,
    todayAppointment: appointment
      ? {
          id: String(appointment.id),
          time: appointment.time,
          appointmentDate: appointment.appointmentDate ?? null,
          scheduledAt: appointment.scheduledAt ?? null,
          isLate: appointment.isLate ?? false,
          lateMinutes: typeof appointment.lateMinutes === 'number' ? appointment.lateMinutes : null,
          lateAfter: appointment.lateAfter,
          slotEndsAt: appointment.slotEndsAt,
          checkInOpensAt: appointment.checkInOpensAt,
          checkInClosesAt: appointment.checkInClosesAt,
          checkInWindowClosed: appointment.checkInWindowClosed,
          timeRange: appointment.timeRange ?? appointment.time,
          doctorName: appointment.doctorName,
          department: appointment.department,
          roomName: appointment.roomName,
          status: APPOINTMENT_STATUS_MAP[appointment.status?.toUpperCase()] ?? 'BOOKED',
        }
      : undefined,
  };
}

export async function searchReceptionPatients(
  params: ReceptionSearchParams,
): Promise<ReceptionSearchResult> {
  const { data } = await apiClient.get<SearchPatientsResponseDto>('/reception/patients/search', {
    params: {
      query: params.query ?? '',
      tab: params.tab ?? 'ALL',
      page: params.page ?? 1,
      pageSize: params.pageSize ?? 20,
    },
  });
  return {
    items: (data.items ?? []).map(mapSearchItem),
    counts: data.counts ?? { all: 0, hasAppointment: 0, checkedIn: 0, noAppointment: 0 },
    totalCount: data.totalCount ?? 0,
    dashboardSummary: mapDashboardSummary(data.dashboardSummary),
  };
}

export async function fetchReceptionDashboardSummary(): Promise<ReceptionStats | null> {
  const { data } = await apiClient.get<Partial<ReceptionDashboardSummaryDto>>(
    '/reception/dashboard-summary',
  );
  return mapDashboardSummary(data);
}

/** Lịch hẹn sắp tới (mặc định 7 ngày, server đã sắp theo scheduledAt tăng dần). */
export async function fetchReceptionUpcomingAppointments(
  days?: number,
): Promise<ReceptionUpcomingAppointmentsResponse> {
  const { data } = days
    ? await apiClient.get<ReceptionUpcomingAppointmentsResponse>(
        '/reception/upcoming-appointments',
        { params: { days } },
      )
    : await apiClient.get<ReceptionUpcomingAppointmentsResponse>(
        '/reception/upcoming-appointments',
      );
  return {
    ...data,
    items: (data.items ?? []).map((item): ReceptionUpcomingAppointment => ({
      ...item,
      status: APPOINTMENT_STATUS_MAP[item.status?.toUpperCase()] ?? item.status ?? '',
    })),
  };
}

// --- Check-in --------------------------------------------------------------

/** Chi tiết lịch hẹn cho lễ tân — nhận id số hoặc appointmentCode. */
export async function fetchReceptionAppointmentDetailApi(
  idOrCode: string | number,
): Promise<ReceptionAppointmentDetail> {
  const cleanId = String(idOrCode).trim();
  if (!cleanId) {
    throw new Error('Mã lịch hẹn không hợp lệ.');
  }

  const { data } = await apiClient.get<ReceptionAppointmentDetail>(
    `/reception/appointments/${encodeURIComponent(cleanId)}`,
  );
  return data;
}

interface CheckInExaminationFeeDto {
  chargeId?: number | string | null;
  amount?: number | null;
  currency?: string | null;
  outstandingAmount?: number | null;
}

interface CheckInResponseDto {
  visitId?: number | string | null;
  visitCode?: string | null;
  ticketNo?: string | null;
  queueNumber?: number | null;
  priority?: string | null;
  patientCode?: string | null;
  patientName?: string | null;
  departmentName?: string | null;
  roomName?: string | null;
  doctorName?: string | null;
  waitingCountBefore?: number | null;
  estimatedWaitMinutes?: number | null;
  checkedInAt?: string | null;
  nextStepInstructions?: string[] | null;
  visitPurpose?: string | null;
  followUpOfVisitId?: number | null;
  visitStatus?: string | null;
  isExaminationFeePaid?: boolean | null;
  examinationFee?: CheckInExaminationFeeDto | null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Contract add: `{chargeId, amount, currency}`; thiếu/sai kiểu -> null, không throw. */
function mapExaminationFee(value: unknown): CheckInExaminationFee | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const rawChargeId = record.chargeId;
  const chargeId =
    typeof rawChargeId === 'number' && Number.isFinite(rawChargeId)
      ? rawChargeId
      : stringOrNull(rawChargeId);
  const amount = finiteNumberOrNull(record.amount);
  const currency = stringOrNull(record.currency)?.toUpperCase() ?? null;
  const outstandingAmount = finiteNumberOrNull(record.outstandingAmount);
  if (chargeId === null && amount === null && currency === null && outstandingAmount === null) {
    return null;
  }
  return { chargeId, amount, currency, outstandingAmount };
}

function mapCheckInResponse(data: CheckInResponseDto): CheckInSuccessResult {
  const normalizedPriority = data.priority?.toUpperCase() ?? '';
  return {
    visitId: data.visitId != null ? String(data.visitId) : '',
    visitCode: stringOrNull(data.visitCode) ?? undefined,
    ticketNo: stringOrNull(data.ticketNo),
    patientName: stringOrNull(data.patientName) ?? '',
    patientCode: stringOrNull(data.patientCode) ?? undefined,
    roomName: stringOrNull(data.roomName) ?? '',
    departmentName: stringOrNull(data.departmentName) ?? undefined,
    doctorName: stringOrNull(data.doctorName) ?? '',
    checkedInAt: stringOrNull(data.checkedInAt) ?? '',
    priority: isPriorityCode(normalizedPriority) ? normalizedPriority : 'NORMAL',
    queueNumber: finiteNumberOrNull(data.queueNumber) ?? undefined,
    waitingCountBefore: finiteNumberOrNull(data.waitingCountBefore) ?? undefined,
    estimatedWaitMinutes: finiteNumberOrNull(data.estimatedWaitMinutes) ?? undefined,
    nextStepInstructions: Array.isArray(data.nextStepInstructions)
      ? data.nextStepInstructions.filter((item): item is string => typeof item === 'string')
      : [],
    visitPurpose: stringOrNull(data.visitPurpose) ?? undefined,
    followUpOfVisitId: finiteNumberOrNull(data.followUpOfVisitId),
    visitStatus: stringOrNull(data.visitStatus),
    isExaminationFeePaid:
      typeof data.isExaminationFeePaid === 'boolean' ? data.isExaminationFeePaid : null,
    examinationFee: mapExaminationFee(data.examinationFee),
  };
}

export async function checkInScheduledPatient(
  appointmentIdOrCode: string,
  form: CheckInFormData,
): Promise<CheckInSuccessResult> {
  const { data } = await apiClient.post<CheckInResponseDto>(
    `/reception/appointments/${encodeURIComponent(appointmentIdOrCode)}/check-in`,
    {
      reasonForVisit: form.reasonForVisit,
      isIdentityVerified: form.isIdentityVerified,
      priority: form.priority,
      priorityVerificationConfirmed: isElevatedPriority(form.priority)
        ? form.priorityVerificationConfirmed === true
        : false,
      ...(form.visitPurpose ? { visitPurpose: form.visitPurpose } : {}),
    },
  );

  return mapCheckInResponse(data);
}

export async function fetchCheckInResult(
  appointmentIdOrCode: string,
): Promise<CheckInSuccessResult> {
  const { data } = await apiClient.get<CheckInResponseDto>(
    `/reception/appointments/${encodeURIComponent(appointmentIdOrCode)}/check-in-result`,
  );
  return mapCheckInResponse(data);
}

// --- Walk-in ---------------------------------------------------------------

interface WalkInServiceDto {
  id: number;
  code: string;
  name: string;
  price: number | null;
  priceFormatted: string;
  hasEffectivePrice?: boolean;
}

interface WalkInDepartmentDto {
  id: number;
  code: string;
  name: string;
  location: string;
  services: WalkInServiceDto[];
}

interface WalkInCatalogDto {
  hospitalId: number;
  hospitalName: string;
  departments: WalkInDepartmentDto[];
  symptomOptions: string[];
}

export interface WalkInCatalog {
  departments: WalkInDepartment[];
  symptomOptions: string[];
}

export async function fetchWalkInCatalog(): Promise<WalkInCatalog> {
  const { data } = await apiClient.get<WalkInCatalogDto>('/reception/walk-in/catalog');
  return {
    symptomOptions: data.symptomOptions ?? [],
    departments: (data.departments ?? []).map((dept) => ({
      id: String(dept.id),
      name: dept.name,
      location: dept.location,
      services: (dept.services ?? []).map((service) => ({
        id: String(service.id),
        code: service.code,
        name: service.name,
        price: service.price,
        priceFormatted: service.priceFormatted,
        hasEffectivePrice: service.hasEffectivePrice ?? service.price !== null,
      })),
    })),
  };
}

interface CreateWalkInResponseDto {
  visitId: number;
  visitCode: string;
  ticketNo: string;
  patientName: string;
  departmentName: string;
  checkedInAt: string;
  visitPurpose?: string | null;
  followUpOfVisitId?: number | null;
}

export async function createWalkInVisit(input: {
  patient: WalkInPatient;
  departmentId: string;
  serviceId: string;
  reasonForVisit: string;
  symptoms: string[];
  clinicalPriority: ClinicalPriority;
  priorityVerificationConfirmed?: boolean;
  paymentMethod: PaymentMethod;
  serviceName: string;
  priceFormatted: string;
  visitPurpose?: VisitPurpose;
}): Promise<CreatedWalkInVisitResult> {
  const mappedPriority = input.clinicalPriority;
  const { data } = await apiClient.post<CreateWalkInResponseDto>('/reception/visits/walk-in', {
    patientId: input.patient.id,
    patientCode: input.patient.patientCode,
    departmentId: input.departmentId,
    serviceId: input.serviceId,
    reasonForVisit: input.reasonForVisit,
    symptoms: input.symptoms,
    priority: mappedPriority,
    clinicalPriority: mappedPriority,
    priorityVerificationConfirmed: isElevatedPriority(mappedPriority)
      ? input.priorityVerificationConfirmed === true
      : false,
    paymentMethod: input.paymentMethod,
    isIdentityVerified: true,
    ...(input.visitPurpose ? { visitPurpose: input.visitPurpose } : {}),
  });

  return {
    visitId: String(data.visitId),
    visitCode: data.visitCode,
    ticketNo: data.ticketNo,
    patientName: data.patientName,
    departmentName: data.departmentName,
    serviceName: input.serviceName,
    receptionTime: data.checkedInAt,
    paymentMethod: input.paymentMethod,
    priceFormatted: input.priceFormatted,
    visitPurpose: data.visitPurpose ?? undefined,
    followUpOfVisitId: data.followUpOfVisitId ?? null,
  };
}

// --- Doctor assignment -----------------------------------------------------

interface AssignableDoctorDto {
  doctorId: number;
  doctorCode?: string | null;
  fullName: string;
  professionalTitle?: string | null;
  departmentName: string | null;
  department: string;
  roomName: string;
  roomLocation: string;
  waitingCount: number;
  currentTicket: string;
  estimatedWait: string | null;
  workloadLevel: string;
  isServiceAuthorized?: boolean;
  isAvailable?: boolean;
  isCurrentDoctor?: boolean;
}

interface PatientSummaryDto {
  visitNumericId: number;
  fullName: string;
  gender: string;
  age: number;
  patientCode: string;
  cccdVerified: boolean;
  serviceId?: number | null;
  serviceName: string;
  serviceCode: string;
  price: number;
}

interface AssignableDoctorListDto {
  visitId: number;
  visitCode: string;
  visitStatus?: string | null;
  assignedDoctorId?: number | null;
  assignedDoctorCode?: string | null;
  assignedDoctorName?: string | null;
  currentExaminationRoomId?: number | null;
  currentExaminationRoomCode?: string | null;
  currentExaminationRoomName?: string | null;
  patient: PatientSummaryDto;
  doctors: AssignableDoctorDto[];
}

export interface AssignableDoctorsResult {
  visitCode: string;
  visitStatus: string | null;
  currentDoctorId: string | null;
  currentDoctorName: string | null;
  /** Buồng khám hiện tại của lượt (BE trả `currentExaminationRoom*`); null = chưa gán buồng. */
  currentExaminationRoomId: string | null;
  currentExaminationRoomName: string | null;
  patient: VisitPatientSummary;
  doctors: DoctorWorkloadItem[];
}

const WORKLOAD: Record<string, true> = { LOW: true, MEDIUM: true, HIGH: true };

export async function fetchAssignableDoctors(
  visitIdOrCode: string,
): Promise<AssignableDoctorsResult> {
  const { data } = await apiClient.get<AssignableDoctorListDto>(
    `/reception/visits/${encodeURIComponent(visitIdOrCode)}/available-doctors`,
  );

  return {
    visitCode: data.visitCode,
    visitStatus: data.visitStatus ?? null,
    currentDoctorId: data.assignedDoctorId != null ? String(data.assignedDoctorId) : null,
    currentDoctorName: data.assignedDoctorName ?? null,
    currentExaminationRoomId:
      data.currentExaminationRoomId != null ? String(data.currentExaminationRoomId) : null,
    currentExaminationRoomName: data.currentExaminationRoomName ?? null,
    patient: {
      visitId: String(data.patient?.visitNumericId ?? data.visitId),
      fullName: data.patient?.fullName ?? '',
      gender: data.patient?.gender ?? '',
      age: data.patient?.age ?? 0,
      patientCode: data.patient?.patientCode ?? '',
      cccdVerified: Boolean(data.patient?.cccdVerified),
      serviceId: data.patient?.serviceId ?? null,
      serviceName: data.patient?.serviceName ?? '',
      serviceCode: data.patient?.serviceCode ?? '',
      price: data.patient?.price ?? 0,
    },
    doctors: (data.doctors ?? []).map((doctor) => ({
      id: String(doctor.doctorId),
      fullName: doctor.fullName,
      department: doctor.departmentName ?? doctor.department,
      roomName: doctor.roomName,
      roomLocation: doctor.roomLocation,
      waitingCount: doctor.waitingCount,
      currentTicket: doctor.currentTicket,
      estimatedWait: doctor.estimatedWait,
      workloadLevel:
        doctor.workloadLevel && WORKLOAD[doctor.workloadLevel.toUpperCase()] === true
          ? (doctor.workloadLevel.toUpperCase() as DoctorWorkloadItem['workloadLevel'])
          : 'MEDIUM',
    })),
  };
}

interface AssignDoctorResponseDto {
  visitId?: unknown;
  visitCode?: unknown;
  visitStatus?: unknown;
  previousDoctorId?: unknown;
  previousDoctorName?: unknown;
  assignedDoctorId?: unknown;
  assignedDoctorName?: unknown;
  roomName?: unknown;
  confirmedPriceAmount?: unknown;
  priceSource?: unknown;
  queueStatus?: unknown;
  queueNumber?: unknown;
  isExaminationFeePaid?: unknown;
  examinationFeeReason?: unknown;
}

function pickOptionalNumber(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

function pickOptionalText(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

export async function assignDoctorToVisit(
  visitIdOrCode: string,
  payload: AssignDoctorPayload,
): Promise<AssignDoctorResult> {
  const { data } = await apiClient.put<AssignDoctorResponseDto>(
    `/reception/visits/${encodeURIComponent(visitIdOrCode)}/doctor`,
    {
      doctorId: Number(payload.doctorId),
      changeSource: payload.changeSource,
      reason: payload.reason?.trim() || null,
    },
  );

  const priceSource =
    data.priceSource === 'SERVICE_DEFAULT' || data.priceSource === 'DOCTOR_SERVICE'
      ? data.priceSource
      : null;

  return {
    visitId: pickOptionalNumber(data.visitId),
    visitCode: pickOptionalText(data.visitCode) ?? visitIdOrCode,
    visitStatus: pickOptionalText(data.visitStatus),
    previousDoctorId: pickOptionalNumber(data.previousDoctorId),
    previousDoctorName: pickOptionalText(data.previousDoctorName),
    assignedDoctorId: pickOptionalNumber(data.assignedDoctorId),
    assignedDoctorName: pickOptionalText(data.assignedDoctorName) ?? 'Bác sĩ',
    roomName: pickOptionalText(data.roomName) ?? payload.roomName,
    confirmedPriceAmount: pickOptionalNumber(data.confirmedPriceAmount),
    priceSource,
    queueStatus: pickOptionalText(data.queueStatus),
    queueNumber: pickOptionalNumber(data.queueNumber),
    isExaminationFeePaid:
      typeof data.isExaminationFeePaid === 'boolean' ? data.isExaminationFeePaid : null,
    examinationFeeReason: pickOptionalText(data.examinationFeeReason),
  };
}

interface ProblemDetailsBody {
  detail?: string;
  title?: string;
  message?: string;
}

/** Message BE cho lỗi đổi bác sĩ: 400 ngoài khung/không hợp lệ, 409 giao dịch đã trả. */
export function resolveAssignDoctorError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as ProblemDetailsBody | undefined;
    const serverMessage = (body?.detail || body?.message || body?.title)?.trim();
    if (serverMessage) return serverMessage;
    if (error.response?.status === 400) {
      return 'Không thể đổi bác sĩ: giá khám không hợp lệ hoặc nằm ngoài khung giá dịch vụ.';
    }
    if (error.response?.status === 409) {
      return 'Không thể đổi bác sĩ vì lượt khám đã phát sinh giao dịch. Vui lòng xử lý chênh lệch theo quy trình.';
    }
  }
  return error instanceof Error ? error.message : 'Không thể phân bổ bác sĩ. Vui lòng thử lại.';
}

// --- Room assignment -------------------------------------------------------

interface RoomListDto {
  visitCode: string;
  requiredDepartmentName: string | null;
  rooms: Array<{
    id: number;
    roomCode: string;
    name: string;
    location: string | null;
    capacity: number | null;
    currentOccupancy: number;
    availableCapacity: number;
    isCompatible: boolean;
    isAvailable: boolean;
    unavailableReason: string | null;
  }>;
}

export interface AvailableRoomsResult {
  visitCode: string;
  departmentName: string | null;
  rooms: AvailableRoomItem[];
}

export async function fetchAvailableRooms(visitIdOrCode: string): Promise<AvailableRoomsResult> {
  const { data } = await apiClient.get<RoomListDto>(
    `/reception/visits/${encodeURIComponent(visitIdOrCode)}/available-rooms`,
  );
  return {
    visitCode: data.visitCode,
    departmentName: data.requiredDepartmentName ?? null,
    rooms: (data.rooms ?? []).map((room) => ({
      id: String(room.id),
      code: room.roomCode,
      name: room.name,
      location: room.location ?? '',
      status:
        !room.isCompatible || !room.isAvailable
          ? 'BUSY'
          : room.availableCapacity <= 0
            ? 'OVERLOADED'
            : 'READY',
      capacityPerSlot: room.capacity ?? undefined,
      waitingCount: room.currentOccupancy,
      compatibilityPercent: room.isCompatible ? 100 : 0,
    })),
  };
}

export async function assignRoomToVisit(
  visitIdOrCode: string,
  roomId: string,
): Promise<{ roomName: string; queueNumber: number | null }> {
  const { data } = await apiClient.put<{
    roomName: string;
    queueNumber: number | null;
  }>(`/reception/visits/${encodeURIComponent(visitIdOrCode)}/examination-room`, {
    examinationRoomId: Number(roomId),
  });
  return { roomName: data.roomName, queueNumber: data.queueNumber };
}

// --- Patient detail / update / create ---------------------------------------

import type { PatientDetail, PatientTodayAppointment } from '../types/patient-detail.types';
import type { PatientEditableFields } from '../types/update-patient.types';
import type { CreatePatientFormData, CreatedPatientResult } from '../types/create-patient.types';

interface EmergencyContactDto {
  name: string;
  relationship: string;
  phone: string;
}

interface TodayAppointmentDetailDto {
  id: number;
  appointmentCode: string;
  time: string;
  timeRange: string;
  doctorName: string;
  department: string;
  roomName: string;
  status: string;
  appointmentStatus?: string | null;
  visitId?: number | null;
  visitCode: string | null;
  visitStatus?: string | null;
}

interface PastVisitSummaryDto {
  id: number;
  visitCode: string;
  date: string;
  department: string;
  doctorName: string;
  diagnosis: string;
}

interface PatientDetailResponseDto {
  id: number;
  patientCode: string;
  fullName: string;
  gender: string;
  age: number;
  dateOfBirth: string;
  dateOfBirthIso?: string | null;
  cccd: string;
  phone: string;
  bhytNumber: string | null;
  healthInsuranceNumber: string | null;
  /** Backend detail DTO exposes a bool flag, not the raw status enum. */
  isIdentityVerified?: boolean;
  identityCardMasked?: string | null;
  address: string;
  emergencyContact: EmergencyContactDto | null;
  todayAppointment: TodayAppointmentDetailDto | null;
  pastVisits: PastVisitSummaryDto[];
}

const GENDERS: Record<string, PatientDetail['gender']> = {
  MALE: 'MALE',
  FEMALE: 'FEMALE',
  OTHER: 'OTHER',
};

const TODAY_APPT_STATUS: Record<string, PatientTodayAppointment['status']> = {
  BOOKED: 'BOOKED',
  ARRIVED: 'ARRIVED',
  CHECKED_IN: 'ARRIVED',
  IN_PROGRESS: 'IN_PROGRESS',
  IN_CONSULTATION: 'IN_PROGRESS',
  DONE: 'DONE',
  COMPLETED: 'DONE',
};

function mapTodayAppointmentStatus(status: string): PatientTodayAppointment['status'] {
  return TODAY_APPT_STATUS[status?.toUpperCase() ?? ''] ?? 'BOOKED';
}

function mapPatientDetail(data: PatientDetailResponseDto): PatientDetail {
  const dobRaw = typeof data.dateOfBirth === 'string' ? data.dateOfBirth : '';
  return {
    id: String(data.id),
    patientCode: data.patientCode,
    fullName: data.fullName,
    gender: GENDERS[data.gender?.toUpperCase() ?? ''] ?? 'OTHER',
    age: data.age,
    dateOfBirth: data.dateOfBirth,
    dateOfBirthIso: data.dateOfBirthIso ?? (isValidIsoDate(dobRaw) ? dobRaw : parseVnToIso(dobRaw)),
    cccd: data.cccd,
    phone: data.phone,
    bhytNumber: data.bhytNumber ?? data.healthInsuranceNumber ?? null,
    address: data.address,
    identityStatus: data.isIdentityVerified === true ? 'VERIFIED' : 'UNVERIFIED',
    unverifiedReason: null,
    identityNote: null,
    emergencyContact: data.emergencyContact
      ? {
          name: data.emergencyContact.name,
          relationship: data.emergencyContact.relationship,
          phone: data.emergencyContact.phone,
        }
      : null,
    todayAppointment: data.todayAppointment
      ? {
          appointmentId: data.todayAppointment.id,
          appointmentCode: data.todayAppointment.appointmentCode,
          time: data.todayAppointment.time,
          timeRange: data.todayAppointment.timeRange || data.todayAppointment.time,
          doctorName: data.todayAppointment.doctorName,
          department: data.todayAppointment.department,
          room: data.todayAppointment.roomName,
          status: mapTodayAppointmentStatus(data.todayAppointment.status),
          appointmentStatus:
            data.todayAppointment.appointmentStatus ?? data.todayAppointment.status ?? null,
          visitId: data.todayAppointment.visitId ?? null,
          visitCode: data.todayAppointment.visitCode ?? null,
          visitStatus: data.todayAppointment.visitStatus ?? null,
        }
      : null,
    pastVisits: (data.pastVisits ?? []).map((v) => ({
      id: String(v.id),
      date: v.date,
      department: v.department,
      doctorName: v.doctorName,
      diagnosis: v.diagnosis,
    })),
  };
}

export async function fetchPatientDetail(idOrCode: string): Promise<PatientDetail> {
  const { data } = await apiClient.get<PatientDetailResponseDto>(
    `/reception/patients/${encodeURIComponent(idOrCode)}`,
  );
  return mapPatientDetail(data);
}

export async function updatePatientAtReception(
  idOrCode: string,
  values: PatientEditableFields,
): Promise<void> {
  await apiClient.put(`/reception/patients/${encodeURIComponent(idOrCode)}`, {
    fullName: values.fullName,
    dateOfBirth: values.dateOfBirth || null,
    gender: values.gender || null,
    phone: values.phone,
    address: values.address,
    identityCard: values.nationalId || null,
    email: values.email || null,
  });
}

export async function createPatientAtReception(
  data: CreatePatientFormData,
): Promise<CreatedPatientResult> {
  const { data: res } = await apiClient.post<{ patientCode: string; fullName: string }>(
    '/reception/patients',
    {
      fullName: data.fullName,
      dateOfBirth: data.dateOfBirth || null,
      gender: data.gender,
      phone: data.phone,
      address: data.address,
      identityCard: data.identityCard || null,
      email: data.email || null,
    },
  );
  return { patientCode: res.patientCode, fullName: res.fullName };
}
