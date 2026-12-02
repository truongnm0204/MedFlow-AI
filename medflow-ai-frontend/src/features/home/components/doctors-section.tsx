import { ArrowRight, Star } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { MOCK_DOCTORS } from '../data/home-catalog';
import type { Doctor } from '../types/home.types';

function DoctorPortrait({ doctor }: { doctor: Doctor }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (doctor.avatarUrl && !imgFailed) {
    return (
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-gradient-to-b from-sky-50 to-slate-100">
        <img
          src={doctor.avatarUrl}
          alt={doctor.name}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
        />
        <span className="absolute bottom-3 left-3 rounded-full bg-navy/85 px-2.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
          {doctor.degree}
        </span>
      </div>
    );
  }

  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center bg-gradient-to-br from-sky-50 to-slate-100">
      <div
        aria-hidden="true"
        className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-lg font-bold text-white shadow-md shadow-sky-600/20"
      >
        {doctor.avatar}
      </div>
      <span className="mt-2 rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold text-navy shadow-2xs">
        {doctor.degree}
      </span>
    </div>
  );
}

/** Đội ngũ bác sĩ tiêu biểu (anchor #doctors). */
export function DoctorsSection() {
  return (
    <section id="doctors" className="scroll-mt-24 border-t border-border bg-white py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto mb-10 max-w-2xl space-y-2 text-center">
          <h2 className="text-2xl font-extrabold tracking-tight text-navy uppercase sm:text-3xl">
            Đội ngũ bác sĩ
          </h2>
          <div className="mx-auto h-1 w-16 rounded-full bg-primary" />
          <p className="pt-1 text-xs text-sub sm:text-sm">
            Đội ngũ Tiến sĩ, Bác sĩ Chuyên khoa II trực tiếp thăm khám và tư vấn phác đồ.{' '}
            <Link
              to="/doctors"
              className="inline-flex items-center gap-1 font-bold text-primary hover:text-primary-dark"
            >
              <span>Xem danh sách Bác sĩ</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {MOCK_DOCTORS.map((doc) => (
            <div
              key={doc.id}
              className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-border bg-canvas shadow-2xs transition-all hover:-translate-y-0.5 hover:border-sky-300 hover:bg-white hover:shadow-md"
            >
              <div>
                <DoctorPortrait doctor={doc} />
                <div className="space-y-2 p-5 pb-3">
                  <div>
                    <h3 className="text-sm leading-tight font-extrabold text-navy group-hover:text-primary">
                      {doc.name}
                    </h3>
                    <span className="mt-0.5 block text-[11px] font-semibold text-primary">
                      {doc.role}
                    </span>
                  </div>

                  <div className="space-y-1 text-[11px] text-sub">
                    <div className="font-medium text-ink">Đơn vị: {doc.hospital}</div>
                    {doc.rating.trim() !== '' && (
                      <div className="flex items-center gap-1 font-semibold text-amber-600">
                        <Star className="h-3.5 w-3.5 shrink-0 fill-current" aria-hidden="true" />
                        <span>{doc.rating}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-2 border-t border-border p-5 pt-3.5">
                {doc.earliestSlot.trim() !== '' && (
                  <div className="rounded-lg border border-border bg-white p-2 text-[10px]">
                    <span className="block text-sub">Lịch khám trực tuyến:</span>
                    <strong className="font-mono text-emerald-700">{doc.earliestSlot}</strong>
                  </div>
                )}

                <Link
                  to="/doctors"
                  className="block w-full rounded-xl bg-primary py-2 text-center text-xs font-bold text-white transition-colors hover:bg-primary-dark"
                >
                  {doc.fee.trim() !== '' ? `Đặt hẹn bác sĩ (${doc.fee})` : 'Tra cứu lịch & Đặt hẹn'}
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
