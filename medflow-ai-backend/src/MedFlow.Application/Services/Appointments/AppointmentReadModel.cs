using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Services;
using MedFlow.Application.Services.Visits;
using MedFlow.Application.Services.Visits.Queueing;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Appointments;

internal static class AppointmentReadModel
{
    public static readonly TimeSpan AfternoonShiftStart = HospitalShiftRules.AfternoonCutoffSpan;
    public const string FeePolicyNoteText = "Giá niêm yết dịch vụ khám • Không áp dụng BHYT";

    internal sealed record ScopeMember(
        Patient Patient,
        string RelationshipLabel,
        string AgeLabel);

    internal sealed record RelatedRecords(
        IReadOnlyDictionary<long, Visit> VisitsByAppointmentId,
        IReadOnlyDictionary<long, QueueEntry> QueueByAppointmentId,
        IReadOnlyDictionary<long, Payment> PaidByVisitId);

    internal sealed record OwnedAppointmentView(
        Appointment Appointment,
        ScopeMember ScopeMember,
        Visit? Visit,
        QueueEntry? Queue,
        Payment? Paid,
        bool CanAccessPhi = true);

    public static IQueryable<Appointment> IncludeDisplayGraph(this IQueryable<Appointment> query)
        => query
            .Include(a => a.Patient)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
                    .ThenInclude(svc => svc!.Specialty)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
                    .ThenInclude(svc => svc!.Department)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
                    .ThenInclude(svc => svc!.ServicePrices)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
                    .ThenInclude(d => d!.Staff)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
                    .ThenInclude(d => d!.Specialty)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
                    .ThenInclude(d => d!.ServicePrices)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Room)
                    .ThenInclude(r => r!.Department);

    public static async Task<RelatedRecords> LoadRelatedAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<long> appointmentIds,
        CancellationToken ct)
    {
        Dictionary<long, Visit> visitsByApptId = [];
        Dictionary<long, QueueEntry> queueByApptId = [];
        Dictionary<long, Payment> paidByVisitId = [];

        if (appointmentIds.Count > 0)
        {
            var visits = await db.Visits
                .AsNoTracking()
                .Where(v => v.AppointmentId != null && appointmentIds.Contains(v.AppointmentId.Value))
                .ToListAsync(ct);

            visitsByApptId = visits
                .GroupBy(v => v.AppointmentId!.Value)
                .ToDictionary(g => g.Key, g => g.OrderByDescending(v => v.Id).First());

            var visitIdsForQueue = visitsByApptId.Values.Select(v => v.Id).ToHashSet();
            var visitApptLookup = visitsByApptId.ToDictionary(kvp => kvp.Value.Id, kvp => kvp.Key);

            var queueEntries = await db.QueueEntries
                .AsNoTracking()
                .Where(q =>
                    ((q.AppointmentId != null && appointmentIds.Contains(q.AppointmentId.Value)) ||
                     (q.VisitId != null && visitIdsForQueue.Contains(q.VisitId.Value))) &&
                    (q.QueueType == null ||
                     q.QueueType.ToUpper() == "EXAMINATION" ||
                     q.QueueType.ToUpper() == "RETURN_CONSULTATION"))
                .ToListAsync(ct);

            queueByApptId = queueEntries
                .Select(q => new
                {
                    Entry = q,
                    ApptId = q.AppointmentId ?? (q.VisitId.HasValue && visitApptLookup.TryGetValue(q.VisitId.Value, out var mappedApptId) ? mappedApptId : (long?)null),
                })
                .Where(x => x.ApptId.HasValue)
                .GroupBy(x => x.ApptId!.Value)
                .ToDictionary(
                    g => g.Key,
                    g => g
                        .OrderByDescending(x => !string.Equals(x.Entry.Status?.Trim(), "CANCELLED", StringComparison.OrdinalIgnoreCase))
                        .ThenByDescending(x => x.Entry.Id)
                        .First().Entry);

            if (visitsByApptId.Count > 0)
            {
                var visitIds = visitsByApptId.Values.Select(v => v.Id).ToList();

                var payments = await db.Payments
                    .AsNoTracking()
                    .Where(p =>
                        p.VisitId != null &&
                        visitIds.Contains(p.VisitId.Value) &&
                        p.Status != null &&
                        p.Status.ToUpper() == "PAID")
                    .ToListAsync(ct);

                paidByVisitId = payments
                    .GroupBy(p => p.VisitId!.Value)
                    .ToDictionary(
                        g => g.Key,
                        g => g
                            .OrderByDescending(p => p.PaidAt.HasValue)
                            .ThenByDescending(p => p.PaidAt)
                            .ThenByDescending(p => p.Id)
                            .First());
            }
        }

        return new RelatedRecords(visitsByApptId, queueByApptId, paidByVisitId);
    }

    public static List<ScopeMember> BuildScopeMembers(
        Patient self,
        IReadOnlyList<PatientFamilyLink> familyLinks,
        DateOnly today)
    {
        var list = new List<ScopeMember>(1 + familyLinks.Count)
        {
            new(self, "Bản thân", FormatAgeLabel(self.DateOfBirth, today))
        };

        var seenIds = new HashSet<long> { self.Id };
        foreach (var link in familyLinks)
        {
            var member = link.MemberPatient!;
            if (!seenIds.Add(member.Id))
                continue;

            list.Add(new ScopeMember(
                member,
                FormatRelationshipLabel(link.Relationship),
                FormatAgeLabel(member.DateOfBirth, today)));
        }

        return list;
    }

    public static async Task<OwnedAppointmentView> LoadOwnedAppointmentViewAsync(
        IApplicationDbContext db,
        long userId,
        string? idOrCode,
        DateTime nowLocal,
        string forbiddenMessage,
        CancellationToken ct)
    {
        if (userId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        var (trimmedIdentifier, appointmentId, appointmentCode) = ParseIdentifier(idOrCode);

        var today = DateOnly.FromDateTime(nowLocal);

        var owned = await AppointmentBookingRules.LoadOwnedPatientsAsync(db, userId, nowLocal, ct);
        var scope = BuildScopeMembers(owned.Self, owned.FamilyLinks, today);

        var query = db.Appointments
            .AsNoTracking()
            .IncludeDisplayGraph();

        var appointment = appointmentId.HasValue
            ? await query.FirstOrDefaultAsync(a => a.Id == appointmentId.Value, ct)
            : await query.FirstOrDefaultAsync(
                a => a.AppointmentCode != null && a.AppointmentCode.ToUpper() == appointmentCode,
                ct);

        if (appointment is null)
            throw new NotFoundException("Appointment", trimmedIdentifier);

        var scopeMember = appointment.PatientId.HasValue
            ? scope.FirstOrDefault(m => m.Patient.Id == appointment.PatientId.Value)
            : null;

        if (scopeMember is null)
            throw new ForbiddenException(forbiddenMessage);

        if (appointment.Slot is null || appointment.Slot.StartsAt is null || appointment.Slot.EndsAt is null)
            throw new NotFoundException("Appointment", trimmedIdentifier);

        var related = await LoadRelatedAsync(db, [appointment.Id], ct);
        related.VisitsByAppointmentId.TryGetValue(appointment.Id, out var visit);
        related.QueueByAppointmentId.TryGetValue(appointment.Id, out var queue);
        Payment? paid = null;
        if (visit is not null)
            related.PaidByVisitId.TryGetValue(visit.Id, out paid);

        var phiPatientIds = PatientAccessScope.CollectPhiPatientIds(
            owned.Self,
            owned.FamilyLinks,
            nowLocal);
        var canAccessPhi = appointment.PatientId.HasValue &&
            phiPatientIds.Contains(appointment.PatientId.Value);

        return new OwnedAppointmentView(appointment, scopeMember, visit, queue, paid, canAccessPhi);
    }

    /// <summary>
    /// Grace (hạn đến muộn) theo queue policy cho từng lịch hẹn. Nạp một lần cho mỗi
    /// hospitalId để danh sách nhiều lịch không phát sinh N+1.
    /// </summary>
    public static async Task<IReadOnlyDictionary<long, int>> LoadLateGraceMinutesAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<Appointment> appointments,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var result = new Dictionary<long, int>();
        if (appointments.Count == 0)
            return result;

        Dictionary<long, List<long>> idsByHospital = [];
        foreach (var appointment in appointments)
        {
            var hospitalId = ResolveAppointmentHospitalId(appointment);
            if (!hospitalId.HasValue)
                continue;

            if (!idsByHospital.TryGetValue(hospitalId.Value, out var appointmentIds))
            {
                appointmentIds = [];
                idsByHospital[hospitalId.Value] = appointmentIds;
            }

            appointmentIds.Add(appointment.Id);
        }

        foreach (var (hospitalId, appointmentIds) in idsByHospital)
        {
            var policySet = await QueueOrderingPolicyLoader.LoadAsync(db, hospitalId, nowUtc, ct);
            var graceMinutes = policySet.ForServicePoint(null).GraceMinutes;
            foreach (var appointmentId in appointmentIds)
                result[appointmentId] = graceMinutes;
        }

        return result;
    }

    /// <summary>
    /// Giờ mở check-in sớm (APPOINTMENT/checkin_early_minutes) cho từng lịch hẹn, nạp một lần cho mỗi
    /// hospitalId để danh sách nhiều lịch không phát sinh N+1. Cùng nguồn policy với scan resolve.
    /// Lịch không xác định được cơ sở y tế không có entry (CheckInOpensAt null).
    /// </summary>
    public static async Task<IReadOnlyDictionary<long, int>> LoadCheckinEarlyMinutesAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<Appointment> appointments,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var result = new Dictionary<long, int>();
        if (appointments.Count == 0)
            return result;

        Dictionary<long, List<long>> idsByHospital = [];
        foreach (var appointment in appointments)
        {
            var hospitalId = ResolveAppointmentHospitalId(appointment);
            if (!hospitalId.HasValue)
                continue;

            if (!idsByHospital.TryGetValue(hospitalId.Value, out var appointmentIds))
            {
                appointmentIds = [];
                idsByHospital[hospitalId.Value] = appointmentIds;
            }

            appointmentIds.Add(appointment.Id);
        }

        foreach (var (hospitalId, appointmentIds) in idsByHospital)
        {
            var minutes = await CheckinEarlyPolicyLoader.LoadMinutesAsync(db, hospitalId, nowUtc, ct);
            foreach (var appointmentId in appointmentIds)
                result[appointmentId] = minutes;
        }

        return result;
    }

    /// <summary>
    /// Slot graph: Service.HospitalId → Service.Department.HospitalId → Room.HospitalId.
    /// Trả null khi không có slot/giờ bắt đầu hoặc không xác định được cơ sở.
    /// </summary>
    public static long? ResolveAppointmentHospitalId(Appointment appointment)
    {
        var slot = appointment.Slot;
        if (slot?.StartsAt is null)
            return null;

        return slot.Service?.HospitalId
            ?? slot.Service?.Department?.HospitalId
            ?? slot.Room?.HospitalId;
    }

    /// <summary>
    /// Ba mốc thời gian dạng máy đọc cho lịch hẹn. Toàn bộ null khi không có slot/giờ bắt đầu;
    /// LateAfter chỉ có giá trị khi xác định được graceMinutes.
    /// </summary>
    public static (DateTime? ScheduledAt, DateTime? LateAfter, DateTime? SlotEndsAt) ResolveSlotTimeline(
        ExaminationSlot? slot,
        int? graceMinutes)
    {
        if (slot?.StartsAt is not { } startsAt)
            return (null, null, null);

        DateTime? lateAfter = graceMinutes.HasValue
            ? startsAt.AddMinutes(graceMinutes.Value)
            : null;

        return (startsAt, lateAfter, slot.EndsAt);
    }

    public static async Task<string?> ResolveDisplayQueueNumberAsync(
        IApplicationDbContext db,
        AppointmentListItemDto item,
        Appointment appointment,
        CancellationToken ct)
        => item.QueueNumber is null && item.Status is "BOOKED" or "CONFIRMED" or "PENDING"
            ? await AppointmentBookingRules.ComputeQueueNumberAsync(db, appointment.Id, appointment.Slot!, ct)
            : item.QueueNumber;

    public static string FormatVietnamTimestamp(DateTime local)
    {
        var unspecified = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        return new DateTimeOffset(
                unspecified,
                HospitalClock.TimeZone.GetUtcOffset(unspecified))
            .ToString("yyyy-MM-ddTHH:mm:sszzz", CultureInfo.InvariantCulture);
    }

    public static string FormatRelationshipLabel(string? relationship)
    {
        var upper = relationship?.Trim().ToUpperInvariant();
        return upper switch
        {
            "CHILD" => "Con",
            "SPOUSE" => "Vợ/Chồng",
            "PARENT" => "Cha/Mẹ",
            "SIBLING" => "Anh/Chị/Em",
            _ => "Người thân"
        };
    }

    public static string FormatAgeLabel(DateOnly? dob, DateOnly today)
        => dob is null
            ? "Chưa rõ tuổi"
            : $"{AppointmentSlotService.CalculateAge(dob, today).ToString(CultureInfo.InvariantCulture)} tuổi";

    public static AppointmentListItemDto MapItem(
        Appointment a,
        ScopeMember scopeMember,
        Visit? visit,
        QueueEntry? queue,
        Payment? paid,
        DateTime nowLocal,
        DateOnly today,
        int? lateGraceMinutes = null,
        int? checkinEarlyMinutes = null)
    {
        var vi = CultureInfo.InvariantCulture;
        var s = a.Slot!;
        var timeline = ResolveSlotTimeline(s, lateGraceMinutes);
        DateTime? checkInOpensAt = timeline.ScheduledAt.HasValue && checkinEarlyMinutes.HasValue
            ? timeline.ScheduledAt.Value.AddMinutes(-checkinEarlyMinutes.Value)
            : null;
        var start = s.StartsAt!.Value;
        var end = s.EndsAt!.Value;
        var svc = s.Service;
        var doc = s.Doctor;
        var room = s.Room;

        var status = ResolveEffectiveStatus(a, visit);
        var isOverdueUnattended = status is "BOOKED" or "CONFIRMED" or "PENDING" &&
                                  visit is null &&
                                  end < nowLocal;
        var id = a.Id.ToString(vi);
        var appointmentCode = a.AppointmentCode ?? $"APT-{id}";

        var patientId = scopeMember.Patient.Id.ToString(vi);
        var patientCode = scopeMember.Patient.PatientCode;
        var patientName = scopeMember.Patient.FullName;
        var patientRelationshipLabel = scopeMember.RelationshipLabel;
        var patientAgeLabel = scopeMember.AgeLabel;

        var serviceId = svc?.Id.ToString(vi) ?? "";
        var serviceCode = svc?.ServiceCode ?? "";
        var serviceName = svc?.Name ?? "";
        var serviceFullLabel = $"{serviceCode}: {serviceName}";

        var specialtyIdValue = svc?.SpecialtyId ?? doc?.SpecialtyId;
        var specialtyId = specialtyIdValue?.ToString(vi) ?? "";
        var specialtyName = svc?.Specialty?.Name ?? doc?.Specialty?.Name ?? "";
        var departmentName = svc?.Department?.Name ?? room?.Department?.Name ?? "";

        var doctorId = doc?.Id.ToString(vi) ?? "";
        var doctorCode = doc?.DoctorCode ?? "";
        var doctorTitle = string.IsNullOrWhiteSpace(doc?.ProfessionalTitle) ? "BS" : doc.ProfessionalTitle.Trim();
        var doctorName = DoctorCatalogService.FormatDisplayName(doc?.Staff?.FullName, doctorTitle);
        var doctorRoleLabel = departmentName == ""
            ? "Bác sĩ phụ trách"
            : $"Bác sĩ phụ trách - {departmentName}";

        var roomCode = room?.RoomCode ?? "";
        var roomName = room?.Name ?? "";
        var roomZoneLabel = room?.Location ?? "";

        var scheduledDateOnly = DateOnly.FromDateTime(start);
        var scheduledDate = start.ToString("yyyy-MM-dd", vi);
        var ddMmYyyy = start.ToString("dd/MM/yyyy", vi);

        var scheduledDateBadge = scheduledDateOnly == today
            ? $"Hôm nay, {ddMmYyyy}"
            : scheduledDateOnly == today.AddDays(1)
                ? $"Ngày mai, {ddMmYyyy}"
                : ddMmYyyy;

        var shiftLabel = start.TimeOfDay < HospitalShiftRules.AfternoonCutoffSpan ? "Ca Sáng" : "Ca Chiều";
        var scheduledDateFullLabel = $"{AppointmentSlotService.FormatFullWeekday(start.DayOfWeek)}, {ddMmYyyy} ({shiftLabel})";
        var scheduledTimeRange = $"{start.ToString("HH:mm", vi)} - {end.ToString("HH:mm", vi)}";

        string? checkInDeadlineTime = status is "BOOKED" or "CONFIRMED" or "PENDING" && start >= nowLocal
            ? start.AddMinutes(-15).ToString("HH:mm", vi)
            : null;

        var displayQueueType = queue is not null
            ? ClinicalQueueRules.ResolveQueueType(queue.QueueType, visit?.Status)
            : QueueEnrollmentTargets.Examination;
        var queueNumber = queue?.QueueNumber is int displayQueueNum && displayQueueNum > 0
            ? VisitQueueEnrollmentService.FormatTicketNo(displayQueueType, displayQueueNum)
            : null;
        var bookingChannel = string.Equals(a.BookingChannel?.Trim(), "COUNTER", StringComparison.OrdinalIgnoreCase)
            ? "COUNTER"
            : "ONLINE";

        var statusBannerLabel = isOverdueUnattended
            ? "QUÁ HẠN KHÁM - CHƯA TIẾP ĐÓN"
            : ResolveStatusBannerLabel(status);
        // Confirmed booking snapshot wins; current doctor/service price is only a legacy fallback.
        var doctorPrice = doc?.ServicePrices?
            .Where(p => p.ServiceId == svc?.Id
                     && p.PriceAmount > 0m
                     && p.EffectiveFrom <= start
                     && (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > start))
            .OrderByDescending(p => p.EffectiveFrom)
            .ThenByDescending(p => p.Id)
            .Select(p => (decimal?)p.PriceAmount)
            .FirstOrDefault();

        var activePrice = a.QuotedPriceAmount
            ?? doctorPrice
            ?? svc?.ServicePrices?
                .Where(p => (!p.EffectiveFrom.HasValue || p.EffectiveFrom.Value <= start)
                         && (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > start))
                .OrderByDescending(p => p.EffectiveFrom ?? DateTime.MinValue)
                .ThenByDescending(p => p.Id)
                .Select(p => p.PriceAmount)
                .FirstOrDefault()
            ?? 0m;

        var listedFee = (long)decimal.Truncate(activePrice);

        string paymentStatus;
        string paymentStatusLabel;
        string? paymentSubNote;
        string? paymentMethod = null;
        string? paymentMethodLabel = null;

        if (paid is not null)
        {
            // paymentStatus giữ key legacy "PAID_VIETQR" cho backward-compat với FE hiện tại
            // (FE dùng key này để nhận diện trạng thái đã thanh toán); method thật nằm ở
            // paymentMethod/paymentMethodLabel. TODO(fe-contract): đổi thành "PAID" chung sau khi FE migrate.
            paymentStatus = "PAID_VIETQR";
            paymentMethod = ResolvePaymentMethodKey(paid.PaymentMethod);
            paymentMethodLabel = ResolvePaymentMethodLabel(paymentMethod);
            paymentStatusLabel = paymentMethod is null
                ? $"Đã thanh toán {ExaminationServiceCatalogService.FormatVndPrice(paid.Amount ?? 0m)}"
                : $"Đã thanh toán {ExaminationServiceCatalogService.FormatVndPrice(paid.Amount ?? 0m)} qua {paymentMethodLabel}";
            paymentSubNote = null;
        }
        else if (IsCancelledStatus(status))
        {
            paymentStatus = "REFUNDED_OR_FREE";
            paymentStatusLabel = "Không phát sinh chi phí";
            paymentSubNote = null;
        }
        else
        {
            paymentStatus = "UNPAID_AT_COUNTER";
            paymentStatusLabel = isOverdueUnattended ? "Chưa phát sinh thanh toán" : "Chờ thanh toán tại quầy";
            paymentSubNote = isOverdueUnattended
                ? "Lịch hẹn đã quá thời gian tiếp đón tại quầy."
                : IsUpcomingStatus(status)
                    ? "Hoặc quét VietQR tự động khi check-in tại viện."
                    : null;
        }

        var bookedAt = a.BookedAt is { } b ? FormatVietnamTimestamp(b) : "";

        return new AppointmentListItemDto(
            Id: id,
            AppointmentCode: appointmentCode,
            PatientId: patientId,
            PatientCode: patientCode,
            PatientName: patientName,
            PatientRelationshipLabel: patientRelationshipLabel,
            PatientAgeLabel: patientAgeLabel,
            ServiceId: serviceId,
            ServiceCode: serviceCode,
            ServiceName: serviceName,
            ServiceFullLabel: serviceFullLabel,
            SpecialtyId: specialtyId,
            SpecialtyName: specialtyName,
            DepartmentName: departmentName,
            DoctorId: doctorId,
            DoctorCode: doctorCode,
            DoctorName: doctorName,
            DoctorTitle: doctorTitle,
            DoctorRoleLabel: doctorRoleLabel,
            RoomCode: roomCode,
            RoomName: roomName,
            RoomZoneLabel: roomZoneLabel,
            ScheduledDate: scheduledDate,
            ScheduledDateBadge: scheduledDateBadge,
            ScheduledDateFullLabel: scheduledDateFullLabel,
            ScheduledTimeRange: scheduledTimeRange,
            CheckInDeadlineTime: checkInDeadlineTime,
            CheckInCounterLabel: null,
            QueueNumber: queueNumber,
            BookingChannel: bookingChannel,
            Status: status,
            StatusBannerLabel: statusBannerLabel,
            ListedFee: listedFee,
            FeePolicyNote: FeePolicyNoteText,
            PaymentStatus: paymentStatus,
            PaymentStatusLabel: paymentStatusLabel,
            PaymentSubNote: paymentSubNote,
            ReasonForVisit: visit?.ReasonForVisit ?? a.ReasonForVisit,
            ClinicalSummary: null,
            CancellationReason: status == "CANCELLED"
                ? a.CancellationReason
                : isOverdueUnattended
                    ? "Lịch hẹn đã quá thời gian tiếp đón nhưng người bệnh chưa đến làm thủ tục check-in."
                    : null,
            SlotReleaseNote: isOverdueUnattended ? "Đã quá giờ tiếp đón" : null,
            RebookSpecialtyLabel: null,
            BookedAt: bookedAt,
            VisitId: visit?.Id,
            VisitCode: string.IsNullOrWhiteSpace(visit?.VisitCode) ? null : visit!.VisitCode!.Trim(),
            ScheduledAt: timeline.ScheduledAt,
            LateAfter: timeline.LateAfter,
            SlotEndsAt: timeline.SlotEndsAt,
            CheckInOpensAt: checkInOpensAt,
            PriceSource: a.QuotedPriceSource,
            PaymentMethod: paymentMethod,
            PaymentMethodLabel: paymentMethodLabel);
    }

    /// <summary>
    /// Key phương thức thanh toán dạng uppercase chuẩn contract ("VIETQR", "CASH"),
    /// null khi payment chưa ghi nhận method (row legacy trước migration 024).
    /// </summary>
    public static string? ResolvePaymentMethodKey(string? paymentMethod)
        => string.IsNullOrWhiteSpace(paymentMethod) ? null : paymentMethod.Trim().ToUpperInvariant();

    /// <summary>
    /// Nhãn tiếng Việt cho phương thức thanh toán. Mặc định "Khác" cho giá trị chưa biết
    /// để không bao giờ hiển thị sai "VietQR" cho một method không phải VietQR.
    /// </summary>
    public static string? ResolvePaymentMethodLabel(string? paymentMethodKey) => paymentMethodKey switch
    {
        null => null,
        PaymentMethods.VietQr => "VietQR",
        PaymentMethods.Cash => "tiền mặt",
        "BANK_TRANSFER" => "chuyển khoản",
        "CARD" or "POS" => "thẻ",
        _ => "Khác",
    };

    public static string ResolveEffectiveStatus(Appointment appointment, Visit? visit)
    {
        var raw = appointment.Status?.Trim().ToUpperInvariant();
        if (raw is "CANCELLED" or "NO_SHOW")
            return raw;

        var visitStatus = visit?.Status?.Trim().ToUpperInvariant();
        if (visitStatus == "CANCELLED")
            return "CANCELLED";

        if (visitStatus == "NO_SHOW")
            return "NO_SHOW";

        if (visitStatus == "COMPLETED")
            return "COMPLETED";

        if (visit is null && raw == "COMPLETED")
            return "COMPLETED";

        if (visitStatus is "CHECKED_IN" or "WAITING" or "CALLED" or "IN_PROGRESS" or "IN_CONSULTATION" or "AWAITING_DIAGNOSTIC" or "AWAITING_RESULTS" or "RETURN_CONSULTATION")
            return "CHECKED_IN";

        if (raw is "CONFIRMED" or "BOOKED" or "PENDING" or "CHECKED_IN")
            return raw;

        return raw is null ? "BOOKED" : "PENDING";
    }

    public static bool IsUpcomingStatus(string status)
        => status is "CONFIRMED" or "BOOKED" or "PENDING" or "CHECKED_IN";

    public static bool IsCancelledStatus(string status)
        => status is "CANCELLED" or "NO_SHOW";

    public static bool IsModifiableStatus(string status)
        => status is "BOOKED" or "CONFIRMED" or "PENDING";

    public static bool IsWithinCancelWindow(DateTime startsAt, DateTime nowLocal, int cancelMinimumHours)
        => startsAt > nowLocal && startsAt >= nowLocal.AddHours(cancelMinimumHours);

    public static (string Trimmed, long? Id, string? Code) ParseIdentifier(string? idOrCode)
        => AppointmentBookingRules.ParseAppointmentIdentifier(idOrCode);

    public static string ResolveStatusBannerLabel(string status) => status switch
    {
        "BOOKED" => "ĐÃ ĐẶT LỊCH - CHỜ ĐẾN GIỜ KHÁM",
        "CONFIRMED" => "ĐÃ XÁC NHẬN - SẮP ĐẾN GIỜ KHÁM",
        "PENDING" => "ĐANG CHỜ XÁC NHẬN",
        "CHECKED_IN" => "ĐÃ CHECK-IN - ĐANG CHỜ KHÁM",
        "COMPLETED" => "ĐÃ HOÀN TẤT KHÁM",
        "CANCELLED" => "ĐÃ HỦY LỊCH",
        "NO_SHOW" => "VẮNG MẶT - KHÔNG ĐẾN KHÁM",
        _ => "ĐANG CHỜ XÁC NHẬN"
    };
}
