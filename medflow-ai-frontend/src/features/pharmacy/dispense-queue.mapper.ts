import type {
  DispensePaymentInfo,
  DispenseQueueItem,
  DispenseQueueTab,
} from './types/dispense-workbench.types';
import { paymentLabel, paymentTone } from './dispense-workbench.logic';
import type { PrescriptionQueueEntry, PrescriptionQueueStatus } from './types/pharmacy.types';

function toQueueStatus(item: DispenseQueueItem, tab: DispenseQueueTab): PrescriptionQueueStatus {
  switch (item.status.toUpperCase()) {
    case 'PREPARING':
      return 'PREPARING';
    case 'READY':
    case 'PREPARED':
    case 'READY_FOR_DISPENSE':
      return 'READY';
    case 'DISPENSED':
      return 'DISPENSED';
    default:
      break;
  }
  if (tab === 'DANG_SOAN') return 'PREPARING';
  if (tab === 'SAN_SANG_PHAT') return 'READY';
  if (tab === 'DA_PHAT') return 'DISPENSED';
  const confirmStep = item.steps.find((step) => step.code === 'confirm-dispense');
  return confirmStep?.canProceed ? 'READY' : 'PENDING';
}

function toPaymentStatus(payment: DispensePaymentInfo): 'PAID_QR' | 'PENDING_PAYMENT' {
  return payment.status.toUpperCase() === 'PAID' ? 'PAID_QR' : 'PENDING_PAYMENT';
}

/** Chuyển item hàng đợi sang shape bảng hàng đợi dùng chung. */
export function toPrescriptionQueueEntry(
  item: DispenseQueueItem,
  tab: DispenseQueueTab,
): PrescriptionQueueEntry {
  return {
    id: item.id,
    prescriptionCode: item.prescriptionCode || item.id,
    ticketNo: item.ticketNo,
    patientName: item.patientName,
    patientCode: item.patientCode,
    patientAge: item.patientAge,
    prescribingDoctor: item.prescribingDoctor,
    departmentRoom:
      item.departmentRoom || (item.visitCode ? `Lượt ${item.visitCode}` : 'Chưa cập nhật khoa'),
    prescribedAt: item.prescribedAt,
    itemCount: item.itemCount,
    fefoSummary: item.isHoldExpired
      ? 'Hết hạn giữ chỗ'
      : item.canPrepare
        ? 'Đủ điều kiện soạn'
        : 'Chưa đủ điều kiện soạn',
    paymentStatus: toPaymentStatus(item.payment),
    paymentLabel: paymentLabel(item.payment),
    paymentTone: paymentTone(item.payment),
    status: toQueueStatus(item, tab),
    priority: item.priority,
    manualPriority: item.manualPriority,
    allergyNote: '',
    items: [],
  };
}
