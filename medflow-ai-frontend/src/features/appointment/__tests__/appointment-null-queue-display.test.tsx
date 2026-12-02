import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AppointmentCancelModal } from '../components/appointment-cancel-modal';
import { QueueHeroCard } from '../components/queue-hero-card';
import { MOCK_APPOINTMENTS } from '../data/appointment-list-mock';
import type { AppointmentQueueStatus } from '../types/appointment-queue.types';

const queueStatus: AppointmentQueueStatus = {
  appointmentId: 'apt-null-stt',
  appointmentCode: 'APT-NULL-STT',
  visitCode: 'VIS-NULL-STT',
  queueNumber: null,
  status: 'WAITING',
  statusLabel: 'Đang chờ khám',
  roomName: 'Phòng 204 - Tầng 2, Nhà A',
  doctorName: 'BS.CKII Trần Quốc Tuấn',
  departmentName: 'Khoa Tiêu Hóa - Gan Mật',
  servingQueueNumber: null,
  nextQueueNumber: null,
  estimatedWaitLabel: null,
  visitSteps: [],
  guidanceNote: '',
};

describe('Hiển thị STT khi BE chưa cấp số', () => {
  it('modal hủy lịch hiển thị — thay vì số giả', () => {
    render(
      <AppointmentCancelModal
        appointment={{ ...MOCK_APPOINTMENTS[0], queueNumber: null }}
        onClose={vi.fn()}
        onConfirmCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('STT —')).toBeInTheDocument();
    expect(screen.queryByText('STT 012')).toBeNull();
  });

  it('queue hero card hiển thị — thay vì số giả', () => {
    render(<QueueHeroCard data={queueStatus} />);

    expect(screen.getByText('STT CỦA BẠN: —')).toBeInTheDocument();
  });
});
