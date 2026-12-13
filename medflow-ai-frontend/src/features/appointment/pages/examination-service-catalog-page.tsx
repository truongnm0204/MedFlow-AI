import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, Building2, ChevronRight, Home, RotateCcw } from 'lucide-react';

import { AppHeader } from '@/shared/components/layout/app-header';
import { PatientFooter } from '@/shared/components/layout/patient-footer';
import { getErrorMessage } from '@/shared/lib/get-error-message';

import { ServiceCategoryTabs } from '../components/service-category-tabs';
import { ServiceDetailModal } from '../components/service-detail-modal';
import { ServiceFilterBar } from '../components/service-filter-bar';
import { ServiceGrid } from '../components/service-grid';
import { ServicePagination } from '../components/service-pagination';
import { ServiceSearchBar } from '../components/service-search-bar';
import {
  useExaminationServiceDetailQuery,
  useExaminationServicesQuery,
} from '../hooks/use-service-search';
import { useHospitals } from '../hooks/use-hospitals';
import { useBookingStore } from '../store/booking.store';
import type {
  ExaminationService,
  ServiceCategory,
  ServiceDepartmentOption,
  ServiceSearchParams,
} from '../types/service-search.types';

export function ExaminationServiceCatalogPage() {
  const { serviceId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const selectService = useBookingStore((s) => s.selectService);

  const rawHospitalId = searchParams.get('hospitalId')?.trim() ?? '';
  const queryHospitalId = /^[1-9]\d*$/.test(rawHospitalId) ? rawHospitalId : undefined;
  const [prevHospitalId, setPrevHospitalId] = useState(queryHospitalId);

  const [selectedService, setSelectedService] = useState<ExaminationService | null>(null);

  const [filters, setFilters] = useState<ServiceSearchParams>({
    query: '',
    category: 'all',
    department: 'all',
    priceDurationRange: 'all',
    page: 1,
    pageSize: 6,
  });

  if (prevHospitalId !== queryHospitalId) {
    setPrevHospitalId(queryHospitalId);
    setFilters((prev) => ({ ...prev, department: 'all', page: 1 }));
  }

  const { data: hospitals } = useHospitals(Boolean(queryHospitalId));
  const selectedHospital = queryHospitalId
    ? hospitals?.find((hospital) => hospital.id === queryHospitalId)
    : undefined;

  const { data, isLoading, isError, error, refetch } = useExaminationServicesQuery({
    ...filters,
    hospitalId: queryHospitalId,
  });

  const services = useMemo(() => data?.data ?? [], [data?.data]);
  const total = data?.total ?? 0;
  const page = data?.page ?? 1;
  const totalPages = data?.totalPages ?? 1;

  const departmentOptions = useMemo(() => {
    if (data?.departments) {
      return data.departments;
    }
    const map = new Map<string, ServiceDepartmentOption>();
    for (const srv of services) {
      if (srv.departmentId && srv.departmentId !== 'all' && !map.has(srv.departmentId)) {
        map.set(srv.departmentId, {
          id: srv.departmentId,
          code: srv.departmentId,
          name: srv.departmentName,
        });
      }
    }
    return Array.from(map.values());
  }, [data?.departments, services]);

  // Derive active service from state or URL parameter and always resolve full detail from API
  const targetServiceId = serviceId ?? searchParams.get('serviceId');
  const detailLookupId = selectedService?.id ?? targetServiceId;
  const { data: detailService } = useExaminationServiceDetailQuery(detailLookupId);

  const activeService = useMemo(() => {
    if (!detailLookupId) return null;

    if (
      detailService &&
      (detailService.id === detailLookupId ||
        detailService.serviceCode.toLowerCase() === detailLookupId.toLowerCase() ||
        (selectedService && detailService.id === selectedService.id))
    ) {
      return detailService;
    }

    if (selectedService) return selectedService;

    if (targetServiceId) {
      return (
        services.find(
          (s) =>
            s.id === targetServiceId ||
            s.serviceCode.toLowerCase() === targetServiceId.toLowerCase(),
        ) ?? null
      );
    }
    return null;
  }, [detailLookupId, detailService, selectedService, targetServiceId, services]);

  const hasActiveFilters = Boolean(
    filters.query ||
    (filters.category && filters.category !== 'all') ||
    (filters.department && filters.department !== 'all') ||
    (filters.priceDurationRange && filters.priceDurationRange !== 'all'),
  );

  const handleSearch = (query: string) => {
    setFilters((prev) => ({ ...prev, query, page: 1 }));
  };

  const handleSelectCategory = (category: ServiceCategory) => {
    setFilters((prev) => ({ ...prev, category, page: 1 }));
  };

  const handleSelectDepartment = (department: string) => {
    setFilters((prev) => ({ ...prev, department, page: 1 }));
  };

  const handleSelectPriceDuration = (priceDurationRange: string) => {
    setFilters((prev) => ({ ...prev, priceDurationRange, page: 1 }));
  };

  const handleResetFilters = () => {
    setFilters({
      query: '',
      category: 'all',
      department: 'all',
      priceDurationRange: 'all',
      page: 1,
      pageSize: 6,
    });
  };

  const handlePageChange = (newPage: number) => {
    setFilters((prev) => ({ ...prev, page: newPage }));
    window.scrollTo({ top: 180, behavior: 'smooth' });
  };

  const handleViewDetail = (service: ExaminationService) => {
    setSelectedService(service);
  };

  const handleCloseModal = () => {
    setSelectedService(null);
    if (serviceId || searchParams.has('serviceId')) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('serviceId');
      const nextSearch = nextParams.toString();
      navigate(nextSearch ? `/services?${nextSearch}` : '/services', { replace: true });
    }
  };

  const handleSelectService = (service: ExaminationService) => {
    selectService(service.id, service.name);
    // Điều hướng sang màn chọn ngày và ca khám theo dịch vụ (không gộp với màn chọn bác sĩ)
    navigate(`/appointment/services/${service.id}/booking`);
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas font-sans text-ink antialiased">
      <AppHeader />

      <main className="flex-1 pt-5 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Breadcrumb */}
          <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-2 text-xs text-sub">
            <Link to="/" className="flex items-center gap-1.5 transition-colors hover:text-primary">
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trang chủ</span>
            </Link>
            <ChevronRight className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
            <span className="text-sub">Đặt khám</span>
            <ChevronRight className="h-3.5 w-3.5 text-sub" aria-hidden="true" />
            <span className="font-semibold text-primary">Danh mục Dịch vụ Khám</span>
          </nav>

          {/* Heading */}
          <div className="mb-6">
            <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              Danh mục Dịch vụ
            </h1>
          </div>

          {queryHospitalId && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200/80 bg-sky-50/70 px-4 py-2.5 text-sm text-slate-700">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />
                <span>
                  Đang lọc dịch vụ tại cơ sở:{' '}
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
            aria-label="Bộ lọc tìm kiếm dịch vụ khám"
            className="mb-7 space-y-3 rounded-2xl border border-border bg-white p-5 shadow-sm"
          >
            <ServiceSearchBar initialValue={filters.query} onSearch={handleSearch} />

            <ServiceCategoryTabs
              selectedCategory={filters.category ?? 'all'}
              onSelectCategory={handleSelectCategory}
            />

            <ServiceFilterBar
              departments={departmentOptions}
              selectedDepartment={filters.department ?? 'all'}
              selectedPriceDuration={filters.priceDurationRange ?? 'all'}
              onSelectDepartment={handleSelectDepartment}
              onSelectPriceDuration={handleSelectPriceDuration}
              onResetFilters={handleResetFilters}
              hasActiveFilters={hasActiveFilters}
            />
          </section>

          {/* Service Cards Grid */}
          <section aria-label="Danh sách dịch vụ khám">
            {isError ? (
              <div
                role="alert"
                className="flex flex-col items-center justify-center rounded-2xl border border-rose-200 bg-rose-50/70 px-6 py-12 text-center"
              >
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                  <AlertCircle className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="text-base font-bold text-ink">
                  Không thể tải danh mục dịch vụ khám
                </h2>
                <p className="mt-1 max-w-md text-xs text-sub">
                  {getErrorMessage(
                    error,
                    'Kết nối dữ liệu dịch vụ khám gặp sự cố. Vui lòng thử lại sau.',
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Thử lại</span>
                </button>
              </div>
            ) : (
              <ServiceGrid
                isLoading={isLoading}
                services={services}
                onViewDetail={handleViewDetail}
                onSelectService={handleSelectService}
                onResetFilters={handleResetFilters}
              />
            )}
          </section>

          {/* Pagination */}
          {!isLoading && !isError && services.length > 0 && (
            <div className="mt-8">
              <ServicePagination
                currentCount={services.length}
                totalItems={total}
                currentPage={page}
                totalPages={totalPages}
                onPageChange={handlePageChange}
              />
            </div>
          )}
        </div>
      </main>

      {/* Service Detail Modal */}
      <ServiceDetailModal
        service={activeService}
        isOpen={Boolean(activeService)}
        onClose={handleCloseModal}
        onSelectService={handleSelectService}
      />

      <PatientFooter />
    </div>
  );
}
