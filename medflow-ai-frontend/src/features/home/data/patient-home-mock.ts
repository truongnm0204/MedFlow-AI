import type { PatientHomeSummary, PatientQuickAction, QuickSlotItem } from '../types/home.types';

/** Danh sách dịch vụ chính trên Cổng Bệnh nhân (tham chiếu datkhamvatracuukq.benhviennoitiet.vn). */
export const PATIENT_QUICK_ACTIONS: PatientQuickAction[] = [
  {
    id: 'book-appointment',
    label: 'Đặt lịch khám mới',
    description: 'Đặt lịch khám online trước khi tới viện',
    href: '/booking',
    accent: 'sky',
  },
  {
    id: 'emr-records',
    label: 'Hồ sơ sức khỏe',
    description: 'Xem và lưu trữ kết quả khám trực tuyến',
    href: '/emr',
    accent: 'indigo',
  },
  {
    id: 'payments',
    label: 'Hóa đơn điện tử',
    description: 'Danh sách viện phí, hóa đơn đi khám tại bệnh viện',
    href: '/payments',
    accent: 'emerald',
  },
  {
    id: 'my-appointments',
    label: 'Lịch hẹn & Mã QR',
    description: 'Xem phiếu hẹn điện tử, mã QR check-in tại quầy',
    href: '/appointments',
    accent: 'amber',
  },
];

export const MOCK_PATIENT_HOME_SUMMARY: PatientHomeSummary = {
  patientCode: 'PAT-2026-0001',
  fullName: 'Nguyễn Văn An',
  isVerified: true,
  metrics: {
    upcomingAppointmentsCount: 1,
    familyMembersCount: 3,
    completedVisitsCount: 4,
    activePrescriptionsCount: 1,
  },
  upcomingAppointments: [
    {
      id: 'APT-2026-0108',
      appointmentCode: 'MF-261028-08',
      specialtyName: 'Nội Tiêu Hóa & Nội Soi',
      doctorName: 'TS. BS. Nguyễn Văn Hùng',
      roomName: 'Phòng khám P.102 (Tầng 1)',
      scheduledDate: 'Hôm nay',
      scheduledTime: '09:30 - 10:00',
      patientName: 'Nguyễn Văn An (Bản thân)',
      status: 'CONFIRMED',
    },
  ],
  lastUpdatedLabel: 'Đồng bộ từ Cổng Bệnh nhân MedFlow',
};

export const MOCK_QUICK_SLOTS: Record<string, QuickSlotItem[]> = {
  gastro: [
    {
      id: 'slot-gastro-1',
      timeRange: '08:45 - 09:15',
      doctorName: 'TS. BS. Nguyễn Văn Hùng',
      specialtyName: 'Nội Tiêu Hóa & Nội Soi',
      roomName: 'P.102',
      feeLabel: '350.000đ',
      availableSeats: 2,
    },
    {
      id: 'slot-gastro-2',
      timeRange: '10:15 - 10:45',
      doctorName: 'TS. BS. Nguyễn Văn Hùng',
      specialtyName: 'Nội Tiêu Hóa & Nội Soi',
      roomName: 'P.102',
      feeLabel: '350.000đ',
      availableSeats: 4,
    },
  ],
  cardio: [
    {
      id: 'slot-cardio-1',
      timeRange: '09:15 - 09:45',
      doctorName: 'BS. CKII Trần Mai Anh',
      specialtyName: 'Tim Mạch Can Thiệp',
      roomName: 'P.205',
      feeLabel: '400.000đ',
      availableSeats: 3,
    },
  ],
  ent: [
    {
      id: 'slot-ent-1',
      timeRange: '10:00 - 10:30',
      doctorName: 'ThS. BS. Lê Thu Hà',
      specialtyName: 'Tai Mũi Họng',
      roomName: 'P.301',
      feeLabel: '300.000đ',
      availableSeats: 5,
    },
  ],
  pediatrics: [
    {
      id: 'slot-ped-1',
      timeRange: '14:00 - 14:30',
      doctorName: 'BS. CKI Phạm Quang Minh',
      specialtyName: 'Nhi Khoa',
      roomName: 'P.108',
      feeLabel: '350.000đ',
      availableSeats: 3,
    },
  ],
  ortho: [
    {
      id: 'slot-ortho-1',
      timeRange: '15:00 - 15:30',
      doctorName: 'TS. BS. Nguyễn Văn Hùng',
      specialtyName: 'Cơ Xương Khớp',
      roomName: 'P.204',
      feeLabel: '350.000đ',
      availableSeats: 2,
    },
  ],
  eye: [],
};
