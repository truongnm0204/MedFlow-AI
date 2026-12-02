import type { LucideIcon } from 'lucide-react';
import {
  ArrowRight,
  CalendarCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileText,
  MessageSquareHeart,
  QrCode,
  ShieldCheck,
  Stethoscope,
  Wallet,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { HERO_SLIDES } from '../data/home-catalog';
import { useHomeSpecialties, useQuickSlotSearch } from '../hooks/use-patient-home';
import { quickBookingSchema } from '../schemas/home.schemas';
import type { QuickSlotItem } from '../types/home.types';
import { QuickSlotResults } from './quick-slot-results';

interface ServicePillar {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  tone: string;
}

interface QuickPortalLink {
  title: string;
  description: string;
  ctaLabel: string;
  to: string;
  icon: LucideIcon;
}

const SERVICE_PILLARS: ServicePillar[] = [
  {
    title: 'Check-in QR',
    subtitle: 'Tiếp nhận tự động tại quầy tiếp đón',
    icon: QrCode,
    tone: 'text-primary',
  },
  {
    title: 'Khám ngoại trú',
    subtitle: 'Công khai biểu phí trước khi khám',
    icon: ShieldCheck,
    tone: 'text-emerald-700',
  },
  {
    title: 'Hồ sơ EMR',
    subtitle: 'Lưu trữ xuyên suốt lịch sử khám',
    icon: FileText,
    tone: 'text-navy',
  },
  {
    title: 'Đặt hẹn số',
    subtitle: 'Chủ động chọn khung giờ phù hợp',
    icon: CalendarCheck,
    tone: 'text-primary',
  },
];

const ONLINE_PORTAL_SERVICES: QuickPortalLink[] = [
  {
    title: 'Đặt lịch khám trực tuyến',
    description: 'Đăng ký khám nhanh theo chuyên khoa & khung giờ',
    ctaLabel: 'Tại đây',
    to: '/booking',
    icon: CalendarDays,
  },
  {
    title: 'Hỏi đáp cùng chuyên gia',
    description: 'Nhập triệu chứng để gợi ý chuyên khoa phù hợp',
    ctaLabel: 'Đặt câu hỏi',
    to: '#ai-triage',
    icon: MessageSquareHeart,
  },
  {
    title: 'Dịch vụ khám',
    description: 'Tra cứu danh mục dịch vụ & biểu phí công khai',
    ctaLabel: 'Xem thêm',
    to: '/services',
    icon: Wallet,
  },
  {
    title: 'Lịch khám chọn bác sĩ',
    description: 'Xem lịch trực khám của Tiến sĩ, Bác sĩ CKII',
    ctaLabel: 'Xem thêm',
    to: '/doctors',
    icon: Stethoscope,
  },
];

/** Banner lớn toàn chiều rộng chuẩn cổng thông tin bệnh viện + Dịch vụ trực tuyến + Quick Booking. */
export function HeroSection() {
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  const [selectedSpecialty, setSelectedSpecialty] = useState('all');
  const [selectedDate, setSelectedDate] = useState<'today' | 'tomorrow' | 'weekend'>('today');
  const [symptomNote, setSymptomNote] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<QuickSlotItem | null>(null);
  const slotSearch = useQuickSlotSearch();
  const specialties = useHomeSpecialties();

  useEffect(() => {
    if (isPaused || HERO_SLIDES.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveSlideIndex((prev) => (prev + 1) % HERO_SLIDES.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [isPaused]);

  const activeSlide = HERO_SLIDES[activeSlideIndex] ?? HERO_SLIDES[0];

  const handlePrevSlide = () => {
    setActiveSlideIndex((prev) => (prev - 1 + HERO_SLIDES.length) % HERO_SLIDES.length);
  };

  const handleNextSlide = () => {
    setActiveSlideIndex((prev) => (prev + 1) % HERO_SLIDES.length);
  };

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setSelectedSlot(null);

    const parsed = quickBookingSchema.safeParse({
      specialtyId: selectedSpecialty,
      dateOption: selectedDate,
      symptomNote: symptomNote.trim() || undefined,
    });
    if (!parsed.success) {
      slotSearch.reset();
      setValidationError(parsed.error.issues[0]?.message ?? 'Thông tin đặt khám chưa hợp lệ.');
      return;
    }
    // 'all' = không lọc chuyên khoa -> không gửi specialtyId (backend coi là không filter).
    slotSearch.mutate({
      specialtyId: parsed.data.specialtyId === 'all' ? undefined : parsed.data.specialtyId,
      dateOption: parsed.data.dateOption,
      symptomNote: parsed.data.symptomNote,
    });
  };

  return (
    <section className="border-b border-border/70 bg-white">
      {/* Full-width Large Hero Banner Carousel (clean editorial style like benhviennoitiet.vn) */}
      <div
        className="group/banner relative min-h-[460px] w-full overflow-hidden bg-navy sm:min-h-[540px] lg:min-h-[600px]"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
      >
        {HERO_SLIDES.map((slide, idx) => (
          <img
            key={slide.id}
            src={slide.imageUrl}
            alt={slide.imageAlt}
            className={`absolute inset-0 h-full w-full object-cover object-center transition-all duration-700 ${
              idx === activeSlideIndex ? 'scale-100 opacity-100' : 'scale-105 opacity-0'
            }`}
          />
        ))}

        {/* Clean dark gradient for crisp readability without boxing the imagery */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-navy/85 via-navy/55 to-transparent"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-navy/70 via-transparent to-navy/15"
        />

        {/* Circular Prev / Next arrows on banner sides */}
        <button
          type="button"
          onClick={handlePrevSlide}
          aria-label="Banner trước"
          className="absolute top-1/2 left-4 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-navy/40 text-white backdrop-blur-sm transition-all hover:bg-primary hover:border-primary sm:left-6"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={handleNextSlide}
          aria-label="Banner tiếp theo"
          className="absolute top-1/2 right-4 z-20 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-navy/40 text-white backdrop-blur-sm transition-all hover:bg-primary hover:border-primary sm:right-6"
        >
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>

        <div className="relative z-10 mx-auto flex min-h-[460px] max-w-7xl flex-col justify-end px-14 pt-14 pb-16 sm:min-h-[540px] sm:px-20 sm:pb-20 lg:min-h-[600px] lg:px-24">
          <div className="max-w-2xl space-y-4">
            <h1 className="text-3xl leading-tight font-extrabold tracking-tight text-white drop-shadow-sm sm:text-4xl lg:text-5xl">
              {activeSlide.title}
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-slate-100 sm:text-base">
              {activeSlide.subtitle}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                to={activeSlide.primaryCtaTo}
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-6 py-3 text-xs font-bold text-white shadow-lg shadow-sky-950/30 transition-all hover:bg-primary-dark sm:text-sm"
              >
                <CalendarDays className="h-4 w-4" aria-hidden="true" />
                <span>{activeSlide.primaryCtaLabel}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>

              {activeSlide.secondaryCtaTo.startsWith('#') ? (
                <a
                  href={activeSlide.secondaryCtaTo}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/40 bg-white/15 px-6 py-3 text-xs font-bold text-white backdrop-blur-sm transition-colors hover:bg-white/25 sm:text-sm"
                >
                  <span>{activeSlide.secondaryCtaLabel}</span>
                </a>
              ) : (
                <Link
                  to={activeSlide.secondaryCtaTo}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/40 bg-white/15 px-6 py-3 text-xs font-bold text-white backdrop-blur-sm transition-colors hover:bg-white/25 sm:text-sm"
                >
                  <span>{activeSlide.secondaryCtaLabel}</span>
                </Link>
              )}
            </div>
          </div>

          {/* Centered Slide Indicator Dots */}
          <div
            className="mt-8 flex items-center justify-center gap-2"
            role="tablist"
            aria-label="Chọn banner trang chủ"
          >
            {HERO_SLIDES.map((slide, idx) => (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={idx === activeSlideIndex}
                aria-label={`Xem banner ${idx + 1}: ${slide.title}`}
                onClick={() => setActiveSlideIndex(idx)}
                className={`h-2 rounded-full transition-all ${
                  idx === activeSlideIndex ? 'w-8 bg-white' : 'w-2.5 bg-white/50 hover:bg-white/80'
                }`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Dịch vụ trực tuyến (4 uniform cards directly beneath the hero banner like benhviennoitiet.vn) */}
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="mb-8 text-center">
          <h2 className="text-2xl font-extrabold tracking-tight text-navy uppercase sm:text-3xl">
            Dịch vụ trực tuyến
          </h2>
          <div className="mx-auto mt-2.5 h-1 w-16 rounded-full bg-primary" />
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {ONLINE_PORTAL_SERVICES.map((item) => {
            const Icon = item.icon;
            const cardInner = (
              <div className="group flex h-full flex-col items-center justify-between rounded-2xl border border-border bg-white p-6 text-center shadow-xs transition-all hover:-translate-y-1 hover:border-sky-300 hover:shadow-md">
                <div className="flex flex-col items-center">
                  <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-primary transition-colors group-hover:bg-primary group-hover:text-white">
                    <Icon className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <h3 className="text-sm font-extrabold text-navy group-hover:text-primary sm:text-base">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-sub">{item.description}</p>
                </div>

                <span className="mt-4 inline-flex items-center gap-1 text-xs font-bold text-primary">
                  <span>{item.ctaLabel}</span>
                  <ArrowRight
                    className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
              </div>
            );

            return item.to.startsWith('#') ? (
              <a key={item.title} href={item.to} className="block h-full">
                {cardInner}
              </a>
            ) : (
              <Link key={item.title} to={item.to} className="block h-full">
                {cardInner}
              </Link>
            );
          })}
        </div>

        {/* Quick-Booking Search Card */}
        <form
          id="booking"
          onSubmit={handleQuickSearch}
          noValidate
          className="mt-10 scroll-mt-24 space-y-4 rounded-2xl border border-border bg-canvas p-5 shadow-sm sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-ink">
                Đặt Lịch Khám Ngoại Trú Nhanh
              </h2>
            </div>
         
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="specialty-select"
                className="mb-1 block text-[11px] font-bold tracking-wider text-sub uppercase"
              >
                Chuyên Khoa
              </label>
              <select
                id="specialty-select"
                value={selectedSpecialty}
                onChange={(e) => setSelectedSpecialty(e.target.value)}
                className="w-full rounded-lg border border-border bg-white p-2.5 text-xs font-medium text-ink focus:ring-2 focus:ring-primary focus:outline-none"
              >
                <option value="all">Tất cả chuyên khoa</option>
                {(specialties.data ?? []).map((spec) => (
                  <option key={spec.id} value={spec.id}>
                    {spec.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="date-select"
                className="mb-1 block text-[11px] font-bold tracking-wider text-sub uppercase"
              >
                Ngày Khám
              </label>
              <select
                id="date-select"
                value={selectedDate}
                onChange={(e) =>
                  setSelectedDate(e.target.value as 'today' | 'tomorrow' | 'weekend')
                }
                className="w-full rounded-lg border border-border bg-white p-2.5 text-xs font-medium text-ink focus:ring-2 focus:ring-primary focus:outline-none"
              >
                <option value="today">Hôm nay</option>
                <option value="tomorrow">Ngày mai</option>
                <option value="weekend">Thứ Bảy / Chủ Nhật này</option>
              </select>
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={slotSearch.isPending}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2.5 text-xs font-bold text-white shadow-sm shadow-sky-600/30 transition-all hover:bg-primary-dark focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none disabled:opacity-60"
              >
                {slotSearch.isPending ? 'Đang tìm slot...' : 'Tìm Lịch Khám (AI)'}
              </button>
            </div>
          </div>

          <input
            id="symptom-note-input"
            type="text"
            aria-label="Ghi chú triệu chứng"
            value={symptomNote}
            onChange={(e) => setSymptomNote(e.target.value)}
            placeholder="Ghi chú triệu chứng hoặc nhu cầu khám (tùy chọn, tối đa 200 ký tự)..."
            className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-ink placeholder-slate-400 focus:ring-2 focus:ring-primary focus:outline-none"
          />

          <QuickSlotResults
            validationError={validationError}
            isError={slotSearch.isError}
            error={slotSearch.error}
            isSuccess={slotSearch.isSuccess}
            slots={slotSearch.data}
            selectedSlot={selectedSlot}
            onSelectSlot={setSelectedSlot}
          />

          <div className="grid grid-cols-2 gap-4 border-t border-border pt-4 text-center md:grid-cols-4">
            {SERVICE_PILLARS.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="p-2">
                  <div
                    className={`inline-flex items-center justify-center gap-1.5 text-sm font-extrabold sm:text-base ${item.tone}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.title}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-sub">{item.subtitle}</div>
                </div>
              );
            })}
          </div>
        </form>
      </div>
    </section>
  );
}
