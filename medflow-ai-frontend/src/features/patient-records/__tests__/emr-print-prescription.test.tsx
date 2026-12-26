import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAuthStore } from '@/features/auth/store/auth.store';

import * as recordsApi from '../api/patient-records.api';
import { EmrPrintPrescriptionSheet } from '../components/print/emr-print-prescription-sheet';
import { MedicalRecordPrintPage } from '../pages/medical-record-print-page';
import type { PatientMedicalRecordDetail } from '../types/patient-records.types';

vi.mock('../api/patient-records.api', () => ({
  getMyMedicalRecords: vi.fn(),
  getMyMedicalRecordDetail: vi.fn(),
  getDoctorMedicalRecordDetail: vi.fn(),
  recordDoctorMedicalRecordPrintAudit: vi.fn(),
  getMyPrescriptions: vi.fn(),
  getMyPrescriptionDetail: vi.fn(),
}));

const sampleDetail: PatientMedicalRecordDetail = {
  medicalRecordId: 501,
  recordCode: 'EMR-501',
  status: 'FINALIZED',
  finalizedAt: '2026-12-25T10:30:00Z',
  visitId: 301,
  visitCode: 'VIS-202612-0301',
  visitType: 'SCHEDULED',
  visitDate: '2026-12-25',
  checkedInAt: '2026-12-25T09:15:00Z',
  completedAt: '2026-12-25T10:30:00Z',
  reasonForVisit: 'Đau thượng vị',
  patientId: 1,
  patientCode: 'PAT-001',
  patientName: 'Nguyễn Văn An',
  relationshipLabel: 'Bản thân',
  isSelfProfile: true,
  gender: 'MALE',
  dateOfBirth: '1992-05-14',
  bloodType: 'O+',
  hospitalId: 10,
  hospitalCode: 'BV-01',
  hospitalName: 'Bệnh viện Đa khoa MedFlow',
  departmentName: 'Khoa Nội',
  specialtyId: 20,
  specialtyCode: 'INT-MED',
  specialtyName: 'Nội tổng quát',
  roomCode: 'P101',
  roomName: 'Phòng Nội 101',
  doctorName: 'BS.CKI Trần Quốc Tuấn',
  presentingComplaint: 'Đau thượng vị âm ỉ 3 ngày',
  symptomHistory: 'Đau tăng sau ăn',
  relevantHistoryAllergies: 'Dị ứng Penicillin',
  clinicalFindings: 'Bụng mềm',
  clinicalConclusion: 'Viêm dạ dày cấp ổn định.',
  recordedAt: '2026-12-25T10:25:00Z',
  vitalSigns: {
    bpSystolicMmhg: 120,
    bpDiastolicMmhg: 80,
    bloodPressureLabel: '120/80 mmHg',
    pulseBpm: 74,
    temperatureC: 36.7,
    spo2Percent: 98,
    heightCm: 175,
    weightKg: 70,
    bmi: 22.9,
  },
  diagnoses: [
    {
      diagnosisId: 1,
      icd10Code: 'K29.0',
      icd10NameVi: 'Viêm dạ dày cấp',
      clinicalDiagnosis: 'Viêm niêm mạc hang vị cấp',
      isPrimary: true,
      confirmedAt: '2026-12-25T10:30:00Z',
    },
  ],
  diagnosticOrders: [],
  prescriptions: [
    {
      prescriptionId: 202,
      prescriptionCode: 'RX-202612-0202',
      status: 'ISSUED',
      issuedAt: '2026-12-25T10:30:00Z',
      prescribingDoctorName: 'BS.CKI Trần Quốc Tuấn',
      itemCount: 1,
      canViewPrescriptionDetail: true,
      replacesPrescriptionId: 201,
      fulfillmentChoice: 'HOSPITAL_PHARMACY',
      items: [
        {
          itemId: 1,
          medicineCode: 'MED-OME',
          medicineName: 'Omeprazol',
          strength: '20mg',
          dosageForm: 'Viên nang',
          prescribedQuantity: 14,
          dispensingUnit: 'Viên',
          doseScheduleText: 'Sáng 1 viên trước ăn 30 phút',
          frequency: '1 lần/ngày',
          durationDays: 14,
          administrationRoute: 'Uống',
          instructions: 'Uống nguyên viên',
        },
      ],
    },
  ],
  dischargeInstructions: 'Kiêng đồ cay nóng.',
  followUpDate: '2027-01-08',
  identificationMasked: '********1234',
  patientPhone: '0901234567',
  patientAddress: '123 Nguyễn Trãi, Thanh Xuân, Hà Nội',
};

function renderPrintRoute(entry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/doctor/emr/:recordId/print" element={<MedicalRecordPrintPage />} />
          <Route path="/emr/:recordId/print" element={<MedicalRecordPrintPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('EmrPrintPrescriptionSheet & MedicalRecordPrintPage (#1140)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(recordsApi.getDoctorMedicalRecordDetail).mockResolvedValue(sampleDetail);
    vi.mocked(recordsApi.getMyMedicalRecordDetail).mockResolvedValue(sampleDetail);
    vi.mocked(recordsApi.recordDoctorMedicalRecordPrintAudit).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      user: null,
      accessToken: null,
      refreshToken: null,
      isAuthenticated: false,
    });
  });

  it('renders outpatient prescription sheet with replacement badge, allergy alert, and medicines', () => {
    render(
      <EmrPrintPrescriptionSheet
        detail={sampleDetail}
        prescription={sampleDetail.prescriptions[0]}
        paper="a4"
        zoom={100}
        pageLabel="Trang 1/1"
      />,
    );

    expect(screen.getByText('ĐƠN THUỐC NGOẠI TRÚ')).toBeInTheDocument();
    expect(screen.getByText(/Đơn điều chỉnh \/ thay thế/)).toBeInTheDocument();
    expect(screen.getByText('Đơn thay thế hiệu lực')).toBeInTheDocument();
    expect(screen.getByText(/Dị ứng Penicillin/)).toBeInTheDocument();
    expect(screen.getByText(/Omeprazol 20mg/)).toBeInTheDocument();
    expect(screen.getByText('14 Viên')).toBeInTheDocument();
  });

  it('loads doctor medical record & prints prescription with audit call on /doctor/emr/:recordId/print?doc=rx', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);

    renderPrintRoute('/doctor/emr/VIS-202612-0301/print?doc=rx');

    expect(await screen.findByText('ĐƠN THUỐC NGOẠI TRÚ')).toBeInTheDocument();
    expect(screen.queryByText('PHIẾU KHÁM BỆNH NGOẠI TRÚ')).not.toBeInTheDocument();
    expect(recordsApi.getDoctorMedicalRecordDetail).toHaveBeenCalledWith('VIS-202612-0301');

    fireEvent.click(screen.getByRole('button', { name: /Tải file PDF/i }));

    await waitFor(() => {
      expect(recordsApi.recordDoctorMedicalRecordPrintAudit).toHaveBeenCalledWith(
        'VIS-202612-0301',
        { docFilter: 'rx', prescriptionCode: 'RX-202612-0202' },
      );
      expect(printSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('loads patient medical record on /emr/:recordId/print?doc=all without calling doctor audit', async () => {
    renderPrintRoute('/emr/EMR-501/print?doc=all');

    expect(await screen.findByText('ĐƠN THUỐC NGOẠI TRÚ')).toBeInTheDocument();
    expect(recordsApi.getMyMedicalRecordDetail).toHaveBeenCalledWith('EMR-501');
    expect(recordsApi.recordDoctorMedicalRecordPrintAudit).not.toHaveBeenCalled();

    // #1143: Insurance-ready administrative info, hospital stamp area, clean BP unit, and receipt link
    expect(screen.getByText('********1234')).toBeInTheDocument();
    expect(screen.getByText('0901234567')).toBeInTheDocument();
    expect(screen.getByText('123 Nguyễn Trãi, Thanh Xuân, Hà Nội')).toBeInTheDocument();
    expect(screen.getAllByText('Xác nhận cơ sở KCB').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('120/80 mmHg')).toBeInTheDocument();
    expect(screen.queryByText(/mmHg mmHg/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Xem \/ In biên lai viện phí/i })).toHaveAttribute(
      'href',
      '/payments/VIS-202612-0301',
    );
  });
});
