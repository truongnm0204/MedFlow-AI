import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Building2, Calendar, ChevronRight, Home } from 'lucide-react';

import { AppHeader } from '@/shared/components/layout/app-header';
import { PatientFooter } from '@/shared/components/layout/patient-footer';
import { formatHospitalTodayVn } from '@/shared/lib/hospital-date';

import { DoctorDetailModal } from '../components/doctor-detail-modal';
import { DoctorFilterBar } from '../components/doctor-filter-bar';
import { DoctorGrid } from '../components/doctor-grid';
import { DoctorPagination } from '../components/doctor-pagination';
import { DoctorSearchBar } from '../components/doctor-search-bar';
import { DoctorSpecialtyTabs } from '../components/doctor-specialty-tabs';
import { useDoctorSearch } from '../hooks/use-doctor-search';
import { useHospitals } from '../hooks/use-hospitals';
import type { DoctorFilterParams, DoctorSearchResult } from '../types/doctor-search.types';

export function DoctorSearchPage() {
  const { doctorId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(null);
  const activeDoctorId = selectedDoctorId ?? doctorId ?? null;
  const querySpecialty = searchParams.get('specialty')?.trim() || 'ALL';
  const rawHospitalId = searchParams.get('hospitalId')?.trim() ?? '';
  const queryHospitalId = /^[1-9]\d*$/.test(rawHospitalId) ? rawHospitalId : undefined;
  const [prevHospitalId, setPrevHospitalId] = useState(queryHospitalId);

  const [filters, setFilters] = useState<DoctorFilterParams>({
    keyword: '',
    specialty: querySpecialty,
    degree: 'ALL',
    hasScheduleToday: false,
    hasScheduleThisWeek: false,
    page: 1,
    pageSize: 6,
  });

  if (prevHospitalId !== queryHospitalId) {
    setPrevHospitalId(queryHospitalId);
    setFilters((prev) => ({ ...prev, page: 1 }));
  }

  const { data: hospitals } = useHospitals(Boolean(queryHospitalId));
  const selectedHospital = queryHospitalId
    ? hospitals?.find((hospital) => hospital.id === queryHospitalId)
    : undefined;

  const { data, isLoading } = useDoctorSearch({
    ...filters,
    hospitalId: queryHospitalId,
  });

  const doctors = data?.items ?? [];
  const total = data?.total ?? 0;
  const page = data?.page ?? 1;
  const totalPages = data?.totalPages ?? 1;

  const handleSearch = (keyword: string) => {
    setFilters((prev) => ({ ...prev, keyword, page: 1 }));
  };

  const handleSelectSpecialty = (specialty: string) => {
    setFilters((prev) => ({ ...prev, specialty, page: 1 }));
  };

  const handleSelectDegree = (degree: string) => {
    setFilters((prev) => ({ ...prev, degree, page: 1 }));
  };

  const handleToggleScheduleToday = () => {
    setFilters((prev) => {
      const nextToday = !prev.hasScheduleToday;
      return {
        ...prev,
        hasScheduleToday: nextToday,
        hasScheduleThisWeek: nextToday ? false : prev.hasScheduleThisWeek,
        page: 1,
      };
    });
  };

  const handleToggleScheduleThisWeek = () => {
    setFilters((prev) => {
      const nextWeek = !prev.hasScheduleThisWeek;
      return {
        ...prev,
        hasScheduleThisWeek: nextWeek,
        hasScheduleToday: nextWeek ? false : prev.hasScheduleToday,
        page: 1,
      };
    });
  };

  const handleResetFilters = () => {
    setFilters({
      keyword: '',
      specialty: 'ALL',
      degree: 'ALL',
      hasScheduleToday: false,
      hasScheduleThisWeek: false,
      page: 1,
      pageSize: 6,
    });
  };

  const handlePageChange = (newPage: number) => {
    setFilters((prev) => ({ ...prev, page: newPage }));
    window.scrollTo({ top: 180, behavior: 'smooth' });
  };

  const handleViewProfile = (doctor: DoctorSearchResult) => {
    setSelectedDoctorId(doctor.id);
  };

  const handleCloseModal = () => {
    setSelectedDoctorId(null);
    if (doctorId) {
      const search = searchParams.toString();
      navigate(search ? `/doctors?${search}` : '/doctors', { replace: true });
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas font-sans text-ink antialiased">
      <AppHeader />

      <main className="flex-1 pb-16 pt-5">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Breadcrumb */}
          <nav
            aria-label="Breadcrumb"
            className="mb-4 flex items-center gap-2 text-xs text-slate-500"
          >
            <Link to="/" className="flex items-center gap-1.5 transition-colors hover:text-sky-600">
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trang chủ</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span className="text-slate-500">Đặt khám</span>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span className="font-semibold text-sky-600">Danh bạ Bác sĩ</span>
          </nav>

          {/* Heading Row */}
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Danh bạ Bác sĩ Chuyên khoa Ngoại trú
            </h1>

            <div className="inline-flex w-fit items-center gap-2 rounded-xl border border-sky-100 bg-sky-50/70 px-3.5 py-1.5 text-xs text-slate-600 shadow-xs">
              <Calendar className="h-4 w-4 text-sky-600" aria-hidden="true" />
              <span>
                Cập nhật ca trực:{' '}
                <strong className="font-semibold text-slate-800">
                  Hôm nay, {formatHospitalTodayVn()}
                </strong>
              </span>
            </div>
          </div>

          {queryHospitalId && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200/80 bg-sky-50/70 px-4 py-2.5 text-sm text-slate-700">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
                <span>
                  Đang lọc bác sĩ tại cơ sở:{' '}
                  <strong className="font-semibold text-slate-900">
                    {selectedHospital
                      ? `${selectedHospital.name} (${selectedHospital.hospitalCode})`
                      : `Cơ sở #${queryHospitalId}`}
                  </strong>
                </span>
              </div>
              <Link
                to="/booking"
                className="text-xs font-semibold text-sky-700 transition-colors hover:text-sky-800 hover:underline"
              >
                Đổi cơ sở khám
              </Link>
            </div>
          )}

          {/* Search & Filter Card */}
          <section
            aria-label="Bộ lọc tìm kiếm bác sĩ"
            className="mb-7 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm space-y-4"
          >
            <DoctorSearchBar initialKeyword={filters.keyword} onSearch={handleSearch} />

            <DoctorSpecialtyTabs
              selectedSpecialty={filters.specialty ?? 'ALL'}
              onSelectSpecialty={handleSelectSpecialty}
            />

            <DoctorFilterBar
              selectedDegree={filters.degree ?? 'ALL'}
              hasScheduleToday={Boolean(filters.hasScheduleToday)}
              hasScheduleThisWeek={Boolean(filters.hasScheduleThisWeek)}
              onSelectDegree={handleSelectDegree}
              onToggleScheduleToday={handleToggleScheduleToday}
              onToggleScheduleThisWeek={handleToggleScheduleThisWeek}
              onResetFilters={handleResetFilters}
            />
          </section>

          {/* Doctor List Results */}
          <section aria-label="Danh sách bác sĩ">
            <DoctorGrid
              doctors={doctors}
              isLoading={isLoading}
              onResetFilters={handleResetFilters}
              onViewProfile={handleViewProfile}
            />
          </section>

          {/* Pagination */}
          {!isLoading && doctors.length > 0 && (
            <div className="mt-8">
              <DoctorPagination
                currentCount={doctors.length}
                total={total}
                page={page}
                totalPages={totalPages}
                onPageChange={handlePageChange}
              />
            </div>
          )}
        </div>
      </main>

      {/* Doctor Detail Modal */}
      {activeDoctorId && (
        <DoctorDetailModal
          doctorId={activeDoctorId}
          isOpen={Boolean(activeDoctorId)}
          onClose={handleCloseModal}
        />
      )}

      <PatientFooter />
    </div>
  );
}
