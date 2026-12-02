namespace MedFlow.Domain.Entities;

public class QueueEntry
{
    public long Id { get; set; }
    public long? VisitId { get; set; }
    public long? AppointmentId { get; set; }
    public long? ServicePointId { get; set; }
    public long? CurrentServicePointId { get; set; }
    public DateOnly? QueueDate { get; set; }
    public int? QueueNumber { get; set; }
    public string? QueueType { get; set; }
    public string? Status { get; set; }
    public DateTime? ScheduledAt { get; set; }
    public string? PresenceStatus { get; set; }
    public DateTime? ArrivedAt { get; set; }
    public string? ArrivalClass { get; set; }
    public string? ManualPriority { get; set; }
    public int? StateVersion { get; set; }
    public DateTime? ReadyAt { get; set; }
    public DateTime? CalledAt { get; set; }
    public DateTime? StartedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? BlockedReason { get; set; }
    public DateTime? BackfilledAt { get; set; }
    public string? BackfillReason { get; set; }
    public string? IdempotencyKey { get; set; }
    public string? CoordinationPurpose { get; set; }
    public long? DiagnosticOrderId { get; set; }
    public long? PrescriptionId { get; set; }

    /// <summary>MANUAL | AUTO_RETURN | AUTO_CLS | AUTO_PHARMACY (migration 061).</summary>
    public string Source { get; set; } = "MANUAL";

    /// <summary>
    /// Stamped when reception/nurse explicitly confirms the patient is at the examination room.
    /// AUTO_RETURN entries are not callable before this timestamp (migration 061).
    /// </summary>
    public DateTime? PresenceConfirmedAt { get; set; }
}
