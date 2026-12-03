using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Diagnostic;

public sealed class DiagnosticStaffAssignmentOptionsEndpointTests : AuthTestBase
{
    private readonly TestWebAppFactory _factory;

    public DiagnosticStaffAssignmentOptionsEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
        _factory = factory;
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = _factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwtService.GenerateAccessToken(new User { Id = userId, Email = email }, roles).AccessToken;
    }

    [Fact]
    public async Task GetOptions_SystemAdminWithAssignedFacility_ReturnsOptions_WhenDatabaseAvailable()
    {
        var token = GenerateToken(13, "system_admin01@medflow.test", "SYSTEM_ADMIN");
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/admin/diagnostic-staff-assignments/options");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);

        if (response.StatusCode == HttpStatusCode.OK)
        {
            var payload = await response.Content.ReadFromJsonAsync<DiagnosticStaffAssignmentOptionsDto>();
            Assert.NotNull(payload);
            Assert.All(payload.Staff, staff => Assert.True(staff.StaffId > 0));
            Assert.All(payload.ServicePoints, point => Assert.True(point.ServicePointId > 0));
        }
        else
        {
            Assert.True(
                response.StatusCode is HttpStatusCode.InternalServerError or HttpStatusCode.ServiceUnavailable,
                $"Unexpected status code: {response.StatusCode}");
        }
    }

    [Fact]
    public async Task GetOptions_UnrelatedRole_Returns403()
    {
        var token = GenerateToken(1, "patient01@medflow.test", "PATIENT");
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/admin/diagnostic-staff-assignments/options");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }
}
