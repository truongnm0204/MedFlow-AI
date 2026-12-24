import { useCallback, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  MapPin,
  Printer,
  Route,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';

import { buildPrintAreaStyle, printArea } from '@/shared/lib/print-area';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import type { CheckInPriority, CheckInSuccessResult } from '../types/checkin.types';
import { fetchCheckInResult } from '../api/reception.api';
import { CheckInExamFeeStep } from './checkin-exam-fee-step';
import { PRIORITY_LABELS } from '@/shared/lib/priority';

const PRINT_AREA_ID = 'checkin-slip-print-area';
const PRINT_STYLE = buildPrintAreaStyle(PRINT_AREA_ID, { paper: 'A5', marginMm: 10 });

function printCheckInSlip(result: CheckInSuccessResult) {
  printArea(PRINT_AREA_ID, {
    documentTitle: `Phieu-tiep-nhan-${result.visitCode ?? result.visitId}`,
  });
}

const PRIORITY_BADGE_CONFIG: Record<
  CheckInPriority,
  { label: string; tone: 'emerald' | 'amber' | 'sky' }
> = {
  NORMAL: { label: PRIORITY_LABELS.NORMAL, tone: 'sky' },
  ELDERLY: { label: PRIORITY_LABELS.ELDERLY, tone: 'amber' },
  PREGNANT: { label: PRIORITY_LABELS.PREGNANT, tone: 'emerald' },
  CHILD_UNDER_6: { label: PRIORITY_LABELS.CHILD_UNDER_6, tone: 'sky' },
  DISABLED_SEVERE: { label: PRIORITY_LABELS.DISABLED_SEVERE, tone: 'amber' },
  DISABLED_VERY_SEVERE: { label: PRIORITY_LABELS.DISABLED_VERY_SEVERE, tone: 'amber' },
  MERITORIOUS: { label: PRIORITY_LABELS.MERITORIOUS, tone: 'emerald' },
};

interface CheckInResultContentProps {
  result: CheckInSuccessResult;
  onClose: () => void;
  onPrint?: () => void;
  /** Mở lộ trình lượt khám — do trang cha quyết định điều hướng theo vai trò. */
  onViewJourney?: () => void;
  /** Chèn bước thu phí khám ngay sau khi check-in, trước các nút hành động. */
  beforeActions?: ReactNode;
}

export function CheckInResultContent({
  result,
  onClose,
  onPrint,
  onViewJourney,
  beforeActions,
}: CheckInResultContentProps) {
  const handlePrint = onPrint ?? (() => printCheckInSlip(result));
  const priorityConfig = result.priority
    ? PRIORITY_BADGE_CONFIG[result.priority]
    : PRIORITY_BADGE_CONFIG.NORMAL;

  const instructions = result.nextStepInstructions ?? [
    `Di chuyển đến trước ${result.roomName} (${result.departmentName ?? 'Khu khám ngoại trú'} - Tầng 1).`,
    'Theo dõi màn hình điện tử và lắng nghe loa gọi số thứ tự tiếp nhận.',
    'Chuẩn bị sẵn thẻ CCCD/BHYT bản gốc trước khi vào phòng khám.',
  ];

  // Chưa trả phí khám -> BE chưa cấp STT/hàng đợi; không render khối số thứ tự.
  const feePending = result.isExaminationFeePaid === false;
  const ticketNo = result.ticketNo?.trim() ?? '';
  const showTicket = !feePending && Boolean(ticketNo);

  return (
    <div
      data-testid="checkin-success-view"
      className="py-2 text-center space-y-6 animate-in fade-in zoom-in-95 duration-150"
    >
      <style>{PRINT_STYLE}</style>
      {/* Success Badge */}
      <div className="w-16 h-16 rounded-3xl bg-emerald-100 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto shadow-xs print:hidden">
        <CheckCircle2 className="w-9 h-9" aria-hidden="true" />
      </div>

      {/* Vùng in phiếu tiếp nhận — chỉ phần này xuất hiện khi in, mọi thứ khác (nút,
          bước thu phí, icon thành công) nằm ngoài hoặc print:hidden. */}
      <div id={PRINT_AREA_ID} className="space-y-6 print:space-y-4 print:text-left">
        <div className="space-y-1">
          <div className="flex items-center justify-center gap-2">
            <span className="text-xs font-bold text-emerald-700 uppercase tracking-wider">
              Check-in Thành Công
            </span>
            <Badge tone={priorityConfig.tone}>{priorityConfig.label}</Badge>
          </div>
          {showTicket ? (
            <h3 className="text-2xl font-black text-slate-900">
              Số Thứ Tự: <span className="font-mono text-primary">{ticketNo}</span>
            </h3>
          ) : feePending ? (
            <p data-testid="checkin-ticket-pending" className="text-sm font-bold text-amber-700">
              Chưa cấp số thứ tự — chờ thanh toán phí khám
            </p>
          ) : null}
          <p className="text-xs text-slate-500">
            Lượt khám kích hoạt:{' '}
            <span className="font-mono font-bold text-slate-700">
              {result.visitCode ?? result.visitId}
            </span>
          </p>
          {result.followUpOfVisitId ? (
            <p className="text-xs text-slate-500">
              Tái khám theo lượt khám trước:{' '}
              <span className="font-mono font-bold text-slate-700">
                #{result.followUpOfVisitId}
              </span>
            </p>
          ) : null}
        </div>

        {/* Ticket & Room Information Card */}
        <div className="max-w-lg mx-auto p-5 rounded-2xl bg-canvas border border-border text-left text-xs space-y-3 print:border-slate-300">
          <div className="flex justify-between items-center py-1.5 border-b border-slate-200/60">
            <span className="text-slate-500 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              Bệnh nhân:
            </span>
            <div className="text-right">
              <span className="font-bold text-slate-900">{result.patientName}</span>
              {result.patientCode && (
                <span className="ml-2 font-mono text-[11px] text-slate-500">
                  ({result.patientCode})
                </span>
              )}
            </div>
          </div>

          <div className="flex justify-between items-center py-1.5 border-b border-slate-200/60">
            <span className="text-slate-500 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              Phòng khám:
            </span>
            <span className="font-bold text-emerald-700 text-sm">
              {result.roomName} {result.departmentName ? `• ${result.departmentName}` : ''}
            </span>
          </div>

          <div className="flex justify-between items-center py-1.5 border-b border-slate-200/60">
            <span className="text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              Bác sĩ khám:
            </span>
            <span className="font-bold text-slate-800">
              {result.doctorName?.trim() || 'Chưa phân công'}
            </span>
          </div>

          <div className="flex justify-between items-center py-1.5">
            <span className="text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              Thời gian check-in:
            </span>
            <span className="font-mono text-slate-700">{result.checkedInAt}</span>
          </div>
        </div>

        {/* Queue & Estimated Waiting Section */}
        {showTicket ? (
          <div className="max-w-lg mx-auto grid grid-cols-2 gap-3 text-left">
            <div className="p-3.5 rounded-2xl bg-sky-50/60 border border-sky-100 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <div className="text-[11px] text-sky-800 font-semibold">Đang chờ trước</div>
                <div className="text-sm font-black text-sky-950 font-mono">
                  {result.waitingCountBefore != null ? `${result.waitingCountBefore} người` : '—'}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-amber-50/60 border border-amber-100 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <div className="text-[11px] text-amber-800 font-semibold">Thời gian dự kiến</div>
                <div className="text-sm font-black text-amber-950 font-mono">
                  {result.estimatedWaitMinutes != null
                    ? `~${result.estimatedWaitMinutes} phút`
                    : '—'}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* Next Step Instructions for Patient */}
        <div className="max-w-lg mx-auto p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-left space-y-2.5 print:border-slate-300">
          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            <span>Hướng dẫn tiếp theo cho người bệnh</span>
          </div>
          <ol className="space-y-1.5 text-xs text-slate-600 pl-1">
            {instructions.map((step, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="w-4 h-4 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">
                  {idx + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {beforeActions}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        {onViewJourney ? (
          <Button variant="secondary" size="sm" onClick={onViewJourney} className="gap-2">
            <Route className="w-4 h-4" aria-hidden="true" />
            Xem lộ trình
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" onClick={handlePrint} className="gap-2">
          <Printer className="w-4 h-4" aria-hidden="true" />
          In phiếu tiếp nhận (STT)
        </Button>
        <Button variant="primary" size="sm" onClick={onClose} className="gap-2">
          <span>Hoàn tất & Đóng</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

interface CheckInResultModalProps {
  isOpen: boolean;
  onClose: () => void;
  result: CheckInSuccessResult | null;
  onPrint?: () => void;
  onViewJourney?: (result: CheckInSuccessResult) => void;
  /** Hiện bước thu phí khám thật khi mở lại kết quả check-in (dashboard/workbench). */
  withExamFee?: boolean;
  /** Có mã lịch hẹn thì refetch check-in result sau khi thu phí để nhận STT mới. */
  appointmentIdOrCode?: string | null;
  /** Có handler thì hiện nút Điều phối bác sĩ, khoá đến khi phí khám đã thanh toán. */
  onGoToRouting?: (result: CheckInSuccessResult) => void;
}

export function CheckInResultModal({
  isOpen,
  onClose,
  result,
  onPrint,
  onViewJourney,
  withExamFee = false,
  appointmentIdOrCode,
  onGoToRouting,
}: CheckInResultModalProps) {
  // Kết quả refetch chỉ dùng khi prop `result` gốc chưa đổi — tránh effect đồng bộ state.
  const [refetched, setRefetched] = useState<{
    base: CheckInSuccessResult | null;
    value: CheckInSuccessResult;
  } | null>(null);
  const currentResult = refetched?.base === result ? refetched.value : result;
  const [feeGate, setFeeGate] = useState<{ ready: boolean; reason: string | null }>({
    ready: false,
    reason: 'Đang kiểm tra phí khám...',
  });
  const handleFeeGateChange = useCallback((ready: boolean, reason: string | null) => {
    setFeeGate((prev) =>
      prev.ready === ready && prev.reason === reason ? prev : { ready, reason },
    );
  }, []);

  // Bước thu phí đã invalidate ['visit-charges'] + ['appointments']; ở đây chỉ cần refetch result.
  const handleFeePaid = useCallback(() => {
    const id = appointmentIdOrCode?.trim();
    if (!id) return;
    void fetchCheckInResult(id)
      .then((value) => setRefetched({ base: result, value }))
      .catch(() => undefined);
  }, [appointmentIdOrCode, result]);

  if (!isOpen || !currentResult) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkin-result-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal Dialog */}
      <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-border overflow-hidden z-10 flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-50 via-white to-emerald-50/50 p-6 border-b border-border flex items-start justify-between">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 border border-emerald-200 flex items-center justify-center shadow-xs">
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            </div>
            <div>
              <div className="text-xs font-bold text-emerald-700 tracking-wide uppercase">
                Tiếp Nhận Ngoại Trú • Quầy Lễ Tân
              </div>
              <h2 id="checkin-result-title" className="text-lg font-bold text-ink mt-0.5">
                Kết Quả Tiếp Nhận & Phiếu Khám
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng kết quả check-in"
            className="p-2 rounded-xl text-sub hover:text-ink hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto">
          <CheckInResultContent
            result={currentResult}
            onClose={onClose}
            onPrint={onPrint}
            onViewJourney={onViewJourney ? () => onViewJourney(currentResult) : undefined}
            beforeActions={
              withExamFee ? (
                <CheckInExamFeeStep
                  visitIdOrCode={currentResult.visitCode ?? currentResult.visitId}
                  patientName={currentResult.patientName}
                  patientCode={currentResult.patientCode}
                  isExaminationFeePaid={currentResult.isExaminationFeePaid}
                  examinationFee={currentResult.examinationFee}
                  onGateChange={handleFeeGateChange}
                  onPaid={handleFeePaid}
                />
              ) : undefined
            }
          />
          {withExamFee && onGoToRouting ? (
            <div className="mt-4 flex flex-col items-center gap-1">
              <Button
                size="sm"
                data-testid="checkin-result-routing"
                disabled={!feeGate.ready}
                title={!feeGate.ready ? (feeGate.reason ?? 'Chưa thanh toán phí khám') : undefined}
                onClick={() => {
                  if (!feeGate.ready) return;
                  onGoToRouting(currentResult);
                }}
              >
                Điều phối bác sĩ
              </Button>
              {!feeGate.ready ? (
                <p
                  data-testid="checkin-result-routing-disabled-reason"
                  role="status"
                  className="text-[11px] font-semibold text-amber-700"
                >
                  {feeGate.reason ?? 'Chưa thanh toán phí khám'}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
