import {
  AlertCircle,
  ArrowLeft,
  ChevronRight,
  FileDown,
  FileText,
  Home,
  Lock,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { PatientRecordsSubnav } from '@/features/patient-records/components/patient-records-subnav';
import { AppHeader } from '@/shared/components/layout/app-header';
import { PatientFooter } from '@/shared/components/layout/patient-footer';
import {
  buildDiagnosticResultFileContentUrl,
  downloadProtectedFile,
} from '@/shared/lib/protected-file';

import { PatientDiagnosticPdfPreview } from '../components/patient-diagnostic-pdf-preview';
import {
  usePatientDiagnosticResultDetail,
  usePatientDiagnosticResultsList,
} from '../hooks/use-patient-diagnostic-result';

export function PatientDiagnosticResultPage() {
  const params = useParams<{ orderCode?: string }>();
  const navigate = useNavigate();
  const orderParam = params.orderCode?.trim();

  const detailQuery = usePatientDiagnosticResultDetail(orderParam);
  const listQuery = usePatientDiagnosticResultsList(!orderParam);

  const sheet = detailQuery.data ?? null;

  const handleOpenReportFile = () => {
    const firstFile = sheet?.resultFiles?.[0];
    const targetUrl = firstFile
      ? buildDiagnosticResultFileContentUrl(firstFile.fileId)
      : sheet?.reportFileUrl;
    if (targetUrl) {
      void downloadProtectedFile(targetUrl, firstFile?.fileName ?? sheet?.fileName);
    }
  };

  const canPrintSheet = Boolean(orderParam && sheet?.isPublishedToPatient);
  const sheetOrderCode = sheet?.orderCode;

  /** In (hoặc lưu PDF) CHỈ phiếu kết quả, không in cả màn hình; tên file theo mã chỉ định. */
  const handlePrintSheet = useCallback(() => {
    const previousTitle = document.title;
    if (sheetOrderCode) document.title = `Phieu-ket-qua-CLS-${sheetOrderCode}`;
    window.print();
    document.title = previousTitle;
  }, [sheetOrderCode]);

  useEffect(() => {
    if (!canPrintSheet) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePrintSheet();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canPrintSheet, handlePrintSheet]);

  return (
    <div className="flex min-h-screen flex-col bg-canvas font-sans text-ink antialiased">
      {canPrintSheet && (
        <style>{`
          @page { size: A4 portrait; margin: 10mm; }
          @media print {
            body * { visibility: hidden !important; }
            #diagnostic-result-print-area, #diagnostic-result-print-area * { visibility: visible !important; }
            #diagnostic-result-print-area { position: absolute; left: 0; top: 0; width: 100%; margin: 0 !important; }
            #diagnostic-result-print-area > * { box-shadow: none !important; max-width: none !important; margin: 0 !important; }
          }
        `}</style>
      )}
      <AppHeader />

      <main className="flex-1 pt-5 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <nav
            aria-label="Breadcrumb"
            className="mb-4 flex items-center gap-2 text-xs text-sub print:hidden"
          >
            <Link to="/" className="flex items-center gap-1.5 transition-colors hover:text-primary">
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trang chủ</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <Link to="/patient/emr" className="transition-colors hover:text-primary">
              Hồ sơ bệnh án
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span className="font-semibold text-ink">Kết quả cận lâm sàng</span>
          </nav>

          <PatientRecordsSubnav />

          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <button
              type="button"
              onClick={() => navigate('/patient/emr')}
              aria-label="Quay lại Hồ sơ bệnh án"
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-3.5 py-2 text-xs font-semibold text-navy transition-colors hover:bg-canvas focus-visible:ring-2 focus-visible:ring-primary"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Quay lại Hồ sơ bệnh án</span>
            </button>

            {sheet?.isPublishedToPatient && (
              <div className="flex flex-wrap items-center gap-2">
                {(sheet.reportFileUrl || (sheet.resultFiles?.length ?? 0) > 0) && (
                  <button
                    type="button"
                    onClick={handleOpenReportFile}
                    title="Tải tệp kết quả gốc do kỹ thuật viên đính kèm"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-3.5 py-2 text-xs font-semibold text-navy transition-colors hover:bg-canvas focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tải tệp gốc</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handlePrintSheet}
                  title="Chọn máy in 'Lưu dưới dạng PDF' trong hộp thoại in"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-3.5 py-2 text-xs font-semibold text-navy transition-colors hover:bg-canvas focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tải phiếu PDF</span>
                </button>

                <button
                  type="button"
                  onClick={handlePrintSheet}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-dark focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>In phiếu kết quả (Ctrl+P)</span>
                </button>
              </div>
            )}
          </div>

          <header className="mb-6 print:hidden">
            <h1 className="text-2xl font-bold text-navy">
              {sheet ? sheet.serviceName || 'Kết quả Cận lâm sàng' : 'Kết quả Cận lâm sàng'}
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-sub">
              {orderParam
                ? `Phiếu Kết quả Cận lâm sàng • ${orderParam}`
                : 'Danh sách kết quả cận lâm sàng đã ghi nhận cho hồ sơ của bạn'}
            </p>
          </header>

          {!orderParam && (
            <div className="rounded-2xl border border-border bg-white p-6 text-ink shadow-xs">
              <h2 className="text-base font-bold text-navy">Danh sách Kết quả Cận lâm sàng</h2>
              {listQuery.isPending && (
                <p className="mt-4 text-xs text-sub" role="status">
                  Đang tải danh sách kết quả cận lâm sàng...
                </p>
              )}
              {listQuery.isError && (
                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
                  <span>Không thể tải danh sách kết quả cận lâm sàng.</span>
                  <button
                    type="button"
                    onClick={() => void listQuery.refetch()}
                    className="inline-flex items-center gap-1 font-semibold underline"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Thử lại</span>
                  </button>
                </div>
              )}
              {!listQuery.isPending &&
                !listQuery.isError &&
                (listQuery.data?.length ?? 0) === 0 && (
                  <p className="mt-4 text-xs text-sub">
                    Chưa có kết quả cận lâm sàng nào được ghi nhận cho hồ sơ của bạn.
                  </p>
                )}
              {!listQuery.isPending && (listQuery.data?.length ?? 0) > 0 && (
                <div className="mt-4 divide-y divide-slate-100">
                  {listQuery.data?.map((item) => (
                    <div
                      key={item.orderId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                    >
                      <div>
                        <p className="font-bold text-navy">
                          {item.serviceName}{' '}
                          <span className="font-mono text-primary">({item.orderCode})</span>
                        </p>
                        <p className="text-sub">
                          {item.patientName} • Lượt khám {item.visitCode} • {item.signedAt}
                        </p>
                      </div>
                      <Link
                        to={`/patient/diagnostic-results/${encodeURIComponent(item.orderCode)}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 font-semibold text-white hover:bg-primary-dark"
                      >
                        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Xem phiếu</span>
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {orderParam && detailQuery.isPending && (
            <div
              role="status"
              className="mx-auto max-w-xl rounded-2xl border border-border bg-white p-10 text-center shadow-xs"
            >
              <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-slate-200 border-t-primary" />
              <p className="mt-3 text-sm font-semibold text-ink">
                Đang tải phiếu kết quả cận lâm sàng...
              </p>
            </div>
          )}

          {orderParam && !detailQuery.isPending && (detailQuery.isError || !sheet) && (
            <div
              role="alert"
              className="mx-auto max-w-xl space-y-3 rounded-2xl border border-rose-200 bg-white p-8 text-center text-xs text-rose-900 shadow-xs"
            >
              <AlertCircle className="mx-auto h-8 w-8 text-danger" aria-hidden="true" />
              <p className="text-sm font-bold text-ink">
                Không tìm thấy hoặc không có quyền xem kết quả
              </p>
              <p className="text-sub">
                Chỉ định <span className="font-mono font-semibold">{orderParam}</span> chưa có kết
                quả hoặc không thuộc phạm vi hồ sơ bệnh nhân của bạn.
              </p>
              <button
                type="button"
                onClick={() => void detailQuery.refetch()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 font-semibold text-white hover:bg-primary-dark"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Thử lại</span>
              </button>
            </div>
          )}

          {orderParam && !detailQuery.isPending && sheet && !sheet.isPublishedToPatient && (
            <div className="mx-auto max-w-xl space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-8 text-center text-sm text-amber-900 shadow-xs">
              <Lock className="mx-auto h-8 w-8 text-amber-600" aria-hidden="true" />
              <p className="font-bold">Kết quả chưa được công bố cho Bệnh nhân</p>
              <p className="text-xs">
                Bác sĩ chuyên khoa đang thẩm định và ký duyệt kết quả này. Vui lòng quay lại sau.
              </p>
            </div>
          )}

          {orderParam && !detailQuery.isPending && sheet && sheet.isPublishedToPatient && (
            <div id="diagnostic-result-print-area">
              <PatientDiagnosticPdfPreview sheet={sheet} />
            </div>
          )}
        </div>
      </main>

      <PatientFooter />
    </div>
  );
}
