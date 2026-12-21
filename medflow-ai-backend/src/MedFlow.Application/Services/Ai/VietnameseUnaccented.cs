using System.Globalization;
using System.Text;

namespace MedFlow.Application.Services.Ai;

/// <summary>
/// Bỏ dấu tiếng Việt để so khớp keyword/tên bác sĩ không dấu (rule B1: nhận diện ý định
/// bằng từ khoá không dấu, KHÔNG dùng LLM). Cùng pattern FormD + bỏ NonSpacingMark như
/// <c>DoctorMedicineCatalogService</c>; riêng đ/Đ không phân ly được bằng FormD nên map tay.
/// </summary>
internal static class VietnameseUnaccented
{
    public static string Strip(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
            return string.Empty;

        var normalized = text.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(normalized.Length);

        foreach (var ch in normalized)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark)
                continue;

            sb.Append(ch switch
            {
                'đ' => 'd',
                'Đ' => 'D',
                _ => ch,
            });
        }

        return sb.ToString().Normalize(NormalizationForm.FormC);
    }

    /// <summary>Bỏ dấu + lowercase invariant — chuẩn hoá một lần cho mọi so khớp intent.</summary>
    public static string StripLower(string? text)
        => Strip(text).ToLowerInvariant();
}
