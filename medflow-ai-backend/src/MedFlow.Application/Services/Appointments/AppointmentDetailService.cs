using System.Globalization;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Scan;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.Extensions.Options;

namespace MedFlow.Application.Services.Appointments;

public sealed class AppointmentDetailService : IAppointmentDetailService
{
    private const string ActionCancel = "CANCEL";
    private const string ActionReschedule = "RESCHEDULE";
    private const string ActionUpdateReason = "UPDATE_REASON";
    private const string ActionPrintSlip = "PRINT_SLIP";
    private const string ActionTrackQueue = "TRACK_QUEUE";
    private const string ActionRebook = "REBOOK";

    private readonly IApplicationDbContext _db;
    private readonly IAppointmentPolicyService _policyService;
    private readonly TimeProvider _timeProvider;
    private readonly string _publicBaseUrl;
    private readonly IScanCodeValueGenerator _scanCodeGenerator;
    private readonly IVisitJourneyService _journeyService;

    public AppointmentDetailService(
        IApplicationDbContext db,
        IAppointmentPolicyService policyService,
        TimeProvider timeProvider,
        IVisitJourneyService journeyService,
        IOptions<ScanOptions>? scanOptions = null,
        IScanCodeValueGenerator? scanCodeGenerator = null)
    {
        _db = db;
        _policyService = policyService;
        _timeProvider = timeProvider;
        _journeyService = journeyService;
        _publicBaseUrl = (scanOptions?.Value.PublicBaseUrl ?? ScanOptions.DefaultPublicBaseUrl)
            .Trim()
            .TrimEnd('/');
        _scanCodeGenerator = scanCodeGenerator ?? new ScanCodeValueGenerator();
    }

    public async Task<AppointmentDetailDto> GetMyAppointmentDetailAsync(
        long userId,
        string? idOrCode,
        CancellationToken ct = default)
    {
        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);

        var view = await AppointmentReadModel.LoadOwnedAppointmentViewAsync(
            _db,
            userId,
            idOrCode,
            nowLocal,
            "Bạn không có quyền xem chi tiết lịch hẹn này.",
            ct);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var graceMinutes = await AppointmentReadModel.LoadLateGraceMinutesAsync(
            _db,
            [view.Appointment],
            nowUtc,
            ct);
        var checkinEarlyMinutes = await AppointmentReadModel.LoadCheckinEarlyMinutesAsync(
            _db,
            [view.Appointment],
            nowUtc,
            ct);

        var item = AppointmentReadModel.MapItem(
            view.Appointment,
            view.ScopeMember,
            view.Visit,
            view.Queue,
            view.Paid,
            nowLocal,
            today,
            graceMinutes.TryGetValue(view.Appointment.Id, out var lateGrace) ? lateGrace : null,
            checkinEarlyMinutes.TryGetValue(view.Appointment.Id, out var earlyMinutes) ? earlyMinutes : null);

        var queueNumber = await AppointmentReadModel.ResolveDisplayQueueNumberAsync(
            _db,
            item,
            view.Appointment,
            ct);

        var hasNonCancelledVisit = view.Visit is not null &&
            !string.Equals(view.Visit.Status?.Trim(), AppointmentBookingRules.CancelledStatus, StringComparison.OrdinalIgnoreCase);

        var availableActions = await BuildAvailableActionsAsync(
            view.Appointment,
            view.Appointment.Slot!,
            item.Status,
            hasNonCancelledVisit,
            nowLocal,
            ct);

        var (birthYearLabel, birthDateLabel, phone, address) = BuildPatientPhiFields(view.ScopeMember.Patient, today);
        var (scanCode, scanUrl) = await TryIssueScanCodeAsync(
            view.Appointment, item.Status, userId, nowLocal, ct);
        var journey = view.Visit is null
            ? null
            : await _journeyService.GetJourneyAsync(view.Visit, ct);
        if (journey is not null)
        {
            journey = VisitJourneyService.ApplyPatientPortalPaymentScope(journey, view.CanAccessPhi);
            item = item with
            {
                StatusBannerLabel = journey.StatusLabel
            };
        }

        return ToDetail(
            item,
            queueNumber,
            birthYearLabel,
            birthDateLabel,
            phone,
            address,
            availableActions,
            scanCode,
            scanUrl,
            journey);
    }

    public async Task<AppointmentDetailDto> UpdateReasonAsync(
        long userId,
        string? idOrCode,
        UpdateAppointmentReasonRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var trimmedReason = request.ReasonForVisit?.Trim() ?? string.Empty;
        if (trimmedReason.Length < 5)
            throw new ValidationException("Vui lòng mô tả lý do khám tối thiểu 5 ký tự để Bác sĩ nắm trước thông tin.");
        if (trimmedReason.Length > 500)
            throw new ValidationException("Lý do khám không được vượt quá 500 ký tự.");

        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var view = await AppointmentReadModel.LoadOwnedAppointmentViewAsync(
            _db,
            userId,
            idOrCode,
            nowLocal,
            "Bạn không có quyền cập nhật lịch hẹn này.",
            ct);

        var hasNonCancelledVisit = view.Visit is not null &&
            !string.Equals(view.Visit.Status?.Trim(), AppointmentBookingRules.CancelledStatus, StringComparison.OrdinalIgnoreCase);
        var status = AppointmentReadModel.ResolveEffectiveStatus(view.Appointment, view.Visit);
        var slotStart = view.Appointment.Slot?.StartsAt;
        if (hasNonCancelledVisit || !AppointmentReadModel.IsModifiableStatus(status) || !slotStart.HasValue || slotStart.Value <= nowLocal)
            throw new ConflictException("Lịch hẹn ở trạng thái hiện tại không thể cập nhật lý do khám.");

        var tracked = await _db.Appointments.FindAsync([view.Appointment.Id], ct)
            ?? throw new NotFoundException("Appointment", view.Appointment.Id);

        tracked.ReasonForVisit = trimmedReason;
        await _db.SaveChangesAsync(ct);

        return await GetMyAppointmentDetailAsync(
            userId,
            view.Appointment.Id.ToString(CultureInfo.InvariantCulture),
            ct);
    }

    private async Task<IReadOnlyList<string>> BuildAvailableActionsAsync(
        Appointment appointment,
        ExaminationSlot slot,
        string status,
        bool hasNonCancelledVisit,
        DateTime nowLocal,
        CancellationToken ct)
    {
        var actions = new List<string>(6);
        var start = slot.StartsAt!.Value;
        var modifiable = !hasNonCancelledVisit && AppointmentReadModel.IsModifiableStatus(status) && start > nowLocal;

        if (modifiable)
        {
            var hospitalId = slot.Service?.HospitalId
                ?? slot.Room?.HospitalId
                ?? slot.Doctor?.HospitalId
                ?? 0L;
            var policy = await _policyService.GetEffectiveAsync(hospitalId, ct);
            var (_, rescheduleCount) = await AppointmentRescheduleService.ResolveLineageRescheduleStateAsync(_db, appointment, ct);

            if (AppointmentReadModel.IsWithinCancelWindow(start, nowLocal, policy.CancelMinimumHours))
                actions.Add(ActionCancel);

            var allowsOnlineBooking = slot.Service?.AllowsOnlineBooking != false;
            if (allowsOnlineBooking &&
                start >= nowLocal.AddHours(policy.RescheduleMinimumHours) &&
                rescheduleCount < policy.MaxReschedules)
            {
                actions.Add(ActionReschedule);
            }

            actions.Add(ActionUpdateReason);
        }

        if (!AppointmentReadModel.IsCancelledStatus(status))
            actions.Add(ActionPrintSlip);

        if (AppointmentReadModel.IsUpcomingStatus(status))
            actions.Add(ActionTrackQueue);

        if (status == "COMPLETED" || AppointmentReadModel.IsCancelledStatus(status))
            actions.Add(ActionRebook);

        return actions;
    }

    private static (string? BirthYearLabel, string? BirthDateLabel, string? Phone, string? Address) BuildPatientPhiFields(
        Patient patient,
        DateOnly today)
    {
        string? birthYearLabel = null;
        string? birthDateLabel = null;

        if (patient.DateOfBirth is { } dob)
        {
            var vi = CultureInfo.InvariantCulture;
            var age = AppointmentSlotService.CalculateAge(dob, today).ToString(vi);
            birthYearLabel = $"{dob.Year.ToString(vi)} ({age} tuổi)";

            var datePart = $"{dob.ToString("dd/MM/yyyy", vi)} ({age} tuổi)";
            if (!string.IsNullOrWhiteSpace(patient.Gender))
            {
                var genderSuffix = patient.Gender.Trim().ToUpperInvariant() switch
                {
                    "MALE" => " • Nam",
                    "FEMALE" => " • Nữ",
                    _ => " • Khác"
                };
                datePart += genderSuffix;
            }

            birthDateLabel = datePart;
        }

        var phone = string.IsNullOrWhiteSpace(patient.Phone) ? null : patient.Phone.Trim();
        var address = string.IsNullOrWhiteSpace(patient.Address) ? null : patient.Address.Trim();

        return (birthYearLabel, birthDateLabel, phone, address);
    }

    /// <summary>
    /// Cấp mã quét AP cho phiếu lịch hẹn phía bệnh nhân (get-or-create, idempotent). Lịch hẹn đã hủy/vắng
    /// không phát hành mã; lịch hẹn không xác định được cơ sở y tế cũng bỏ qua (null).
    /// </summary>
    private async Task<(string? ScanCode, string? ScanUrl)> TryIssueScanCodeAsync(
        Appointment appointment,
        string status,
        long userId,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (AppointmentReadModel.IsCancelledStatus(status))
        {
            return (null, null);
        }

        var hospitalId = AppointmentBookingRules.ResolveAppointmentHospitalId(appointment);
        if (hospitalId <= 0)
        {
            return (null, null);
        }

        var scanCode = await ScanCodeIssuer.GetOrCreateAsync(
            _db,
            _scanCodeGenerator,
            ScanCodeTargetTypes.Appointment,
            appointment.Id,
            hospitalId,
            userId,
            nowLocal,
            ct);

        return (scanCode.Code, $"{_publicBaseUrl}/s/{scanCode.Code}");
    }

    private static AppointmentDetailDto ToDetail(
        AppointmentListItemDto item,
        string? queueNumber,
        string? patientBirthYearLabel,
        string? patientBirthDateLabel,
        string? patientPhone,
        string? patientAddress,
        IReadOnlyList<string> availableActions,
        string? scanCode,
        string? scanUrl,
        VisitJourneyDto? journey)
        => new(
            Id: item.Id,
            AppointmentCode: item.AppointmentCode,
            PatientId: item.PatientId,
            PatientCode: item.PatientCode,
            PatientName: item.PatientName,
            PatientRelationshipLabel: item.PatientRelationshipLabel,
            PatientAgeLabel: item.PatientAgeLabel,
            ServiceId: item.ServiceId,
            ServiceCode: item.ServiceCode,
            ServiceName: item.ServiceName,
            ServiceFullLabel: item.ServiceFullLabel,
            SpecialtyId: item.SpecialtyId,
            SpecialtyName: item.SpecialtyName,
            DepartmentName: item.DepartmentName,
            DoctorId: item.DoctorId,
            DoctorCode: item.DoctorCode,
            DoctorName: item.DoctorName,
            DoctorTitle: item.DoctorTitle,
            DoctorRoleLabel: item.DoctorRoleLabel,
            RoomCode: item.RoomCode,
            RoomName: item.RoomName,
            RoomZoneLabel: item.RoomZoneLabel,
            ScheduledDate: item.ScheduledDate,
            ScheduledDateBadge: item.ScheduledDateBadge,
            ScheduledDateFullLabel: item.ScheduledDateFullLabel,
            ScheduledTimeRange: item.ScheduledTimeRange,
            CheckInDeadlineTime: item.CheckInDeadlineTime,
            CheckInCounterLabel: item.CheckInCounterLabel,
            QueueNumber: queueNumber,
            BookingChannel: item.BookingChannel,
            Status: item.Status,
            StatusBannerLabel: item.StatusBannerLabel,
            ListedFee: item.ListedFee,
            FeePolicyNote: item.FeePolicyNote,
            PaymentStatus: item.PaymentStatus,
            PaymentStatusLabel: item.PaymentStatusLabel,
            PaymentSubNote: item.PaymentSubNote,
            ReasonForVisit: item.ReasonForVisit,
            ClinicalSummary: item.ClinicalSummary,
            CancellationReason: item.CancellationReason,
            SlotReleaseNote: item.SlotReleaseNote,
            RebookSpecialtyLabel: item.RebookSpecialtyLabel,
            BookedAt: item.BookedAt,
            PatientBirthYearLabel: patientBirthYearLabel,
            PatientBirthDateLabel: patientBirthDateLabel,
            PatientPhone: patientPhone,
            PatientAddress: patientAddress,
            AvailableActions: availableActions,
            VisitId: item.VisitId,
            VisitCode: item.VisitCode,
            ScanCode: scanCode,
            ScanUrl: scanUrl,
            ScheduledAt: item.ScheduledAt,
            LateAfter: item.LateAfter,
            SlotEndsAt: item.SlotEndsAt,
            CheckInOpensAt: item.CheckInOpensAt,
            PriceSource: item.PriceSource,
            Journey: journey,
            PaymentMethod: item.PaymentMethod,
            PaymentMethodLabel: item.PaymentMethodLabel);
}
