import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

/** Cam kết minh bạch viện phí Non-BHYT (anchor #services). */
export function GuaranteeSection() {
  return (
    <section id="services" className="scroll-mt-24 border-t border-border bg-white py-14">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col items-center justify-between gap-6 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50/60 via-white to-sky-50/70 p-6 shadow-sm sm:p-8 md:flex-row">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-emerald-800">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
              CAM KẾT 100% MINH BẠCH VIỆN PHÍ
            </div>
            <h3 className="text-lg font-extrabold text-navy sm:text-xl">
              Không Phụ Phí Ẩn • Xuất Hóa Đơn VAT Điện Tử Ngay Sau Khám
            </h3>
            <p className="max-w-2xl text-xs leading-relaxed text-slate-600 sm:text-sm">
              MedFlowAI phục vụ khám tự nguyện 100% chất lượng cao. Chúng tôi cung cấp đầy đủ bảng
              kê chi tiết viện phí).
            </p>
          </div>

          <Link
            to="/services"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-xs font-bold whitespace-nowrap text-white shadow-sm transition-colors hover:bg-emerald-700"
          >
            <span>Xem Bảng Giá Đầy Đủ</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
