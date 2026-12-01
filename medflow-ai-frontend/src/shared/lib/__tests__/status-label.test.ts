import { describe, expect, it } from 'vitest';

import {
  actionOutcomeLabel,
  blockedReasonLabel,
  prescriptionStatusLabel,
  resultStatusLabel,
  selectionStatusLabel,
} from '../status-label';

describe('blockedReasonLabel', () => {
  it('maps known machine codes to Vietnamese labels', () => {
    expect(blockedReasonLabel('UNPAID_DIAGNOSTIC_FEE')).toBe('Chưa thanh toán phí CLS');
    expect(blockedReasonLabel('UNPAID_EXAMINATION_FEE')).toBe('Chưa thanh toán phí khám');
    expect(blockedReasonLabel('UNPAID_AT_COUNTER')).toBe('Chưa thanh toán tại quầy');
    expect(blockedReasonLabel('RESCHEDULE_REQUIRED')).toBe('Cần đổi lịch hẹn');
  });

  it('normalizes surrounding whitespace and casing for codes', () => {
    expect(blockedReasonLabel('  unpaid_diagnostic_fee  ')).toBe('Chưa thanh toán phí CLS');
  });

  it('never leaks an unmapped code', () => {
    const label = blockedReasonLabel('SOME_FUTURE_BLOCK_CODE');
    expect(label).toBe('Bị tạm chặn');
    expect(label).not.toContain('SOME_FUTURE_BLOCK_CODE');
  });

  it('returns staff free text verbatim', () => {
    expect(blockedReasonLabel('Bệnh nhân vắng mặt khi gọi tên 3 lần')).toBe(
      'Bệnh nhân vắng mặt khi gọi tên 3 lần',
    );
    expect(blockedReasonLabel('Chờ kết quả xét nghiệm máu')).toBe('Chờ kết quả xét nghiệm máu');
  });

  it('falls back to a generic label for empty values', () => {
    expect(blockedReasonLabel(null)).toBe('Không xác định');
    expect(blockedReasonLabel('   ')).toBe('Không xác định');
  });
});

describe('selectionStatusLabel', () => {
  it('maps selection statuses to Vietnamese labels', () => {
    expect(selectionStatusLabel('ACCEPTED')).toBe('Đã đồng ý');
    expect(selectionStatusLabel('UNDECIDED')).toBe('Chưa quyết định');
    expect(selectionStatusLabel('DECLINED')).toBe('Đã từ chối');
    expect(selectionStatusLabel('REVIEW_REQUIRED')).toBe('Chờ BS xem xét');
    expect(selectionStatusLabel('SKIPPED_AFTER_PAID')).toBe('Bỏ qua sau thanh toán');
  });

  it('does not leak unknown codes', () => {
    expect(selectionStatusLabel('UNKNOWN_SELECTION')).toBe('Không xác định');
    expect(selectionStatusLabel(null)).toBe('Không xác định');
  });
});

describe('resultStatusLabel', () => {
  it('reuses order status labels for shared result statuses', () => {
    expect(resultStatusLabel('PRELIMINARY')).toBe('Kết quả sơ bộ');
    expect(resultStatusLabel('FINALIZED')).toBe('Đã duyệt');
    expect(resultStatusLabel('VERIFIED')).toBe('Đã thẩm định');
    expect(resultStatusLabel('PENDING_VERIFY')).toBe('Chờ duyệt kết quả');
    expect(resultStatusLabel('PERFORMED_AWAITING_RESULT')).toBe('Đã lấy mẫu / Chờ KQ');
  });

  it('maps result-only statuses', () => {
    expect(resultStatusLabel('NONE')).toBe('Chưa có kết quả');
    expect(resultStatusLabel('PENDING')).toBe('Chờ xử lý');
    expect(resultStatusLabel('DRAFT')).toBe('Bản nháp');
  });

  it('does not leak unknown codes', () => {
    expect(resultStatusLabel('SOMETHING_NEW')).toBe('Không xác định');
  });
});

describe('prescriptionStatusLabel', () => {
  it('maps prescription lifecycle codes to Vietnamese labels', () => {
    expect(prescriptionStatusLabel('DRAFT')).toBe('Đơn nháp');
    expect(prescriptionStatusLabel('ISSUED')).toBe('Đã phát hành');
    expect(prescriptionStatusLabel('SIGNED')).toBe('Đã ký');
    expect(prescriptionStatusLabel('DISPENSED')).toBe('Đã cấp phát');
    expect(prescriptionStatusLabel('PARTIALLY_DISPENSED')).toBe('Cấp phát một phần');
    expect(prescriptionStatusLabel('PENDING_DISPENSE')).toBe('Chờ cấp phát');
    expect(prescriptionStatusLabel('CANCELLED')).toBe('Đã hủy');
    expect(prescriptionStatusLabel('COMPLETED')).toBe('Hoàn tất');
  });

  it('normalizes casing and never leaks unknown codes', () => {
    expect(prescriptionStatusLabel('  draft ')).toBe('Đơn nháp');
    expect(prescriptionStatusLabel('SOME_FUTURE_RX_STATUS')).toBe('Không xác định');
    expect(prescriptionStatusLabel(null)).toBe('Không xác định');
  });
});

describe('actionOutcomeLabel', () => {
  it('maps mutation outcome codes to Vietnamese sentences', () => {
    expect(actionOutcomeLabel('DIAGNOSTIC_RESULT_ENTERED')).toBe('Đã lưu kết quả');
    expect(actionOutcomeLabel('RESULT_SAVED')).toBe('Đã lưu kết quả');
    expect(actionOutcomeLabel('RESULT_FINALIZED')).toBe('Đã duyệt kết quả');
    expect(actionOutcomeLabel('OPENED')).toBe('Đã mở hồ sơ');
    expect(actionOutcomeLabel('ALREADY_IN_PROGRESS')).toBe('Đang khám');
    expect(actionOutcomeLabel('PATIENT_RECEIVED')).toBe('Đã tiếp nhận bệnh nhân');
    expect(actionOutcomeLabel('CREATED')).toBe('Đã tạo');
  });

  it('resolves queue status transition codes through the target status label', () => {
    expect(actionOutcomeLabel('STATUS_READY')).toBe('Đã chuyển sang: Sẵn sàng');
    expect(actionOutcomeLabel('STATUS_IN_PROGRESS')).toBe('Đã chuyển sang: Đang thực hiện');
  });

  it('never leaks an unmapped outcome code', () => {
    const label = actionOutcomeLabel('SOME_FUTURE_OUTCOME');
    expect(label).toBe('Đã xử lý');
    expect(label).not.toContain('SOME_FUTURE_OUTCOME');
    expect(actionOutcomeLabel('STATUS_UNKNOWN_TARGET')).toBe('Đã xử lý');
    expect(actionOutcomeLabel(null)).toBe('Đã xử lý');
  });
});
