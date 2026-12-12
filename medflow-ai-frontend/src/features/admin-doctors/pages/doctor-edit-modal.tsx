import { zodResolver } from '@hookform/resolvers/zod';
import { Info, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { type FieldErrors, useForm, useWatch } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router-dom';

import { formControlClass as doctorControlClass } from '@/shared/components/form/form-primitives';
import { UnsavedChangesModal, useUnsavedChanges } from '@/shared/hooks/use-unsaved-changes';
import { Button } from '@/shared/ui/button';

import type { AdminDoctorRecord } from '../api/doctor-admin.api';
import { DoctorDeactivateModal } from '../components/doctor-deactivate-modal';
import { DoctorEditFooter, DoctorEditHeader } from '../components/doctor-edit-chrome';
import { DoctorField } from '../components/doctor-form-primitives';
import { DEGREES } from '../data/doctor-demo-data';
import {
  useAdminDoctors,
  useDoctorDepartments,
  useDoctorRooms,
  useDoctorServiceAuthorizations,
  useDoctorSpecialties,
  useUpdateAdminDoctorMutation,
  useUpdateDoctorServiceAuthorizationsMutation,
} from '../hooks/use-admin-doctors';
import { doctorEditSchema, type DoctorFormValues } from '../schemas/doctor.schema';

function DoctorEditDialogForm({ doctor }: { doctor: AdminDoctorRecord }) {
  const navigate = useNavigate();
  const updateMutation = useUpdateAdminDoctorMutation();
  const updateServicesMutation = useUpdateDoctorServiceAuthorizationsMutation();
  const doctorIdentifier = doctor.backendId || doctor.id;
  const serviceAuthQuery = useDoctorServiceAuthorizations(doctorIdentifier);
  const { data: apiDepartments = [], isPending: isLoadingDepartments } = useDoctorDepartments();
  const { data: apiRooms = [], isPending: isLoadingRooms } = useDoctorRooms();
  const { data: apiSpecialties = [], isPending: isLoadingSpecialties } = useDoctorSpecialties();
  const [message, setMessage] = useState('');
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [selectedServiceIds, setSelectedServiceIds] = useState<number[] | null>(null);

  const initialRoom = doctor.room === 'Chưa phân buồng' ? '' : doctor.room;

  const departmentOptions = useMemo(() => {
    const set = new Set<string>(
      apiDepartments.filter((item) => item.isActive).map((item) => item.name),
    );
    if (doctor.department && (isLoadingDepartments || !set.has(doctor.department))) {
      set.add(doctor.department);
    }
    return Array.from(set);
  }, [apiDepartments, doctor.department, isLoadingDepartments]);

  const roomOptions = useMemo(() => {
    const set = new Set<string>(
      apiRooms
        .filter(
          (item) =>
            item.status === 'ACTIVE' &&
            (!item.roomType || item.roomType === 'EXAMINATION' || item.roomType === 'OUTPATIENT'),
        )
        .map((item) => item.label),
    );
    if (initialRoom && (isLoadingRooms || !set.has(initialRoom))) {
      set.add(initialRoom);
    }
    return Array.from(set);
  }, [apiRooms, initialRoom, isLoadingRooms]);

  const serviceOptions = useMemo(
    () => serviceAuthQuery.data?.services ?? [],
    [serviceAuthQuery.data?.services],
  );
  const effectiveServiceIds = useMemo(() => {
    if (selectedServiceIds !== null) return selectedServiceIds;
    return serviceOptions.filter((s) => s.isAuthorized).map((s) => s.serviceId);
  }, [selectedServiceIds, serviceOptions]);
  const isServicesDirty = useMemo(() => {
    if (selectedServiceIds === null || serviceOptions.length === 0) return false;
    const baseline = serviceOptions
      .filter((s) => s.isAuthorized)
      .map((s) => s.serviceId)
      .sort((a, b) => a - b);
    const current = [...selectedServiceIds].sort((a, b) => a - b);
    return JSON.stringify(baseline) !== JSON.stringify(current);
  }, [selectedServiceIds, serviceOptions]);

  const specialtyOptions = useMemo(() => {
    const set = new Set<string>(apiSpecialties.map((item) => item.name));
    if (doctor.specialty && (isLoadingSpecialties || !set.has(doctor.specialty))) {
      set.add(doctor.specialty);
    }
    return Array.from(set);
  }, [apiSpecialties, doctor.specialty, isLoadingSpecialties]);

  const degreeOptions = useMemo(() => {
    const set = new Set<string>(DEGREES);
    if (doctor.degree) set.add(doctor.degree);
    return Array.from(set);
  }, [doctor.degree]);

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    reset,
    control,
    formState: { errors, isDirty },
  } = useForm<DoctorFormValues>({
    resolver: zodResolver(doctorEditSchema),
    defaultValues: {
      ...doctor,
      room: initialRoom,
    },
  });
  const { isBlocked, confirmNavigation, cancelNavigation, allowNavigation, guardAction } =
    useUnsavedChanges(isDirty || isServicesDirty);
  const isActive = useWatch({ control, name: 'active' });
  const biography = useWatch({ control, name: 'biography' }) ?? '';

  const requestClose = () => {
    guardAction(() => navigate('/admin/doctors'));
  };

  useEffect(() => {
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        guardAction(() => navigate('/admin/doctors'));
      }
      if (event.ctrlKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        document.getElementById('doctor-edit-submit')?.click();
      }
    };
    window.addEventListener('keydown', handleKeys);
    return () => window.removeEventListener('keydown', handleKeys);
  }, [guardAction, navigate]);

  const handleInvalid = (fieldErrors: FieldErrors<DoctorFormValues>) => {
    const firstError = Object.values(fieldErrors).find((item) => item?.message);
    setMessage(
      firstError?.message
        ? `Không thể lưu hồ sơ: ${firstError.message}`
        : 'Vui lòng kiểm tra lại các thông tin bắt buộc trước khi lưu.',
    );
  };

  const save = async (values: DoctorFormValues) => {
    setMessage('');
    const matchedRoom = apiRooms.find(
      (item) => item.label === values.room || item.roomCode === values.room,
    );
    const rawSnapshot = structuredClone(getValues());
    try {
      await updateMutation.mutateAsync({
        idOrCode: doctorIdentifier,
        doctor: {
          ...doctor,
          ...values,
          id: doctor.id,
          defaultRoomId: matchedRoom?.id ?? doctor.defaultRoomId ?? null,
        },
      });
      if (isServicesDirty) {
        await updateServicesMutation.mutateAsync({
          idOrCode: doctorIdentifier,
          serviceIds: effectiveServiceIds,
        });
        setSelectedServiceIds(null);
      }
      const editedDuringSubmit = JSON.stringify(getValues()) !== JSON.stringify(rawSnapshot);
      reset(rawSnapshot, { keepValues: true });
      if (!editedDuringSubmit) {
        allowNavigation();
        navigate('/admin/doctors');
      } else {
        guardAction(() => navigate('/admin/doctors'));
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Không thể lưu hồ sơ bác sĩ.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-3 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="doctor-edit-title"
        onSubmit={handleSubmit(save, handleInvalid)}
        noValidate
        className="my-auto flex max-h-[calc(100vh-24px)] w-full max-w-[896px] flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl"
      >
        <DoctorEditHeader doctor={doctor} isActive={isActive} onClose={requestClose} />
        <div className="overflow-y-auto">
          <div className="mx-6 mt-5 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-[11px] leading-relaxed text-sky-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p>
              <b>Lưu ý vận hành Khám Ngoại trú:</b> Cập nhật thông tin chuyên môn và trạng thái nhận
              lịch của bác sĩ sẽ áp dụng trực tiếp cho danh mục bác sĩ và lịch khám trực tuyến.
            </p>
          </div>
          {message && (
            <p
              role="status"
              className="mx-6 mt-3 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-700"
            >
              {message}
            </p>
          )}
          <div className="grid gap-x-5 gap-y-4 px-6 py-5 sm:grid-cols-2">
            <DoctorField
              label="Liên kết Tài khoản Nhân sự (SSO Staff ID)"
              required
              error={errors.staffId?.message}
            >
              <div className="flex gap-2">
                <input
                  readOnly
                  className={`${doctorControlClass} bg-slate-100`}
                  value={`${doctor.staffId} - ${doctor.name} (${doctor.email})`}
                />
                <button
                  type="button"
                  className="mt-1.5 rounded border border-border px-2 text-[10px] text-sub"
                  onClick={() => setMessage('Liên kết SSO chỉ thay đổi tại danh mục Nhân sự.')}
                >
                  Đổi
                </button>
              </div>
            </DoctorField>
            <DoctorField
              label="Khoa công tác trực thuộc"
              required
              error={errors.department?.message}
            >
              <select className={doctorControlClass} {...register('department')}>
                {departmentOptions.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </DoctorField>
            <DoctorField
              label="Mã Bác sĩ (Practitioner ID)"
              required
              hint="Định danh chuẩn quốc tế Practitioner (không thể sửa sau khi tạo)."
              error={errors.id?.message}
            >
              <input
                readOnly
                disabled
                className={`${doctorControlClass} cursor-not-allowed bg-slate-100 font-mono text-sub`}
                value={doctor.id}
              />
            </DoctorField>
            <DoctorField
              label="Chứng chỉ hành nghề (CCHN Bộ Y tế)"
              required
              hint="Số chứng chỉ hành nghề được cấp bởi cơ quan có thẩm quyền."
              error={errors.license?.message}
            >
              <input className={doctorControlClass} {...register('license')} />
            </DoctorField>
            <DoctorField label="Họ và tên Bác sĩ" required error={errors.name?.message}>
              <input className={doctorControlClass} {...register('name')} />
            </DoctorField>
            <DoctorField
              label="Buồng khám chỉ định mặc định"
              required
              hint="Tự động gán mã buồng khi lên ca làm việc tại lịch phân công."
              error={errors.room?.message}
            >
              <select className={doctorControlClass} {...register('room')}>
                <option value="">
                  {isLoadingRooms ? 'Đang tải buồng khám...' : '-- Chọn buồng khám --'}
                </option>
                {roomOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </DoctorField>
            <DoctorField label="Học hàm / Học vị đào tạo" required error={errors.degree?.message}>
              <select className={doctorControlClass} {...register('degree')}>
                {degreeOptions.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </DoctorField>
            <DoctorField label="Điện thoại công vụ / Bàn khám" error={errors.phone?.message}>
              <input
                placeholder="02438258899"
                className={doctorControlClass}
                {...register('phone')}
              />
            </DoctorField>
            <DoctorField
              label="Chuyên khoa chuyên sâu chính"
              required
              error={errors.specialty?.message}
            >
              <select className={doctorControlClass} {...register('specialty')}>
                <option value="">
                  {isLoadingSpecialties ? 'Đang tải chuyên khoa...' : '-- Chọn chuyên khoa --'}
                </option>
                {specialtyOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </DoctorField>
            <label
              className={`flex items-center justify-between gap-2 rounded-lg border px-3 text-[11px] ${
                isActive ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <span>
                <b>{isActive ? '● Đang hoạt động (Active)' : '○ Ngừng hoạt động (Inactive)'}</b>
                <small className="block text-sub">
                  {isActive
                    ? 'Cho phép phân bổ ca khám và đặt hẹn trực tuyến'
                    : 'Không nhận lịch hoặc phân công mới'}
                </small>
              </span>
              <input
                type="checkbox"
                aria-label="Trạng thái hoạt động bác sĩ"
                className="accent-emerald-500 h-4 w-4 cursor-pointer"
                checked={isActive}
                onChange={(event) => {
                  if (isActive && !event.target.checked) {
                    setShowDeactivateModal(true);
                  } else {
                    setValue('active', event.target.checked, { shouldDirty: true });
                  }
                }}
              />
            </label>
            <div className="sm:col-span-2">
              <DoctorField
                label="Tóm tắt tiểu sử chuyên môn & Kinh nghiệm lâm sàng (Hiển thị Patient Portal)"
                error={errors.biography?.message}
              >
                <textarea rows={3} className={doctorControlClass} {...register('biography')} />
              </DoctorField>
              <div className="mt-1 flex justify-between text-[10px] text-slate-400">
                <span>Thông tin hiển thị công khai trên Cổng Bệnh nhân.</span>
                <span>{biography.length} / 1000 ký tự</span>
              </div>
            </div>
            <div className="sm:col-span-2">
              <div className="rounded-xl border border-border bg-slate-50/70 p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-ink">
                      Phân quyền dịch vụ khám bệnh
                    </h3>
                    <p className="text-[11px] text-sub">
                      Chỉ các dịch vụ được chọn mới có thể cấu hình giá bác sĩ và gán ca khám.
                    </p>
                  </div>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-primary ring-1 ring-border">
                    {effectiveServiceIds.length} / {serviceOptions.length} dịch vụ
                  </span>
                </div>
                {serviceAuthQuery.isPending ? (
                  <p className="text-xs text-sub">Đang tải danh sách dịch vụ khám...</p>
                ) : serviceOptions.length === 0 ? (
                  <p className="text-xs text-sub">
                    Chưa có dịch vụ khám bệnh đang hoạt động tại cơ sở.
                  </p>
                ) : (
                  <div className="grid max-h-44 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                    {serviceOptions.map((svc) => {
                      const checked = effectiveServiceIds.includes(svc.serviceId);
                      return (
                        <label
                          key={svc.serviceId}
                          className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                            checked
                              ? 'border-primary/40 bg-white text-ink shadow-xs'
                              : 'border-border bg-white/60 text-sub hover:bg-white'
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5 h-4 w-4 accent-primary"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...effectiveServiceIds, svc.serviceId]
                                : effectiveServiceIds.filter((id) => id !== svc.serviceId);
                              setSelectedServiceIds(next);
                            }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold text-ink">
                              <span className="font-mono text-primary">{svc.serviceCode}</span> ·{' '}
                              {svc.name}
                            </span>
                            {svc.departmentName && (
                              <span className="block truncate text-[10px] text-sub">
                                {svc.departmentName}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <DoctorEditFooter
          onClose={requestClose}
          pendingAppointmentsCount={doctor.pendingAppointmentsCount ?? 0}
        />
      </form>
      <DoctorDeactivateModal
        doctor={doctor}
        open={showDeactivateModal}
        onClose={() => setShowDeactivateModal(false)}
        onConfirm={() => {
          setValue('active', false, { shouldDirty: true });
          setShowDeactivateModal(false);
        }}
      />
      <UnsavedChangesModal open={isBlocked} onStay={cancelNavigation} onLeave={confirmNavigation} />
    </div>
  );
}

/** SCR-ADM-DOC-03 — edit dialog layered over the list backed by GET/PUT /api/v1/admin/doctors. */
export function DoctorEditModal() {
  const { doctorId } = useParams();
  const navigate = useNavigate();
  const { data: doctors = [], isLoading, isError, error } = useAdminDoctors();

  const doctor = useMemo(() => {
    if (!doctorId) return undefined;
    const normalized = doctorId.trim().toLowerCase();
    return doctors.find(
      (item) => item.id.toLowerCase() === normalized || item.backendId.toLowerCase() === normalized,
    );
  }, [doctorId, doctors]);

  if (isLoading) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
        <div className="flex items-center gap-2 rounded-xl bg-white p-6 text-sm text-sub">
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          <span>Đang tải hồ sơ bác sĩ...</span>
        </div>
      </div>
    );
  }

  if (isError || !doctor) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
        <div className="rounded-xl bg-white p-8 text-sm">
          <p>
            {isError && error instanceof Error ? error.message : 'Không tìm thấy hồ sơ bác sĩ.'}
          </p>
          <Button className="mt-4" onClick={() => navigate('/admin/doctors')}>
            Quay lại danh sách
          </Button>
        </div>
      </div>
    );
  }

  return <DoctorEditDialogForm key={doctor.id} doctor={doctor} />;
}
