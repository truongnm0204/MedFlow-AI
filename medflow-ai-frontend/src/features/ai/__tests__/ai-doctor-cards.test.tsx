import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { AiDoctorCards, buildDoctorBookingHref } from '../components/ai-doctor-cards';
import type { AiChatDoctorCard } from '../types/ai-chat.types';

function makeDoctor(overrides: Partial<AiChatDoctorCard> = {}): AiChatDoctorCard {
  return {
    doctorId: 'doc-01',
    doctorCode: 'BS-001',
    fullName: 'Trần Quốc Tuấn',
    title: 'BS.CKII',
    departmentName: 'Tiêu Hóa',
    roomName: 'P.203',
    serviceId: 'svc-01',
    examinationPrice: 250000,
    nextShifts: [
      { date: '2026-12-22', shiftId: 'shift-1700', label: '17:00–21:00', remaining: 5 },
      { date: '2026-12-23', shiftId: 'shift-0730', label: '07:30–11:30', remaining: 2 },
    ],
    ...overrides,
  };
}

function renderCards(doctors: AiChatDoctorCard[] | null | undefined) {
  return render(
    <MemoryRouter>
      <AiDoctorCards doctors={doctors} />
    </MemoryRouter>,
  );
}

describe('AiDoctorCards — thẻ bác sĩ trong khung chat AI', () => {
  it('render đầy đủ thông tin bác sĩ: tên + title, khoa, phòng, giá khám VNĐ', () => {
    renderCards([makeDoctor()]);

    expect(screen.getByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();
    expect(screen.getByText(/Tiêu Hóa/)).toBeInTheDocument();
    expect(screen.getByText(/P\.203/)).toBeInTheDocument();
    expect(screen.getByText('250.000 VNĐ')).toBeInTheDocument();
  });

  it('render 2 bác sĩ thành 2 thẻ riêng biệt', () => {
    renderCards([
      makeDoctor(),
      makeDoctor({
        doctorId: 'doc-02',
        fullName: 'Lê Thị Hương',
        title: null,
        roomName: null,
        examinationPrice: null,
        nextShifts: [],
      }),
    ]);

    expect(screen.getByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();
    // title null → chỉ hiện fullName; examinationPrice null → không có dòng giá.
    expect(screen.getByText('Lê Thị Hương')).toBeInTheDocument();
  });

  it('tối đa 3 ca khám từ nextShifts (ca thứ 4 bị cắt)', () => {
    renderCards([
      makeDoctor({
        nextShifts: [
          { date: '2026-12-22', shiftId: 's1', label: '07:30–09:00', remaining: 1 },
          { date: '2026-12-22', shiftId: 's2', label: '09:00–11:30', remaining: 2 },
          { date: '2026-12-23', shiftId: 's3', label: '13:30–16:30', remaining: 3 },
          { date: '2026-12-24', shiftId: 's4', label: '17:00–21:00', remaining: 4 },
        ],
      }),
    ]);

    expect(screen.getByText(/07:30–09:00/)).toBeInTheDocument();
    expect(screen.getByText(/09:00–11:30/)).toBeInTheDocument();
    expect(screen.getByText(/13:30–16:30/)).toBeInTheDocument();
    expect(screen.queryByText(/17:00–21:00/)).not.toBeInTheDocument();
  });

  it('nút Đặt khám của mỗi ca trỏ đúng href gồm doctorId/serviceId/date/slotId (=shiftId string)', () => {
    renderCards([makeDoctor()]);

    const links = screen.getAllByRole('link', { name: /Đặt khám/ });
    const firstShiftLink = links.find((link) =>
      link.getAttribute('href')?.includes('slotId=shift-1700'),
    );
    expect(firstShiftLink).toBeDefined();
    expect(firstShiftLink?.getAttribute('href')).toBe(
      '/doctors/doc-01/booking?serviceId=svc-01&date=2026-12-22&slotId=shift-1700',
    );
  });

  it('hiển thị nhãn ca dd/MM + giờ + số chỗ còn lại', () => {
    renderCards([makeDoctor()]);

    expect(screen.getByText(/22\/12 17:00–21:00 — còn 5 chỗ/)).toBeInTheDocument();
    expect(screen.getByText(/23\/12 07:30–11:30 — còn 2 chỗ/)).toBeInTheDocument();
  });

  it('bác sĩ không còn ca nào: vẫn render thẻ + nút đặt khám chung (không có hàng ca)', () => {
    renderCards([makeDoctor({ nextShifts: [] })]);

    expect(screen.getByText('BS.CKII Trần Quốc Tuấn')).toBeInTheDocument();
    expect(screen.queryByText(/còn \d+ chỗ/)).not.toBeInTheDocument();
    const cta = screen.getByRole('link', { name: /Đặt khám với Trần Quốc Tuấn/ });
    expect(cta.getAttribute('href')).toBe('/doctors/doc-01/booking?serviceId=svc-01');
  });

  it('không render gì khi doctors undefined/null/rỗng', () => {
    const empty = renderCards([]);
    expect(empty.container).toBeEmptyDOMElement();
    empty.unmount();

    const nullish = renderCards(null);
    expect(nullish.container).toBeEmptyDOMElement();
    nullish.unmount();

    const undef = renderCards(undefined);
    expect(undef.container).toBeEmptyDOMElement();
  });

  it('buildDoctorBookingHref encodeURIComponent id chứa ký tự đặc biệt', () => {
    const href = buildDoctorBookingHref('doc id/01', 'svc-01', {
      date: '2026-12-22',
      shiftId: 'shift abc',
      label: '17:00–21:00',
      remaining: 1,
    });
    expect(href).toBe(
      '/doctors/doc%20id%2F01/booking?serviceId=svc-01&date=2026-12-22&slotId=shift+abc',
    );
  });

  it('buildDoctorBookingHref bỏ date sai format và shiftId rỗng', () => {
    const href = buildDoctorBookingHref('doc-01', 'svc-01', {
      date: 'khong-phai-ngay',
      shiftId: '   ',
      label: '17:00–21:00',
      remaining: 1,
    });
    expect(href).toBe('/doctors/doc-01/booking?serviceId=svc-01');
  });
});
