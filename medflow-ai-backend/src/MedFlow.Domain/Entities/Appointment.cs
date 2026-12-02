namespace MedFlow.Domain.Entities;

public class Appointment
{
    public long Id { get; set; }
    public string? AppointmentCode { get; set; }
    public long? PatientId { get; set; }
    public long? SlotId { get; set; }
    public string? BookingChannel { get; set; }
    public string? IdempotencyKey { get; set; }
    public string? ReceptionNote { get; set; }
    public string? ReasonForVisit { get; set; }
    public string? Status { get; set; }
    public long? BookedByUserId { get; set; }
    public DateTime? BookedAt { get; set; }
    public string? CancellationReason { get; set; }
    public DateTime? CancelledAt { get; set; }
    public long? CancelledByUserId { get; set; }
    public long? RootAppointmentId { get; set; }
    public long? RescheduledFromAppointmentId { get; set; }

    /// <summary>Examination price confirmed at booking time (snapshot; never re-resolved afterwards).</summary>
    public decimal? QuotedPriceAmount { get; set; }

    /// <summary>SERVICE_DEFAULT or DOCTOR_SERVICE at confirmation time.</summary>
    public string? QuotedPriceSource { get; set; }

    /// <summary>SERVICE (booking by service) or DOCTOR (booking by doctor).</summary>
    public string? QuotedPriceMode { get; set; }

    /// <summary>Price schedule version (service price id and/or doctor price id) at confirmation time.</summary>
    public string? QuotedPriceVersion { get; set; }

    /// <summary>Doctor whose price was used; NULL when the service default applies.</summary>
    public long? QuotedPriceDoctorId { get; set; }

    public DateTime? QuotedPriceAt { get; set; }

    public ExaminationSlot? Slot { get; set; }
    public Patient? Patient { get; set; }
}
