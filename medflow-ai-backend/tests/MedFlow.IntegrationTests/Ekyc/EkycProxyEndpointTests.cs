using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using MedFlow.Application.Services.Ekyc;
using MedFlow.Domain.Constants;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Ekyc;

/// <summary>
/// End-to-end proxy verification through the real HTTP pipeline with a STUBBED VNPT upstream
/// (in-process HttpMessageHandler — no real network). Proves the full chain:
/// session create (consent) → proxy forward (credential injection, no Origin) → metadata logged,
/// response verbatim, no image persistence.
///
/// Requires the docker medflow_test database with migrations 029+030 applied.
/// </summary>
public sealed class EkycProxyEndpointTests : IClassFixture<EkycTestWebAppFactory>, IDisposable
{
    private readonly EkycTestWebAppFactory _factory;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;

    public EkycProxyEndpointTests(EkycTestWebAppFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
        _scope = factory.Services.CreateScope();
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    private async Task<string> CreatePatientTokenAsync()
    {
        var email = $"ekyc-test-{Guid.NewGuid():N}@example.com";
        var register = await _client.PostAsJsonAsync("/api/v1/auth/register", new
        {
            email,
            password = "MedFlow@2026",
            confirmPassword = "MedFlow@2026",
            fullName = "Nguyễn Văn Ekyc",
            dateOfBirth = "1995-06-15",
            gender = "MALE",
            phone = "0912345678",
        });
        register.EnsureSuccessStatusCode();

        var otp = _factory.EmailSender.LatestOtpFor(email)
            ?? throw new InvalidOperationException($"No OTP captured for {email}");
        var verify = await _client.PostAsJsonAsync("/api/v1/auth/verify-otp", new { email, otp });
        verify.EnsureSuccessStatusCode();

        var login = await _client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = "MedFlow@2026" });
        login.EnsureSuccessStatusCode();
        var tokens = await login.Content.ReadFromJsonAsync<LoginTokenShape>();
        return tokens!.AccessToken;
    }

    private sealed record LoginTokenShape(string AccessToken, int AccessTokenExpiresIn, string RefreshToken);

    private async Task<(long SessionId, string ProxyBase)> CreateSessionAsync(string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/ekyc/sessions")
        {
            Content = JsonContent.Create(new { consentVersion = "ekyc-consent-v1", consentAccepted = true, identityCard = "012345678901" }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        var body = await response.Content.ReadFromJsonAsync<CreateSessionShape>();
        return (long.Parse(body!.SessionId), body.ProxyBasePath);
    }

    private sealed record CreateSessionShape(string SessionId, string ProxyBasePath, string Status, DateTime ExpiresAt);

    // ------------------------------------------------------------------
    // Session creation
    // ------------------------------------------------------------------

    [Fact]
    public async Task CreateSession_RequiresAuth()
    {
        var response = await _client.PostAsJsonAsync("/api/v1/ekyc/sessions",
            new { consentVersion = "ekyc-consent-v1", consentAccepted = true, identityCard = "012345678901" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task CreateSession_RejectsWithoutConsent()
    {
        var token = await CreatePatientTokenAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/ekyc/sessions")
        {
            Content = JsonContent.Create(new { consentVersion = "ekyc-consent-v1", consentAccepted = false }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task CreateSession_RejectsStaleConsentVersion()
    {
        var token = await CreatePatientTokenAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/ekyc/sessions")
        {
            Content = JsonContent.Create(new { consentVersion = "ekyc-consent-v0", consentAccepted = true }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task CreateSession_SubjectDailyQuotaExceeded_Returns429QuotaCodeAndAudits()
    {
        var token = await CreatePatientTokenAsync();

        // Owner scope: default 3 sessions per subject per day.
        for (var i = 0; i < 3; i++)
        {
            var (_, _) = await CreateSessionAsync(token);
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/ekyc/sessions")
        {
            Content = JsonContent.Create(new
            {
                consentVersion = "ekyc-consent-v1",
                consentAccepted = true,
                identityCard = "012345678901",
            }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.TooManyRequests, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains(EkycErrorCodes.QuotaExhausted, body);
        Assert.True(await Db.AuditLogs.AnyAsync(a => a.Action == EkycConstants.AuditActionQuotaExceeded));
    }

    // ------------------------------------------------------------------
    // Proxy forwarding end-to-end
    // ------------------------------------------------------------------

    [Fact]
    public async Task Proxy_Forward_InjectsCredentials_NoOrigin_LogsMetadata_IgnoresGarbageAuthorization()
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, proxyBase) = await CreateSessionAsync(token);

        var payload = """{"img":"idg20261127/IDG01_testref","client_session":"x"}""";
        // Unique endpoint path so shared-stub filtering across parallel tests is unambiguous.
        using var request = new HttpRequestMessage(
            HttpMethod.Post, $"{proxyBase}/ai/v1/web/card/liveness-credcheck")
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json"),
        };
        // Root-cause reproduction: the VNPT SDK owns the Authorization header and sends a
        // placeholder that is NOT a MedFlow JWT. It must neither cause a 401 nor reach upstream.
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", "sdk-placeholder-not-a-jwt");
        // Even if the client sends an Origin header, upstream must never see it.
        request.Headers.Add("Origin", "https://evil.example.com");

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var seen = Assert.Single(_factory.VnptHandler.Seen, s => s.Path == "/ai/v1/web/card/liveness-credcheck");
        Assert.Equal("Bearer integration-access-token", seen.Authorization);
        Assert.Equal("integration-token-id", seen.TokenId);
        Assert.Equal("integration-token-key", seen.TokenKey);
        Assert.Null(seen.Origin);

        var log = await Db.EkycProxyCallLogs.FirstOrDefaultAsync(l => l.SessionId == sessionId);
        Assert.NotNull(log);
        Assert.Equal("/ai/v1/web/card/liveness-credcheck", log.EndpointPath);
        Assert.Equal(200, log.HttpStatus);
        Assert.Contains("idg20261127/IDG01_testref", log.RequestObjectHashes);
    }

    [Fact]
    public async Task Proxy_ValidCapabilityToken_WorksWithoutAnyJwt()
    {
        var token = await CreatePatientTokenAsync();
        var (_, proxyBase) = await CreateSessionAsync(token);

        // No Authorization header at all — the path capability token is the only credential.
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/ai/v1/web/card/liveness-nojwt")
        {
            Content = new StringContent("{}", Encoding.UTF8, "application/json"),
        };

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Single(_factory.VnptHandler.Seen, s => s.Path == "/ai/v1/web/card/liveness-nojwt");
    }

    [Fact]
    public async Task Proxy_WrongCapabilityToken_Returns404_AndNeverForwards()
    {
        var token = await CreatePatientTokenAsync();
        var (_, proxyBase) = await CreateSessionAsync(token);
        var sessionIdPart = proxyBase[..proxyBase.LastIndexOf('/')];

        using var request = new HttpRequestMessage(
            HttpMethod.Post, $"{sessionIdPart}/wrong-capability-token/ai/v1/web/card/liveness-badtoken")
        {
            Content = new StringContent("{}", Encoding.UTF8, "application/json"),
        };

        var response = await _client.SendAsync(request);

        // Same 404 as an unknown session — no existence/reason oracle.
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.DoesNotContain(_factory.VnptHandler.Seen, s => s.Path == "/ai/v1/web/card/liveness-badtoken");
    }

    [Fact]
    public async Task Proxy_ExpiredSession_Returns404()
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, proxyBase) = await CreateSessionAsync(token);

        var session = await Db.EkycVerificationSessions.FirstAsync(s => s.Id == sessionId);
        // Timestamps are timestamp-without-time-zone: Npgsql rejects Kind=Utc writes.
        session.ExpiresAt = DateTime.SpecifyKind(DateTime.UtcNow.AddMinutes(-1), DateTimeKind.Unspecified);
        await Db.SaveChangesAsync();

        using var request = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/ai/v1/web/card/liveness-expired")
        {
            Content = new StringContent("{}", Encoding.UTF8, "application/json"),
        };

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.DoesNotContain(_factory.VnptHandler.Seen, s => s.Path == "/ai/v1/web/card/liveness-expired");
    }

    [Theory]
    [InlineData(EkycVerificationStatuses.Finalized)]
    [InlineData(EkycVerificationStatuses.Consumed)]
    [InlineData(EkycVerificationStatuses.Expired)]
    public async Task Proxy_FinalizedOrTerminalSession_Returns404(string status)
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, proxyBase) = await CreateSessionAsync(token);

        var session = await Db.EkycVerificationSessions.FirstAsync(s => s.Id == sessionId);
        session.Status = status;
        await Db.SaveChangesAsync();

        using var request = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/ai/v1/web/card/liveness-terminal")
        {
            Content = new StringContent("{}", Encoding.UTF8, "application/json"),
        };

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.DoesNotContain(_factory.VnptHandler.Seen, s => s.Path == "/ai/v1/web/card/liveness-terminal");
    }

    [Fact]
    public async Task Proxy_NullTokenHash_LegacySession_Returns404()
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, proxyBase) = await CreateSessionAsync(token);

        var session = await Db.EkycVerificationSessions.FirstAsync(s => s.Id == sessionId);
        session.ProxyTokenHash = null;
        await Db.SaveChangesAsync();

        using var request = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/ai/v1/web/card/liveness-legacy")
        {
            Content = new StringContent("{}", Encoding.UTF8, "application/json"),
        };

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.DoesNotContain(_factory.VnptHandler.Seen, s => s.Path == "/ai/v1/web/card/liveness-legacy");
    }

    [Fact]
    public async Task SessionCreate_StoresHashOnly_NeverLogsPlaintextToken()
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, proxyBase) = await CreateSessionAsync(token);
        var capabilityToken = proxyBase[(proxyBase.LastIndexOf('/') + 1)..];

        Assert.Equal(43, capabilityToken.Length);

        var session = await Db.EkycVerificationSessions.AsNoTracking()
            .FirstAsync(s => s.Id == sessionId);
        Assert.NotNull(session.ProxyTokenHash);
        Assert.Equal(64, session.ProxyTokenHash!.Length);
        Assert.NotEqual(capabilityToken, session.ProxyTokenHash);

        // Make one proxied call, then prove the capability token leaked into no persisted column.
        using (var request = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/ai/v1/web/card/liveness-tokencheck")
        {
            Content = new StringContent("{}", Encoding.UTF8, "application/json"),
        })
        {
            var response = await _client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }

        var logs = await Db.EkycProxyCallLogs.AsNoTracking()
            .Where(l => l.SessionId == sessionId)
            .ToListAsync();
        Assert.NotEmpty(logs);
        foreach (var log in logs)
        {
            Assert.False(log.EndpointPath.Contains(capabilityToken, StringComparison.Ordinal));
            Assert.False(log.RequestObjectHashes?.Contains(capabilityToken, StringComparison.Ordinal) == true);
            Assert.False(log.ResponseObjectHash?.Contains(capabilityToken, StringComparison.Ordinal) == true);
            Assert.False(log.ParseWarning?.Contains(capabilityToken, StringComparison.Ordinal) == true);
        }
    }

    [Fact]
    public async Task Proxy_BindingFlow_AddFileThenCompare_MarksValid()
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, proxyBase) = await CreateSessionAsync(token);

        // 1. addFile upload — stub upstream responds with object.hash
        using (var upload = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/file-service/v1/addFile")
        {
            Content = new MultipartFormDataContent { new ByteArrayContent("fake-image-bytes"u8.ToArray()) },
        })
        {
            upload.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var uploadResponse = await _client.SendAsync(upload);
            Assert.Equal(HttpStatusCode.OK, uploadResponse.StatusCode);
        }

        // 2. compare referencing the uploaded hash
        var compareBody = """{"img_front":"idg20261127/IDG01_stubbed_upload","img":"idg20261127/IDG01_face"}""";
        using (var compare = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/ai/v1/web/face/compare")
        {
            Content = new StringContent(compareBody, Encoding.UTF8, "application/json"),
        })
        {
            compare.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            var compareResponse = await _client.SendAsync(compare);
            Assert.Equal(HttpStatusCode.OK, compareResponse.StatusCode);
        }

        var session = await Db.EkycVerificationSessions.FirstAsync(s => s.Id == sessionId);
        Assert.Equal(EkycBindingStates.Valid, session.BindingState);
    }

    [Fact]
    public async Task Proxy_BindingFlow_CompareForeignHash_MarksInvalid()
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, proxyBase) = await CreateSessionAsync(token);

        var compareBody = """{"img_front":"idg20261127/IDG01_FOREIGN_DOC","img":"idg20261127/IDG01_face"}""";
        using var compare = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/ai/v1/web/face/compare")
        {
            Content = new StringContent(compareBody, Encoding.UTF8, "application/json"),
        };
        compare.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        await _client.SendAsync(compare);

        var session = await Db.EkycVerificationSessions.FirstAsync(s => s.Id == sessionId);
        Assert.Equal(EkycBindingStates.Invalid, session.BindingState);
    }

    [Fact]
    public async Task Proxy_NeverPersistsImagePayloads()
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, proxyBase) = await CreateSessionAsync(token);

        // A large pseudo-base64 blob embedded in a field — even if present, it must never
        // land in any persisted column (metadata extraction caps at 256 chars).
        var pseudoImage = new string('A', 2000);
        var payload = "{\"img\":\"idg20261127/IDG01_ref\",\"embedded\":\"" + pseudoImage + "\"}";
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{proxyBase}/ai/v1/web/card/liveness")
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        await _client.SendAsync(request);

        var logs = await Db.EkycProxyCallLogs.Where(l => l.SessionId == sessionId).ToListAsync();
        Assert.NotEmpty(logs);
        foreach (var log in logs)
        {
            Assert.False(log.RequestObjectHashes?.Contains(pseudoImage) == true);
            Assert.False(log.ResponseObjectHash?.Contains(pseudoImage) == true);
            Assert.False(log.ParseWarning?.Contains(pseudoImage) == true);
        }
    }

    // ------------------------------------------------------------------
    // addFile body forwarding — 415 root cause: chunked body read + Content-Type
    // ------------------------------------------------------------------

    private static MultipartFormDataContent MultipartUpload(byte[] bytes)
    {
        var multipart = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        multipart.Add(file, "file", "selfie.jpg");
        return multipart;
    }

    private static async Task<string> ReadProblemDetailAsync(HttpResponseMessage response)
    {
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return document.RootElement.TryGetProperty("detail", out var detail)
            ? detail.GetString() ?? string.Empty
            : string.Empty;
    }

    [Fact]
    public async Task Proxy_AddFile_WithContentLength_ForwardsFullMultipartBodyAndContentType()
    {
        var token = await CreatePatientTokenAsync();
        var (_, proxyBase) = await CreateSessionAsync(token);

        using var upload = new HttpRequestMessage(
            HttpMethod.Post, $"{proxyBase}/it-addfile-cl/file-service/v1/addFile")
        {
            Content = MultipartUpload("multipart-payload-with-content-length"u8.ToArray()),
        };

        var response = await _client.SendAsync(upload);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var seen = Assert.Single(
            _factory.VnptHandler.SeenContent,
            s => s.Path == "/it-addfile-cl/file-service/v1/addFile");
        Assert.NotNull(seen.ContentType);
        Assert.StartsWith("multipart/form-data", seen.ContentType);
        Assert.Contains(
            "multipart-payload-with-content-length",
            Encoding.UTF8.GetString(seen.Body));
    }

    [Fact]
    public async Task Proxy_AddFile_ChunkedWithoutContentLength_ForwardsFullMultipartBodyAndContentType()
    {
        var token = await CreatePatientTokenAsync();
        var (_, proxyBase) = await CreateSessionAsync(token);

        // No Content-Length at all — the SDK streams the upload chunked (unknown length). Before
        // the fix the controller treated ContentLength == null as "empty body" and forwarded
        // nothing, producing the VNPT 415.
        using var upload = new HttpRequestMessage(
            HttpMethod.Post, $"{proxyBase}/it-addfile-chunked/file-service/v1/addFile")
        {
            Content = MultipartUpload("multipart-payload-chunked-transfer"u8.ToArray()),
        };
        upload.Headers.TransferEncodingChunked = true;

        var response = await _client.SendAsync(upload);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var seen = Assert.Single(
            _factory.VnptHandler.SeenContent,
            s => s.Path == "/it-addfile-chunked/file-service/v1/addFile");
        Assert.NotNull(seen.ContentType);
        Assert.StartsWith("multipart/form-data", seen.ContentType);
        Assert.Contains(
            "multipart-payload-chunked-transfer",
            Encoding.UTF8.GetString(seen.Body));
    }

    [Fact]
    public async Task Proxy_AddFile_EmptyBody_Returns400_AndNeverForwards()
    {
        var token = await CreatePatientTokenAsync();
        var (_, proxyBase) = await CreateSessionAsync(token);

        var empty = new ByteArrayContent([]);
        empty.Headers.TryAddWithoutValidation("Content-Type", "multipart/form-data; boundary=empty");
        using var upload = new HttpRequestMessage(
            HttpMethod.Post, $"{proxyBase}/it-addfile-empty/file-service/v1/addFile")
        {
            Content = empty,
        };

        var response = await _client.SendAsync(upload);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(
            EkycProxyService.EmptyAddFileMessage,
            await ReadProblemDetailAsync(response));
        Assert.DoesNotContain(
            _factory.VnptHandler.Seen,
            s => s.Path == "/it-addfile-empty/file-service/v1/addFile");
    }

    [Fact]
    public async Task Proxy_ForwardsQueryStringVerbatim()
    {
        var token = await CreatePatientTokenAsync();
        var (_, proxyBase) = await CreateSessionAsync(token);

        using var upload = new HttpRequestMessage(
            HttpMethod.Post,
            $"{proxyBase}/it-query/file-service/v1/addFile?challengeCode=abc123")
        {
            Content = MultipartUpload("multipart-payload-query"u8.ToArray()),
        };

        var response = await _client.SendAsync(upload);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var uri = Assert.Single(
            _factory.VnptHandler.SeenUris,
            u => u.AbsolutePath == "/it-query/file-service/v1/addFile");
        Assert.Equal("?challengeCode=abc123", uri.Query);
    }

    [Fact]
    public async Task Proxy_BodyOverOneMiB_Returns400_AndNeverForwards()
    {
        var token = await CreatePatientTokenAsync();
        var (_, proxyBase) = await CreateSessionAsync(token);

        var oversized = new ByteArrayContent(new byte[EkycProxyService.MaxRequestBodyBytes + 1]);
        oversized.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        using var request = new HttpRequestMessage(
            HttpMethod.Post, $"{proxyBase}/it-oversize/ai/v1/web/card/liveness")
        {
            Content = oversized,
        };

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(
            "Payload vượt quá kích thước cho phép",
            await ReadProblemDetailAsync(response));
        Assert.DoesNotContain(
            _factory.VnptHandler.Seen,
            s => s.Path == "/it-oversize/ai/v1/web/card/liveness");
    }

    [Fact]
    public async Task GetSessionStatus_ReturnsForOwner()
    {
        var token = await CreatePatientTokenAsync();
        var (sessionId, _) = await CreateSessionAsync(token);

        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/ekyc/sessions/{sessionId}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains(EkycVerificationStatuses.Initiated, body);
    }
}
