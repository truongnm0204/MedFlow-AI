import type {
  DispensePaymentInfo,
  DispenseQueueItem,
  DispenseQueueTab,
} from './types/dispense-workbench.types';
import { paymentLabel, paymentTone } from './dispense-workbench.logic';
import type { PrescriptionQueueEntry, PrescriptionQueueStatus } from './types/pharmacy.types';

function toQueueStatus(item: DispenseQueueItem, tab: DispenseQueueTab): PrescriptionQueueStatus {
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
    patientCode: '—',
    patientAge: 0,
    prescribingDoctor: 'Nhà thuốc ngoại trú',
    departmentRoom: item.visitId != null ? `Lượt khám ${item.visitId}` : 'Chờ xử lý',
    prescribedAt: '—',
    itemCount: item.steps.length,
    fefoSummary: item.canPrepare ? 'Đủ điều kiện soạn' : 'Chưa đủ điều kiện soạn',
    paymentStatus: toPaymentStatus(item.payment),
    paymentLabel: paymentLabel(item.payment),
    paymentTone: paymentTone(item.payment),
    status: toQueueStatus(item, tab),
    allergyNote: '',
    items: [],
  };
}
