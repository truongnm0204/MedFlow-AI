import { useState } from 'react';
import { Activity, AlertTriangle, Building2, FileText, Stethoscope } from 'lucide-react';

import { getNow } from '@/shared/lib/server-clock';
import { Badge } from '@/shared/ui/badge';

import type { VisitPurpose } from '../constants/visit-purpose';
import {
  isElevatedPriority,
  PRIORITY_DESCRIPTIONS,
  PRIORITY_LABELS,
  PRIORITY_VALUES,
  type PriorityCode,
} from '@/shared/lib/priority';
import type {
  ClinicalPriority,
  WalkInDepartment,
  WalkInService,
} from '../types/walk-in-visit.types';
import { VisitPurposeField } from './visit-purpose-field';

const PRIORITY_TONES: Record<PriorityCode, string> = {
  NORMAL: 'border-sky-300 bg-sky-50/60 text-sky-900',
  ELDERLY: 'border-amber-300 bg-amber-50/60 text-amber-900',
  PREGNANT: 'border-emerald-300 bg-emerald-50/60 text-emerald-900',
  CHILD_UNDER_6: 'border-sky-300 bg-sky-50/60 text-sky-900',
  DISABLED_SEVERE: 'border-amber-300 bg-amber-50/60 text-amber-900',
  DISABLED_VERY_SEVERE: 'border-amber-300 bg-amber-50/60 text-amber-900',
  MERITORIOUS: 'border-emerald-300 bg-emerald-50/60 text-emerald-900',
};

interface WalkInClinicalSectionProps {
  priority: ClinicalPriority;
  onPriorityChange: (priority: ClinicalPriority) => void;
  priorityVerificationConfirmed?: boolean;
  onPriorityVerificationChange?: (confirmed: boolean) => void;
  departments: WalkInDepartment[];
  selectedDepartmentId: string;
  onDepartmentChange: (departmentId: string) => void;
  selectedServiceId: string;
  onServiceChange: (serviceId: string) => void;
  currentService: WalkInService | null;
  reasonForVisit: string;
  onReasonChange: (reason: string) => void;
  visitPurpose: VisitPurpose | '';
  onVisitPurposeChange: (visitPurpose: VisitPurpose | '') => void;
  symptoms: string[];
  onToggleSymptom: (symptom: string) => void;
  symptomOptions: string[];
  errors: Record<string, string>;
  /** Loại hình tiếp nhận suy ra từ dữ liệu lịch hẹn, không hardcode. */
  receptionType?: 'WALK_IN' | 'SCHEDULED';
  appointmentTime?: string | null;
  appointmentDoctorName?: string | null;
}

export function WalkInClinicalSection({
  priority,
  onPriorityChange,
  priorityVerificationConfirmed = false,
  onPriorityVerificationChange,
  departments,
  selectedDepartmentId,
  onDepartmentChange,
  selectedServiceId,
  onServiceChange,
  currentService,
  reasonForVisit,
  onReasonChange,
  visitPurpose,
  onVisitPurposeChange,
  symptoms,
  onToggleSymptom,
  symptomOptions,
  errors,
  receptionType = 'WALK_IN',
  appointmentTime,
  appointmentDoctorName,
}: WalkInClinicalSectionProps) {
  const [receptionTimeLabel] = useState(() => {
    const now = getNow();
    return `${now.toLocaleDateString('vi-VN')} - ${now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`;
  });

  const priorities = PRIORITY_VALUES.map((id) => ({
    id,
    label: PRIORITY_LABELS[id],
    desc: PRIORITY_DESCRIPTIONS[id],
    tone: PRIORITY_TONES[id],
  }));

  const requiresVerification = isElevatedPriority(priority);

  const selectedDepartment = departments.find((d) => d.id === selectedDepartmentId);
  const availableServices = selectedDepartment ? selectedDepartment.services : [];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-6">
      <div className="border-b border-slate-100 pb-4">
        <h2 className="text-base font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <Stethoscope className="w-5 h-5 text-primary" aria-hidden="true" />
          <span>Thông tin ca khám vãng lai & Triệu chứng ban đầu</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {receptionType === 'SCHEDULED'
            ? 'Bệnh nhân có lịch hẹn trong ngày — đối chiếu thông tin trước khi tiếp nhận'
            : 'Tiếp nhận bệnh nhân đến trực tiếp tại quầy chưa có lịch hẹn trực tuyến'}
        </p>
      </div>

      {/* Meta context info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200/80">
        <div>
          <span className="text-slate-500">Thời gian tiếp nhận thực tế:</span>
          <div className="font-bold text-slate-800 font-mono mt-0.5">{receptionTimeLabel}</div>
        </div>
        <div>
          <span className="text-slate-500">Loại hình tiếp nhận:</span>
          {receptionType === 'SCHEDULED' ? (
            <>
              <div className="font-bold text-sky-700 mt-0.5">● Đặt lịch hẹn trước</div>
              {appointmentTime || appointmentDoctorName ? (
                <div className="mt-0.5 text-[11px] font-medium text-slate-500">
                  {[appointmentTime, appointmentDoctorName].filter(Boolean).join(' • ')}
                </div>
              ) : null}
            </>
          ) : (
            <div className="font-bold text-rose-700 mt-0.5">
              ● Vãng lai trực tiếp tại quầy (Không có lịch hẹn trước)
            </div>
          )}
        </div>
      </div>

      {/* Priority Selector */}
      <div className="space-y-2">
        <label className="text-xs font-bold text-slate-800 block">
          Mức độ ưu tiên lâm sàng (Clinical Priority) <span className="text-rose-500">*</span>
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {priorities.map((item) => {
            const isSelected = priority === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onPriorityChange(item.id);
                  if (item.id === 'NORMAL') {
                    onPriorityVerificationChange?.(false);
                  }
                }}
                className={`p-3.5 rounded-xl border text-left transition-all ${
                  isSelected
                    ? `${item.tone} ring-2 ring-primary shadow-xs font-semibold`
                    : 'border-border bg-white hover:border-primary/40 text-ink'
                }`}
              >
                <div className="text-xs font-bold">{item.label}</div>
                <div className="text-[11px] opacity-75 mt-0.5">{item.desc}</div>
              </button>
            );
          })}
        </div>

        {requiresVerification && (
          <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={priorityVerificationConfirmed}
                onChange={(e) => onPriorityVerificationChange?.(e.target.checked)}
                aria-invalid={Boolean(errors.priorityVerificationConfirmed)}
                aria-describedby={
                  errors.priorityVerificationConfirmed
                    ? 'priorityVerificationConfirmed-error'
                    : undefined
                }
                className="w-4 h-4 rounded text-primary border-border focus:ring-primary mt-0.5"
              />
              <div className="text-xs">
                <span className="font-bold text-navy">
                  Đã đối chiếu giấy tờ xác nhận đối tượng ưu tiên{' '}
                  <span className="text-rose-500">*</span>
                </span>
                <p className="text-[11px] text-sub">
                  Bắt buộc với mọi mức ưu tiên khác Bình thường (CCCD, sổ khám thai, giấy xác nhận
                  khuyết tật hoặc giấy tờ người có công).
                </p>
              </div>
            </label>
            {errors.priorityVerificationConfirmed && (
              <p
                id="priorityVerificationConfirmed-error"
                role="alert"
                className="text-[11px] text-rose-600 font-semibold pl-6 mt-1 flex items-center gap-1"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {errors.priorityVerificationConfirmed}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Department & Service Selection */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-slate-100">
        {/* Department Select */}
        <div className="space-y-1.5">
          <label
            htmlFor="departmentSelect"
            className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
          >
            <Building2 className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
            <span>
              Khoa khám tiếp nhận <span className="text-rose-500">*</span>
            </span>
          </label>
          <select
            id="departmentSelect"
            value={selectedDepartmentId}
            onChange={(e) => onDepartmentChange(e.target.value)}
            className={`w-full h-11 px-3.5 rounded-xl border bg-white text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary ${
              errors.departmentId ? 'border-rose-400' : 'border-slate-200'
            }`}
          >
            <option value="">-- Chọn khoa phòng tiếp nhận --</option>
            {departments.map((dept) => (
              <option key={dept.id} value={dept.id}>
                {dept.name} ({dept.location})
              </option>
            ))}
          </select>
          {errors.departmentId && (
            <p className="text-[11px] text-rose-600 font-medium">{errors.departmentId}</p>
          )}
        </div>

        {/* Service Select */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="serviceSelect"
              className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
            >
              <Activity className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span>
                Dịch vụ khám yêu cầu <span className="text-rose-500">*</span>
              </span>
            </label>
            {currentService && (
              <Badge tone="sky">
                <span className="font-bold text-xs font-mono">{currentService.priceFormatted}</span>
              </Badge>
            )}
          </div>
          <select
            id="serviceSelect"
            value={selectedServiceId}
            onChange={(e) => onServiceChange(e.target.value)}
            disabled={!selectedDepartmentId}
            className={`w-full h-11 px-3.5 rounded-xl border bg-white text-xs text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-primary disabled:bg-slate-100 disabled:text-slate-400 ${
              errors.serviceId ? 'border-rose-400' : 'border-slate-200'
            }`}
          >
            <option value="">-- Chọn dịch vụ khám chuyên khoa --</option>
            {availableServices.map((srv) => (
              <option key={srv.id} value={srv.id}>
                {srv.name} ({srv.code}) - {srv.priceFormatted}
              </option>
            ))}
          </select>
          {errors.serviceId && (
            <p className="text-[11px] text-rose-600 font-medium">{errors.serviceId}</p>
          )}
        </div>
      </div>

      {/* Reason for visit & Clinical symptoms */}
      <div className="space-y-3 pt-2 border-t border-slate-100">
        <VisitPurposeField
          idPrefix="walk-in"
          value={visitPurpose}
          onChange={onVisitPurposeChange}
          errors={errors}
        />

        <div className="space-y-1.5">
          <label
            htmlFor="reasonForVisit"
            className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
            <span>
              Lý do đến khám / Triệu chứng lâm sàng sơ bộ <span className="text-rose-500">*</span>
            </span>
          </label>
          <textarea
            id="reasonForVisit"
            rows={3}
            value={reasonForVisit}
            onChange={(e) => onReasonChange(e.target.value)}
            placeholder="Ví dụ: Bệnh nhân đau quặn vùng thượng vị sau ăn khoảng 1-2 tiếng, ợ chua nhiều kèm cồn cào buồn nôn 2 ngày nay..."
            aria-invalid={Boolean(errors.reasonForVisit)}
            aria-describedby={errors.reasonForVisit ? 'reasonForVisit-error' : undefined}
            className={`w-full p-3.5 rounded-xl border bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-primary ${
              errors.reasonForVisit ? 'border-rose-400' : 'border-slate-200'
            }`}
          />
          {errors.reasonForVisit && (
            <p
              id="reasonForVisit-error"
              role="alert"
              className="text-[11px] text-rose-600 font-medium"
            >
              {errors.reasonForVisit}
            </p>
          )}
        </div>

        {/* Symptoms pills */}
        <div className="space-y-1.5">
          <label className="text-[11px] font-semibold text-slate-600 block">
            Chọn nhanh các triệu chứng ghi nhận được:
          </label>
          <div className="flex flex-wrap gap-2">
            {symptomOptions.map((sym) => {
              const isChecked = symptoms.includes(sym);
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onToggleSymptom(sym)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    isChecked
                      ? 'bg-primary text-white shadow-2xs font-semibold'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200/80'
                  }`}
                >
                  {sym} {isChecked && '✓'}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
