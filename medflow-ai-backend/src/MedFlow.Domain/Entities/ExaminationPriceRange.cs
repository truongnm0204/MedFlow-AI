namespace MedFlow.Domain.Entities;

/// <summary>
/// Min/max price frame configured by Hospital Admin for one examination service.
/// Half-open effective window <c>[EffectiveFrom, EffectiveTo)</c>; NULL EffectiveTo = still active.
/// </summary>
public class ExaminationPriceRange
{
    public long Id { get; set; }
    public long ServiceId { get; set; }
    public decimal MinPrice { get; set; }
    public decimal MaxPrice { get; set; }
    public DateTime EffectiveFrom { get; set; }
    public DateTime? EffectiveTo { get; set; }
    public long? CreatedByUserId { get; set; }
    public string? Reason { get; set; }
    public DateTime CreatedAt { get; set; }

    public Service? Service { get; set; }
}
