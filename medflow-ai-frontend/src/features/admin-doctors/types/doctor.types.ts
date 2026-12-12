export interface WorkHistoryEntry {
  year: string;
  description: string;
}

export interface Doctor {
  id: string;
  staffId: string;
  name: string;
  email: string;
  degree: string;
  specialty: string;
  hospitalId?: number | null;
  departmentId?: number | null;
  department: string;
  license: string;
  defaultRoomId?: number | null;
  room: string;
  phone: string;
  experience: number;
  scope: string;
  biography: string;
  active: boolean;
  portrait?: string;
  history: WorkHistoryEntry[];
  hasPendingAppointments?: boolean;
  pendingAppointmentsCount?: number;
}
