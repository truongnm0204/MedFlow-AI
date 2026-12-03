import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { MOCK_SPECIALTIES } from '../data/home-catalog';

/** Danh mục chuyên khoa ngoại trú + bảng giá (anchor #specialties). */
export function SpecialtiesSection() {
  return (
    <section id="specialties" className="scroll-mt-24 bg-canvas py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto mb-10 max-w-2xl space-y-2 text-center">
          <h2 className="text-2xl font-extrabold tracking-tight text-navy uppercase sm:text-3xl">
            Dịch vụ nổi bật &amp; Chuyên khoa
          </h2>
          <div className="mx-auto h-1 w-16 rounded-full bg-primary" />
          <p className="pt-1 text-xs text-sub sm:text-sm">
            100% Khám tự nguyện theo yêu cầu, trang thiết bị đồng bộ thế hệ mới nhất.{' '}
            <Link
              to="/services"
              className="inline-flex items-center gap-1 font-bold text-primary hover:text-primary-dark"
            >
              <span>Xem toàn bộ bảng giá</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {MOCK_SPECIALTIES.map((spec) => (
            <div
              key={spec.id}
              className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-border bg-white p-6 shadow-xs transition-all hover:-translate-y-0.5 hover:border-sky-300 hover:shadow-md"
            >
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary to-sky-400 opacity-0 transition-opacity group-hover:opacity-100"
              />
              <div className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-sky-100 bg-sky-50 transition-colors group-hover:bg-sky-100">
                    {spec.icon}
                  </div>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                    {spec.tag}
                  </span>
                </div>

                <div>
                  <h3 className="text-base font-bold text-navy group-hover:text-primary">
                    {spec.name}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-sub">{spec.desc}</p>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
                <div>
                  <span className="block font-mono text-[10px] text-slate-400">
                    Giá khám niêm yết:
                  </span>
                  <span className="font-mono text-sm font-bold text-primary-dark">
                    {spec.price}
                  </span>
                </div>
                <Link
                  to="/booking"
                  className="rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-1.5 text-xs font-bold text-primary-dark transition-colors hover:bg-primary hover:text-white"
                >
                  Đặt khám
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
