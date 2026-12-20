import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ConsultationVitalsAndClinicalCard } from '../components/consultation-vitals-and-clinical-card';
import type {
  ConsultationClinicalContextDto,
  RecordClinicalExaminationRequest,
} from '../types/consultation-workspace.types';

const VITALS_WITH_VALUES: ConsultationClinicalContextDto['vitalSigns'] = {
  bpSystolicMmhg: 145,
  bpDiastolicMmhg: 90,
  bloodPressureLabel: '145/90 mmHg',
  pulseBpm: 88,
  temperatureC: 36.8,
  spo2Percent: 97,
  heightCm: 168,
  weightKg: 68.3,
  bmi: 24.2,
};

function buildClinicalContext(
  overrides: Partial<ConsultationClinicalContextDto> = {},
): ConsultationClinicalContextDto {
  return {
    medicalRecordId: null,
    medicalRecordStatus: 'NOT_CREATED',
    finalizedAt: null,
    currentRevisionNo: null,
    isConfirmed: false,
    lastRecordedAt: null,
    presentingComplaint: null,
    symptomHistory: null,
    relevantHistoryAllergies: null,
    vitalSigns: VITALS_WITH_VALUES,
    clinicalFindings: null,
    clinicalConclusion: null,
    amendmentReason: null,
    diagnoses: [],
    diagnosticSummary: {
      totalDiagnosticOrders: 0,
      totalQueueEntries: 0,
      openQueueEntries: 0,
      completedQueueEntries: 0,
      allMandatoryResultsReady: true,
      finalResultRequired: false,
    },
    prescriptionSummary: {
      totalPrescriptions: 0,
      latestPrescriptionCode: null,
      latestPrescriptionStatus: null,
      latestIssuedAt: null,
      itemCount: 0,
    },
    ...overrides,
  };
}

function readInput(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

describe('ConsultationVitalsAndClinicalCard (F9 — doctor-only vitals)', () => {
  it('does not prefill or display vital signs when no doctor revision exists yet', () => {
    render(
      <ConsultationVitalsAndClinicalCard
        clinicalContext={buildClinicalContext({ medicalRecordId: null, currentRevisionNo: null })}
        canEditClinical
        isFormOpen
        onToggleForm={() => undefined}
      />,
    );

    expect(readInput('Huyết áp tâm thu (mmHg)').value).toBe('');
    expect(readInput('Huyết áp tâm trương (mmHg)').value).toBe('');
    expect(readInput('Mạch (lần/phút)').value).toBe('');
    expect(readInput('Nhiệt độ (°C)').value).toBe('');
    expect(readInput('SpO2 (%)').value).toBe('');
    expect(readInput('Chiều cao (cm)').value).toBe('');
    expect(readInput('Cân nặng (kg)').value).toBe('');

    // Read-only summary also ignores un-attributed vitals instead of surfacing them to the doctor.
    expect(screen.queryByText('145/90 mmHg')).not.toBeInTheDocument();
    expect(screen.queryByText('88 bpm')).not.toBeInTheDocument();
    expect(screen.getAllByText('Chưa đo').length).toBeGreaterThanOrEqual(3);
  });

  it("prefills vitals from the doctor's own recorded revision for edits", () => {
    render(
      <ConsultationVitalsAndClinicalCard
        clinicalContext={buildClinicalContext({
          medicalRecordId: 801,
          medicalRecordStatus: 'DRAFT',
          currentRevisionNo: 1,
        })}
        canEditClinical
        isFormOpen
        onToggleForm={() => undefined}
      />,
    );

    expect(readInput('Huyết áp tâm thu (mmHg)').value).toBe('145');
    expect(readInput('Huyết áp tâm trương (mmHg)').value).toBe('90');
    expect(readInput('Mạch (lần/phút)').value).toBe('88');
    expect(readInput('Nhiệt độ (°C)').value).toBe('36.8');
    expect(readInput('SpO2 (%)').value).toBe('97');
    expect(readInput('Chiều cao (cm)').value).toBe('168');
    expect(readInput('Cân nặng (kg)').value).toBe('68.3');
    expect(screen.getAllByText('145/90 mmHg').length).toBeGreaterThanOrEqual(1);
  });

  it('submits doctor-entered vitals through RecordClinicalExamination payload', async () => {
    const onSubmitExamination = vi.fn().mockResolvedValue(true);

    render(
      <ConsultationVitalsAndClinicalCard
        clinicalContext={buildClinicalContext({ medicalRecordId: null, currentRevisionNo: null })}
        canEditClinical
        isFormOpen
        onToggleForm={() => undefined}
        onSubmitExamination={onSubmitExamination}
      />,
    );

    fireEvent.change(readInput('Huyết áp tâm thu (mmHg)'), { target: { value: '130' } });
    fireEvent.change(readInput('Huyết áp tâm trương (mmHg)'), { target: { value: '82' } });
    fireEvent.change(readInput('Mạch (lần/phút)'), { target: { value: '76' } });
    fireEvent.change(readInput('Nhiệt độ (°C)'), { target: { value: '36.7' } });
    fireEvent.change(readInput('SpO2 (%)'), { target: { value: '98' } });
    fireEvent.change(readInput('Chiều cao (cm)'), { target: { value: '170' } });
    fireEvent.change(readInput('Cân nặng (kg)'), { target: { value: '68' } });

    fireEvent.click(screen.getByRole('button', { name: /Lưu khám lâm sàng/ }));

    await waitFor(() => {
      expect(onSubmitExamination).toHaveBeenCalledTimes(1);
    });

    const payload = onSubmitExamination.mock.calls[0][0] as RecordClinicalExaminationRequest;
    expect(payload.vitalSigns).toEqual({
      bpSystolicMmhg: 130,
      bpDiastolicMmhg: 82,
      pulseBpm: 76,
      temperatureC: 36.7,
      spo2Percent: 98,
      heightCm: 170,
      weightKg: 68,
    });
  });
});
