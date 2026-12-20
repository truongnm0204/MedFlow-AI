import { AlertTriangle, ArrowLeft, ArrowRight, RefreshCw, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { useLogout } from '@/features/auth/hooks/use-auth';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { useServerToday } from '@/shared/hooks/use-server-today';
import { resolveDoctorCapacityError } from '@/shared/lib/doctor-capacity-error';
import { getErrorMessage } from '@/shared/lib/get-error-message';
import { getHospitalTodayIso } from '@/shared/lib/hospital-date';
import { isChildUnderSix, isElevatedPriority } from '@/shared/lib/priority';
import { Alert } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { toast } from '@/shared/ui/toast';

import { fetchCheckInResult, fetchReceptionAppointmentDetailApi } from '../api/reception.api';
import { CheckInModal } from '../components/checkin-modal';
import { CheckInResultModal } from '../components/checkin-result-modal';
import { ReceptionSidebar } from '../components/reception-sidebar';
import { WalkInBlockedNotice } from '../components/walk-in-blocked-notice';
import { WalkInClinicalSection } from '../components/walk-in-clinical-section';
import { WalkInOutstandingFee } from '../components/walk-in-outstanding-fee';
import { WalkInPatientBanner } from '../components/walk-in-patient-banner';
import { WalkInPaymentSection } from '../components/walk-in-payment-section';
import { WalkInSuccessModal } from '../components/walk-in-success-modal';
import type { VisitPurpose } from '../constants/visit-purpose';
import { useExaminationQueue } from '../hooks/use-examination-queue';
import {
  useCheckInMutation,
  useCreateWalkInMutation,
  usePatientDetail,
  useReceptionPatientSearch,
  useWalkInCatalog,
} from '../hooks/use-reception-api';
import { walkInVisitSchema } from '../schemas/walk-in-visit.schema';
import type {
  CheckInFormData,
  CheckInSuccessResult,
  ScheduledCheckInAppointment,
} from '../types/checkin.types';
import type {
  ClinicalPriority,
  CreatedWalkInVisitResult,
  PaymentMethod,
  WalkInPatient,
} from '../types/walk-in-visit.types';
import { buildScheduledCheckInFromDetail } from '../utils/appointment-detail';
import {
  classifyWalkInAppointment,
  findActiveQueueEntry,
  WALK_IN_BLOCK_MESSAGES,
  type WalkInBlockKind,
} from '../utils/walk-in-eligibility';

interface TodayAppointmentInfo {
  appointmentId?: number;
  appointmentCode?: string | null;
  time: string;
  timeRange: string;
  doctorName: string;
  department: string;
  roomName: string;
  status: string;
  visitId?: number | null;
  visitCode?: string | null;
  visitStatus?: string | null;
  hasVisit: boolean;
}

const UNKNOWN_ELIGIBILITY_MESSAGE =
  'Không xác định được lịch hẹn/lượt khám hôm nay. Vui lòng kiểm tra lại hoặc xác nhận thủ công trước khi tạo lượt vãng lai.';

export function WalkInVisitPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const logout = useLogout();
  const { now } = useServerToday();

  const patientCode = searchParams.get('patientCode')?.trim() ?? '';
  const catalogQuery = useWalkInCatalog();
  const patientsQuery = useReceptionPatientSearch(patientCode, 'ALL');
  const createWalkIn = useCreateWalkInMutation();
  const checkIn = useCheckInMutation();

  const [priorityOverride, setPriorityOverride] = useState<ClinicalPriority | null>(null);
  const [priorityVerificationConfirmed, setPriorityVerificationConfirmed] = useState(false);
  const [departmentId, setDepartmentId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [reasonForVisit, setReasonForVisit] = useState('');
  const [visitPurpose, setVisitPurpose] = useState<VisitPurpose | ''>('');
  const [symptoms, setSymptoms] = useState<string[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('VIETQR');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [successResult, setSuccessResult] = useState<CreatedWalkInVisitResult | null>(null);
  const [confirmUnknownWalkIn, setConfirmUnknownWalkIn] = useState(false);
  const [checkInTarget, setCheckInTarget] = useState<ScheduledCheckInAppointment | null>(null);
  const [checkInLoading, setCheckInLoading] = useState(false);
  const [checkInResult, setCheckInResult] = useState<CheckInSuccessResult | null>(null);
  const [checkInResultLoading, setCheckInResultLoading] = useState(false);

  const departments = catalogQuery.data?.departments ?? [];
  const selectedDept = departments.find((d) => d.id === departmentId) ?? departments[0] ?? null;
  const currentService =
    selectedDept?.services.find((s) => s.id === serviceId) ?? selectedDept?.services[0] ?? null;
  const symptomOptions = catalogQuery.data?.symptomOptions ?? [];

  const patientRow = useMemo(
    () => patientsQuery.data?.items.find((item) => item.patientCode === patientCode) ?? null,
    [patientCode, patientsQuery.data],
  );
  const patientLookupPending = Boolean(patientCode) && patientsQuery.isPending;

  const patient = useMemo<WalkInPatient | null>(() => {
    if (!patientRow) return null;
    const birthYear = Number.parseInt(patientRow.dateOfBirth.slice(0, 4), 10);
    return {
      id: patientRow.id,
      patientCode: patientRow.patientCode,
      fullName: patientRow.fullName,
      gender: patientRow.gender,
      birthYear: Number.isFinite(birthYear) ? birthYear : 0,
      identityCard: patientRow.identityCard,
      phoneNumber: patientRow.phoneNumber,
      insuranceType: '',
    };
  }, [patientRow]);

  const patientDetailQuery = usePatientDetail(patient?.id ?? null);
  const detailAppointment = patientDetailQuery.data?.todayAppointment ?? null;
  const searchAppointment = patientRow?.todayAppointment ?? null;

  const todayAppointment = useMemo<TodayAppointmentInfo | null>(() => {
    if (detailAppointment) {
      return {
        appointmentId: detailAppointment.appointmentId,
        appointmentCode: detailAppointment.appointmentCode ?? null,
        time: detailAppointment.time ?? '',
        timeRange: detailAppointment.timeRange,
        doctorName: detailAppointment.doctorName,
        department: detailAppointment.department ?? '',
        roomName: detailAppointment.room,
        status: detailAppointment.status,
        visitId: detailAppointment.visitId ?? null,
        visitCode: detailAppointment.visitCode ?? null,
        visitStatus: detailAppointment.visitStatus ?? null,
        hasVisit: Boolean(detailAppointment.visitId || detailAppointment.visitCode),
      };
    }

    if (searchAppointment) {
      const parsedAppointmentId = Number(searchAppointment.id);
      const checkedIn =
        searchAppointment.status === 'CHECKED_IN' || searchAppointment.status === 'IN_CONSULTATION';
      return {
        appointmentId: Number.isFinite(parsedAppointmentId) ? parsedAppointmentId : undefined,
        appointmentCode: null,
        time: searchAppointment.time,
        timeRange: searchAppointment.timeRange ?? searchAppointment.time,
        doctorName: searchAppointment.doctorName,
        department: searchAppointment.department,
        roomName: searchAppointment.roomName,
        status: searchAppointment.status,
        visitId: null,
        visitCode: null,
        visitStatus: null,
        hasVisit: checkedIn,
      };
    }

    return null;
  }, [detailAppointment, searchAppointment]);

  const appointmentBlock = todayAppointment
    ? classifyWalkInAppointment({
        status: todayAppointment.status,
        visitStatus: todayAppointment.visitStatus,
        hasVisit: todayAppointment.hasVisit,
      })
    : null;

  const queueQuery = useExaminationQueue(
    {
      date: getHospitalTodayIso(now),
      activeOnly: true,
      keyword: patientCode,
      page: 1,
      pageSize: 50,
    },
    Boolean(patient) && !patientDetailQuery.isPending && !todayAppointment,
  );
  const activeQueueEntry = useMemo(
    () => findActiveQueueEntry(queueQuery.data, patientCode),
    [queueQuery.data, patientCode],
  );

  const blockKind: WalkInBlockKind | null =
    appointmentBlock ?? (activeQueueEntry ? 'ACTIVE_VISIT' : null);

  const queueResolved =
    !patient || Boolean(todayAppointment) || queueQuery.isSuccess || queueQuery.isError;
  const eligibilityPending = Boolean(patient) && (patientDetailQuery.isPending || !queueResolved);
  const eligibilityUnknown =
    Boolean(patient) &&
    !blockKind &&
    !todayAppointment &&
    !activeQueueEntry &&
    !eligibilityPending &&
    (patientDetailQuery.isError || queueQuery.isError);

  const formVisible =
    catalogQuery.isSuccess &&
    !blockKind &&
    !eligibilityPending &&
    !patientLookupPending &&
    (!eligibilityUnknown || confirmUnknownWalkIn);

  const blockedVisitIdOrCode =
    blockKind === 'ACTIVE_VISIT'
      ? (activeQueueEntry?.visitCode ?? null)
      : (todayAppointment?.visitCode ??
        (todayAppointment?.visitId ? String(todayAppointment.visitId) : null) ??
        null);

  // Contract A2: gợi ý CHILD_UNDER_6 theo ngày sinh khi bệnh nhân dưới 6 tuổi (lễ tân vẫn sửa được).
  const suggestedPriority: ClinicalPriority =
    patient && isChildUnderSix(patient.birthYear) ? 'CHILD_UNDER_6' : 'NORMAL';
  const priority = priorityOverride ?? suggestedPriority;

  const handleDepartmentChange = (newDeptId: string) => {
    setDepartmentId(newDeptId);
    setServiceId('');
  };

  const handleToggleSymptom = (symptom: string) => {
    setSymptoms((prev) =>
      prev.includes(symptom) ? prev.filter((value) => value !== symptom) : [...prev, symptom],
    );
  };

  const handleOpenCheckIn = async () => {
    const appointmentId = todayAppointment?.appointmentId;
    if (!appointmentId) return;
    setCheckInLoading(true);
    try {
      const detail = await fetchReceptionAppointmentDetailApi(appointmentId);
      setCheckInTarget(
        buildScheduledCheckInFromDetail(detail, {
          patientCode: patient?.patientCode,
          patientName: patient?.fullName,
          gender: patient?.gender,
          birthYear: patient?.birthYear,
          identityCard: patient?.identityCard,
          phoneNumber: patient?.phoneNumber,
        }),
      );
    } catch (error) {
      setErrors({ form: getErrorMessage(error) });
    } finally {
      setCheckInLoading(false);
    }
  };

  const handleOpenCheckInResult = async () => {
    const idOrCode =
      todayAppointment?.appointmentCode ||
      (todayAppointment?.appointmentId ? String(todayAppointment.appointmentId) : '');
    if (!idOrCode) return;
    setCheckInResultLoading(true);
    try {
      setCheckInResult(await fetchCheckInResult(idOrCode));
    } catch (error) {
      setErrors({ form: getErrorMessage(error) });
    } finally {
      setCheckInResultLoading(false);
    }
  };

  const handleSubmitCheckIn = async (form: CheckInFormData): Promise<CheckInSuccessResult> => {
    const appointmentIdOrCode = String(
      checkInTarget?.appointmentId ?? checkInTarget?.id ?? '',
    ).trim();
    if (!appointmentIdOrCode) throw new Error('Không xác định được lịch hẹn cần tiếp nhận.');
    return checkIn.mutateAsync({ appointmentIdOrCode, form });
  };

  // Hai loại lý do chặn submit:
  // 1. systemBlockReason — trạng thái hệ thống (chưa chọn BN, đang check eligibility, đã có lượt khám,
  //    thiếu khoa/dịch vụ). Khi đó nút bị disable hoàn toàn, kèm tooltip + text lý do (pattern #1088).
  // 2. Input người dùng thiếu/không hợp lệ (lý do khám trống/quá ngắn, ưu tiên chưa xác nhận giấy tờ)
  //    — nút VẪN click được để validation zod chạy và hiện lỗi inline ngay tại trường bị thiếu.
  //    Nếu disable nút trong trường hợp này, user không bao giờ thấy lỗi vì không submit được.
  const systemBlockReason = useMemo<string | null>(() => {
    if (!patient) return 'Vui lòng chọn bệnh nhân trước khi tạo lượt khám.';
    if (blockKind) return WALK_IN_BLOCK_MESSAGES[blockKind];
    if (eligibilityPending) return 'Đang kiểm tra lịch hẹn và lượt khám hôm nay. Vui lòng chờ.';
    if (eligibilityUnknown && !confirmUnknownWalkIn) return UNKNOWN_ELIGIBILITY_MESSAGE;
    if (!selectedDept) return 'Vui lòng chọn khoa tiếp nhận.';
    if (!currentService) return 'Vui lòng chọn dịch vụ khám yêu cầu.';
    return null;
  }, [
    patient,
    blockKind,
    eligibilityPending,
    eligibilityUnknown,
    confirmUnknownWalkIn,
    selectedDept,
    currentService,
  ]);

  // Lý do thiếu ở input người dùng — hiển thị cạnh nút để user biết trước khi bấm, đồng thời
  // handleSubmit vẫn chạy zod và gắn lỗi inline vào đúng trường (a11y: role=alert + aria-invalid).
  const inputBlockReason = useMemo<string | null>(() => {
    if (!reasonForVisit.trim()) return 'Vui lòng nhập lý do đến khám.';
    if (reasonForVisit.trim().length < 5) return 'Lý do đến khám phải có ít nhất 5 ký tự.';
    if (isElevatedPriority(priority) && priorityVerificationConfirmed !== true) {
      return 'Bắt buộc xác nhận giấy tờ đối tượng ưu tiên.';
    }
    return null;
  }, [reasonForVisit, priority, priorityVerificationConfirmed]);

  const submitLocked = systemBlockReason !== null;
  const submitBlockReason = systemBlockReason ?? inputBlockReason;

  const handleSubmit = async () => {
    if (!patient) {
      setErrors({ patientId: 'Vui lòng chọn bệnh nhân trước khi tạo lượt khám.' });
      return;
    }
    if (blockKind) {
      setErrors({ form: WALK_IN_BLOCK_MESSAGES[blockKind] });
      return;
    }
    if (eligibilityPending) {
      setErrors({ form: 'Đang kiểm tra lịch hẹn và lượt khám hôm nay. Vui lòng chờ.' });
      return;
    }
    if (eligibilityUnknown && !confirmUnknownWalkIn) {
      setErrors({ form: UNKNOWN_ELIGIBILITY_MESSAGE });
      return;
    }

    const parseResult = walkInVisitSchema.safeParse({
      patientId: patient.id,
      clinicalPriority: priority,
      priorityVerificationConfirmed,
      departmentId: selectedDept?.id ?? '',
      serviceId: currentService?.id ?? '',
      reasonForVisit,
      symptoms,
      paymentMethod,
      visitPurpose: visitPurpose || undefined,
    });

    if (!parseResult.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parseResult.error.issues) {
        const path = issue.path[0] as string;
        if (path && !fieldErrors[path]) {
          fieldErrors[path] = issue.message;
        }
      }
      setErrors(fieldErrors);
      return;
    }

    setErrors({});
    try {
      const result = await createWalkIn.mutateAsync({
        patient,
        departmentId: selectedDept!.id,
        serviceId: currentService!.id,
        reasonForVisit,
        symptoms,
        clinicalPriority: priority,
        priorityVerificationConfirmed,
        paymentMethod,
        serviceName: currentService?.name ?? '',
        priceFormatted: currentService?.priceFormatted ?? '',
        visitPurpose: visitPurpose || undefined,
      });
      setSuccessResult(result);
    } catch (error) {
      const message = resolveDoctorCapacityError(error) ?? getErrorMessage(error);
      setErrors({ form: message });
      // Toast sống ngoài vòng đời trang/modal — realtime refetch có thể render lại cây.
      toast.error(message);
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas font-sans text-ink antialiased">
      <ReceptionSidebar />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/reception')}
              aria-label="Quay lại bàn tiếp đón"
              className="p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" aria-hidden="true" />
            </button>
            <div>
              <div className="text-sm font-bold text-slate-900">Đăng ký Khám Vãng lai tại Quầy</div>
              <div className="text-[11px] text-slate-500">
                Phân hệ Nhân viên &gt; Quầy Tiếp đón Ngoại trú &gt; Đăng ký vãng lai
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2.5 pl-3 border-l border-slate-200">
              <div className="w-9 h-9 rounded-full bg-emerald-100 border border-emerald-200 text-emerald-700 flex items-center justify-center font-bold text-xs">
                {(user?.fullName ?? 'LT').slice(0, 2).toUpperCase()}
              </div>
              <div className="text-right">
                <div className="text-xs font-bold text-slate-800">
                  {user?.fullName ?? 'Nhân viên tiếp đón'}
                </div>
                <button
                  type="button"
                  onClick={() => logout.mutate()}
                  className="text-[10px] text-slate-400 hover:text-rose-600 transition-colors"
                >
                  Đăng xuất
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="p-6 space-y-6 flex-1 max-w-5xl w-full mx-auto pb-28">
          {errors.form ? (
            <div role="alert">
              <Alert tone="error">{errors.form}</Alert>
            </div>
          ) : null}

          {catalogQuery.isError ? (
            <div className="space-y-3">
              <Alert tone="error">{getErrorMessage(catalogQuery.error)}</Alert>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void catalogQuery.refetch()}
                loading={catalogQuery.isFetching}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Thử lại
              </Button>
            </div>
          ) : null}

          {catalogQuery.isPending ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-sub">
              <Spinner className="h-4 w-4" />
              Đang tải danh mục khoa và dịch vụ...
            </div>
          ) : null}

          {patient ? (
            <WalkInPatientBanner
              patient={patient}
              onChangePatient={() => navigate('/reception/patients')}
            />
          ) : (
            <Alert tone="warning">
              Chưa chọn bệnh nhân.{' '}
              <button
                type="button"
                onClick={() => navigate('/reception/patients')}
                className="font-semibold underline"
              >
                Tra cứu và chọn bệnh nhân
              </button>{' '}
              trước khi tạo lượt khám vãng lai.
            </Alert>
          )}

          {patient && eligibilityPending ? (
            <div
              role="status"
              className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-8 text-xs text-sub shadow-2xs"
            >
              <Spinner className="h-4 w-4" />
              Đang kiểm tra lịch hẹn và lượt khám hôm nay...
            </div>
          ) : null}

          {blockKind ? (
            <WalkInBlockedNotice
              kind={blockKind}
              patientName={patient?.fullName ?? ''}
              appointment={todayAppointment}
              queueEntry={activeQueueEntry}
              onOpenQueue={() => navigate('/reception/queue')}
              onOpenRouting={
                activeQueueEntry && !activeQueueEntry.servicePointId
                  ? () =>
                      navigate(
                        `/reception/routing?visitId=${encodeURIComponent(activeQueueEntry.visitCode)}`,
                      )
                  : undefined
              }
              onOpenCheckIn={blockKind === 'NOT_CHECKED_IN' ? handleOpenCheckIn : undefined}
              onOpenCheckInResult={
                blockKind === 'CHECKED_IN' || blockKind === 'IN_PROGRESS'
                  ? handleOpenCheckInResult
                  : undefined
              }
              checkInLoading={checkInLoading}
              resultLoading={checkInResultLoading}
            />
          ) : null}

          {blockKind && blockedVisitIdOrCode ? (
            <WalkInOutstandingFee
              visitIdOrCode={blockedVisitIdOrCode}
              patientName={patient?.fullName ?? ''}
              patientCode={patient?.patientCode}
            />
          ) : null}

          {eligibilityUnknown && !blockKind ? (
            <section
              data-testid="walk-in-eligibility-unknown"
              className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 shadow-2xs"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-ink">
                    Không xác định được lịch hẹn hôm nay
                  </h2>
                  <p className="text-xs leading-relaxed text-sub">
                    Không tải được dữ liệu lịch hẹn/lượt khám của bệnh nhân. Kiểm tra lại trước khi
                    tiếp tục, hoặc xác nhận thủ công nếu chắc chắn bệnh nhân chưa có lượt khám đang
                    hoạt động.
                  </p>
                </div>
              </div>
              <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs font-semibold text-amber-900">
                <input
                  type="checkbox"
                  checked={confirmUnknownWalkIn}
                  onChange={(event) => setConfirmUnknownWalkIn(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary"
                />
                Tôi đã kiểm tra và xác nhận bệnh nhân chưa có lượt khám đang hoạt động hôm nay
              </label>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                loading={patientDetailQuery.isFetching || queueQuery.isFetching}
                onClick={() => {
                  void patientDetailQuery.refetch();
                  void queueQuery.refetch();
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Kiểm tra lại
              </Button>
            </section>
          ) : null}

          {formVisible ? (
            <>
              <WalkInClinicalSection
                priority={priority}
                onPriorityChange={(next) => {
                  setPriorityOverride(next);
                  setErrors((prev) => {
                    const rest = { ...prev };
                    delete rest.clinicalPriority;
                    delete rest.priorityVerificationConfirmed;
                    return rest;
                  });
                }}
                priorityVerificationConfirmed={priorityVerificationConfirmed}
                onPriorityVerificationChange={(confirmed) => {
                  setPriorityVerificationConfirmed(confirmed);
                  setErrors((prev) => {
                    const rest = { ...prev };
                    delete rest.priorityVerificationConfirmed;
                    return rest;
                  });
                }}
                departments={departments}
                selectedDepartmentId={selectedDept?.id ?? ''}
                onDepartmentChange={handleDepartmentChange}
                selectedServiceId={currentService?.id ?? ''}
                onServiceChange={setServiceId}
                currentService={currentService}
                reasonForVisit={reasonForVisit}
                onReasonChange={setReasonForVisit}
                visitPurpose={visitPurpose}
                onVisitPurposeChange={(next) => {
                  setVisitPurpose(next);
                  setErrors((prev) => {
                    const rest = { ...prev };
                    delete rest.visitPurpose;
                    return rest;
                  });
                }}
                symptoms={symptoms}
                onToggleSymptom={handleToggleSymptom}
                symptomOptions={symptomOptions}
                errors={errors}
                receptionType={todayAppointment ? 'SCHEDULED' : 'WALK_IN'}
                appointmentTime={todayAppointment?.timeRange ?? todayAppointment?.time ?? null}
                appointmentDoctorName={todayAppointment?.doctorName ?? null}
              />

              <WalkInPaymentSection
                paymentMethod={paymentMethod}
                onPaymentMethodChange={setPaymentMethod}
                service={currentService}
              />
            </>
          ) : null}
        </main>

        <div className="fixed bottom-0 left-0 lg:left-[260px] right-0 bg-white/95 backdrop-blur-md border-t border-slate-200 px-6 py-4 flex items-center justify-between z-30 shadow-lg">
          <Button
            variant="secondary"
            size="md"
            onClick={() => navigate('/reception')}
            className="gap-2"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Hủy &amp; Quay lại Bàn tiếp đón</span>
          </Button>

          {formVisible ? (
            <div className="flex flex-col items-end gap-1">
              <Button
                variant="primary"
                size="md"
                loading={createWalkIn.isPending}
                disabled={submitLocked}
                title={submitBlockReason ?? undefined}
                onClick={() => void handleSubmit()}
                className="gap-2 shadow-xs px-6"
              >
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                <span>Tạo lượt khám &amp; Chuyển sang phân buồng</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Button>
              {submitBlockReason ? (
                <p
                  data-testid="walk-in-submit-blocked-reason"
                  role="status"
                  className="text-[11px] font-semibold text-amber-700"
                >
                  {submitBlockReason}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <WalkInSuccessModal
        isOpen={Boolean(successResult)}
        result={successResult}
        onClose={() => {
          setSuccessResult(null);
          navigate('/reception');
        }}
        onGoToRouting={() => {
          const visitId = successResult?.visitCode ?? successResult?.visitId;
          setSuccessResult(null);
          if (visitId) {
            navigate(`/reception/routing?visitId=${encodeURIComponent(visitId)}`);
          }
        }}
      />

      <CheckInModal
        isOpen={Boolean(checkInTarget)}
        onClose={() => setCheckInTarget(null)}
        appointment={checkInTarget}
        onSubmit={handleSubmitCheckIn}
        onSuccess={() => {
          void patientsQuery.refetch();
          void patientDetailQuery.refetch();
        }}
        onGoToRouting={(result) => {
          setCheckInTarget(null);
          const visitId = result.visitCode ?? result.visitId;
          if (visitId) {
            navigate(`/reception/routing?visitId=${encodeURIComponent(visitId)}`);
          }
        }}
      />

      <CheckInResultModal
        isOpen={Boolean(checkInResult)}
        result={checkInResult}
        onClose={() => setCheckInResult(null)}
      />
    </div>
  );
}
