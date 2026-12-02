import { fireEvent, render, screen } from '@testing-library/react';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it, vi } from 'vitest';

import { ExaminationQueueServicePointCard } from '../components/examination-queue-service-point-card';
import type {
  ExaminationQueueEntryDto,
  ServicePointQueueDto,
} from '../types/examination-queue.types';
import {
  isQueuePresenceRequiredError,
  QUEUE_PRESENCE_REQUIRED_CODE,
  QUEUE_PRESENCE_REQUIRED_MESSAGE,
  resolveQueuePresenceErrorMessage,
} from '../utils/queue-presence-error';

const SERVICE_POINT: ServicePointQueueDto = {
  servicePointId: 'sp-1',
  servicePointName: 'Điểm khám 1',
  roomCode: 'P102',
  roomName: 'Phòng khám Nội 102',
  departmentName: 'Khoa Nội',
  doctorName: 'BS. Test',
  isActive: true,
  currentServingTicketNo: null,
  nextTicketNo: null,
  waitingCount: 1,
  inProgressCount: 0,
  completedCount: 0,
  skippedCount: 0,
  entries: [],
};

function buildReturnEntry(
  overrides: Partial<ExaminationQueueEntryDto> = {},
): ExaminationQueueEntryDto {
  return {
    id: 'q-return-1',
    date: '2026-12-03',
    queueNumber: 12,
    ticketNo: 'R012',
    servingOrder: 1,
    visitCode: 'VIS-2026-1203-001',
    patientName: 'Nguyễn Văn A',
    patientCode: 'BN-001',
    visitType: 'SCHEDULED',
    servicePointId: 'sp-1',
    roomCode: 'P102',
    roomName: 'Phòng khám Nội 102',
    departmentName: 'Khoa Nội',
    doctorName: 'BS. Test',
    status: 'WAITING',
    priority: 'NORMAL',
    queueType: 'RETURN_CONSULTATION',
    presenceStatus: 'NOT_ARRIVED',
    arrivalClass: 'ON_TIME_OR_GRACE',
    scheduledAt: null,
    checkedInAt: '08:00',
    calledAt: null,
    startedAt: null,
    blockedReason: null,
    isExaminationFeePaid: true,
    ...overrides,
  };
}

function renderCard(entry: ExaminationQueueEntryDto, onConfirmPresence = vi.fn()) {
  render(
    <ExaminationQueueServicePointCard
      servicePoint={{ ...SERVICE_POINT, entries: [entry] }}
      canManageQueue
      onSelectPatient={() => undefined}
      onUpdateStatus={() => undefined}
      onConfirmPresence={onConfirmPresence}
    />,
  );
  return onConfirmPresence;
}

describe('Return queue presence gate', () => {
  it('hiện nút Xác nhận có mặt, chip cảnh báo và chặn Cập nhật TT khi chưa xác nhận', () => {
    const entry = buildReturnEntry();
    const onConfirmPresence = renderCard(entry);

    expect(screen.getByText('Chưa xác nhận có mặt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cập nhật trạng thái hàng đợi/ })).toBeDisabled();

    const confirmButton = screen.getByRole('button', {
      name: /Xác nhận có mặt cho Nguyễn Văn A/,
    });
    fireEvent.click(confirmButton);
    expect(onConfirmPresence).toHaveBeenCalledWith(
      entry,
      expect.objectContaining({ servicePointId: SERVICE_POINT.servicePointId }),
    );
  });

  it('khoá khi presenceConfirmed=false dù presenceStatus legacy là PRESENT', () => {
    renderCard(buildReturnEntry({ presenceConfirmed: false, presenceStatus: 'PRESENT' }));

    expect(screen.getByText('Chưa xác nhận có mặt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Xác nhận có mặt cho/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Cập nhật trạng thái hàng đợi/ })).toBeDisabled();
  });

  it('presenceConfirmed=true thắng presenceStatus cũ và mở khóa gọi', () => {
    renderCard(buildReturnEntry({ presenceConfirmed: true, presenceStatus: 'NOT_ARRIVED' }));

    expect(screen.queryByRole('button', { name: /Xác nhận có mặt cho/ })).toBeNull();
    expect(screen.queryByText('Chưa xác nhận có mặt')).toBeNull();
    expect(screen.getByRole('button', { name: /Cập nhật trạng thái hàng đợi/ })).toBeEnabled();
  });

  it('fallback legacy theo presenceStatus khi payload cũ thiếu presenceConfirmed', () => {
    renderCard(buildReturnEntry({ presenceStatus: 'PRESENT' }));

    expect(screen.queryByRole('button', { name: /Xác nhận có mặt cho/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Cập nhật trạng thái hàng đợi/ })).toBeEnabled();
  });
});

describe('resolveQueuePresenceErrorMessage', () => {
  function makeError(status: number, data: Record<string, unknown> | string): AxiosError {
    const config = { headers: {} } as InternalAxiosRequestConfig;
    const response: AxiosResponse = {
      data,
      status,
      statusText: String(status),
      headers: {},
      config,
    };
    const message = typeof data === 'string' ? data : String(data.detail ?? status);
    return new AxiosError(message, `ERR_BAD_REQUEST_${status}`, config, {}, response);
  }

  it('ưu tiên code QUEUE_PRESENCE_REQUIRED dù message khác', () => {
    const error = makeError(409, {
      code: QUEUE_PRESENCE_REQUIRED_CODE,
      detail: 'Không thể thực hiện thao tác.',
    });

    expect(isQueuePresenceRequiredError(error)).toBe(true);
    expect(resolveQueuePresenceErrorMessage(error, 'fallback')).toBe(
      QUEUE_PRESENCE_REQUIRED_MESSAGE,
    );
    expect(QUEUE_PRESENCE_REQUIRED_MESSAGE).toBe('Cần xác nhận có mặt trước khi gọi.');
  });

  it('fallback legacy theo message khi 409 không có code', () => {
    const error = makeError(409, {
      detail:
        '[PATIENT_NOT_PRESENT] Bệnh nhân chưa xác nhận có mặt tại phòng khám; không thể gọi vào phòng.',
    });

    expect(isQueuePresenceRequiredError(error)).toBe(true);
    expect(resolveQueuePresenceErrorMessage(error, 'fallback')).toBe(
      QUEUE_PRESENCE_REQUIRED_MESSAGE,
    );
  });

  it('giữ fallback cho lỗi không liên quan', () => {
    const error = makeError(500, { detail: 'Máy chủ gặp sự cố.' });
    expect(isQueuePresenceRequiredError(error)).toBe(false);
    expect(resolveQueuePresenceErrorMessage(error, 'fallback')).toBe('Máy chủ gặp sự cố.');
  });
});
