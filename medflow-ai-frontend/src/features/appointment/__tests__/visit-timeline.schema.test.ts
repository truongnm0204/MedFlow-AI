import { describe, expect, it } from 'vitest';

import { visitTimelinePath } from '../api/visit-timeline.api';
import { normalizeVisitTimeline } from '../schemas/visit-timeline.schema';

describe('normalizeVisitTimeline (PROVISIONAL contract)', () => {
  it('normalizes the expected camelCase envelope, stage states and CLS children', () => {
    const timeline = normalizeVisitTimeline({
      visitCode: 'VIS-2026-1202-001',
      visitStatus: 'CLS_IN_PROGRESS',
      stages: [
        {
          code: 'CHECK_IN',
          label: 'Tiếp nhận',
          state: 'DONE',
          startedAt: '2026-12-02T08:00:00+07:00',
          completedAt: '2026-12-02T08:10:00+07:00',
          location: 'Quầy tiếp đón - Tầng 1',
        },
        {
          code: 'CLS_IN_PROGRESS',
          label: 'Đang làm cận lâm sàng',
          state: 'CURRENT',
          startedAt: '2026-12-02T08:20:00+07:00',
          location: 'Khu Cận lâm sàng',
          diagnostics: [
            {
              orderId: 501,
              orderCode: 'DIA-501',
              serviceCode: 'CLS-SA-205',
              serviceName: 'Siêu âm ổ bụng',
              roomName: 'Phòng Siêu âm 205',
              roomLocation: 'Tầng 2 - Nhà B',
              orderStatus: 'IN_PROGRESS',
              paymentStatus: 'PAID',
            },
            {
              orderId: 502,
              orderCode: 'DIA-502',
              serviceName: 'Xét nghiệm công thức máu',
              orderStatus: 'COMPLETED',
              hasResult: true,
              paymentStatus: 'UNPAID',
            },
          ],
        },
        {
          code: 'RETURN_CONSULTATION',
          label: 'Quay lại phòng khám',
          state: 'UPCOMING',
        },
      ],
    });

    expect(timeline.visitCode).toBe('VIS-2026-1202-001');
    expect(timeline.visitStatus).toBe('CLS_IN_PROGRESS');
    expect(timeline.isTerminal).toBe(false);
    expect(timeline.stages.map((stage) => stage.state)).toEqual(['DONE', 'CURRENT', 'UPCOMING']);

    const cls = timeline.stages[1];
    expect(cls.diagnostics).toHaveLength(2);
    expect(cls.diagnostics[0]).toMatchObject({
      orderCode: 'DIA-501',
      serviceName: 'Siêu âm ổ bụng',
      roomName: 'Phòng Siêu âm 205',
      paymentLabel: 'Đã thanh toán',
      paymentTone: 'emerald',
      progressLabel: 'Đang làm',
      progressTone: 'sky',
    });
    expect(cls.diagnostics[1]).toMatchObject({
      paymentLabel: 'Chưa thanh toán',
      paymentTone: 'amber',
      progressLabel: 'Có kết quả',
      progressTone: 'emerald',
    });
  });

  it('accepts a bare array, Vietnamese aliases and derives state from timestamps', () => {
    const timeline = normalizeVisitTimeline(
      [
        {
          step: 'WAITING_CONSULTATION',
          status: 'IN_PROGRESS',
          startTime: '2026-12-02T09:00:00+07:00',
        },
        {
          stageCode: 'CLS',
          name: 'Cận lâm sàng',
          startTime: '2026-12-02T09:30:00+07:00',
          endTime: '2026-12-02T10:00:00+07:00',
          children: [{ label: 'X-quang ngực', status: 'ORDERED' }],
        },
        { step: 'PHARMACY', title: 'Nhận thuốc' },
      ],
      'VIS-URL',
    );

    expect(timeline.visitCode).toBe('VIS-URL');
    expect(timeline.stages[0]).toMatchObject({
      state: 'CURRENT',
      label: 'Chờ khám',
    });
    expect(timeline.stages[1]).toMatchObject({
      state: 'DONE',
      label: 'Cận lâm sàng',
    });
    expect(timeline.stages[1].diagnostics[0]).toMatchObject({
      serviceName: 'X-quang ngực',
      progressLabel: 'Chờ tiếp nhận',
    });
    expect(timeline.stages[2]).toMatchObject({
      state: 'UPCOMING',
      label: 'Nhận thuốc',
    });
  });

  it('unwraps a data envelope and detects terminal timelines', () => {
    const timeline = normalizeVisitTimeline(
      {
        data: {
          visitCode: 'VIS-2',
          visitStatus: 'COMPLETED',
          timeline: [
            { code: 'CHECK_IN', state: 'DONE', completedAt: '2026-12-02T08:00:00Z' },
            { code: 'PHARMACY', state: 'SKIPPED' },
          ],
        },
      },
      'VIS-2',
    );

    expect(timeline.visitCode).toBe('VIS-2');
    expect(timeline.visitStatus).toBe('COMPLETED');
    expect(timeline.isTerminal).toBe(true);
    expect(timeline.stages[1].state).toBe('SKIPPED');
  });

  it('maps the final contract shape: subState children and currentStageCode', () => {
    const timeline = normalizeVisitTimeline({
      visitId: 12,
      visitCode: 'VIS-202612-0001',
      currentStageCode: 'COMPLETED',
      stages: [
        {
          code: 'CLS_EXECUTION',
          label: 'Thực hiện cận lâm sàng',
          state: 'DONE',
          startedAt: '2026-12-02T02:00:00Z',
          completedAt: '2026-12-02T03:00:00Z',
          location: 'Tầng 2',
          note: null,
          diagnostics: [
            {
              orderId: 9,
              orderCode: 'DIA-202612-1097',
              serviceName: 'Điện tâm đồ',
              subState: 'RESULT_READY',
              servicePointName: 'Điểm CLS 01',
              roomName: 'Máy 2',
              startedAt: '2026-12-02T02:10:00Z',
              completedAt: '2026-12-02T02:40:00Z',
            },
            {
              orderId: 10,
              orderCode: 'DIA-202612-1098',
              serviceName: 'X-quang',
              subState: 'IN_PROGRESS',
            },
          ],
        },
      ],
    });

    expect(timeline.isTerminal).toBe(true);
    expect(timeline.stages[0].diagnostics[0].progressLabel).toBe('Có kết quả');
    expect(timeline.stages[0].diagnostics[0].paymentLabel).toBeNull();
    expect(timeline.stages[0].diagnostics[1].progressLabel).toBe('Đang làm');
  });

  it('is defensive with missing labels/fields and malformed timestamps', () => {
    const timeline = normalizeVisitTimeline({
      stages: [
        { code: 'UNKNOWN_STAGE', state: 'WHATEVER', startedAt: 'not-a-date' },
        { state: 'CURRENT' },
      ],
    });

    expect(timeline.stages[0].label).toBe('Giai đoạn 1');
    expect(timeline.stages[0].startedAt).toBeNull();
    expect(timeline.stages[0].state).toBe('UPCOMING');
    expect(timeline.stages[1].label).toBe('Giai đoạn 2');
    expect(timeline.visitCode).toBe('');
  });
});

describe('visitTimelinePath — alias theo vai trò (BE chốt)', () => {
  it('dùng đúng path cho từng vai trò và giữ id đã encode', () => {
    expect(visitTimelinePath('VIS-1', 'patient')).toBe('/patients/me/visits/VIS-1/timeline');
    expect(visitTimelinePath('VIS-1', 'reception')).toBe('/reception/visits/VIS-1/timeline');
    expect(visitTimelinePath('VIS-1', 'doctor')).toBe('/doctor/visits/VIS-1/timeline');
    expect(visitTimelinePath('VIS-1', 'staff')).toBe('/visits/VIS-1/timeline');
  });
});
