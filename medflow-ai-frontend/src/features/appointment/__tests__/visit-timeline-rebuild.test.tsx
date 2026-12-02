import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { VisitTimelineStepper } from '../components/visit-timeline-stepper';
import type { VisitTimelineStageDto } from '../types/visit-timeline.types';
import { groupTimelineStages } from '../utils/visit-timeline-groups';

const BASE_STAGES: VisitTimelineStageDto[] = [
  {
    code: 'BOOKED',
    label: 'Đặt lịch',
    state: 'DONE',
    startedAt: null,
    completedAt: '2026-12-03T06:30:00+07:00',
    location: 'Phòng khám Tim mạch 203 - Tầng 2, Khu B',
    note: 'Mã lịch hẹn APT-202612-1047.',
    diagnostics: [],
  },
  {
    code: 'CHECKED_IN',
    label: 'Check-in & thanh toán phí khám',
    state: 'DONE',
    startedAt: '2026-12-03T07:00:00+07:00',
    completedAt: '2026-12-03T07:17:00+07:00',
    location: 'Phòng khám Tim mạch 203 - Tầng 2, Khu B',
    note: 'Đã thanh toán phí khám.',
    diagnostics: [],
  },
  {
    code: 'WAITING_EXAM',
    label: 'Chờ khám',
    state: 'DONE',
    startedAt: '2026-12-03T07:17:00+07:00',
    completedAt: '2026-12-03T07:18:00+07:00',
    location: 'Phòng khám Tim mạch 203 - Tầng 2, Khu B',
    note: 'Số thứ tự 003.',
    diagnostics: [],
  },
  {
    code: 'EXAM_1',
    label: 'Khám lần 1',
    state: 'DONE',
    startedAt: '2026-12-03T07:18:00+07:00',
    completedAt: '2026-12-03T07:20:00+07:00',
    location: 'Phòng khám Tim mạch 203 - Tầng 2, Khu B',
    note: null,
    diagnostics: [],
  },
  {
    code: 'CLS_PAYMENT',
    label: 'Thanh toán CLS',
    state: 'DONE',
    startedAt: '2026-12-03T14:25:00+07:00',
    completedAt: '2026-12-03T14:25:00+07:00',
    location: 'Quầy thu ngân',
    note: 'Đã thanh toán đủ phí cận lâm sàng.',
    diagnostics: [],
  },
  {
    code: 'CLS_EXECUTION',
    label: 'Thực hiện CLS',
    state: 'DONE',
    startedAt: '2026-12-03T09:26:00+07:00',
    completedAt: '2026-12-03T09:26:00+07:00',
    location: 'Phòng Cận lâm sàng 205',
    note: '3/3 chỉ định đã xong kỹ thuật.',
    diagnostics: [
      {
        orderId: '1095',
        orderCode: 'DIA-202612-1095',
        serviceCode: 'DIA-CBC',
        serviceName: 'Công thức máu',
        roomCode: null,
        roomName: 'Phòng Cận lâm sàng 205',
        roomLocation: 'Tầng 2, Khu Demo',
        paymentLabel: 'Đã thanh toán',
        paymentTone: 'emerald',
        progressLabel: 'Có kết quả',
        progressTone: 'emerald',
      },
      {
        orderId: '1096',
        orderCode: 'DIA-202612-1096',
        serviceCode: 'DIA-ECG',
        serviceName: 'Điện tâm đồ',
        roomCode: null,
        roomName: 'Phòng Cận lâm sàng 207',
        roomLocation: 'Tầng 2, Khu Demo',
        paymentLabel: 'Đã thanh toán',
        paymentTone: 'emerald',
        progressLabel: 'Có kết quả',
        progressTone: 'emerald',
      },
      {
        orderId: '1097',
        orderCode: 'DIA-202612-1097',
        serviceCode: 'DIA-ECG2',
        serviceName: 'Điện tâm đồ (máy 2)',
        roomCode: null,
        roomName: 'Phòng Thăm dò chức năng 1',
        roomLocation: 'Tầng 2, Khu B',
        paymentLabel: 'Đã thanh toán',
        paymentTone: 'emerald',
        progressLabel: 'Có kết quả',
        progressTone: 'emerald',
      },
    ],
  },
  {
    code: 'WAITING_RESULT',
    label: 'Chờ kết quả',
    state: 'DONE',
    startedAt: '2026-12-03T09:26:00+07:00',
    completedAt: '2026-12-03T09:26:00+07:00',
    location: 'Phòng khám Tim mạch 203 - Tầng 2, Khu B',
    note: 'Đã có đủ kết quả cận lâm sàng.',
    diagnostics: [],
  },
  {
    code: 'BACK_TO_DOCTOR',
    label: 'Quay lại bác sĩ đọc kết quả',
    state: 'CURRENT',
    startedAt: '2026-12-03T09:27:00+07:00',
    completedAt: null,
    location: 'Phòng khám Tim mạch 203 - Tầng 2, Khu B',
    note: null,
    diagnostics: [],
  },
  {
    code: 'CONCLUSION_PRESCRIBE',
    label: 'Kết luận & kê đơn',
    state: 'UPCOMING',
    startedAt: null,
    completedAt: null,
    location: 'Phòng khám Tim mạch 203 - Tầng 2, Khu B',
    note: 'Không có đơn thuốc.',
    diagnostics: [],
  },
  {
    code: 'PHARMACY_PAYMENT',
    label: 'Thanh toán thuốc',
    state: 'UPCOMING',
    startedAt: null,
    completedAt: null,
    location: 'Quầy thu ngân',
    note: 'Không phát sinh chi phí thuốc tại bệnh viện.',
    diagnostics: [],
  },
  {
    code: 'PHARMACY_RECEIVE',
    label: 'Nhận thuốc',
    state: 'UPCOMING',
    startedAt: null,
    completedAt: null,
    location: 'Nhà thuốc tầng 1',
    note: 'Không có đơn thuốc.',
    diagnostics: [],
  },
  {
    code: 'COMPLETED',
    label: 'Hoàn tất',
    state: 'UPCOMING',
    startedAt: null,
    completedAt: null,
    location: null,
    note: 'Chưa hoàn tất.',
    diagnostics: [],
  },
];

function LocationProbe() {
  return <div data-testid="route-location">{useLocation().pathname}</div>;
}

function renderStepper(stages: VisitTimelineStageDto[] = BASE_STAGES) {
  return render(
    <MemoryRouter initialEntries={['/patient/visits/VIS-202612-1152/timeline']}>
      <LocationProbe />
      <VisitTimelineStepper stages={stages} />
    </MemoryRouter>,
  );
}

describe('VisitTimelineStepper — dựng lại thanh lộ trình', () => {
  it('gom 12 bước thành 4 cụm, mỗi cụm 3 bước', () => {
    const clusters = groupTimelineStages(BASE_STAGES);
    expect(clusters.map((cluster) => cluster.id)).toEqual([
      'INTAKE',
      'CONSULT',
      'DIAGNOSTIC',
      'MEDICATION',
    ]);
    expect(clusters.map((cluster) => cluster.items.length)).toEqual([3, 3, 3, 3]);
    expect(clusters.map((cluster) => cluster.label)).toEqual([
      'Tiếp nhận',
      'Khám',
      'Cận lâm sàng',
      'Thuốc & hoàn tất',
    ]);
  });

  it('gộp bước SKIPPED vào một chip, không chiếm cột cụm', async () => {
    const user = userEvent.setup();
    const stages = BASE_STAGES.map((stage) =>
      ['CLS_PAYMENT', 'CLS_EXECUTION', 'WAITING_RESULT'].includes(stage.code)
        ? { ...stage, state: 'SKIPPED' as const }
        : stage,
    );
    renderStepper(stages as VisitTimelineStageDto[]);

    expect(screen.queryByTestId('visit-timeline-cluster-DIAGNOSTIC')).toBeNull();
    expect(groupTimelineStages(stages as VisitTimelineStageDto[])).toHaveLength(3);

    const chip = screen.getByTestId('visit-timeline-skipped-chip');
    expect(chip).toHaveTextContent('Bỏ qua 3 bước');
    await user.click(chip);

    const panel = screen.getByTestId('visit-timeline-panel');
    expect(within(panel).getByText('Bỏ qua 3 bước')).toBeInTheDocument();
    expect(within(panel).getByText('Thanh toán CLS')).toBeInTheDocument();
    expect(within(panel).getByText('Thực hiện CLS')).toBeInTheDocument();
    expect(within(panel).getByText('Chờ kết quả')).toBeInTheDocument();
  });

  it('dùng nhãn ngắn trên thanh và giữ nhãn đầy đủ trong tooltip', () => {
    renderStepper();
    const stage = screen.getByTestId('visit-timeline-bar-stage-CHECKED_IN');
    expect(stage).toHaveTextContent('Check-in');
    expect(stage).not.toHaveTextContent('Check-in & thanh toán phí khám');
    expect(stage).toHaveAttribute(
      'title',
      expect.stringContaining('Check-in & thanh toán phí khám'),
    );
  });

  it('đặt badge Đang diễn ra trong flow, không absolute chồng chữ', () => {
    renderStepper();
    const badge = screen.getByTestId('visit-timeline-current-badge-BACK_TO_DOCTOR');
    expect(badge).toHaveTextContent('Đang diễn ra');
    expect(badge.className).not.toMatch(/\\babsolute\\b/);
    expect(badge.closest('.absolute')).toBeNull();
    expect(screen.getByTestId('visit-timeline-bar-stage-BACK_TO_DOCTOR').className).not.toMatch(
      /\\babsolute\\b/,
    );
  });

  it('chỉ bước hiện tại và bước kế tiếp hiện địa điểm', () => {
    renderStepper();
    expect(screen.getByTestId('visit-timeline-bar-location-BACK_TO_DOCTOR')).toBeInTheDocument();
    expect(
      screen.getByTestId('visit-timeline-bar-location-CONCLUSION_PRESCRIBE'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('visit-timeline-bar-location-EXAM_1')).toBeNull();
    expect(screen.getByTestId('visit-timeline-mobile-location-BACK_TO_DOCTOR')).toBeInTheDocument();
    expect(screen.queryByTestId('visit-timeline-mobile-location-WAITING_EXAM')).toBeNull();
  });

  it('bấm bước mở panel đúng giờ/địa điểm/ghi chú/CLS và không đổi route', async () => {
    const user = userEvent.setup();
    renderStepper();
    await user.click(screen.getByTestId('visit-timeline-bar-stage-CLS_EXECUTION'));

    const panel = screen.getByTestId('visit-timeline-panel');
    expect(within(panel).getByText('Thực hiện CLS')).toBeInTheDocument();
    expect(within(panel).getByText('Hoàn tất')).toBeInTheDocument();
    expect(within(panel).getAllByText('09:26').length).toBeGreaterThan(0);
    expect(within(panel).getAllByText('Phòng Cận lâm sàng 205').length).toBeGreaterThan(0);
    expect(within(panel).getByText('3/3 chỉ định đã xong kỹ thuật.')).toBeInTheDocument();
    expect(within(panel).getAllByTestId('visit-timeline-panel-diagnostic')).toHaveLength(3);
    expect(within(panel).getByText('Công thức máu')).toBeInTheDocument();
    expect(screen.getByTestId('route-location')).toHaveTextContent(
      '/patient/visits/VIS-202612-1152/timeline',
    );
  });

  it('render timeline dọc cho mobile', () => {
    renderStepper();
    const list = screen.getByTestId('visit-timeline-mobile-list');
    expect(list).toHaveAttribute('data-layout', 'vertical');
    expect(list.className).toContain('flex-col');
    expect(list.className).toContain('md:hidden');
    expect(screen.getAllByTestId(/^visit-timeline-mobile-stage-/)).toHaveLength(12);
    expect(screen.getByTestId('visit-timeline-mobile-stage-BACK_TO_DOCTOR')).toHaveAttribute(
      'aria-current',
      'step',
    );
  });
});
