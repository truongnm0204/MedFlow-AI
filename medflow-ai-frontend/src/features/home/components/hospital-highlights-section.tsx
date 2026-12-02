import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { HOSPITAL_STATS } from '../data/home-catalog';

/** Khối giới thiệu bệnh viện & số liệu năng lực theo phong cách benhviennoitiet.vn. */
export function HospitalHighlightsSection() {
  return (
    <section
      aria-label="Năng lực và quy mô MedFlowAI"
      className="border-b border-border bg-canvas py-16"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          {/* Left Institutional Image */}
          <div className="lg:col-span-5">
            <div className="overflow-hidden rounded-2xl border border-border bg-white shadow-md">
              <img
                src="/assets/home/hero-banner-1.jpg"
                alt="Cơ sở vật chất hiện đại tại Bệnh viện MedFlowAI"
                className="aspect-[4/3] w-full object-cover"
              />
            </div>
          </div>

          {/* Right Editorial Summary & Prominent Numbers */}
          <div className="space-y-6 lg:col-span-7">
            <div className="space-y-2">
              <p className="text-xs font-bold tracking-wider text-primary uppercase">
                Bệnh Viện Đa Khoa Thông Minh MedFlowAI
              </p>
              <h2 className="text-2xl font-extrabold tracking-tight text-navy sm:text-3xl">
                Chuyên môn cao – Công nghệ hiện đại – Dịch vụ tận tâm
              </h2>
              <p className="text-xs leading-relaxed text-sub sm:text-sm">
                MedFlowAI là hệ thống khám chữa bệnh ngoại trú tự nguyện ứng dụng bệnh án điện tử
                chuẩn HL7/FHIR và hệ thống xét nghiệm đồng bộ ISO 15189, đặt trải nghiệm an toàn
                và minh bạch của người bệnh làm trung tâm.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {HOSPITAL_STATS.map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-border bg-white p-4 shadow-2xs"
                >
                  <div className="font-mono text-2xl font-black text-primary sm:text-3xl">
                    {stat.value}
                  </div>
                  <div className="mt-1 text-xs font-bold text-navy">{stat.label}</div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <Link
                to="/doctors"
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-primary-dark"
              >
                <span>Khám phá đội ngũ chuyên gia</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <a
                href="#about"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-navy hover:text-primary"
              >
                <span>Xem quy trình khám 4 bước</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
