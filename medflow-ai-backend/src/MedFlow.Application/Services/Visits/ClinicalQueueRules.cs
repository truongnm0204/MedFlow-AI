using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;

namespace MedFlow.Application.Services.Visits;

internal static class ClinicalQueueRules
{
    public const string PriorityNormal = "NORMAL";
    public const string PriorityElderly = "ELDERLY";
    public const string PriorityPregnant = "PREGNANT";
    public const string PriorityChildUnder6 = "CHILD_UNDER_6";
    public const string PriorityDisabledSevere = "DISABLED_SEVERE";
    public const string PriorityDisabledVerySevere = "DISABLED_VERY_SEVERE";
    public const string PriorityMeritorious = "MERITORIOUS";
    public const string QueueTypeExamination = "EXAMINATION";
    public const string QueueTypeReturnConsultation = "RETURN_CONSULTATION";
    public const int ElderlyMinimumAge = 75;
    public const int ChildUnderSixAgeLimit = 6;
    public const string InvalidPriorityMessage = "Mức độ ưu tiên không hợp lệ. Chỉ chấp nhận: NORMAL, ELDERLY, PREGNANT, CHILD_UNDER_6, DISABLED_SEVERE, DISABLED_VERY_SEVERE, MERITORIOUS.";

    public static readonly IReadOnlySet<string> ValidPriorities = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        PriorityNormal,
        PriorityElderly,
        PriorityPregnant,
        PriorityChildUnder6,
        PriorityDisabledSevere,
        PriorityDisabledVerySevere,
        PriorityMeritorious,
    };

    public static readonly IReadOnlySet<string> ValidQueueTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        QueueTypeExamination,
        QueueTypeReturnConsultation,
    };

    public static string? NormalizePriorityOrThrow(string? rawPriority)
    {
        if (string.IsNullOrWhiteSpace(rawPriority))
            return null;

        var normalized = AppointmentBookingRules.NormalizeStatusKey(rawPriority);
        if (!ValidPriorities.Contains(normalized))
            throw new ValidationException(InvalidPriorityMessage);

        return normalized;
    }

    public static string NormalizeStoredPriority(string? storedPriority)
    {
        var normalized = AppointmentBookingRules.NormalizeStatusKey(storedPriority);
        return ValidPriorities.Contains(normalized) ? normalized : PriorityNormal;
    }

    public static bool IsElevated(string priority)
    {
        var normalized = AppointmentBookingRules.NormalizeStatusKey(priority);
        return normalized is PriorityElderly
            or PriorityPregnant
            or PriorityChildUnder6
            or PriorityDisabledSevere
            or PriorityDisabledVerySevere
            or PriorityMeritorious;
    }

    public static int? CalculateAge(DateOnly? dateOfBirth, DateOnly referenceDate)
    {
        if (dateOfBirth is null)
            return null;

        var dob = dateOfBirth.Value;
        var age = referenceDate.Year - dob.Year;
        if (referenceDate < dob.AddYears(age))
            age--;

        return Math.Max(0, age);
    }

    public static string ResolveEffectivePriority(string? storedPriority, DateOnly? dateOfBirth, DateOnly referenceDate)
    {
        var normalized = NormalizeStoredPriority(storedPriority);
        if (IsElevated(normalized))
            return normalized;

        var age = CalculateAge(dateOfBirth, referenceDate);
        if (age.HasValue)
        {
            if (age.Value < ChildUnderSixAgeLimit)
                return PriorityChildUnder6;

            if (age.Value >= ElderlyMinimumAge)
                return PriorityElderly;
        }

        return PriorityNormal;
    }

    public static bool IsClinicalExaminationQueueType(string? queueType)
    {
        var normalized = AppointmentBookingRules.NormalizeStatusKey(queueType);
        return string.IsNullOrEmpty(normalized) || ValidQueueTypes.Contains(normalized);
    }

    /// <summary>
    /// A queue entry that was minted before the patient reached the room is not callable until
    /// reception/nurse confirms presence (migration 061). Legacy/manual entries that already carry
    /// PRESENT keep their old behaviour.
    /// </summary>
    public static bool IsAwaitingPresenceConfirmation(QueueEntry entry)
    {
        if (entry.PresenceConfirmedAt.HasValue)
        {
            return false;
        }

        var presence = AppointmentBookingRules.NormalizeStatusKey(entry.PresenceStatus);
        var source = QueueEntrySources.Normalize(entry.Source);
        return string.Equals(source, QueueEntrySources.AutoReturn, StringComparison.OrdinalIgnoreCase) ||
               presence is "NOT_ARRIVED" or "LEFT";
    }

    public static string ResolveQueueType(string? storedQueueType, string? visitStatus)
    {
        var normalizedQueueType = AppointmentBookingRules.NormalizeStatusKey(storedQueueType);
        var normalizedVisitStatus = AppointmentBookingRules.NormalizeStatusKey(visitStatus);

        if (normalizedQueueType == QueueTypeReturnConsultation || normalizedVisitStatus == QueueTypeReturnConsultation)
            return QueueTypeReturnConsultation;

        return QueueTypeExamination;
    }

    public static int GetWaitingTier(string effectivePriority, bool isScheduled, string? arrivalClass)
    {
        if (IsElevated(effectivePriority))
            return 0;

        if (isScheduled && AppointmentBookingRules.NormalizeStatusKey(arrivalClass) == "ON_TIME_OR_GRACE")
            return 1;

        return 2;
    }

    public static void EnsurePatientEligible(string targetPriority, Patient? patient, DateOnly referenceDate)
    {
        if (patient is null)
            return;

        var normalizedTarget = AppointmentBookingRules.NormalizeStatusKey(targetPriority);
        if (normalizedTarget == PriorityElderly)
        {
            var age = CalculateAge(patient.DateOfBirth, referenceDate);
            if (age.HasValue && age.Value < ElderlyMinimumAge)
            {
                throw new ValidationException("Người bệnh chưa đủ 75 tuổi theo ngày sinh, không đủ điều kiện ưu tiên người cao tuổi.");
            }
        }
        else if (normalizedTarget == PriorityPregnant)
        {
            var gender = AppointmentBookingRules.NormalizeStatusKey(patient.Gender);
            if (gender == "MALE")
            {
                throw new ValidationException("Người bệnh có giới tính Nam, không đủ điều kiện ưu tiên phụ nữ mang thai.");
            }
        }
        else if (normalizedTarget == PriorityChildUnder6)
        {
            var age = CalculateAge(patient.DateOfBirth, referenceDate);
            if (age.HasValue && age.Value >= ChildUnderSixAgeLimit)
            {
                throw new ValidationException("Người bệnh từ đủ 6 tuổi theo ngày sinh, không đủ điều kiện ưu tiên trẻ em dưới 6 tuổi.");
            }
        }
    }
}
