using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Patients;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Patients;

public sealed class FamilyProfileEndpointTests : AuthTestBase
{
    public FamilyProfileEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task GetMyFamilyMembers_Unauthenticated_Returns401()
    {
        var response = await Client.GetAsync("/api/v1/patients/me/family-members");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetMyFamilyMembers_NonPatientRole_Returns403Forbidden()
    {
        var doctorTokens = await LoginAsync("doctor01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", doctorTokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetMyFamilyMembers_OrphanUserWithoutPatient_Returns404ProblemDetails()
    {
        var patientRole = await Db.Roles.FirstAsync(r => r.Code == "PATIENT");
        var orphanUser = new User
        {
            Email = UniqueEmail(),
            AuthProvider = "LOCAL",
            AccountStatus = AccountStatus.ACTIVE,
            EmailVerifiedAt = DateTime.UtcNow,
        };

        Db.Users.Add(orphanUser);
        await Db.SaveChangesAsync();

        Db.UserRoles.Add(new UserRole
        {
            UserId = orphanUser.Id,
            RoleId = patientRole.Id,
        });
        await Db.SaveChangesAsync();

        var jwtService = Factory.Services.GetRequiredService<IJwtTokenService>();
        var tokenResult = jwtService.GenerateAccessToken(orphanUser, ["PATIENT"]);

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokenResult.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(404, problem.Status);
    }

    [Fact]
    public async Task GetMyFamilyMembers_SeededDemoPatient01_Returns200WithPrimaryAndChildLink()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var members = await response.Content.ReadFromJsonAsync<List<FamilyMemberResponse>>();
        Assert.NotNull(members);
        Assert.True(members.Count >= 2);

        // First item: Self (Primary account)
        var self = members[0];
        Assert.True(self.IsPrimaryAccount);
        Assert.Equal("Bản thân", self.Relationship);
        Assert.Equal("slate", self.RelationshipBadgeColor);
        Assert.Equal("PAT-0001", self.PatientCode);
        Assert.Equal("Nguyễn Văn An", self.FullName);

        // Second item: Linked child (PAT-0003 - Lê Minh Chi)
        var child = members.FirstOrDefault(m => !m.IsPrimaryAccount && m.PatientCode == "PAT-0003");
        Assert.NotNull(child);
        Assert.Equal("Lê Minh Chi", child.FullName);
        Assert.Equal("Con gái", child.Relationship);
        Assert.Equal("blue", child.RelationshipBadgeColor);
        Assert.NotNull(child.Permissions);
        Assert.True(child.Permissions.CanBookAppointments);
    }

    [Fact]
    public async Task GetMyFamilyMembers_IncludeSelfFalse_ReturnsOnlyChildLink()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members?includeSelf=false");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var members = await response.Content.ReadFromJsonAsync<List<FamilyMemberResponse>>();
        Assert.NotNull(members);
        Assert.DoesNotContain(members, m => m.IsPrimaryAccount);
        Assert.Contains(members, m => m.PatientCode == "PAT-0003");
    }

    [Fact]
    public async Task GetMyFamilyMembers_AliasRoute_ReturnsSame200Result()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-profiles");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var members = await response.Content.ReadFromJsonAsync<List<FamilyMemberResponse>>();
        Assert.NotNull(members);
        Assert.NotEmpty(members);
    }

    [Fact]
    public async Task GetMyFamilyMemberDetail_Unauthenticated_Returns401()
    {
        var response = await Client.GetAsync("/api/v1/patients/me/family-members/PAT-0003");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetMyFamilyMemberDetail_NonPatientRole_Returns403Forbidden()
    {
        var doctorTokens = await LoginAsync("doctor01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members/PAT-0003");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", doctorTokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetMyFamilyMemberDetail_LinkedMemberByNumericId_Returns200WithFullDetails()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members/3");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var member = await response.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(member);
        Assert.Equal(3, member.MemberPatientId);
        Assert.Equal("PAT-0003", member.PatientCode);
        Assert.Equal("Lê Minh Chi", member.FullName);
        Assert.Equal("Con gái", member.Relationship);
        Assert.False(member.IsPrimaryAccount);
        Assert.NotNull(member.Permissions);
        Assert.True(member.Permissions.CanBookAppointments);
    }

    [Fact]
    public async Task GetMyFamilyMemberDetail_LinkedMemberByPatientCode_Returns200()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members/PAT-0003");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var member = await response.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(member);
        Assert.Equal(3, member.MemberPatientId);
        Assert.Equal("PAT-0003", member.PatientCode);
        Assert.Equal("Lê Minh Chi", member.FullName);
    }

    [Fact]
    public async Task GetMyFamilyMemberDetail_LinkedMemberByFamCode_Returns200()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members/FAM-003");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var member = await response.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(member);
        Assert.Equal(3, member.MemberPatientId);
        Assert.Equal("PAT-0003", member.PatientCode);
    }

    [Fact]
    public async Task GetMyFamilyMemberDetail_SelfIdentifier_Returns200PrimaryAccount()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members/self");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var member = await response.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(member);
        Assert.True(member.IsPrimaryAccount);
        Assert.Equal("Bản thân", member.Relationship);
        Assert.Equal("PAT-0001", member.PatientCode);
        Assert.Equal("Nguyễn Văn An", member.FullName);
    }

    [Fact]
    public async Task GetMyFamilyMemberDetail_UnlinkedPatient_Returns404NotFound()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        // PAT-0002 belongs to someone else / not linked to patient01
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members/9999");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(404, problem.Status);
    }

    [Fact]
    public async Task GetMyFamilyMemberDetail_AliasRoute_Returns200()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-profiles/PAT-0003");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var member = await response.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(member);
        Assert.Equal("PAT-0003", member.PatientCode);
    }

    // ── CreateFamilyMember Tests ──────────────────────────────────────────

    [Fact]
    public async Task CreateFamilyMember_Unauthenticated_Returns401()
    {
        var request = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Bé Con",
            Relationship = "Con gái",
            Gender = "Nữ",
            BirthDate = "2020-01-01",
            Address = "Số 123 Đường Láng, Hà Nội"
        };

        var response = await Client.PostAsJsonAsync("/api/v1/patients/me/family-members", request);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task CreateFamilyMember_NonPatientRole_Returns403Forbidden()
    {
        var doctorTokens = await LoginAsync("doctor01@medflow.test", "Demo@12345");

        var request = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Bé Con",
            Relationship = "Con gái",
            Gender = "Nữ",
            BirthDate = "2020-01-01",
            Address = "Số 123 Đường Láng, Hà Nội"
        };

        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        httpRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", doctorTokens.AccessToken);
        httpRequest.Content = JsonContent.Create(request);

        var response = await Client.SendAsync(httpRequest);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task CreateFamilyMember_InvalidInput_Returns400BadRequest()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        var request = new CreateFamilyMemberRequest
        {
            FullName = "", // Invalid
            Relationship = "Con gái",
            Gender = "Nữ",
            BirthDate = "2020-01-01",
            Address = "Số 123 Đường Láng, Hà Nội"
        };

        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        httpRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        httpRequest.Content = JsonContent.Create(request);

        var response = await Client.SendAsync(httpRequest);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(400, problem.Status);
    }

    [Fact]
    public async Task CreateFamilyMember_SelfRelationship_Returns400BadRequest()
    {
        var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

        var request = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Văn An",
            Relationship = "Bản thân", // Invalid for family member
            Gender = "Nam",
            BirthDate = "1990-01-01",
            Address = "Số 123 Đường Láng, Hà Nội"
        };

        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        httpRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        httpRequest.Content = JsonContent.Create(request);

        var response = await Client.SendAsync(httpRequest);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task CreateFamilyMember_ValidNewChild_Returns201Created()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var request = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Minh Khang",
            Relationship = "Con trai",
            Gender = "Nam",
            BirthDate = "2019-08-10",
            Address = "Số 100 Nguyễn Trãi, Hà Nội",
            Phone = "0912345678"
        };

        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        httpRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        httpRequest.Content = JsonContent.Create(request);

        var response = await Client.SendAsync(httpRequest);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var member = await response.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(member);
        Assert.Equal("Nguyễn Minh Khang", member.FullName);
        Assert.Equal("Con trai", member.Relationship);
        Assert.Equal("blue", member.RelationshipBadgeColor);
        Assert.NotNull(member.Permissions);
        Assert.True(member.Permissions.CanBookAppointments);
    }

    [Fact]
    public async Task CreateFamilyMember_ExistingIdentityCard_ReturnsPendingNotVerified()
    {
        var (_, firstTokens) = await RegisterVerifyLoginAsync();
        var (_, secondTokens) = await RegisterVerifyLoginAsync();
        var cccd = "001" + Random.Shared.Next(100000000, 999999999);

        var firstRequest = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Thị Một",
            Relationship = "Vợ",
            Gender = "Nữ",
            BirthDate = "1990-01-01",
            Address = "Số 1 Nguyễn Trãi, Hà Nội",
            IdentificationNo = cccd
        };

        using var firstPost = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        firstPost.Headers.Authorization = new AuthenticationHeaderValue("Bearer", firstTokens.AccessToken);
        firstPost.Content = JsonContent.Create(firstRequest);
        var firstResponse = await Client.SendAsync(firstPost);
        Assert.Equal(HttpStatusCode.Created, firstResponse.StatusCode);
        var firstMember = await firstResponse.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(firstMember);
        Assert.False(firstMember.IsIdentityVerified);
        Assert.Equal("PENDING", firstMember.Permissions?.RelationshipStatus);
        Assert.False(firstMember.Permissions!.CanViewMedicalRecords);

        var stored = await Db.Patients.AsNoTracking().FirstAsync(p => p.Id == firstMember.MemberPatientId);
        Assert.False(string.IsNullOrWhiteSpace(stored.IdentificationHashHmac));
        Assert.Equal((short?)1, stored.HashVersion);

        var secondRequest = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Thị Một",
            Relationship = "Chị gái",
            Gender = "Nữ",
            BirthDate = "1990-01-01",
            Address = "Số 2 Nguyễn Trãi, Hà Nội",
            IdentificationNo = cccd
        };

        using var secondPost = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        secondPost.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secondTokens.AccessToken);
        secondPost.Content = JsonContent.Create(secondRequest);
        var secondResponse = await Client.SendAsync(secondPost);

        Assert.Equal(HttpStatusCode.Created, secondResponse.StatusCode);
        var secondMember = await secondResponse.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(secondMember);
        Assert.Equal(firstMember.MemberPatientId, secondMember.MemberPatientId);
        Assert.False(secondMember.IsIdentityVerified);
        Assert.Equal("PENDING", secondMember.Permissions?.RelationshipStatus);
    }

    [Fact]
    public async Task CreateFamilyMember_NewProfileWithCccd_ShowsEnteredIdentityPendingUntilVerified()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();
        var cccd = "001" + Random.Shared.Next(100000000, 999999999);

        var createRequest = new CreateFamilyMemberRequest
        {
            FullName = "Lê Bé Do Chủ Tạo",
            Relationship = "Con gái",
            Gender = "Nữ",
            BirthDate = "2020-04-05",
            Address = "Số 12 Lý Thường Kiệt, Hà Nội",
            IdentificationNo = cccd
        };

        using var post = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        post.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        post.Content = JsonContent.Create(createRequest);
        var postRes = await Client.SendAsync(post);

        Assert.Equal(HttpStatusCode.Created, postRes.StatusCode);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);
        // Create response echoes the supplied input identically to the existing-patient path:
        // no patient code, no pending label — the POST must not reveal whether the CCCD existed.
        Assert.Equal("Lê Bé Do Chủ Tạo", created.FullName);
        Assert.Equal("05/04/2020", created.BirthDate);
        Assert.Equal("Nữ", created.Gender);
        Assert.Null(created.PatientCode);
        Assert.Equal("Chỉ đọc", created.SubStatus);
        Assert.Equal("Chưa cập nhật CCCD", created.IdentificationNo);
        Assert.False(created.IsIdentityVerified);
        Assert.False(created.Permissions!.CanManage);
        Assert.False(created.Permissions.CanBookAppointments);
        Assert.False(created.Permissions.CanViewMedicalRecords);
        Assert.Equal("PENDING", created.Permissions.RelationshipStatus);

        var createdLink = await Db.PatientFamilyLinks.AsNoTracking()
            .FirstAsync(l => l.MemberPatientId == created.MemberPatientId);
        Assert.True(createdLink.MemberCreatedByOwner);
        Assert.Equal("PENDING", createdLink.VerificationStatus);

        // List endpoint shows the identity the owner entered, permissions still locked.
        using var listReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members?includeSelf=false");
        listReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var listRes = await Client.SendAsync(listReq);
        Assert.Equal(HttpStatusCode.OK, listRes.StatusCode);
        var listed = await listRes.Content.ReadFromJsonAsync<List<FamilyMemberResponse>>();
        Assert.NotNull(listed);
        var listedMember = Assert.Single(listed);
        Assert.Equal(created.MemberPatientId, listedMember.MemberPatientId);
        Assert.Equal("Lê Bé Do Chủ Tạo", listedMember.FullName);
        Assert.Equal("05/04/2020", listedMember.BirthDate);
        Assert.Equal("Nữ", listedMember.Gender);
        Assert.NotNull(listedMember.PatientCode);
        Assert.Equal("Chờ xác minh", listedMember.SubStatus);
        Assert.False(listedMember.Permissions!.CanBookAppointments);
        Assert.False(listedMember.Permissions.CanViewMedicalRecords);

        // Detail endpoint by the patient code exposed on the later list resolves the same member.
        Assert.NotNull(listedMember.PatientCode);
        using var detailReq = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/patients/me/family-members/{listedMember.PatientCode}");
        detailReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var detailRes = await Client.SendAsync(detailReq);
        Assert.Equal(HttpStatusCode.OK, detailRes.StatusCode);
        var detailed = await detailRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(detailed);
        Assert.Equal("Lê Bé Do Chủ Tạo", detailed.FullName);
        Assert.Equal("Chờ xác minh", detailed.SubStatus);
        Assert.Equal("PENDING", detailed.Permissions?.RelationshipStatus);

        // Case (b): another account links the same hospital patient by CCCD — still fully redacted.
        var (_, secondTokens) = await RegisterVerifyLoginAsync();
        using var secondPost = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        secondPost.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secondTokens.AccessToken);
        secondPost.Content = JsonContent.Create(new CreateFamilyMemberRequest
        {
            FullName = "Lê Bé Do Chủ Tạo",
            Relationship = "Chị gái",
            Gender = "Nữ",
            BirthDate = "2020-04-05",
            Address = "Số 13 Lý Thường Kiệt, Hà Nội",
            IdentificationNo = cccd
        });
        var secondPostRes = await Client.SendAsync(secondPost);
        Assert.Equal(HttpStatusCode.Created, secondPostRes.StatusCode);
        var secondCreated = await secondPostRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(secondCreated);
        Assert.Equal(created.MemberPatientId, secondCreated.MemberPatientId);

        using var secondListReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members?includeSelf=false");
        secondListReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secondTokens.AccessToken);
        var secondListRes = await Client.SendAsync(secondListReq);
        Assert.Equal(HttpStatusCode.OK, secondListRes.StatusCode);
        var secondList = await secondListRes.Content.ReadFromJsonAsync<List<FamilyMemberResponse>>();
        Assert.NotNull(secondList);
        var secondListed = Assert.Single(secondList);
        Assert.Equal("Hồ sơ chờ xác minh", secondListed.FullName);
        Assert.Null(secondListed.PatientCode);
        Assert.Null(secondListed.BirthDate);
        Assert.Null(secondListed.Gender);
        Assert.Equal("Chỉ đọc", secondListed.SubStatus);
        Assert.False(secondListed.Permissions!.CanBookAppointments);
        Assert.False(secondListed.Permissions.CanViewMedicalRecords);

        var secondLink = await Db.PatientFamilyLinks.AsNoTracking()
            .FirstAsync(l => l.OwnerPatientId != createdLink.OwnerPatientId && l.MemberPatientId == created.MemberPatientId);
        Assert.False(secondLink.MemberCreatedByOwner);

        // Staff verification opens booking/PHI exactly as before; identity mask returns.
        var verifiedLink = await Db.PatientFamilyLinks.FirstAsync(l => l.OwnerPatientId == createdLink.OwnerPatientId && l.MemberPatientId == created.MemberPatientId);
        verifiedLink.VerificationStatus = "VERIFIED";
        verifiedLink.VerificationMethod = "STAFF";
        verifiedLink.VerifiedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified);
        await Db.SaveChangesAsync();

        using var verifiedReq = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/patients/me/family-members/{created.MemberPatientId}");
        verifiedReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var verifiedRes = await Client.SendAsync(verifiedReq);
        Assert.Equal(HttpStatusCode.OK, verifiedRes.StatusCode);
        var verified = await verifiedRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(verified);
        Assert.Equal("Lê Bé Do Chủ Tạo", verified.FullName);
        Assert.True(verified.IsIdentityVerified);
        Assert.Equal("****** (Đã xác thực CCCD)", verified.IdentificationNo);
        Assert.Equal("Hồ sơ nhi khoa ngoại trú", verified.SubStatus);
        Assert.True(verified.Permissions!.CanBookAppointments);
        Assert.True(verified.Permissions.CanViewMedicalRecords);
        Assert.Equal("VERIFIED", verified.Permissions.RelationshipStatus);
    }

    [Fact]
    public async Task CreateFamilyMember_DuplicatePendingIdentityCardSameOwner_Returns409AndPreservesProfileName()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();
        var cccd = "001" + Random.Shared.Next(100000000, 999999999);

        var firstRequest = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Ngọc Đức",
            Relationship = "Con trai",
            Gender = "Nam",
            BirthDate = "2019-07-12",
            Address = "Số 88 Cầu Giấy, Hà Nội",
            IdentificationNo = cccd
        };

        using var firstPost = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        firstPost.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        firstPost.Content = JsonContent.Create(firstRequest);
        var firstResponse = await Client.SendAsync(firstPost);
        Assert.Equal(HttpStatusCode.Created, firstResponse.StatusCode);
        var created = await firstResponse.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);

        var duplicateRequest = new CreateFamilyMemberRequest
        {
            FullName = "Tên Khác Không Được Ghi Đè",
            Relationship = "Anh trai",
            Gender = "Nam",
            BirthDate = "2019-07-12",
            Address = "Số 88 Cầu Giấy, Hà Nội",
            IdentificationNo = cccd
        };

        using var duplicatePost = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        duplicatePost.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        duplicatePost.Content = JsonContent.Create(duplicateRequest);
        var duplicateResponse = await Client.SendAsync(duplicatePost);
        Assert.Equal(HttpStatusCode.Conflict, duplicateResponse.StatusCode);
        var problem = await duplicateResponse.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(409, problem.Status);

        Db.ChangeTracker.Clear();
        var link = await Db.PatientFamilyLinks.AsNoTracking()
            .FirstAsync(l => l.MemberPatientId == created.MemberPatientId);
        Assert.True(link.MemberCreatedByOwner);
        Assert.Equal("PENDING", link.VerificationStatus);

        using var listReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members?includeSelf=false");
        listReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var listRes = await Client.SendAsync(listReq);
        Assert.Equal(HttpStatusCode.OK, listRes.StatusCode);
        var members = await listRes.Content.ReadFromJsonAsync<List<FamilyMemberResponse>>();
        Assert.NotNull(members);
        var listed = Assert.Single(members);
        Assert.Equal("Nguyễn Ngọc Đức", listed.FullName);
        Assert.Equal("12/07/2019", listed.BirthDate);
        Assert.NotNull(listed.PatientCode);
    }

    [Fact]
    public async Task CreateFamilyMember_AliasRoute_Returns201Created()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var request = new CreateFamilyMemberRequest
        {
            FullName = "Trần Thị Ánh",
            Relationship = "Vợ",
            Gender = "Nữ",
            BirthDate = "1985-05-12",
            Address = "Số 100 Nguyễn Trãi, Hà Nội"
        };

        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-profiles");
        httpRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        httpRequest.Content = JsonContent.Create(request);

        var response = await Client.SendAsync(httpRequest);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var member = await response.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(member);
        Assert.Equal("Trần Thị Ánh", member.FullName);
        Assert.Equal("Vợ", member.Relationship);
        Assert.Equal("rose", member.RelationshipBadgeColor);
    }

    [Fact]
    public async Task UpdateFamilyMember_OwnerCreatedPendingLink_ContactUpdate_Returns200AndIdentityStaysLocked()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();
        var uniqueDigits = Math.Abs(Guid.NewGuid().GetHashCode() % 1_000_000_000).ToString("D9");

        var createReq = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Minh Khang",
            Relationship = "Con trai",
            Gender = "Nam",
            BirthDate = "2019-08-10",
            Address = "Số 100 Nguyễn Trãi, Hà Nội",
            Phone = "0912345678",
            IdentificationNo = $"001{uniqueDigits}"
        };

        using var postReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        postReq.Content = JsonContent.Create(createReq);
        var postRes = await Client.SendAsync(postReq);
        Assert.Equal(HttpStatusCode.Created, postRes.StatusCode);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);

        var updateReq = new UpdateFamilyMemberRequest
        {
            Phone = "0988765432",
            Email = "khang.new@medflow.vn",
            Address = "Số 45 Tràng Tiền, Quận Hoàn Kiếm, Hà Nội"
        };

        using var putReq = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/patients/me/family-members/{created.MemberPatientId}");
        putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        putReq.Content = JsonContent.Create(updateReq);
        var putRes = await Client.SendAsync(putReq);

        // PR #970 follow-up: hồ sơ do chính chủ tạo (owner-created PENDING) được sửa
        // trường liên hệ; chỉ trường định danh mới bị khóa (xem test ngay bên dưới).
        Assert.Equal(HttpStatusCode.OK, putRes.StatusCode);
        var stored = await Db.Patients.AsNoTracking().FirstAsync(p => p.Id == created.MemberPatientId);
        Assert.Equal("0988765432", stored.Phone);
        Assert.Equal("khang.new@medflow.vn", stored.Email);
    }

    [Fact]
    public async Task UpdateFamilyMember_OwnerCreatedPendingLink_IdentityUpdate_Returns403()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();
        var uniqueDigits = Math.Abs(Guid.NewGuid().GetHashCode() % 1_000_000_000).ToString("D9");

        var createReq = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Minh Khang",
            Relationship = "Con trai",
            Gender = "Nam",
            BirthDate = "2019-08-10",
            Address = "Số 100 Nguyễn Trãi, Hà Nội",
            Phone = "0912345678",
            IdentificationNo = $"001{uniqueDigits}"
        };

        using var postReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        postReq.Content = JsonContent.Create(createReq);
        var postRes = await Client.SendAsync(postReq);
        Assert.Equal(HttpStatusCode.Created, postRes.StatusCode);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);

        var updateReq = new UpdateFamilyMemberRequest
        {
            FullName = "Nguyễn Minh Khang Đổi Tên"
        };

        using var putReq = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/patients/me/family-members/{created.MemberPatientId}");
        putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        putReq.Content = JsonContent.Create(updateReq);
        var putRes = await Client.SendAsync(putReq);

        Assert.Equal(HttpStatusCode.Forbidden, putRes.StatusCode);
        var stored = await Db.Patients.AsNoTracking().FirstAsync(p => p.Id == created.MemberPatientId);
        Assert.Equal("Nguyễn Minh Khang", stored.FullName);
    }

    [Fact]
    public async Task UpdateFamilyMember_GuardianCreatedMinorLink_ContactUpdate_Returns200OK()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var createReq = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Minh Khôi",
            Relationship = "Con trai",
            Gender = "Nam",
            BirthDate = "2019-08-10",
            Address = "Số 100 Nguyễn Trãi, Hà Nội",
            Phone = "0912345678"
        };

        using var postReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        postReq.Content = JsonContent.Create(createReq);
        var postRes = await Client.SendAsync(postReq);
        Assert.Equal(HttpStatusCode.Created, postRes.StatusCode);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);
        Assert.True(created.Permissions?.CanBookAppointments);
        Assert.False(created.Permissions?.CanViewMedicalRecords);

        var updateReq = new UpdateFamilyMemberRequest
        {
            Phone = "0988765432",
            Email = "khoi.guardian@medflow.vn",
            Address = "Số 45 Tràng Tiền, Quận Hoàn Kiếm, Hà Nội",
            EmergencyContactName = "Nguyễn Văn Bố",
            EmergencyContactRelation = "Bố ruột",
            EmergencyPhone = "0911222333"
        };

        using var putReq = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/patients/me/family-members/{created.MemberPatientId}");
        putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        putReq.Content = JsonContent.Create(updateReq);
        var putRes = await Client.SendAsync(putReq);

        Assert.Equal(HttpStatusCode.OK, putRes.StatusCode);
        var updated = await putRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(updated);
        Assert.Equal("0988765432", updated.Phone);
        Assert.Equal("Nguyễn Văn Bố", updated.EmergencyContactName);
        Assert.Equal("Bố ruột", updated.EmergencyContactRelation);
        Assert.Equal("0911222333", updated.EmergencyPhone);
    }

    [Fact]
    public async Task UpdateFamilyMember_AliasRoute_Returns200OK()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var createReq = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Bảo Châu",
            Relationship = "Con gái",
            Gender = "Nữ",
            BirthDate = "2020-05-20",
            Address = "Số 100 Nguyễn Trãi, Hà Nội"
        };

        using var postReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        postReq.Content = JsonContent.Create(createReq);
        var postRes = await Client.SendAsync(postReq);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);

        var updateReq = new UpdateFamilyMemberRequest
        {
            Relationship = "Khác"
        };

        using var putReq = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/patients/me/family-profiles/{created.MemberPatientId}");
        putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        putReq.Content = JsonContent.Create(updateReq);
        var putRes = await Client.SendAsync(putReq);

        Assert.Equal(HttpStatusCode.OK, putRes.StatusCode);
        var updated = await putRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(updated);
        Assert.NotEqual("Con gái", updated.Relationship);
    }

    [Fact]
    public async Task UpdateFamilyMember_InvalidInput_Returns400BadRequest()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var createReq = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Minh Khang",
            Relationship = "Con trai",
            Gender = "Nam",
            BirthDate = "2019-08-10",
            Address = "Số 100 Nguyễn Trãi, Hà Nội",
            Phone = "0912345678"
        };

        using var postReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        postReq.Content = JsonContent.Create(createReq);
        var postRes = await Client.SendAsync(postReq);
        Assert.Equal(HttpStatusCode.Created, postRes.StatusCode);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);

        var link = await Db.PatientFamilyLinks.FirstAsync(l => l.MemberPatientId == created.MemberPatientId);
        link.VerificationStatus = "VERIFIED";
        link.VerificationMethod = "STAFF";
        link.VerifiedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified);
        await Db.SaveChangesAsync();

        var updateReq = new UpdateFamilyMemberRequest
        {
            Phone = "invalidphone",
            Address = "123" // Too short (< 5)
        };

        using var putReq = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/patients/me/family-members/{created.MemberPatientId}");
        putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        putReq.Content = JsonContent.Create(updateReq);
        var putRes = await Client.SendAsync(putReq);

        Assert.Equal(HttpStatusCode.BadRequest, putRes.StatusCode);
    }

    [Fact]
    public async Task UpdateFamilyMember_CannotUpdateSelf_Returns400BadRequest()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var updateReq = new UpdateFamilyMemberRequest
        {
            Phone = "0912345678"
        };

        using var putReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/patients/me/family-members/self");
        putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        putReq.Content = JsonContent.Create(updateReq);
        var putRes = await Client.SendAsync(putReq);

        Assert.Equal(HttpStatusCode.BadRequest, putRes.StatusCode);
    }

    [Fact]
    public async Task UpdateFamilyMember_UnlinkedPatient_Returns404NotFound()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var updateReq = new UpdateFamilyMemberRequest
        {
            Address = "Số 123 Đường Láng, Hà Nội"
        };

        using var putReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/patients/me/family-members/99999");
        putReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        putReq.Content = JsonContent.Create(updateReq);
        var putRes = await Client.SendAsync(putReq);

        Assert.Equal(HttpStatusCode.NotFound, putRes.StatusCode);
    }

    [Fact]
    public async Task UpdateFamilyMember_Unauthorized_Returns401Unauthorized()
    {
        var updateReq = new UpdateFamilyMemberRequest
        {
            Address = "Số 123 Đường Láng, Hà Nội"
        };

        using var putReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/patients/me/family-members/FAM-001");
        putReq.Content = JsonContent.Create(updateReq);
        var putRes = await Client.SendAsync(putReq);

        Assert.Equal(HttpStatusCode.Unauthorized, putRes.StatusCode);
    }

    [Fact]
    public async Task RemoveFamilyMember_ValidMember_Returns204NoContent()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var createReq = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Hải Đăng",
            Relationship = "Con trai",
            Gender = "Nam",
            BirthDate = "2018-01-01",
            Address = "Số 50 Tràng Tiền, Hà Nội"
        };

        using var postReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        postReq.Content = JsonContent.Create(createReq);
        var postRes = await Client.SendAsync(postReq);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);

        using var delReq = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/patients/me/family-members/{created.MemberPatientId}");
        delReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        delReq.Content = JsonContent.Create(new RemoveFamilyMemberRequest { Reason = "Người thân tự lập tài khoản riêng" });
        var delRes = await Client.SendAsync(delReq);

        Assert.Equal(HttpStatusCode.NoContent, delRes.StatusCode);

        // Verify member is not in active family list
        using var getReq = new HttpRequestMessage(HttpMethod.Get, "/api/v1/patients/me/family-members?includeSelf=false");
        getReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var getRes = await Client.SendAsync(getReq);
        var list = await getRes.Content.ReadFromJsonAsync<List<FamilyMemberResponse>>();
        Assert.NotNull(list);
        Assert.DoesNotContain(list, m => m.MemberPatientId == created.MemberPatientId);
    }

    [Fact]
    public async Task RemoveFamilyMember_AliasRoute_Returns204NoContent()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var createReq = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Phương Nhi",
            Relationship = "Con gái",
            Gender = "Nữ",
            BirthDate = "2021-02-02",
            Address = "Số 60 Tràng Tiền, Hà Nội"
        };

        using var postReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        postReq.Content = JsonContent.Create(createReq);
        var postRes = await Client.SendAsync(postReq);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);

        using var delReq = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/patients/me/family-profiles/{created.MemberPatientId}");
        delReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var delRes = await Client.SendAsync(delReq);

        Assert.Equal(HttpStatusCode.NoContent, delRes.StatusCode);
    }

    [Fact]
    public async Task RemoveFamilyMember_CannotRemoveSelf_Returns400BadRequest()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        using var delReq = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/patients/me/family-members/self");
        delReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var delRes = await Client.SendAsync(delReq);

        Assert.Equal(HttpStatusCode.BadRequest, delRes.StatusCode);
    }

    [Fact]
    public async Task RemoveFamilyMember_UnlinkedPatient_Returns404NotFound()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        using var delReq = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/patients/me/family-members/99999");
        delReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var delRes = await Client.SendAsync(delReq);

        Assert.Equal(HttpStatusCode.NotFound, delRes.StatusCode);
    }

    [Fact]
    public async Task RemoveFamilyMember_Unauthorized_Returns401Unauthorized()
    {
        using var delReq = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/patients/me/family-members/FAM-001");
        var delRes = await Client.SendAsync(delReq);

        Assert.Equal(HttpStatusCode.Unauthorized, delRes.StatusCode);
    }

    [Fact]
    public async Task RemoveFamilyMember_WithActiveAppointment_Returns400BadRequest()
    {
        var (_, tokens) = await RegisterVerifyLoginAsync();

        var createReq = new CreateFamilyMemberRequest
        {
            FullName = "Nguyễn Hải Đăng",
            Relationship = "Con trai",
            Gender = "Nam",
            BirthDate = "2018-01-01",
            Address = "Số 70 Tràng Tiền, Hà Nội"
        };

        using var postReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/patients/me/family-members");
        postReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        postReq.Content = JsonContent.Create(createReq);
        var postRes = await Client.SendAsync(postReq);
        var created = await postRes.Content.ReadFromJsonAsync<FamilyMemberResponse>();
        Assert.NotNull(created);
        var memberId = created.MemberPatientId;

        var appt = new Appointment
        {
            PatientId = memberId,
            Status = "CONFIRMED",
            BookedAt = DateTime.SpecifyKind(DateTime.UtcNow, DateTimeKind.Unspecified)
        };
        Db.Appointments.Add(appt);
        await Db.SaveChangesAsync();

        using var delReq = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/patients/me/family-members/{created.MemberPatientId}");
        delReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
        var delRes = await Client.SendAsync(delReq);

        Assert.Equal(HttpStatusCode.BadRequest, delRes.StatusCode);
    }
}
