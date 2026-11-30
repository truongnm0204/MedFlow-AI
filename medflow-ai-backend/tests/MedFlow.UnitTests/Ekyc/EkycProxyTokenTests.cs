using MedFlow.Application.Services.Ekyc;

namespace MedFlow.UnitTests.Ekyc;

/// <summary>
/// Capability-token primitives (ADR 0067): 256-bit CSPRNG generation, base64url encoding,
/// SHA-256 hex hashing and constant-time comparison.
/// </summary>
public sealed class EkycProxyTokenTests
{
    [Fact]
    public void Generate_Returns256BitBase64UrlTokenWithoutPadding()
    {
        var token = EkycProxyToken.Generate();

        // 32 bytes → 43 base64url chars (no '=' padding).
        Assert.Equal(43, token.Length);
        Assert.DoesNotContain('=', token);
        Assert.DoesNotContain('+', token);
        Assert.DoesNotContain('/', token);
        Assert.All(token, c => Assert.True(
            char.IsAsciiLetterOrDigit(c) || c is '-' or '_',
            $"unexpected base64url character '{c}'"));
    }

    [Fact]
    public void Generate_IsUnpredictableAcrossCalls()
    {
        var tokens = Enumerable.Range(0, 64).Select(_ => EkycProxyToken.Generate()).ToHashSet();

        Assert.Equal(64, tokens.Count);
    }

    [Fact]
    public void ComputeHash_ReturnsLowercaseSha256Hex()
    {
        var hash = EkycProxyToken.ComputeHash("abc");

        Assert.Equal(64, hash.Length);
        Assert.Equal(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            hash);
        Assert.All(hash, c => Assert.True(char.IsAsciiDigit(c) || (c >= 'a' && c <= 'f')));
    }

    [Fact]
    public void ComputeHash_IsDeterministic()
    {
        var token = EkycProxyToken.Generate();

        Assert.Equal(EkycProxyToken.ComputeHash(token), EkycProxyToken.ComputeHash(token));
    }

    [Fact]
    public void Matches_TrueForMatchingTokenAndStoredHash()
    {
        var token = EkycProxyToken.Generate();
        var stored = EkycProxyToken.ComputeHash(token);

        Assert.True(EkycProxyToken.Matches(token, stored));
    }

    [Fact]
    public void Matches_FalseForWrongToken()
    {
        var token = EkycProxyToken.Generate();
        var stored = EkycProxyToken.ComputeHash(token);

        Assert.False(EkycProxyToken.Matches(EkycProxyToken.Generate(), stored));
        Assert.False(EkycProxyToken.Matches(token + "x", stored));
        Assert.False(EkycProxyToken.Matches(token[..^1], stored));
    }

    [Fact]
    public void Matches_FailsClosedForMissingOrMalformedInput()
    {
        var token = EkycProxyToken.Generate();
        var stored = EkycProxyToken.ComputeHash(token);

        Assert.False(EkycProxyToken.Matches(null, stored));
        Assert.False(EkycProxyToken.Matches(string.Empty, stored));
        Assert.False(EkycProxyToken.Matches(token, null));
        Assert.False(EkycProxyToken.Matches(token, string.Empty));
        Assert.False(EkycProxyToken.Matches(token, "not-a-hash"));
        Assert.False(EkycProxyToken.Matches(new string('a', EkycProxyToken.MaxTokenLength + 1), stored));
    }
}
