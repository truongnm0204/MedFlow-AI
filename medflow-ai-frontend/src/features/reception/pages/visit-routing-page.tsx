import { ArrowLeft } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { Alert } from '@/shared/ui/alert';

import { DoctorDispatchBoard } from '../components/doctor-dispatch-board';
import { ReceptionSidebar } from '../components/reception-sidebar';

export function VisitRoutingPage() {
  const navigate = useNavigate();
  const { visitIdOrCode } = useParams<{ visitIdOrCode?: string }>();
  const [searchParams] = useSearchParams();
  // Dùng `||` thay `??`: path param rỗng/whitespace (ví dụ navigate tới `/reception/routing/`
  // hoặc segment chỉ có khoảng trắng) không được chặn fallback xuống query `visitId`/`visitCode`,
  // vốn là đường vào chính của mọi nút "Điều phối bác sĩ" trong workbench.
  const pathParam = visitIdOrCode?.trim() ?? '';
  const visitId = (
    pathParam ||
    searchParams.get('visitId')?.trim() ||
    searchParams.get('visitCode')?.trim() ||
    ''
  ).trim();

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar activeItem="routing" />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center gap-3 border-b border-border bg-white px-6">
          <button
            type="button"
            onClick={() => navigate('/reception')}
            aria-label="Quay lại dashboard tiếp đón"
            className="rounded-xl p-2 text-sub transition-colors hover:bg-canvas hover:text-navy"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div>
            <div className="text-sm font-bold text-navy">
              Điều phối ca khám &amp; Phân bổ bác sĩ
            </div>
            <div className="text-[11px] text-sub">
              Công suất ngày/ca và danh sách bác sĩ đủ điều kiện
            </div>
          </div>
          {visitId ? (
            <span className="ml-auto rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 font-mono text-[10px] font-semibold text-sky-700">
              {visitId}
            </span>
          ) : null}
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-4 p-6">
          {!visitId ? (
            <Alert tone="warning">
              Thiếu mã lượt khám. Hãy check-in bệnh nhân hoặc tạo lượt vãng lai trước khi điều phối.
            </Alert>
          ) : (
            <DoctorDispatchBoard key={visitId} visitId={visitId} />
          )}
        </main>
      </div>
    </div>
  );
}
