import { ArrowRight, Calendar } from 'lucide-react';
import { Link } from 'react-router-dom';

import { HOSPITAL_NEWS } from '../data/home-catalog';

/** Tin tức y khoa, lịch khám chuyên gia & thông báo bệnh viện. */
export function NewsHighlightsSection() {
  const [featured, ...others] = HOSPITAL_NEWS;

  return (
    <section
      aria-label="Tin tức và thông báo bệnh viện"
      className="border-t border-border bg-white py-16"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto mb-10 max-w-2xl space-y-2 text-center">
          <h2 className="text-2xl font-extrabold tracking-tight text-navy uppercase sm:text-3xl">
            Tin tức – Sự kiện
          </h2>
          <div className="mx-auto h-1 w-16 rounded-full bg-primary" />
          <p className="pt-1 text-xs text-sub sm:text-sm">
            Cập nhật lịch khám chuyên gia, hướng dẫn quy trình và thông tin y khoa mới nhất.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {featured && (
            <article className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-canvas shadow-xs transition-all hover:border-sky-300 hover:shadow-md lg:col-span-6">
              {featured.imageUrl && (
                <div className="relative aspect-[16/9] w-full overflow-hidden bg-slate-100">
                  <img
                    src={featured.imageUrl}
                    alt={featured.title}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <span className="absolute top-3 left-3 rounded-full bg-navy/85 px-3 py-1 text-[10px] font-bold tracking-wider text-white backdrop-blur-sm">
                    {featured.category}
                  </span>
                </div>
              )}

              <div className="flex flex-1 flex-col justify-between p-6">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-sub">
                    <Calendar className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    <span>{featured.date}</span>
                  </div>
                  <h3 className="text-base leading-snug font-extrabold text-navy group-hover:text-primary sm:text-lg">
                    {featured.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-sub sm:text-sm">{featured.summary}</p>
                </div>

                <div className="mt-5 border-t border-border pt-4">
                  <Link
                    to={featured.href}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:text-primary-dark"
                  >
                    <span>Đặt lịch khám ngay</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </article>
          )}

          <div className="flex flex-col justify-between gap-4 lg:col-span-6">
            {others.map((item) => {
              const isHash = item.href.startsWith('#');
              const ActionContent = (
                <article className="group flex h-full flex-col justify-between rounded-2xl border border-border bg-canvas p-5 transition-all hover:border-sky-300 hover:bg-white hover:shadow-sm">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-md bg-sky-50 px-2.5 py-0.5 text-[10px] font-bold text-primary">
                        {item.category}
                      </span>
                      <span className="font-mono text-[11px] text-sub">{item.date}</span>
                    </div>
                    <h3 className="text-sm leading-snug font-bold text-navy group-hover:text-primary">
                      {item.title}
                    </h3>
                    <p className="text-xs leading-relaxed text-sub">{item.summary}</p>
                  </div>
                  <div className="mt-3 flex items-center gap-1 text-[11px] font-bold text-primary">
                    <span>Xem chi tiết</span>
                    <ArrowRight
                      className="h-3 w-3 transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </div>
                </article>
              );

              return isHash ? (
                <a key={item.id} href={item.href} className="block flex-1">
                  {ActionContent}
                </a>
              ) : (
                <Link key={item.id} to={item.href} className="block flex-1">
                  {ActionContent}
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
