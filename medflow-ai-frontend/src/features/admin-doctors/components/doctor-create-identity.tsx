import { Camera } from 'lucide-react';
import type { FieldErrors, UseFormRegister } from 'react-hook-form';

import { formControlClass as doctorControlClass } from '@/shared/components/form/form-primitives';

import type {
  AdminDoctorDepartmentOption,
  AdminDoctorRoomOption,
  AdminDoctorStaffOption,
} from '../api/doctor-admin.api';
import type { DoctorFormValues } from '../schemas/doctor.schema';
import { DoctorCard, DoctorField } from './doctor-form-primitives';

interface IdentityProps {
  register: UseFormRegister<DoctorFormValues>;
  errors: FieldErrors<DoctorFormValues>;
  portrait: string | null;
  onPortraitChange: (file: File | null) => void;
  portraitError: string;
  availableStaff?: AdminDoctorStaffOption[];
  onPickStaff?: (staffCode: string) => void;
}

interface AssignmentProps {
  register: UseFormRegister<DoctorFormValues>;
  errors: FieldErrors<DoctorFormValues>;
  departments: AdminDoctorDepartmentOption[];
  rooms: AdminDoctorRoomOption[];
  isLoadingDepartments?: boolean;
  isLoadingRooms?: boolean;
}

export function DoctorCreateIdentity({
  register,
  errors,
  portrait,
  onPortraitChange,
  portraitError,
  availableStaff = [],
  onPickStaff,
}: IdentityProps) {
  return (
    <DoctorCard title="1. ĐỊNH DANH" note="Bắt buộc theo chuẩn ISO/HL7">
      <div className="space-y-5">
        <div className="grid gap-5 sm:grid-cols-[1fr_180px]">
          <div className="space-y-4">
            <DoctorField
              label="Mã Bác sĩ HIS Định danh"
              required
              hint="Nhập mã bác sĩ theo dạng DOC-001 hoặc DOC-0000."
              error={errors.id?.message}
            >
              <input placeholder="DOC-0245" className={doctorControlClass} {...register('id')} />
            </DoctorField>
            <DoctorField
              label="Mã Nhân sự liên kết (Staff Code)"
              required
              hint="Mã tài khoản nhân sự y tế đã khởi tạo (VD: STF-004). Họ tên & email sẽ đồng bộ theo nhân sự."
              error={errors.staffId?.message}
            >
              <input
                placeholder="STF-0142"
                list="doctor-available-staff-list"
                className={doctorControlClass}
                {...register('staffId', {
                  onChange: (event) => onPickStaff?.(event.target.value),
                })}
              />
              <datalist id="doctor-available-staff-list">
                {availableStaff.map((staff) => (
                  <option key={staff.staffId} value={staff.code}>
                    {staff.fullName} ({staff.department || staff.roleCode})
                  </option>
                ))}
              </datalist>
              {availableStaff.length > 0 ? (
                <select
                  aria-label="Chọn nhanh nhân sự từ DB"
                  defaultValue=""
                  onChange={(event) => {
                    if (event.target.value) {
                      onPickStaff?.(event.target.value);
                    }
                  }}
                  className={`${doctorControlClass} mt-2 text-xs text-sub`}
                >
                  <option value="">-- Chọn nhanh nhân sự có sẵn trong DB --</option>
                  {availableStaff.map((staff) => (
                    <option key={staff.staffId} value={staff.code}>
                      {staff.code} - {staff.fullName} ({staff.email})
                    </option>
                  ))}
                </select>
              ) : null}
            </DoctorField>
            <DoctorField label="Họ và tên Bác sĩ" required error={errors.name?.message}>
              <input
                placeholder="BS. Nguyễn Văn A"
                className={doctorControlClass}
                {...register('name')}
              />
            </DoctorField>
          </div>
          <label className="flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-sky-300 bg-sky-50/40 p-3 text-center text-[10px] text-sub">
            {portrait ? (
              <img
                src={portrait}
                alt="Ảnh chân dung đã chọn"
                className="h-16 w-16 rounded-full object-cover"
              />
            ) : (
              <span className="grid h-10 w-10 place-items-center rounded-full border border-sky-200 bg-white">
                <Camera className="h-5 w-5 text-primary" aria-hidden="true" />
              </span>
            )}
            <b className="mt-2 text-primary">Tải ảnh áo Blouse trắng</b>
            <span>JPG, PNG tối đa 2MB</span>
            <span className="text-slate-400">Khuyến nghị 400×400 px</span>
            <input
              className="sr-only"
              type="file"
              accept="image/png,image/jpeg"
              onChange={(event) => onPortraitChange(event.target.files?.[0] ?? null)}
            />
            {portraitError && <span className="mt-1 text-rose-600">{portraitError}</span>}
          </label>
        </div>
      </div>
    </DoctorCard>
  );
}

export function DoctorCreateAssignment({
  register,
  errors,
  departments,
  rooms,
  isLoadingDepartments = false,
  isLoadingRooms = false,
}: AssignmentProps) {
  return (
    <DoctorCard title="2. PHÂN CÔNG CÔNG TÁC & TIẾP NHẬN BUỒNG KHÁM" note="Khu vực Khám Ngoại trú">
      <div className="grid gap-5 sm:grid-cols-2">
        <DoctorField
          label="Khoa công tác trực thuộc"
          required
          hint="Xác định cây phân cấp khoa phòng và luồng thanh toán."
          error={errors.department?.message}
        >
          <select className={doctorControlClass} {...register('department')}>
            <option value="">
              {isLoadingDepartments ? 'Đang tải khoa phòng...' : 'Chọn khoa'}
            </option>
            {departments.map((item) => (
              <option key={item.id} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
        </DoctorField>
        <DoctorField
          label="Buồng khám mặc định"
          required
          hint="Mặc định hiển thị khi điều dưỡng xếp số tự động."
          error={errors.room?.message}
        >
          <select className={doctorControlClass} {...register('room')}>
            <option value="">
              {isLoadingRooms ? 'Đang tải buồng khám...' : 'Chọn buồng khám'}
            </option>
            {rooms.map((room) => (
              <option key={room.id} value={room.label}>
                {room.label}
              </option>
            ))}
          </select>
        </DoctorField>
        <DoctorField label="Điện thoại bàn / Nội bộ Buồng khám" error={errors.phone?.message}>
          <input placeholder="02438258899" className={doctorControlClass} {...register('phone')} />
        </DoctorField>
        <DoctorField label="Email tiếp nhận ca khám (Auto SSO)" error={errors.email?.message}>
          <input type="email" className={doctorControlClass} {...register('email')} />
        </DoctorField>
      </div>
      <label className="mt-5 flex cursor-pointer items-center justify-between gap-4 rounded-md border border-border bg-canvas p-3 text-[11px]">
        <span>
          <b>Kích hoạt nhận lịch khám ngay (Active)</b>
          <small className="mt-1 block text-sub">
            Cho phép Cổng Bệnh nhân phân bổ slot khám theo lịch trực buồng.
          </small>
        </span>
        <input type="checkbox" className="accent-emerald-500" {...register('active')} />
      </label>
    </DoctorCard>
  );
}
