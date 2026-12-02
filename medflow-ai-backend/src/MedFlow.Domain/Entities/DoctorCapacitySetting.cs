namespace MedFlow.Domain.Entities;

/// <summary>
/// Effective-dated daily/shift patient cap for one doctor at one hospital.
/// Nullable limits mean "unlimited" for that dimension. A change closes the
/// current row (EffectiveTo) and appends a new version — history is immutable.
/// </summary>
public class DoctorCapacitySetting
{
    public long Id { get; set; }
    public long HospitalId { get; set; }
    public long DoctorId { get; set; }
    public int? DailyLimit { get; set; }
    public int? ShiftLimit { get; set; }
    public int Version { get; set; }
    public DateTime EffectiveFrom { get; set; }
    public DateTime? EffectiveTo { get; set; }

    public Doctor? Doctor { get; set; }
}
