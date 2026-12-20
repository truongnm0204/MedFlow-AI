import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MedicalHistoryPatientBanner } from '../components/medical-history-patient-banner';
import type { MedicalHistoryPatientSummaryDto } from '../types/medical-history.types';
import { hasSignificantAllergy, isNegativeAllergyText } from '../utils/allergy-warning';

function buildPatient(allergiesSummary: string): MedicalHistoryPatientSummaryDto {
  return {
    patientId: 1,
    patientCode: 'BN-000001',
    fullName: 'Nguyễn Văn A',
    gender: 'MALE',
    dateOfBirth: null,
    age: 40,
    bloodType: null,
    allergiesSummary,
    chronicConditions: [],
  };
}

function renderBanner(allergiesSummary: string) {
  return render(
    <MedicalHistoryPatientBanner
      patient={buildPatient(allergiesSummary)}
      currentVisit={null}
      facilityName="Bệnh viện MedFlow"
      generatedAtUtc="2026-12-21T08:00:00Z"
    />,
  );
}

describe('allergy-warning util (isNegativeAllergyText / hasSignificantAllergy)', () => {
  it.each([
    'Không dị ứng thuốc',
    'Không có dị ứng',
    'không có',
    'không dị ứng',
    'Không ghi nhận dị ứng',
    'Không ghi nhận tiền sử dị ứng thuốc',
    'Chưa ghi nhận',
    'Chưa ghi nhận tiền sử dị ứng',
    'no',
    'No allergy',
    'none',
    'khong di ung thuoc', // không dấu
    'KHÔNG DỊ ỨNG THUỐC', // HOA
  ])('coi "%s" là giá trị phủ định (không có dị ứng)', (value) => {
    expect(isNegativeAllergyText(value)).toBe(true);
    expect(hasSignificantAllergy(value)).toBe(false);
  });

  it.each([
    'Dị ứng Penicillin (nổi mề đay)',
    'Dị ứng hải sản',
    'Dị ứng penicillin (cần lưu ý)',
    'Penicillin, NSAIDs',
  ])('coi "%s" là dị ứng thật cần cảnh báo', (value) => {
    expect(isNegativeAllergyText(value)).toBe(false);
    expect(hasSignificantAllergy(value)).toBe(true);
  });

  it('chuỗi rỗng/null không phải dị ứng đáng kể', () => {
    expect(hasSignificantAllergy(null)).toBe(false);
    expect(hasSignificantAllergy(undefined)).toBe(false);
    expect(hasSignificantAllergy('')).toBe(false);
    expect(hasSignificantAllergy('   ')).toBe(false);
  });
});

describe('MedicalHistoryPatientBanner — cảnh báo dị ứng', () => {
  it('giá trị phủ định "Không dị ứng thuốc" KHÔNG hiện cảnh báo đỏ', () => {
    renderBanner('Không dị ứng thuốc');

    expect(screen.queryByText('Cảnh báo tiền sử dị ứng')).toBeNull();
    // vẫn hiện khối trung tính
    expect(screen.getByText('Tiền sử dị ứng:')).toBeInTheDocument();
  });

  it('dị ứng thật vẫn hiện cảnh báo đỏ', () => {
    renderBanner('Dị ứng Penicillin (nổi mề đay)');

    expect(screen.getByText('Cảnh báo tiền sử dị ứng')).toBeInTheDocument();
    expect(screen.getByText('Dị ứng Penicillin (nổi mề đay)')).toBeInTheDocument();
  });
});
