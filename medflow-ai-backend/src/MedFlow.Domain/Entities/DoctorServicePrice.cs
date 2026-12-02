namespace MedFlow.Domain.Entities;

/// <summary>
/// Doctor-specific examination price for one (doctor, examination service) pair.
/// Half-open effective window <c>[EffectiveFrom, EffectiveTo)</c>; NULL EffectiveTo = still active.
/// </summary>
public class DoctorServicePrice
{
    public long Id { get; set; }
    public long DoctorId { get; set; }
    public long ServiceId { get; set; }
    public decimal PriceAmount { get; set; }
    public DateTime EffectiveFrom { get; set; }
    public DateTime? EffectiveTo { get; set; }
    public long? SetByUserId { get; set; }
    public string? Reason { get; set; }
    public DateTime CreatedAt { get; set; }

    public Doctor? Doctor { get; set; }
    public Service? Service { get; set; }
}
