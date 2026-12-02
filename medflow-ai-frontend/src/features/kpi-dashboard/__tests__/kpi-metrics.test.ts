import { describe, expect, it } from 'vitest';

import {
  ensureHourlyPoints,
  formatMetricValue,
  formatPercent,
  KPI_UNITS,
  type KpiUnit,
} from '../kpi-format';
import {
  buildAdminKpiGroups,
  buildDoctorKpiGroups,
  buildReceptionKpiGroups,
  type KpiMetric,
  type KpiMetricGroup,
} from '../kpi-metrics';
import { ADMIN_KPI_FIXTURE, DOCTOR_KPI_FIXTURE, RECEPTION_KPI_FIXTURE } from './kpi-fixtures';

function flattenMetrics(groups: KpiMetricGroup[]): KpiMetric[] {
  return groups.flatMap((group) => group.metrics);
}

function metricByKey(groups: KpiMetricGroup[], key: string): KpiMetric {
  const metric = flattenMetrics(groups).find((item) => item.key === key);
  if (!metric) throw new Error(`Missing KPI metric ${key}`);
  return metric;
}

function expectUnit(groups: KpiMetricGroup[], key: string, unit: KpiUnit): void {
  expect(metricByKey(groups, key).unit).toBe(unit);
}

describe('KPI metric mapping', () => {
  it('maps doctor KPIs to documented labels/units and keeps snapshot metrics explicit', () => {
    const groups = buildDoctorKpiGroups(DOCTOR_KPI_FIXTURE.stats);

    expectUnit(groups, 'assignedPatients', KPI_UNITS.patient);
    expectUnit(groups, 'waitingNow', KPI_UNITS.patient);
    expectUnit(groups, 'inDiagnosticsNow', KPI_UNITS.patient);
    expectUnit(groups, 'averageConsultationMinutes', KPI_UNITS.minute);
    expectUnit(groups, 'averageWaitMinutes', KPI_UNITS.minute);
    expectUnit(groups, 'completedInPeriod', KPI_UNITS.visit);
    expectUnit(groups, 'diagnosticOrderRatePercent', KPI_UNITS.percent);

    expect(metricByKey(groups, 'waitingNow').snapshot).toBe(true);
    expect(metricByKey(groups, 'inDiagnosticsNow').snapshot).toBe(true);
    expect(metricByKey(groups, 'assignedPatients').snapshot).toBeUndefined();
    expect(metricByKey(groups, 'waitingNow').hint).toContain('không phụ thuộc kỳ');
    expect(metricByKey(groups, 'diagnosticOrderRatePercent').secondary).toBe(
      '2/3 lượt khám có chỉ định',
    );
  });

  it('maps reception KPIs to slot/visit/queue/payment units', () => {
    const groups = buildReceptionKpiGroups(RECEPTION_KPI_FIXTURE.stats);

    expectUnit(groups, 'appointmentsAwaitingCheckIn', KPI_UNITS.visit);
    expectUnit(groups, 'slotCapacity', KPI_UNITS.slot);
    expectUnit(groups, 'bookedAppointments', KPI_UNITS.slot);
    expectUnit(groups, 'intakeVisits', KPI_UNITS.visit);
    expectUnit(groups, 'intakeUtilizationPercent', KPI_UNITS.percent);
    expectUnit(groups, 'earlyBackfillCount', KPI_UNITS.queueTurn);
    expectUnit(groups, 'lateRecoveryCount', KPI_UNITS.queueTurn);
    expectUnit(groups, 'noShowRatePercent', KPI_UNITS.percent);
    expectUnit(groups, 'arrivalEarly', KPI_UNITS.queueTurn);
    expectUnit(groups, 'paymentsCount', KPI_UNITS.transaction);
    expectUnit(groups, 'paymentsTotalAmount', KPI_UNITS.vnd);

    expect(metricByKey(groups, 'noShowRatePercent').secondary).toBe('1/4 lịch hẹn đến hạn');
    expect(metricByKey(groups, 'intakeUtilizationPercent').secondary).toBe('4/5 chỗ');
  });

  it('maps admin KPIs to room/doctor/slot/visit units', () => {
    const groups = buildAdminKpiGroups(ADMIN_KPI_FIXTURE.stats);

    expectUnit(groups, 'activeRooms', KPI_UNITS.room);
    expectUnit(groups, 'roomsUsed', KPI_UNITS.room);
    expectUnit(groups, 'roomUtilizationPercent', KPI_UNITS.percent);
    expectUnit(groups, 'activeDoctors', KPI_UNITS.doctor);
    expectUnit(groups, 'doctorsWithSlots', KPI_UNITS.doctor);
    expectUnit(groups, 'slotCapacity', KPI_UNITS.slot);
    expectUnit(groups, 'bookedAppointments', KPI_UNITS.slot);
    expectUnit(groups, 'slotUtilizationPercent', KPI_UNITS.percent);
    expectUnit(groups, 'completedVisits', KPI_UNITS.visit);
    expectUnit(groups, 'completedVisitsPerDoctor', KPI_UNITS.visitPerDoctor);
  });

  it('formats null averages as em dash instead of a fake zero', () => {
    expect(formatMetricValue(null, KPI_UNITS.minute)).toBe('—');
    expect(formatMetricValue(20, KPI_UNITS.minute)).toBe('20,0');
    expect(formatPercent(66.7)).toBe('66,7%');
    expect(formatMetricValue(1_349_000, KPI_UNITS.vnd)).toBe('1.349.000');
  });
});

describe('ensureHourlyPoints', () => {
  it('always returns 24 ordered points 00-23, filling missing hours with zero', () => {
    const points = ensureHourlyPoints([
      { hour: 9, label: '09:00', count: 3 },
      { hour: 23, label: '23:00', count: 1 },
    ]);

    expect(points).toHaveLength(24);
    expect(points[0]).toEqual({ hour: 0, label: '00:00', count: 0 });
    expect(points[9]).toEqual({ hour: 9, label: '09:00', count: 3 });
    expect(points[23]).toEqual({ hour: 23, label: '23:00', count: 1 });
  });

  it('ignores out-of-range or malformed hours without dropping the 24-point axis', () => {
    const points = ensureHourlyPoints([
      { hour: 24, label: '24:00', count: 9 },
      { hour: -1, label: '-1:00', count: 9 },
      { hour: 5, label: '', count: -2 },
    ]);

    expect(points).toHaveLength(24);
    expect(points[5]).toEqual({ hour: 5, label: '05:00', count: 0 });
    expect(points.reduce((sum, point) => sum + point.count, 0)).toBe(0);
  });
});
