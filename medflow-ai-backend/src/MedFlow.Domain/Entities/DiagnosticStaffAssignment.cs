namespace MedFlow.Domain.Entities;

/// <summary>
/// Assigns a CLS staff member to a diagnostic service point/room for a date range.
/// Effective dates are inclusive; a null <see cref="EffectiveTo"/> means open-ended.
/// </summary>
public class DiagnosticStaffAssignment
{
    public long Id { get; set; }
    public long StaffId { get; set; }
    public long ServicePointId { get; set; }
    public long HospitalId { get; set; }
    public DateOnly EffectiveFrom { get; set; }
    public DateOnly? EffectiveTo { get; set; }
    public bool IsActive { get; set; } = true;
    public string? Reason { get; set; }
    public DateTime CreatedAt { get; set; }
    public long? CreatedByUserId { get; set; }
}
