// Types cho man Reception Dashboard (M1 — mock data, chua co backend API).
// Khi M2 co endpoint that, cac shape nay se duoc map sang DTO response.

import type { PriorityCode } from '@/shared/lib/priority';

export type QueueStatus =
  'WAITING' | 'CALLED' | 'IN_PROGRESS' | 'RESERVED_NOT_ARRIVED' | 'DONE' | 'SKIPPED';

export type VisitType = 'SCHEDULED' | 'WALK_IN';

export interface QueueEntry {
  id: string;
  visitCode?: string; // ma luot kham, vd "VIS-202610-0001"
  ticketNo: string; // so thu tu / so tiep don, vd "A012"
  patientName: string;
  patientCode: string;
  visitType: VisitType;
  room: string; // phong kham duoc xep, vd "P.102"
  doctorName?: string; // bac si duoc phan cong (UC26)
  departmentName?: string; // chuyen khoa / khoa kham
  status: QueueStatus;
  checkedInAt: string; // ISO time, vd "08:15"
  /** Ngày hàng đợi BE trả trực tiếp trên entry. */
  date?: string | null;
  /** Ngày hẹn/lượt (contract A4 dự kiến). */
  appointmentDate?: string | null;
  queueDate?: string | null;
  scheduledAt?: string | null;
  isLate?: boolean;
  lateMinutes?: number | null;
  /** Phân loại đến của BE — `LATE` dùng cho nhãn Late Recovery. */
  arrivalClass?: string | null;
  priority: PriorityCode;
}

export interface ReceptionStats {
  waitingCheckIn: number; // lich hen hom nay chua check-in
  inQueue: number; // dang cho trong hang doi
  inConsultation: number; // dang kham
  completedToday: number; // da xong trong ngay
}

export interface TodayAppointment {
  id: string;
  time: string; // "09:30"
  patientName: string;
  doctorName: string;
  department: string;
  status: 'BOOKED' | 'CHECKED_IN' | 'CANCELLED' | 'NO_SHOW';
}

export interface ReceptionUpcomingAppointment {
  appointmentId: number;
  appointmentCode: string | null;
  patientId: number;
  patientCode: string;
  patientName: string;
  phone: string | null;
  scheduledAt: string | null;
  doctorName: string | null;
  departmentName: string | null;
  roomName: string | null;
  /** Đã chuẩn hoá về BOOKED/CHECKED_IN/IN_CONSULTATION/CANCELLED khi API trả alias. */
  status: string;
}

export interface ReceptionUpcomingAppointmentsResponse {
  generatedAt: string;
  from: string;
  to: string;
  days: number;
  total: number;
  items: ReceptionUpcomingAppointment[];
}

export interface QuickAction {
  id: string;
  label: string;
  description: string;
  icon: string; // SVG path d-attribute
  accent: 'sky' | 'emerald' | 'amber' | 'rose';
}
