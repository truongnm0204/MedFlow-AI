import { queueStatusLabel } from '@/shared/lib/status-label';

import type {
  DiagnosticQueueEntryItemDto,
  DiagnosticResultEntryItemDto,
} from '../types/diagnostic.types';
import { priorityLabel } from './diagnostic-workbench';

function formatPatientYear(dateOfBirth?: string | null): string | null {
  if (!dateOfBirth) return null;
  const parsed = new Date(dateOfBirth);
  if (Number.isNaN(parsed.getTime())) return null;
  return String(parsed.getFullYear());
}

function genderLabel(value?: string | null): string {
  const normalized = (value ?? '').trim().toUpperCase();
  if (normalized === 'MALE' || normalized === 'NAM') return 'Nam';
  if (normalized === 'FEMALE' || normalized === 'NỮ' || normalized === 'NU') return 'Nữ';
  return value?.trim() || '—';
}

export interface WorkbenchCaseView {
  orderCode: string;
  visitCode: string;
  patientName: string;
  patientCode: string;
  genderLabel: string;
  birthLabel: string;
  serviceName: string;
  roomName: string;
  ticketNo: string | null;
  priorityLabel: string;
  statusLabel: string;
  orderingDoctorName: string;
  sourceLabel: string;
}

export function buildWorkbenchCaseView(
  entry: DiagnosticQueueEntryItemDto | null,
  order: DiagnosticResultEntryItemDto | null,
): WorkbenchCaseView | null {
  if (!entry && !order) return null;
  const year = formatPatientYear(order?.patient.dateOfBirth) ?? null;
  const age = entry?.patientAge ?? order?.patient.age ?? null;
  const birthLabel = year ? `Năm sinh ${year}` : age != null ? `${age} tuổi` : '—';
  return {
    orderCode: entry?.orderCode?.trim() || order?.orderCode || '',
    visitCode: entry?.visitCode || order?.visitCode || '',
    patientName: entry?.patientName || order?.patient.fullName || '—',
    patientCode: entry?.patientCode || order?.patient.patientCode || '',
    genderLabel: genderLabel(entry?.patientGender || order?.patient.gender),
    birthLabel,
    serviceName: entry?.serviceName || order?.serviceName || '—',
    roomName:
      entry?.roomName ||
      entry?.servicePointName ||
      order?.roomName ||
      order?.servicePointName ||
      '—',
    ticketNo: entry?.ticketNo || order?.ticketNo || null,
    priorityLabel: entry?.priorityLabel || priorityLabel(order?.priority) || 'Bình thường',
    statusLabel: entry?.statusLabel || queueStatusLabel(entry?.status) || order?.orderStatus || '—',
    orderingDoctorName: entry?.orderingDoctorName || order?.orderingDoctorName || '',
    sourceLabel: order?.isAdditionalOrder ? 'Chỉ định bổ sung' : '',
  };
}
