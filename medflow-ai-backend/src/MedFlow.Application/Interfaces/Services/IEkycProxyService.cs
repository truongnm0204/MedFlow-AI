using MedFlow.Domain.Entities;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>Result of one transparently proxied VNPT call — response returned verbatim to the caller.</summary>
public sealed record EkycProxyForwardResult(
    int HttpStatus,
    string ContentType,
    byte[] Body,
    IReadOnlyDictionary<string, string[]> Headers);

public interface IEkycProxyService
{
    /// <summary>
    /// Validates the session capability token/state then forwards the request verbatim to VNPT
    /// (strip Origin, inject credentials, never persist payloads). Logs per-call metadata
    /// and maintains step-binding validation state (fail-closed).
    /// </summary>
    Task<EkycProxyForwardResult> ForwardAsync(
        long sessionId,
        string proxyToken,
        string endpointPath,
        string httpMethod,
        string? contentType,
        byte[] requestBody,
        CancellationToken ct = default);

    /// <summary>
    /// Validates the path-scoped capability token against the session's stored SHA-256 digest and
    /// that the session is in a forwardable state (active status, within TTL). Ownership comes from
    /// the session itself — the endpoint is anonymous (no JWT). Every failure is a single
    /// <see cref="MedFlow.Domain.Exceptions.NotFoundException"/> so callers cannot use the response
    /// to probe session existence or the failure reason (ADR 0067).
    /// </summary>
    Task<EkycVerificationSession> ValidateSessionForForwardAsync(
        long sessionId,
        string proxyToken,
        CancellationToken ct = default);
}
