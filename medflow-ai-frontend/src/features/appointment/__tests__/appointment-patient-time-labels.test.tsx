import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/shared/lib/axios';
import type * as ServerClockModule from '@/shared/lib/server-clock';

import { AppointmentCard } from '../components/appointment-card';
import { MOCK_APPOINTMENTS } from '../data/appointment-list-mock';
import { AppointmentDetailPage } from '../pages/appointment-detail-page';
import type { AppointmentListItem } from '../types/appointment-list.types';

const clock = vi.hoisted(() => ({
  now: new Date(2026, 9, 13, 8, 30),
  version: 0,
  listeners: new Set<() => void>(),
}));

vi.mock('@/shared/lib/server-clock', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerClockModule>();
  return {
    ...actual,
    getNow: () => clock.now,
    getNowMs: () => clock.now.getTime(),
    getServerClockVersion: () => clock.version,
    subscribeServerClock: (listener: () => void) => {
      clock.listeners.add(listener);
      return () => {
        clock.listeners.delete(listener);
      };
    },
  };
});

function setClock(date: Date) {
  act(() => {
    clock.now = date;
    clock.version += 1;
    for (const listener of clock.listeners) listener();
  });
}

function makeAppointment(overrides: Partial<AppointmentListItem> = {}): AppointmentListItem {
  return { ...MOCK_APPOINTMENTS[0]!, ...overrides };
}

const BE_SLOT = {
  scheduledAt: '2026-10-13T09:00:00',
  lateAfter: '2026-10-13T09:15:00',
  slotEndsAt: '2026-10-13T09:30:00',
};

let detailAppointment: AppointmentListItem;

beforeEach(() => {
  clock.now = new Date(2026, 9, 13, 8, 30);
  clock.version = 0;
  clock.listeners.clear();
  detailAppointment = makeAppointment();
  vi.spyOn(apiClient, 'get').mockImplementation(async () => ({ data: detailAppointment }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderCard(
  appointment: AppointmentListItem,
  handlers: { onBookNew?: (appointment: AppointmentListItem) => void } = {},
) {
  return render(
    <AppointmentCard appointment={appointment} onViewTicketModal={vi.fn()} {...handlers} />,
  );
}

function renderDetail(appointmentId: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/appointments/${appointmentId}`]}>
        <Routes>
          <Route path="/appointments/:appointmentId" element={<AppointmentDetailPage />} />
          <Route path="/booking" element={<div>TRANG ĐẶT LỊCH</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AppointmentCard — nhãn quá giờ/vắng mặt theo giờ server', () => {
  it('giữ nhãn cũ của BE trước lateAfter', () => {
    renderCard(makeAppointment(BE_SLOT));

    expect(screen.getByText('ĐÃ XÁC NHẬN - SẮP ĐẾN GIỜ KHÁM')).toBeInTheDocument();
    expect(screen.queryByText('Đã quá giờ hẹn')).toBeNull();
  });

  it('trước checkInOpensAt: hiện chip chưa tới giờ check-in và giờ mở', () => {
    renderCard(makeAppointment({ ...BE_SLOT, checkInOpensAt: '2026-10-13T09:00:00' }));

    expect(screen.getByText('Chưa tới giờ check-in')).toBeInTheDocument();
    expect(screen.getByText('Check-in mở từ 09:00')).toBeInTheDocument();
    expect(screen.queryByText('Đã quá giờ hẹn')).toBeNull();
  });

  it('thiếu checkInOpensAt: không hiện chip khoá check-in', () => {
    renderCard(makeAppointment(BE_SLOT));

    expect(screen.queryByText('Chưa tới giờ check-in')).toBeNull();
    expect(screen.queryByText(/Check-in mở từ/)).toBeNull();
  });

  it('hiện nhãn cam và hạn check-in đúng slotEndsAt khi trong [lateAfter, slotEndsAt)', () => {
    setClock(new Date(2026, 9, 13, 9, 20));

    renderCard(makeAppointment(BE_SLOT));

    expect(screen.getByText('Đã quá giờ hẹn')).toBeInTheDocument();
    expect(
      screen.getByText('Vui lòng check-in tại quầy trước 09:30 (giờ kết thúc khung)'),
    ).toBeInTheDocument();
    expect(screen.queryByText('ĐÃ XÁC NHẬN - SẮP ĐẾN GIỜ KHÁM')).toBeNull();
  });

  it('hiển thị như Vắng mặt khi đã qua slotEndsAt nhưng chưa bị sweep NO_SHOW', () => {
    const onBookNew = vi.fn();
    setClock(new Date(2026, 9, 13, 9, 31));

    renderCard(makeAppointment(BE_SLOT), { onBookNew });

    expect(screen.getByText('Vắng mặt')).toBeInTheDocument();
    expect(screen.getByText('Lịch hẹn đã quá khung giờ tiếp đón')).toBeInTheDocument();
    expect(screen.queryByText('Đã quá giờ hẹn')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Đặt lịch mới' }));
    expect(onBookNew).toHaveBeenCalledTimes(1);
  });

  it('status NO_SHOW hiện Vắng mặt + Đặt lịch mới và ẩn Đổi lịch/Hủy', () => {
    const onBookNew = vi.fn();

    renderCard(
      makeAppointment({
        status: 'NO_SHOW',
        statusBannerLabel: 'NO_SHOW',
        availableActions: ['CANCEL', 'RESCHEDULE'],
      }),
      { onBookNew },
    );

    expect(screen.getByText('Vắng mặt')).toBeInTheDocument();
    expect(
      screen.getByText('Không check-in trong khung giờ tiếp đón (09:00–09:30)'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Lý do hủy lịch:')).toBeNull();
    expect(screen.queryByText('Người bệnh chủ động hủy lịch hẹn trước giờ khám.')).toBeNull();
    expect(screen.queryByText('Hủy lịch hẹn')).toBeNull();
    expect(screen.queryByText('Đổi lịch khám')).toBeNull();
    expect(screen.getByRole('button', { name: 'Đặt lịch mới' })).toBeInTheDocument();
  });

  it('CANCELLED có cancellationReason thật thì hiện lý do, không hiện câu mặc định', () => {
    renderCard(
      makeAppointment({
        status: 'CANCELLED',
        statusBannerLabel: 'ĐÃ HỦY BỞI NGƯỜI BỆNH',
        cancellationReason: 'Người bệnh bận công tác đột xuất.',
      }),
    );

    expect(screen.getByText('Lý do hủy lịch:')).toBeInTheDocument();
    expect(screen.getByText('Người bệnh bận công tác đột xuất.')).toBeInTheDocument();
    expect(screen.queryByText('Người bệnh chủ động hủy lịch hẹn trước giờ khám.')).toBeNull();
  });

  it('CANCELLED không có cancellationReason thì không hiện khối lý do', () => {
    renderCard(
      makeAppointment({
        status: 'CANCELLED',
        statusBannerLabel: 'ĐÃ HỦY',
        cancellationReason: null,
      }),
    );

    expect(screen.queryByText('Lý do hủy lịch:')).toBeNull();
    expect(screen.queryByText('Người bệnh chủ động hủy lịch hẹn trước giờ khám.')).toBeNull();
  });

  it('đọc lateAfter/slotEndsAt/scheduledAt từ DTO BE thay vì fallback timeRange', () => {
    const beAppointment = makeAppointment({
      scheduledTimeRange: '09:00 - 09:30',
      scheduledAt: '2026-10-13T10:00:00',
      lateAfter: '2026-10-13T10:15:00',
      slotEndsAt: '2026-10-13T10:30:00',
    });
    setClock(new Date(2026, 9, 13, 9, 20));

    renderCard(beAppointment);

    expect(screen.getByText('ĐÃ XÁC NHẬN - SẮP ĐẾN GIỜ KHÁM')).toBeInTheDocument();
    expect(screen.queryByText('Đã quá giờ hẹn')).toBeNull();

    setClock(new Date(2026, 9, 13, 10, 16));
    expect(screen.getByText('Đã quá giờ hẹn')).toBeInTheDocument();
    expect(
      screen.getByText('Vui lòng check-in tại quầy trước 10:30 (giờ kết thúc khung)'),
    ).toBeInTheDocument();
  });

  it('tự cập nhật nhãn khi giờ server đổi qua các mốc', () => {
    renderCard(makeAppointment(BE_SLOT), { onBookNew: vi.fn() });

    expect(screen.getByText('ĐÃ XÁC NHẬN - SẮP ĐẾN GIỜ KHÁM')).toBeInTheDocument();

    setClock(new Date(2026, 9, 13, 9, 16));
    expect(screen.getByText('Đã quá giờ hẹn')).toBeInTheDocument();

    setClock(new Date(2026, 9, 13, 9, 30));
    expect(screen.getByText('Vắng mặt')).toBeInTheDocument();
    expect(screen.queryByText('Đã quá giờ hẹn')).toBeNull();
  });
});

describe('AppointmentDetailPage — nhãn quá giờ/vắng mặt theo giờ server', () => {
  it('trước checkInOpensAt: hiện chip, giờ mở và khoá nút QR check-in', async () => {
    detailAppointment = makeAppointment({
      ...BE_SLOT,
      checkInOpensAt: '2026-10-13T09:00:00',
    });

    renderDetail('apt-1013-0902');

    expect(
      await screen.findByRole('heading', { name: 'Chi Tiết Phiếu Hẹn Khám Ngoại Trú' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Chưa tới giờ check-in').length).toBeGreaterThan(0);
    expect(screen.getByText('Check-in mở từ 09:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mở mã QR và phiếu hẹn khám' })).toBeDisabled();

    setClock(new Date(2026, 9, 13, 9, 0));

    // Giờ mở check-in vẫn hiển thị sau khi mở cổng — chỉ nút QR đổi trạng thái.
    expect(screen.getByText('Check-in mở từ 09:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mở mã QR và phiếu hẹn khám' })).toBeEnabled();
  });

  it('hiện nhãn cam + dòng phụ khi trong [lateAfter, slotEndsAt)', async () => {
    setClock(new Date(2026, 9, 13, 9, 20));
    detailAppointment = makeAppointment(BE_SLOT);

    renderDetail('apt-1013-0902');

    expect(
      await screen.findByRole('heading', { name: 'Chi Tiết Phiếu Hẹn Khám Ngoại Trú' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Đã quá giờ hẹn')).toBeInTheDocument();
    expect(
      screen.getByText('Vui lòng check-in tại quầy trước 09:30 (giờ kết thúc khung)'),
    ).toBeInTheDocument();
  });

  it('hiển thị như Vắng mặt khi qua slotEndsAt và cho đặt lịch mới', async () => {
    setClock(new Date(2026, 9, 13, 9, 31));
    detailAppointment = makeAppointment(BE_SLOT);

    renderDetail('apt-1013-0902');

    expect(await screen.findByText('Vắng mặt')).toBeInTheDocument();
    expect(screen.getByText('Lịch hẹn đã quá khung giờ tiếp đón')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đổi Lịch Khám' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hủy lịch hẹn' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Đặt lịch mới' }));
    expect(await screen.findByText('TRANG ĐẶT LỊCH')).toBeInTheDocument();
  });

  it('status NO_SHOW hiện Vắng mặt, ẩn thao tác đổi/hủy dù availableActions có', async () => {
    detailAppointment = makeAppointment({
      status: 'NO_SHOW',
      statusBannerLabel: 'NO_SHOW',
      availableActions: ['CANCEL', 'RESCHEDULE', 'UPDATE_REASON'],
    });

    renderDetail('apt-1013-0902');

    expect(await screen.findByText('Vắng mặt')).toBeInTheDocument();
    expect(screen.getByText('Lịch hẹn đã quá khung giờ tiếp đón')).toBeInTheDocument();
    expect(
      screen.getByText('Không check-in trong khung giờ tiếp đón (09:00–09:30)'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Lý do hủy lịch hẹn:')).toBeNull();
    expect(screen.queryByText('Người bệnh chủ động hủy lịch hẹn trước giờ khám.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Đổi Lịch Khám' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hủy lịch hẹn' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Cập nhật triệu chứng/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Đặt lịch mới' })).toBeInTheDocument();
  });

  it('CANCELLED có lý do thật thì hiện lý do, không hiện câu mặc định', async () => {
    detailAppointment = makeAppointment({
      status: 'CANCELLED',
      statusBannerLabel: 'ĐÃ HỦY BỞI NGƯỜI BỆNH',
      cancellationReason: 'Người bệnh bận công tác đột xuất.',
    });

    renderDetail('apt-1013-0902');

    expect(await screen.findByText('Lý do hủy lịch hẹn:')).toBeInTheDocument();
    expect(screen.getByText('Người bệnh bận công tác đột xuất.')).toBeInTheDocument();
    expect(screen.queryByText('Người bệnh chủ động hủy lịch hẹn trước giờ khám.')).toBeNull();
  });

  it('CANCELLED không có lý do thì không hiện khối lý do', async () => {
    detailAppointment = makeAppointment({
      status: 'CANCELLED',
      statusBannerLabel: 'ĐÃ HỦY',
      cancellationReason: null,
    });

    renderDetail('apt-1013-0902');

    expect(await screen.findByText('ĐÃ HỦY')).toBeInTheDocument();
    expect(screen.queryByText('Lý do hủy lịch hẹn:')).toBeNull();
    expect(screen.queryByText('Người bệnh chủ động hủy lịch hẹn trước giờ khám.')).toBeNull();
  });

  it('status NO_SHOW không hiển thị khối đến sớm/trễ dù đồng hồ lùi về trước giờ hẹn', async () => {
    setClock(new Date(2026, 9, 13, 7, 0));
    detailAppointment = makeAppointment({
      ...BE_SLOT,
      checkInOpensAt: '2026-10-13T07:00:00',
      status: 'NO_SHOW',
      statusBannerLabel: 'NO_SHOW',
    });

    renderDetail('apt-1013-0902');

    expect(await screen.findByText('Vắng mặt')).toBeInTheDocument();
    expect(
      screen.getByText('Không check-in trong khung giờ tiếp đón (09:00–09:30)'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Tình trạng đến khám')).toBeNull();
    expect(screen.queryByText(/Đến sớm/i)).toBeNull();
    expect(screen.queryByText(/Chưa tới giờ check-in/i)).toBeNull();
    expect(screen.queryByText(/Check-in mở từ/i)).toBeNull();

    setClock(new Date(2026, 9, 13, 6, 30));
    expect(screen.queryByText('Tình trạng đến khám')).toBeNull();
    expect(screen.queryByText(/Chưa tới giờ check-in/i)).toBeNull();
    expect(screen.queryByText(/Check-in mở từ/i)).toBeNull();
  });
});
