import { JOURNEY_STEPS } from '../data/home-catalog';

/** Quy trình 4 bước khám không giấy tờ (anchor #about). */
export function JourneySection() {
  return (
    <section id="about" className="scroll-mt-24 border-t border-border bg-canvas py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto mb-12 max-w-2xl space-y-2 text-center">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-xs font-semibold text-emerald-800">
            QUY TRÌNH TINH GỌN
          </div>
          <h2 className="text-2xl font-extrabold tracking-tight text-navy sm:text-3xl">
            4 Bước Khám Ngoại Trú Không Giấy Tờ
          </h2>
          <p className="text-xs text-sub sm:text-sm">
            Tối ưu hóa toàn bộ trải nghiệm từ đặt lịch đến nhận kết quả chỉ trên điện thoại.
          </p>
        </div>

        <div className="relative grid grid-cols-1 gap-6 md:grid-cols-4">
          <div
            aria-hidden="true"
            className="absolute top-10 right-16 left-16 hidden h-0.5 bg-gradient-to-r from-sky-200 via-primary/40 to-emerald-300 md:block"
          />
          {JOURNEY_STEPS.map((item) => (
            <div
              key={item.step}
              className="relative rounded-2xl border border-border bg-white p-6 shadow-xs transition-all hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-md"
            >
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-primary font-mono text-sm font-black text-white shadow-sm shadow-sky-600/25">
                {item.step}
              </div>
              <h3 className="mb-1.5 text-sm font-bold text-navy">{item.title}</h3>
              <p className="text-xs leading-relaxed text-sub">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
