using System.Globalization;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

internal static class PharmacyDisplayHelper
{
    public const string MissingPriceLabel = "Chưa có dữ liệu";

    public static string? FormatDoctorName(
        Doctor? doctor,
        Staff? overrideStaff = null,
        string? fallback = "Bác sĩ điều trị")
    {
        if (doctor is null && overrideStaff is null)
        {
            return fallback;
        }

        var fullName = (overrideStaff ?? doctor?.Staff)?.FullName?.Trim();
        if (string.IsNullOrWhiteSpace(fullName))
        {
            return !string.IsNullOrWhiteSpace(doctor?.DoctorCode) ? doctor.DoctorCode : fallback;
        }

        var title = doctor?.ProfessionalTitle?.Trim();
        if (!string.IsNullOrWhiteSpace(title))
        {
            if (fullName.StartsWith(title, StringComparison.OrdinalIgnoreCase))
            {
                return fullName;
            }

            var cleanedName = title.Contains("BS", StringComparison.OrdinalIgnoreCase)
                ? StripLeadingPrefix(fullName, "BS")
                : fullName;

            return $"{title} {cleanedName}";
        }

        return StartsWithTitlePrefix(fullName, ["BS", "ThS", "TS", "PGS", "GS"])
            ? fullName
            : $"BS. {fullName}";
    }

    public static string FormatPharmacistName(
        Staff? staff,
        bool includeCounterSuffix = false,
        string fallback = "Chưa cập nhật")
    {
        var fullName = staff?.FullName?.Trim();
        if (string.IsNullOrWhiteSpace(fullName))
        {
            return fallback;
        }

        var stripped = StripLeadingPrefix(fullName, "DS");
        var formatted = $"DS. {stripped}";
        return includeCounterSuffix ? $"{formatted} (Quầy Dược)" : formatted;
    }

    public static string FormatVndPrice(decimal price)
    {
        var truncated = decimal.Truncate(price);
        return $"{truncated.ToString("N0", CultureInfo.InvariantCulture).Replace(',', '.')} đ";
    }

    public static string FormatDosageInstruction(IEnumerable<string?> segments, string fallback = "")
    {
        var kept = new List<string>();
        foreach (var raw in segments)
        {
            var candidate = raw?.Trim();
            if (string.IsNullOrWhiteSpace(candidate))
            {
                continue;
            }

            if (kept.Any(existing => existing.Contains(candidate, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }

            kept.RemoveAll(existing => candidate.Contains(existing, StringComparison.OrdinalIgnoreCase));
            kept.Add(candidate);
        }

        return kept.Count > 0 ? string.Join(" • ", kept) : fallback;
    }

    public static async Task<IReadOnlyList<VisitCharge>> LoadActiveMedicineChargesAsync(
        IApplicationDbContext db,
        long prescriptionId,
        CancellationToken ct)
    {
        try
        {
            return await db.VisitCharges.AsNoTracking()
                .Where(c =>
                    c.PrescriptionId == prescriptionId &&
                    c.ChargeType != null &&
                    c.ChargeType.ToUpper() == "MEDICINE" &&
                    (c.Status == null || c.Status.ToUpper() == "ACTIVE"))
                .OrderBy(c => c.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    public static (
        decimal? UnitPrice,
        decimal? LineTotal,
        string UnitPriceFormatted,
        string LineTotalFormatted) ResolveLinePrice(
            IReadOnlyList<VisitCharge> charges,
            long? prescriptionItemId,
            long? medicineId,
            decimal quantity)
    {
        if (charges.Count == 0)
        {
            return (null, null, MissingPriceLabel, MissingPriceLabel);
        }

        VisitCharge? charge = null;
        if (prescriptionItemId.HasValue)
        {
            charge = charges.FirstOrDefault(c => c.PrescriptionItemId == prescriptionItemId.Value);
        }

        if (charge is null && medicineId.HasValue)
        {
            charge = charges.FirstOrDefault(c => c.MedicineId == medicineId.Value);
        }

        if (charge is null)
        {
            return (null, null, MissingPriceLabel, MissingPriceLabel);
        }

        decimal? unitPrice = charge.MedicineUnitPrice;
        if (!unitPrice.HasValue && charge.Quantity is > 0m && charge.UnitPrice.HasValue)
        {
            unitPrice = decimal.Round(charge.UnitPrice.Value / charge.Quantity.Value, 0, MidpointRounding.AwayFromZero);
        }

        if (!unitPrice.HasValue)
        {
            return (null, null, MissingPriceLabel, MissingPriceLabel);
        }

        decimal lineTotal;
        if (charge.UnitPrice.HasValue && charge.Quantity.HasValue && quantity == charge.Quantity.Value)
        {
            lineTotal = charge.UnitPrice.Value;
        }
        else
        {
            lineTotal = decimal.Round(quantity * unitPrice.Value, 0, MidpointRounding.AwayFromZero);
        }

        return (unitPrice, lineTotal, FormatVndPrice(unitPrice.Value), FormatVndPrice(lineTotal));
    }

    public static (decimal? TotalAmount, string TotalAmountFormatted) ResolveTotalAmount(
        IReadOnlyList<VisitCharge> charges,
        IReadOnlyCollection<decimal?> resolvedLineTotals)
    {
        var pricedLines = resolvedLineTotals.Where(x => x.HasValue).Select(x => x!.Value).ToList();
        if (pricedLines.Count > 0)
        {
            var sum = pricedLines.Sum();
            return (sum, FormatVndPrice(sum));
        }

        var chargeTotals = charges.Where(c => c.UnitPrice.HasValue).Select(c => c.UnitPrice!.Value).ToList();
        if (chargeTotals.Count > 0)
        {
            var sum = chargeTotals.Sum();
            return (sum, FormatVndPrice(sum));
        }

        return (null, MissingPriceLabel);
    }

    private static string StripLeadingPrefix(string text, string token)
    {
        if (!StartsWithTitlePrefix(text, [token]))
        {
            return text;
        }

        var remainder = text[token.Length..].TrimStart('.', ' ', '\t');
        return string.IsNullOrWhiteSpace(remainder) ? text : remainder;
    }

    private static bool StartsWithTitlePrefix(string text, string[] prefixes)
    {
        foreach (var prefix in prefixes)
        {
            if (!text.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (text.Length == prefix.Length)
            {
                return true;
            }

            var next = text[prefix.Length];
            if (next is '.' or ' ' or '\t')
            {
                return true;
            }
        }

        return false;
    }
}
