using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Hospitals;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Hospitals;

public sealed class AdminHospitalsEndpointTests : AuthTestBase
{
    private readonly TestWebAppFactory _factory;

    public AdminHospitalsEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
        _factory = factory;
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = _factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    [Fact]
    public async Task GetHospitals_Unauthenticated_Returns401()
    {
        var response = await Client.GetAsync("/api/v1/admin/hospitals");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData("PATIENT")]
    [InlineData("HOSPITAL_ADMIN")]
    public async Task GetHospitals_ForbiddenRoles_Returns403(string role)
    {
        var token = GenerateToken(11, $"{role.ToLowerInvariant()}@medflow.test", role);
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/admin/hospitals");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await Client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task SystemAdmin_CanCreateUpdateAndToggleHospital()
    {
        var token = GenerateToken(13, "system_admin01@medflow.test", "SYSTEM_ADMIN");
        var uniqueCode = $"MF-IT-{Guid.NewGuid():N}"[..14].ToUpperInvariant();

        using var createRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/hospitals")
        {
            Content = JsonContent.Create(new CreateHospitalRequest(
                HospitalCode: uniqueCode,
                Name: "MedFlow Cơ sở Tích hợp",
                Address: "123 Đường Test",
                IsActive: true))
        };
        createRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var createResponse = await Client.SendAsync(createRequest);
        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);
        var created = await createResponse.Content.ReadFromJsonAsync<AdminHospitalItemDto>();
        Assert.NotNull(created);
        Assert.Equal(uniqueCode, created.HospitalCode);

        using var deactivateRequest = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/admin/hospitals/{created.Id}/deactivate");
        deactivateRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var deactivateResponse = await Client.SendAsync(deactivateRequest);
        Assert.Equal(HttpStatusCode.OK, deactivateResponse.StatusCode);
        var deactivated = await deactivateResponse.Content.ReadFromJsonAsync<AdminHospitalItemDto>();
        Assert.NotNull(deactivated);
        Assert.False(deactivated.IsActive);
    }
}
