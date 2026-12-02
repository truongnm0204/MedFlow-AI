import {
  AlertCircle,
  BadgeDollarSign,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Save,
  Search,
} from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { Alert } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';

import { AdminDoctorShell } from '../components/admin-doctor-shell';
import { useAdminDoctors } from '../hooks/use-admin-doctors';
import {
  useDoctorServicePrices,
  useUpdateDoctorServicePriceMutation,
} from '../hooks/use-doctor-service-prices';
import type { DoctorServicePriceItem } from '../types/doctor-service-price.types';
import { validateDoctorServicePrice } from '../utils/doctor-service-price';

const EMPTY_ITEMS: DoctorServicePriceItem[] = [];

function formatVnd(value: number): string {
  return `${value.toLocaleString('vi-VN')} đ`;
}

function priceSourceLabel(item: DoctorServicePriceItem): string {
  if (item.priceSource === 'DOCTOR_SERVICE') return 'Giá riêng bác sĩ';
  if (item.priceSource === 'SERVICE_DEFAULT') return 'Giá dịch vụ';
  return 'Chưa xác định nguồn giá';
}

/** PROVISIONAL: UI gọi API tạm `/admin/doctors/{id}/service-prices`. */
export function DoctorServicePricesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const doctorsQuery = useAdminDoctors();
  const doctors = useMemo(() => doctorsQuery.data ?? [], [doctorsQuery.data]);

  const queryDoctorId = searchParams.get('doctorId')?.trim() ?? '';
  const selectedDoctor =
    doctors.find((doctor) => doctor.id === queryDoctorId || doctor.backendId === queryDoctorId) ??
    doctors[0] ??
    null;

  const pricesQuery = useDoctorServicePrices(selectedDoctor?.id ?? null);
  const updateMutation = useUpdateDoctorServicePriceMutation();
  const items = pricesQuery.data ?? EMPTY_ITEMS;

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [expandedServiceId, setExpandedServiceId] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const draftValue = (item: DoctorServicePriceItem) =>
    drafts[item.serviceId] ?? (item.doctorPrice == null ? '' : String(item.doctorPrice));

  const filteredItems = useMemo(() => {
    const term = searchQuery.trim().toLocaleLowerCase('vi');
    if (!term) return items;
    return items.filter((item) =>
      [item.serviceCode, item.serviceName, item.departmentName]
        .join(' ')
        .toLocaleLowerCase('vi')
        .includes(term),
    );
  }, [items, searchQuery]);

  const handleSelectDoctor = (doctorId: string) => {
    setSearchParams({ doctorId });
    setFeedbackMessage(null);
    setDrafts({});
    setRowErrors({});
    setExpandedServiceId(null);
  };

  const handleSave = async (item: DoctorServicePriceItem) => {
    if (!selectedDoctor) return;
    const price = Number(draftValue(item));
    const validationError = validateDoctorServicePrice(price, item.priceRange);
    if (validationError) {
      setRowErrors((current) => ({ ...current, [item.serviceId]: validationError }));
      return;
    }

    setRowErrors((current) => {
      const next = { ...current };
      delete next[item.serviceId];
      return next;
    });
    try {
      const saved = await updateMutation.mutateAsync({
        doctorIdOrCode: selectedDoctor.id,
        payload: { serviceId: item.serviceId, price },
      });
      setDrafts((current) => ({
        ...current,
        [item.serviceId]: String(saved?.doctorPrice ?? price),
      }));
      setFeedbackMessage(`Đã lưu giá khám ${formatVnd(price)} cho ${item.serviceName}.`);
    } catch (error) {
      setRowErrors((current) => ({
        ...current,
        [item.serviceId]: error instanceof Error ? error.message : 'Không thể cập nhật giá khám.',
      }));
    }
  };

  const isSaving = (serviceId: string) =>
    updateMutation.isPending && updateMutation.variables?.payload.serviceId === serviceId;

  return (
    <AdminDoctorShell>
      <main className="space-y-5 px-6 py-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-md bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-primary">
              <BadgeDollarSign className="h-3.5 w-3.5" aria-hidden="true" />
              Giá khám theo bác sĩ
            </span>
            <h1 className="mt-1.5 text-xl font-bold text-ink sm:text-2xl">
              Giá khám riêng của Bác sĩ
            </h1>
            <p className="mt-0.5 max-w-3xl text-xs text-sub">
              Chỉ các dịch vụ bác sĩ được phân quyền mới hiển thị. Giá nhập phải nằm trong khung giá
              min–max của dịch vụ; ngoài khung sẽ bị chặn ngay trên giao diện.
            </p>
          </div>

          <label className="flex min-w-72 flex-col gap-1 text-[11px] font-semibold text-sub">
            Chọn bác sĩ
            <select
              aria-label="Chọn bác sĩ"
              value={selectedDoctor?.id ?? ''}
              onChange={(event) => handleSelectDoctor(event.target.value)}
              className="rounded-lg border border-border bg-white px-3 py-2 text-xs font-medium text-ink shadow-xs outline-none focus:border-primary"
            >
              {doctors.map((doctor) => (
                <option key={doctor.id} value={doctor.id}>
                  {doctor.name} ({doctor.id})
                </option>
              ))}
            </select>
          </label>
        </header>

        {doctorsQuery.isError ? (
          <Alert tone="error">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                Không thể tải danh mục bác sĩ:{' '}
                {doctorsQuery.error instanceof Error
                  ? doctorsQuery.error.message
                  : 'Lỗi kết nối máy chủ.'}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void doctorsQuery.refetch()}
              >
                Thử lại
              </Button>
            </div>
          </Alert>
        ) : null}

        {!doctorsQuery.isLoading && doctors.length === 0 ? (
          <Alert tone="info">Chưa có bác sĩ trong danh mục để cấu hình giá khám.</Alert>
        ) : null}

        {selectedDoctor ? (
          <section className="rounded-xl border border-border bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-ink">{selectedDoctor.name}</p>
                <p className="text-xs text-sub">
                  {selectedDoctor.id} • {selectedDoctor.specialty || 'Chưa cập nhật chuyên khoa'} •{' '}
                  {selectedDoctor.department || 'Chưa phân khoa'}
                </p>
              </div>
              <div className="relative min-w-64">
                <Search
                  className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Tìm dịch vụ được phân quyền"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Tìm mã hoặc tên dịch vụ..."
                  className="w-full rounded-lg border border-border bg-canvas py-2 pl-9 pr-3 text-xs text-ink outline-none focus:border-primary focus:bg-white"
                />
              </div>
            </div>
          </section>
        ) : null}

        {feedbackMessage ? (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>{feedbackMessage}</span>
          </div>
        ) : null}

        {pricesQuery.isError ? (
          <Alert tone="error">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                Không thể tải giá khám của bác sĩ:{' '}
                {pricesQuery.error instanceof Error
                  ? pricesQuery.error.message
                  : 'Lỗi kết nối máy chủ.'}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => void pricesQuery.refetch()}
              >
                Thử lại
              </Button>
            </div>
          </Alert>
        ) : null}

        <section
          aria-label="Danh sách giá khám theo bác sĩ"
          className="overflow-hidden rounded-xl border border-border bg-white shadow-xs"
        >
          {pricesQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-sub">
              <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              <span>Đang tải dịch vụ được phân quyền...</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] text-left text-xs">
                <thead className="border-b border-border bg-slate-50 text-[10px] font-bold uppercase tracking-wide text-sub">
                  <tr>
                    <th className="w-[10%] px-4 py-3.5">Mã dịch vụ</th>
                    <th className="w-[24%] px-4 py-3.5">Tên dịch vụ</th>
                    <th className="w-[14%] px-4 py-3.5">Khung giá</th>
                    <th className="w-[14%] px-4 py-3.5">Giá hiện hành</th>
                    <th className="w-[16%] px-4 py-3.5">Nhập giá khám</th>
                    <th className="w-[22%] px-4 py-3.5 text-right pr-6">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((item) => {
                    const rowError = rowErrors[item.serviceId];
                    const expanded = expandedServiceId === item.serviceId;
                    const saving = isSaving(item.serviceId);
                    return (
                      <Fragment key={item.serviceId}>
                        <tr className="align-top transition-colors hover:bg-sky-50/30">
                          <td className="px-4 py-3.5 font-mono text-xs font-bold text-slate-800">
                            {item.serviceCode}
                          </td>
                          <td className="px-4 py-3.5">
                            <p className="font-bold text-ink">{item.serviceName}</p>
                            <p className="mt-0.5 text-[11px] text-sub">{item.departmentName}</p>
                          </td>
                          <td className="px-4 py-3.5">
                            {item.priceRange ? (
                              <span className="font-semibold text-slate-700">
                                {formatVnd(item.priceRange.minPrice)} –{' '}
                                {formatVnd(item.priceRange.maxPrice)}
                              </span>
                            ) : (
                              <span className="text-sub">Chưa có khung giá</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            {item.doctorPrice != null || item.defaultPrice != null ? (
                              <div className="space-y-1">
                                <p className="font-bold text-emerald-700">
                                  {formatVnd(item.doctorPrice ?? item.defaultPrice ?? 0)}
                                </p>
                                <Badge
                                  tone={item.priceSource === 'DOCTOR_SERVICE' ? 'emerald' : 'slate'}
                                >
                                  {priceSourceLabel(item)}
                                </Badge>
                              </div>
                            ) : (
                              <span className="text-sub">Chưa cập nhật</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            <input
                              type="number"
                              min="1"
                              step="1000"
                              aria-label={`Giá khám ${item.serviceName}`}
                              value={draftValue(item)}
                              onChange={(event) => {
                                const value = event.target.value;
                                setDrafts((current) => ({
                                  ...current,
                                  [item.serviceId]: value,
                                }));
                                setRowErrors((current) => {
                                  if (!current[item.serviceId]) return current;
                                  const next = { ...current };
                                  delete next[item.serviceId];
                                  return next;
                                });
                              }}
                              placeholder={
                                item.defaultPrice != null
                                  ? String(item.defaultPrice)
                                  : 'Nhập giá...'
                              }
                              className={`w-full rounded-lg border px-3 py-2 font-mono text-xs font-semibold text-ink outline-none focus:bg-white ${
                                rowError
                                  ? 'border-red-300 bg-red-50/40 focus:border-red-400'
                                  : 'border-border bg-canvas focus:border-primary'
                              }`}
                            />
                            {rowError ? (
                              <p className="mt-1 flex items-start gap-1 text-[11px] font-medium text-red-700">
                                <AlertCircle
                                  className="mt-0.5 h-3 w-3 shrink-0"
                                  aria-hidden="true"
                                />
                                {rowError}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-3.5 text-right pr-6">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                className="h-8 gap-1 px-2.5 text-[11px]"
                                loading={saving}
                                disabled={saving}
                                onClick={() => void handleSave(item)}
                                aria-label={`Lưu giá ${item.serviceName}`}
                              >
                                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                                Lưu giá
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="h-8 gap-1 px-2.5 text-[11px]"
                                onClick={() =>
                                  setExpandedServiceId((current) =>
                                    current === item.serviceId ? null : item.serviceId,
                                  )
                                }
                                aria-expanded={expanded}
                                aria-label={`Lịch sử giá ${item.serviceName}`}
                              >
                                <History className="h-3.5 w-3.5" aria-hidden="true" />
                                Lịch sử
                                {expanded ? (
                                  <ChevronUp className="h-3 w-3" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                                )}
                              </Button>
                            </div>
                          </td>
                        </tr>
                        {expanded ? (
                          <tr className="bg-slate-50/60">
                            <td colSpan={6} className="px-6 py-4">
                              <h3 className="mb-2 text-xs font-bold text-ink">
                                Lịch sử giá khám — {item.serviceName}
                              </h3>
                              <div className="overflow-hidden rounded-lg border border-border bg-white">
                                <table className="w-full text-left text-[11px]">
                                  <thead className="border-b border-border bg-slate-50 text-[10px] font-bold uppercase text-sub">
                                    <tr>
                                      <th className="px-3 py-2">Ngày hiệu lực</th>
                                      <th className="px-3 py-2">Mức giá</th>
                                      <th className="px-3 py-2">Số quyết định</th>
                                      <th className="px-3 py-2">Người áp dụng</th>
                                      <th className="px-3 py-2">Ghi chú</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {item.priceHistory.length === 0 ? (
                                      <tr>
                                        <td colSpan={5} className="px-3 py-4 text-center text-sub">
                                          Chưa có lịch sử giá được ghi nhận.
                                        </td>
                                      </tr>
                                    ) : (
                                      item.priceHistory.map((entry, index) => (
                                        <tr key={entry.id ?? `${entry.price}-${index}`}>
                                          <td className="px-3 py-2 font-medium text-slate-800">
                                            {entry.effectiveFrom
                                              ? entry.effectiveFrom.slice(0, 10)
                                              : 'Chưa cập nhật'}
                                          </td>
                                          <td className="px-3 py-2 font-bold text-emerald-700">
                                            {formatVnd(entry.price)}
                                          </td>
                                          <td className="px-3 py-2 font-mono text-slate-600">
                                            {entry.decisionNumber || 'Chưa cập nhật'}
                                          </td>
                                          <td className="px-3 py-2 text-sub">
                                            {entry.appliedBy || 'Chưa cập nhật'}
                                          </td>
                                          <td className="px-3 py-2 text-sub">
                                            {entry.note || '—'}
                                          </td>
                                        </tr>
                                      ))
                                    )}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {!pricesQuery.isLoading && !pricesQuery.isError && filteredItems.length === 0 ? (
            <div className="py-14 text-center text-sm text-sub">
              {items.length === 0
                ? 'Bác sĩ chưa được phân quyền dịch vụ khám nào.'
                : 'Không tìm thấy dịch vụ phù hợp với từ khóa.'}
            </div>
          ) : null}
        </section>
      </main>
    </AdminDoctorShell>
  );
}
