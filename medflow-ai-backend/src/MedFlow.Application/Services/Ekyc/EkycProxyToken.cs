using System.Security.Cryptography;
using System.Text;

namespace MedFlow.Application.Services.Ekyc;

/// <summary>
/// Capability-token primitives for the transparent VNPT proxy (ADR 0067).
///
/// Why a path token: the VNPT SDK owns the <c>Authorization</c> header (it injects a placeholder
/// Bearer on every call), so the proxy endpoint can never receive the MedFlow JWT through a
/// header. A 256-bit capability token embedded in the path authenticates the eKYC session
/// without depending on any client-controlled header.
///
/// Storage contract: only the SHA-256 hex digest (lowercase) is persisted
/// (<c>ekyc_verification_sessions.proxy_token_hash</c>). The plaintext token is returned exactly
/// once in the session-create response and is never logged or persisted.
/// </summary>
internal static class EkycProxyToken
{
    /// <summary>256-bit random token (32 bytes).</summary>
    public const int TokenBytes = 32;

    /// <summary>Generated tokens are 43 base64url chars; anything far beyond that is garbage
    /// and rejected before hashing so an oversized path segment cannot force large allocations.</summary>
    public const int MaxTokenLength = 128;

    /// <summary>Generates a fresh capability token: 32 CSPRNG bytes, base64url without padding.</summary>
    public static string Generate()
    {
        Span<byte> bytes = stackalloc byte[TokenBytes];
        RandomNumberGenerator.Fill(bytes);
        return Base64UrlEncode(bytes);
    }

    /// <summary>SHA-256 hex digest (lowercase) of the token as presented in the URL.</summary>
    public static string ComputeHash(string token)
    {
        ArgumentNullException.ThrowIfNull(token);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
    }

    /// <summary>
    /// Constant-time comparison of a presented token against a stored SHA-256 hex digest.
    /// Any malformed/absent input fails closed without leaking which check failed.
    /// </summary>
    public static bool Matches(string? presentedToken, string? storedHash)
    {
        if (string.IsNullOrEmpty(presentedToken)
            || presentedToken.Length > MaxTokenLength
            || string.IsNullOrEmpty(storedHash))
        {
            return false;
        }

        var computed = Encoding.ASCII.GetBytes(ComputeHash(presentedToken));
        var stored = Encoding.ASCII.GetBytes(storedHash);
        return CryptographicOperations.FixedTimeEquals(computed, stored);
    }

    private static string Base64UrlEncode(ReadOnlySpan<byte> bytes)
        => Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
}
