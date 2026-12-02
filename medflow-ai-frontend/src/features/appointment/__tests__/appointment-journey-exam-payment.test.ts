import { describe, expect, it } from 'vitest';

import type { AppointmentJourneyDto } from '../types/appointment-journey.types';
import {
  APPOINTMENT_JOURNEY_STEP_LABELS,
  appointmentJourneyStepLabel,
} from '../utils/appointment-journey-label';
import { normalizeAppointmentJourney } from '../utils/appointment-journey-normalize';

describe('EXAM_PAYMENT_PENDING journey step', () => {
  it('normalize giữ nguyên bước additive và nextAction của BE', () => {
    const journey: AppointmentJourneyDto = {
      visitCode: 'VIS-202612-1001',
      visitStatus: 'CHECKED_IN',
      currentStep: 'EXAM_PAYMENT_PENDING',
      nextAction: {
        instruction: 'Thanh toán phí khám 200.000 VNĐ tại quầy lễ tân',
        destinationType: 'CASHIER',
      },
    };

    const result = normalizeAppointmentJourney(journey);

    expect(result.currentStep).toBe('EXAM_PAYMENT_PENDING');
    expect(result.nextAction?.instruction).toBe('Thanh toán phí khám 200.000 VNĐ tại quầy lễ tân');
  });

  it('map nhãn tiếng Việt và fallback "Đang cập nhật" cho mã lạ', () => {
    expect(APPOINTMENT_JOURNEY_STEP_LABELS.EXAM_PAYMENT_PENDING).toBe('Chờ thanh toán phí khám');
    expect(appointmentJourneyStepLabel('EXAM_PAYMENT_PENDING')).toBe('Chờ thanh toán phí khám');
    expect(appointmentJourneyStepLabel('SOME_FUTURE_STEP')).toBe('Đang cập nhật');
  });
});
