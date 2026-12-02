using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Notifications;
using MedFlow.Application.Services.Pricing;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Appointments;

/// <summary>
/// Hàm lõi dùng chung cho việc dời MỘT lịch hẹn sang khung giờ khác:
/// hủy booking cũ (rescheduled_from), tạo booking mới, nhả chỗ slot cũ,
/// hủy nhắc lịch/hàng đợi đặt trước, thông báo bệnh nhân và audit.
/// Được cả bulk reschedule của admin và đổi bác sĩ tại quầy của lễ tân sử dụng
/// để không copy-paste logic.
/// </summary>
internal static class AppointmentReassignCore
{
    internal const string RescheduleRequiredMarker = "[RESCHEDULE_REQUIRED]";

    /// <summary>
    /// Biến đổi source + tạo replacement trong cùng DbContext. Caller chịu trách nhiệm
    /// mở transaction, khóa slot/appointment và gọi SaveChangesAsync.
    /// </summary>
    public static async Task<Appointment> PrepareMoveToSlotAsync(
        IApplicationDbContext db,
        Appointment source,
        ExaminationSlot target,
        long? actorUserId,
        DateTime nowLocal,
        DateTime nowUtc,
        long? hospitalId,
        string reason,
        string reminderCancellationMessage,
        string queueCancellationReason,
        string statusRejectionMessage,
        bool clearSourceRescheduleMarker,
        string? ipAddress,
        CancellationToken ct)
    {
        await ReloadAsync(db, source, ct);

        var normalizedStatus = AppointmentBookingRules.NormalizeStatusKey(source.Status);
        if (!IsModifiableStatus(normalizedStatus))
        {
            throw new ConflictException(statusRejectionMessage);
        }

        var replacement = new Appointment
        {
            PatientId = source.PatientId,
            SlotId = target.Id,
            BookingChannel = "RESCHEDULE",
            Status = AppointmentBookingRules.BookedStatus,
            BookedByUserId = actorUserId,
            BookedAt = nowLocal,
            ReasonForVisit = source.ReasonForVisit,
            IdempotencyKey = null,
            ReceptionNote = null,
            RootAppointmentId = source.RootAppointmentId ?? source.Id,
            RescheduledFromAppointmentId = source.Id,
            QuotedPriceMode = source.QuotedPriceMode,
            QuotedPriceAmount = source.QuotedPriceAmount,
            QuotedPriceSource = source.QuotedPriceSource,
            QuotedPriceVersion = source.QuotedPriceVersion,
            QuotedPriceDoctorId = source.QuotedPriceDoctorId,
            QuotedPriceAt = source.QuotedPriceAt,
        };

        // Reception/admin reassignment is HOSPITAL-driven coordination:
        // - service-mode booking keeps its confirmed service price (owner rule 3);
        // - doctor-mode booking never increases; it only reduces when the new doctor is cheaper.
        if (target.ServiceId is long targetServiceId)
        {
            var newQuote = await ExaminationPriceResolver.TryResolveCurrentAsync(
                db,
                targetServiceId,
                target.DoctorId,
                nowLocal,
                ct);

            if (newQuote is not null)
            {
                var serviceMode = string.Equals(
                    source.QuotedPriceMode,
                    ExaminationPriceModes.Service,
                    StringComparison.OrdinalIgnoreCase);

                if (!serviceMode && source.QuotedPriceAmount is decimal confirmedAmount &&
                    newQuote.Amount < confirmedAmount)
                {
                    replacement.QuotedPriceAmount = newQuote.Amount;
                    replacement.QuotedPriceSource = newQuote.Source;
                    replacement.QuotedPriceVersion = newQuote.Version;
                    replacement.QuotedPriceDoctorId = newQuote.DoctorId;
                    replacement.QuotedPriceAt = newQuote.ResolvedAt;
                }
                else if (!source.QuotedPriceAmount.HasValue)
                {
                    replacement.QuotedPriceAmount = newQuote.Amount;
                    replacement.QuotedPriceSource = newQuote.Source;
                    replacement.QuotedPriceVersion = newQuote.Version;
                    replacement.QuotedPriceDoctorId = newQuote.DoctorId;
                    replacement.QuotedPriceAt = newQuote.ResolvedAt;
                    replacement.QuotedPriceMode = target.DoctorId.HasValue
                        ? ExaminationPriceModes.Doctor
                        : ExaminationPriceModes.Service;
                }
            }
        }

        source.Status = AppointmentBookingRules.CancelledStatus;
        source.CancellationReason = reason;
        source.CancelledAt = nowLocal;
        source.CancelledByUserId = actorUserId;

        if (clearSourceRescheduleMarker)
        {
            source.ReceptionNote = ClearRescheduleRequiredMarker(source.ReceptionNote);
        }

        await AppointmentNotificationComposer.InvalidatePendingRemindersAsync(
            db,
            source.Id,
            reminderCancellationMessage,
            ct);

        await AppointmentNotificationComposer.CancelReservedQueueEntriesForAppointmentAsync(
            db,
            source.Id,
            actorUserId,
            hospitalId,
            queueCancellationReason,
            ipAddress,
            nowUtc,
            ct);

        db.Appointments.Add(replacement);
        return replacement;
    }

    /// <summary>
    /// Gán mã lịch hẹn mới, gửi thông báo đổi lịch (nếu bật) và ghi audit.
    /// Gọi sau khi đã SaveChangesAsync để có Id của replacement.
    /// </summary>
    public static async Task FinalizeMoveToSlotAsync(
        IApplicationDbContext db,
        Appointment source,
        Appointment replacement,
        ExaminationSlot target,
        long? actorUserId,
        long? hospitalId,
        DateTime nowLocal,
        DateTime nowUtc,
        string reason,
        string auditAction,
        bool notifyPatients,
        string? ipAddress,
        CancellationToken ct)
    {
        replacement.AppointmentCode = $"APT-{nowLocal:yyyyMM}-{replacement.Id:D4}";

        if (notifyPatients && replacement.PatientId.HasValue)
        {
            var authorizedEmail = await AppointmentNotificationComposer.ResolveAuthorizedRecipientEmailAsync(
                db,
                replacement.PatientId.Value,
                actorUserId,
                nowLocal,
                ct);
            var roomLabel = !string.IsNullOrWhiteSpace(target.Room?.Name)
                ? target.Room.Name
                : target.Room?.RoomCode;

            db.Notifications.Add(AppointmentNotificationComposer.CreateRescheduledNotification(
                patientId: replacement.PatientId.Value,
                newAppointmentId: replacement.Id,
                oldAppointmentCode: DescribeAppointment(source),
                newAppointmentCode: replacement.AppointmentCode,
                serviceName: target.Service?.Name ?? source.Slot?.Service?.Name ?? "Khám ngoại trú",
                newStartsAt: target.StartsAt!.Value,
                newEndsAt: target.EndsAt!.Value,
                roomLabel: roomLabel,
                authorizedEmail: authorizedEmail,
                nowLocal: nowLocal));
        }

        TryAddAuditLog(
            db,
            actorUserId,
            hospitalId,
            auditAction,
            "APPOINTMENT",
            source.Id.ToString(CultureInfo.InvariantCulture),
            reason,
            new
            {
                fromAppointmentId = source.Id,
                fromAppointmentCode = DescribeAppointment(source),
                toAppointmentId = replacement.Id,
                toAppointmentCode = replacement.AppointmentCode,
                toSlotId = target.Id,
                reason,
            },
            ipAddress,
            nowUtc);
    }

    public static string? ClearRescheduleRequiredMarker(string? note)
    {
        if (string.IsNullOrWhiteSpace(note))
        {
            return note;
        }

        var markerIndex = note.IndexOf(RescheduleRequiredMarker, StringComparison.OrdinalIgnoreCase);
        if (markerIndex < 0)
        {
            return note;
        }

        var cleaned = note[..markerIndex].TrimEnd(' ', '|', ',', ';').Trim();
        return string.IsNullOrWhiteSpace(cleaned) ? null : cleaned;
    }

    private static async Task ReloadAsync(
        IApplicationDbContext db,
        Appointment appointment,
        CancellationToken ct)
    {
        if (db is DbContext efDbContext)
        {
            await efDbContext.Entry(appointment).ReloadAsync(ct);
        }
    }

    private static bool IsModifiableStatus(string? status)
        => string.IsNullOrWhiteSpace(status) ||
           status.Trim().ToUpperInvariant() is "BOOKED" or "CONFIRMED" or "PENDING";

    private static string DescribeAppointment(Appointment appointment)
        => string.IsNullOrWhiteSpace(appointment.AppointmentCode)
            ? $"APT-{appointment.Id:D4}"
            : appointment.AppointmentCode;

    private static void TryAddAuditLog(
        IApplicationDbContext db,
        long? actorUserId,
        long? hospitalId,
        string action,
        string entityType,
        string entityId,
        string? reason,
        object changeDataObject,
        string? ipAddress,
        DateTime occurredAt)
    {
        IPAddress? parsedIp = null;
        if (!string.IsNullOrWhiteSpace(ipAddress) && IPAddress.TryParse(ipAddress, out var ip))
        {
            parsedIp = ip;
        }

        try
        {
            db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId > 0 ? hospitalId : null,
                Action = action,
                EntityType = entityType,
                EntityId = entityId,
                Reason = reason,
                ChangeData = JsonSerializer.Serialize(changeDataObject),
                IpAddress = parsedIp,
                OccurredAt = occurredAt,
            });
        }
        catch (NotSupportedException)
        {
            // Minimal test DbContext may not configure AuditLogs.
        }
    }
}
