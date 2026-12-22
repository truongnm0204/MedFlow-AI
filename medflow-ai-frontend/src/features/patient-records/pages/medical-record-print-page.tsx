import { AlertCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { getErrorMessage } from '@/shared/lib/get-error-message';

import { EmrPrintExamSheet } from '../components/print/emr-print-exam-sheet';
import { EmrPrintPrescriptionSheet } from '../components/print/emr-print-prescription-sheet';
import type { EmrPaperSize } from '../components/print/emr-print-sheet-frame';
import { EmrPrintToolbar, type EmrPrintDocFilter } from '../components/print/emr-print-toolbar';
import { usePatientMedicalRecordDetail } from '../hooks/use-patient-medical-records';

function parseDocFilter(value: string | null): EmrPrintDocFilter {
  return value === 'exam' || value === 'rx' ? value : 'all';
}

/**
 * SCR-PRT-01 — Màn xem trước & in Phiếu khám + Đơn thuốc của bệnh nhân.
 * Route: /emr/:recordId/print (và /patient/emr/:recordId/print); query ?doc=all|exam|rx&rx=<mã đơn>.
 * Nút In ở trang chi tiết mở màn này; chỉ tại đây mới gọi window.print().
 */
export function MedicalRecordPrintPage() {
  const { recordId } = useParams<{ recordId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = usePatientMedicalRecordDetail(recordId);
  const detail = query.data;

  const [docFilter, setDocFilter] = useState<EmrPrintDocFilter>(() =>
    parseDocFilter(searchParams.get('doc')),
  );
  const [paper, setPaper] = useState<EmrPaperSize>('a4');
  const [zoom, setZoom] = useState(100);
  const rxCodeFilter = searchParams.get('rx');

  const prescriptions = useMemo(() => {
    const all = detail?.prescriptions ?? [];
    if (!rxCodeFilter) return all;
    const picked = all.filter((p) => p.prescriptionCode === rxCodeFilter);
    return picked.length > 0 ? picked : all;
  }, [detail, rxCodeFilter]);

  const showExam = docFilter !== 'rx' || prescriptions.length === 0;
  const showRx = docFilter !== 'exam';
  const sheetCount = (showExam ? 1 : 0) + (showRx ? prescriptions.length : 0);

  const handlePrint = useCallback(() => {
    const previousTitle = document.title;
    if (detail) document.title = `Phieu-kham-don-thuoc-${detail.recordCode}`;
    window.print();
    document.title = previousTitle;
  }, [detail]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePrint();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePrint]);

  const goBack = () => {
    if (window.history.length > 1) navigate(-1);
    else navigate(recordId ? `/emr/${encodeURIComponent(recordId)}` : '/emr');
  };

  let page = 0;
  const nextPageLabel = () => {
    page += 1;
    return `Trang ${page}/${sheetCount}`;
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-100 font-sans text-slate-900 antialiased print:bg-white">
      <style>{`
        @page { size: ${paper === 'a5' ? 'A5' : 'A4'} portrait; margin: 0; }
        @media print {
          .emr-print-sheet { transform: none !important; box-shadow: none !important; border: none !important; margin: 0 !important; break-after: page; }
          .emr-print-sheet:last-child { break-after: auto; }
        }
      `}</style>

      <EmrPrintToolbar
        docFilter={docFilter}
        onDocFilterChange={setDocFilter}
        hasPrescription={(detail?.prescriptions.length ?? 0) > 0}
        paper={paper}
        onPaperChange={setPaper}
        zoom={zoom}
        onZoomChange={setZoom}
        onBack={goBack}
        onPrint={handlePrint}
      />

      <main className="flex flex-1 flex-col items-center gap-8 overflow-x-auto px-4 py-8 print:gap-0 print:p-0">
        {query.isPending && (
          <div role="status" className="mt-10 text-center">
            <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-slate-200 border-t-primary" />
            <p className="mt-3 text-sm font-semibold">Đang chuẩn bị bản in...</p>
          </div>
        )}

        {!query.isPending && (query.isError || !detail) && (
          <div
            role="alert"
            className="mt-10 max-w-md rounded-2xl border border-rose-200 bg-white p-8 text-center"
          >
            <AlertCircle className="mx-auto h-8 w-8 text-danger" aria-hidden="true" />
            <p className="mt-3 text-sm font-bold">Không tải được hồ sơ để in</p>
            <p className="mt-1 text-xs text-slate-600">
              {getErrorMessage(query.error, 'Hồ sơ chưa khóa hoặc không thuộc phạm vi của bạn.')}
            </p>
          </div>
        )}

        {detail && showExam && (
          <EmrPrintExamSheet
            detail={detail}
            paper={paper}
            zoom={zoom}
            pageLabel={nextPageLabel()}
          />
        )}
        {detail &&
          showRx &&
          prescriptions.map((rx) => (
            <EmrPrintPrescriptionSheet
              key={rx.prescriptionId}
              detail={detail}
              prescription={rx}
              paper={paper}
              zoom={zoom}
              pageLabel={nextPageLabel()}
            />
          ))}
      </main>
    </div>
  );
}
