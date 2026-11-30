using System.Security.Cryptography;
using MedFlow.Domain.Constants;

namespace MedFlow.Application.Services.Scan;

/// <summary>
/// Sinh/parse mã quét <c>&lt;PREFIX&gt;-&lt;10 ký tự&gt;</c> (ADR-0068).
/// Phần ngẫu nhiên chỉ dùng bảng 25 ký tự <see cref="ScanCodePrefixes.Alphabet"/>: không có nguyên âm,
/// <c>D</c>, <c>W</c> nên bộ gõ Telex/VNI không ghép dấu; bỏ <c>0 O 1 I L</c> để gõ tay không nhầm.
/// CSPRNG 25^10 ≈ 9,5 × 10^13 (~46 bit); không chứa PII/id/ngày.
/// </summary>
public static class ScanCodeFormat
{
    public static string Generate(string prefix)
    {
        if (!ScanCodePrefixes.All.Contains(prefix))
        {
            throw new ArgumentOutOfRangeException(nameof(prefix), prefix, "Tiền tố mã quét không hợp lệ.");
        }

        return $"{prefix}-{RandomNumberGenerator.GetString(ScanCodePrefixes.Alphabet, ScanCodePrefixes.RandomLength)}";
    }

    /// <summary>
    /// Parse chuỗi mã do staff nhập/quét. Trim + uppercase; chỉ chấp nhận đúng dạng
    /// <c>PREFIX-10 ký tự</c> thuộc bảng ký tự (không nhận URL — FE tách mã trước khi gọi API).
    /// </summary>
    public static bool TryParse(string? raw, out string prefix, out string code)
    {
        prefix = string.Empty;
        code = string.Empty;
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        var normalized = raw.Trim().ToUpperInvariant();
        var separator = normalized.IndexOf('-');
        if (separator != 2 || normalized.Length != 2 + 1 + ScanCodePrefixes.RandomLength)
        {
            return false;
        }

        var candidatePrefix = normalized[..2];
        if (!ScanCodePrefixes.All.Contains(candidatePrefix))
        {
            return false;
        }

        var randomPart = normalized[3..];
        foreach (var ch in randomPart)
        {
            if (!ScanCodePrefixes.Alphabet.Contains(ch, StringComparison.Ordinal))
            {
                return false;
            }
        }

        prefix = candidatePrefix;
        code = normalized;
        return true;
    }

    /// <summary>Chỉ giữ prefix + 4 ký tự cuối cho audit của mã không tồn tại (không lưu chuỗi thô người dùng nhập).</summary>
    public static string Mask(string code)
    {
        if (string.IsNullOrWhiteSpace(code) || code.Length <= 4)
        {
            return "****";
        }

        var trimmed = code.Trim().ToUpperInvariant();
        var separator = trimmed.IndexOf('-');
        var prefix = separator == 2 ? trimmed[..2] : string.Empty;
        var last4 = trimmed[^4..];
        var stars = new string('*', ScanCodePrefixes.RandomLength - 4);
        return prefix.Length > 0 ? $"{prefix}-{stars}{last4}" : $"{stars}{last4}";
    }
}
