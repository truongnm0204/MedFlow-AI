using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.IntegrationTests.Diagnostic;

[CollectionDefinition("DiagnosticResultFilesSerial", DisableParallelization = true)]
public sealed class DiagnosticResultFilesSerialCollection
{
}

/// <summary>
/// P2 mục D — upload/download/delete tệp kết quả CLS. Chạy SERIAL trên DB test sạch; mỗi test tự
/// tạo visit/order owned bởi bộ seed demo rồi dọn dẹp cả metadata lẫn file vật lý.
/// </summary>
[Collection("DiagnosticResultFilesSerial")]
public sealed class DiagnosticResultFileEndpointTests : AuthTestBase
{
    private const string StaffEmail = "diagnostic_staff01@medflow.test";
    private const string OtherStaffEmail = "diagnostic_staff02@medflow.test";
    private const string DoctorEmail = "doctor01@medflow.test";
    private const string OtherDoctorEmail = "doctor02@medflow.test";
    private const string PatientEmail = "patient01@medflow.test";
    private const string OtherPatientEmail = "patient02@medflow.test";
    private const string Password = "Demo@12345";
    private const long CbcServiceId = 5;
    private const long HospitalId = 1;

    private static readonly byte[] PdfBytes =
        "%PDF-1.7\n1 0 obj<< /Type /Catalog >>endobj\ntrailer<< /Root 1 0 R >>\n%%EOF"u8.ToArray();

    private static readonly byte[] JpegBytes =
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01];

    public DiagnosticResultFileEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task UploadPdfAndJpg_ListMetadata_DoctorAndPatientDownload_AuditWritten_OthersForbidden()
    {
        var seed = await SeedOrderAsync(patientId: 1, assignedDoctorId: 1, createResult: false, orderStatus: "IN_PROGRESS");
        try
        {
            var staff = await LoginAsync(StaffEmail, Password);
            var doctor = await LoginAsync(DoctorEmail, Password);
            var patient = await LoginAsync(PatientEmail, Password);
            var otherStaff = await LoginAsync(OtherStaffEmail, Password);
            var otherDoctor = await LoginAsync(OtherDoctorEmail, Password);
            var otherPatient = await LoginAsync(OtherPatientEmail, Password);

            var upload = await UploadAsync(staff.AccessToken, seed.OrderId, ("ketqua.pdf", "application/pdf", PdfBytes), ("anh.jpg", "image/jpeg", JpegBytes));
            Assert.Equal(HttpStatusCode.OK, upload.StatusCode);
            var uploaded = await upload.Content.ReadFromJsonAsync<DiagnosticResultFileListResponseDto>();
            Assert.NotNull(uploaded);
            Assert.Equal(2, uploaded!.Files.Count);
            Assert.All(uploaded.Files, file => Assert.Equal(seed.OrderId, file.DiagnosticOrderId));
            Assert.All(uploaded.Files, file => Assert.Null(file.DiagnosticResultId));
            Assert.Contains(uploaded.Files, file => file.FileName == "ketqua.pdf" && file.MimeType == "application/pdf");
            Assert.Contains(uploaded.Files, file => file.FileName == "anh.jpg" && file.MimeType == "image/jpeg");
            Assert.All(uploaded.Files, file => Assert.Equal(64, file.ChecksumSha256!.Length));

            var pdfId = uploaded.Files.Single(file => file.MimeType == "application/pdf").FileId;

            var list = await GetAsync($"/api/v1/diagnostic/orders/{seed.OrderCode}/result-files", staff.AccessToken);
            Assert.Equal(HttpStatusCode.OK, list.StatusCode);
            var listed = await list.Content.ReadFromJsonAsync<DiagnosticResultFileListResponseDto>();
            Assert.Equal(2, listed!.Files.Count);

            var doctorDownload = await DownloadAsync(doctor.AccessToken, pdfId);
            Assert.Equal(HttpStatusCode.OK, doctorDownload.StatusCode);
            Assert.Equal("application/pdf", doctorDownload.Content.Headers.ContentType?.MediaType);
            Assert.Equal(PdfBytes, await doctorDownload.Content.ReadAsByteArrayAsync());

            // Finalize result before patient download
            Db.DiagnosticResults.Add(new DiagnosticResult
            {
                DiagnosticOrderId = seed.OrderId,
                Status = "FINALIZED",
                FinalizedAt = DateTime.Now,
            });
            await Db.SaveChangesAsync();

            var patientDownload = await DownloadAsync(patient.AccessToken, pdfId);
            Assert.Equal(HttpStatusCode.OK, patientDownload.StatusCode);

            Assert.Equal(HttpStatusCode.Forbidden, (await DownloadAsync(otherStaff.AccessToken, pdfId)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await DownloadAsync(otherDoctor.AccessToken, pdfId)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await DownloadAsync(otherPatient.AccessToken, pdfId)).StatusCode);

            var audits = await Db.AuditLogs.AsNoTracking()
                .Where(log => log.Action == "DIAGNOSTIC_RESULT_FILE_VIEWED" &&
                              log.EntityType == "DIAGNOSTIC_RESULT_FILE" &&
                              log.EntityId == pdfId.ToString())
                .CountAsync();
            Assert.Equal(2, audits);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task Upload_RejectsWrongSignature_Oversize_AndMoreThanFiveFiles()
    {
        var seed = await SeedOrderAsync(patientId: 1, assignedDoctorId: 1, createResult: false, orderStatus: "IN_PROGRESS");
        try
        {
            var staff = await LoginAsync(StaffEmail, Password);

            var wrongType = await UploadAsync(staff.AccessToken, seed.OrderId, ("fake.pdf", "application/pdf", Encoding.UTF8.GetBytes("this is not a pdf")));
            Assert.Equal(HttpStatusCode.BadRequest, wrongType.StatusCode);
            Assert.Contains("INVALID_FILE_TYPE", await wrongType.Content.ReadAsStringAsync());

            var tooLargeBytes = new byte[(10 * 1024 * 1024) + 1];
            PdfBytes.CopyTo(tooLargeBytes, 0);
            var tooLarge = await UploadAsync(staff.AccessToken, seed.OrderId, ("big.pdf", "application/pdf", tooLargeBytes));
            Assert.Equal(HttpStatusCode.BadRequest, tooLarge.StatusCode);
            Assert.Contains("TOO_LARGE", await tooLarge.Content.ReadAsStringAsync());

            var tooMany = await UploadAsync(
                staff.AccessToken,
                seed.OrderId,
                Enumerable.Range(0, 6)
                    .Select(index => ($"f{index}.pdf", "application/pdf", PdfBytes))
                    .ToArray());
            Assert.Equal(HttpStatusCode.BadRequest, tooMany.StatusCode);
            Assert.Contains("TOO_MANY_FILES", await tooMany.Content.ReadAsStringAsync());

            Assert.Equal(0, await Db.DiagnosticResultFiles.CountAsync(file => file.DiagnosticOrderId == seed.OrderId));
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task PhiVerifiedRelative_CanDownloadMemberFile_UnrelatedRelativeCannot()
    {
        const long memberPatientId = 11;
        const long ownerPatientId = 1;

        // Test-isolation: the member patient row is not part of the minimal CI seed,
        // so create it when missing instead of assuming a seeded fixture row.
        var createdMemberPatient = false;
        if (!await Db.Patients.AnyAsync(p => p.Id == memberPatientId))
        {
            Db.Patients.Add(new Patient
            {
                Id = memberPatientId,
                PatientCode = "PAT-RF-MEMBER-11",
                FullName = "Người thân kiểm tra quyền tải tệp",
                Status = "ACTIVE",
            });
            await Db.SaveChangesAsync();
            createdMemberPatient = true;
        }

        var hadLink = await Db.PatientFamilyLinks.AnyAsync(link =>
            link.OwnerPatientId == ownerPatientId && link.MemberPatientId == memberPatientId);
        if (!hadLink)
        {
            Db.PatientFamilyLinks.Add(new PatientFamilyLink
            {
                OwnerPatientId = ownerPatientId,
                MemberPatientId = memberPatientId,
                Relationship = "CHILD",
                VerificationStatus = "VERIFIED",
                VerificationMethod = "STAFF",
                VerifiedAt = DateTime.Now,
            });
            await Db.SaveChangesAsync();
        }

        var seed = await SeedOrderAsync(patientId: memberPatientId, assignedDoctorId: 1, createResult: false, orderStatus: "IN_PROGRESS");
        try
        {
            var staff = await LoginAsync(StaffEmail, Password);
            var owner = await LoginAsync(PatientEmail, Password);
            var outsider = await LoginAsync(OtherPatientEmail, Password);

            var upload = await UploadAsync(staff.AccessToken, seed.OrderId, ("member.pdf", "application/pdf", PdfBytes));
            Assert.Equal(HttpStatusCode.OK, upload.StatusCode);
            var fileId = (await upload.Content.ReadFromJsonAsync<DiagnosticResultFileListResponseDto>())!.Files.Single().FileId;

            Db.DiagnosticResults.Add(new DiagnosticResult
            {
                DiagnosticOrderId = seed.OrderId,
                Status = "FINALIZED",
                FinalizedAt = DateTime.Now,
            });
            await Db.SaveChangesAsync();

            Assert.Equal(HttpStatusCode.OK, (await DownloadAsync(owner.AccessToken, fileId)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await DownloadAsync(outsider.AccessToken, fileId)).StatusCode);
        }
        finally
        {
            await CleanupAsync(seed);
            if (!hadLink)
            {
                await Db.PatientFamilyLinks
                    .Where(link => link.OwnerPatientId == ownerPatientId && link.MemberPatientId == memberPatientId)
                    .ExecuteDeleteAsync();
            }

            if (createdMemberPatient)
            {
                await Db.Patients.Where(p => p.Id == memberPatientId).ExecuteDeleteAsync();
            }
        }
    }

    [Fact]
    public async Task Delete_UploaderInsideWindowOk_OutsideWindowForbidden_DeletedFileCannotBeDownloaded()
    {
        var seed = await SeedOrderAsync(patientId: 1, assignedDoctorId: 1, createResult: false, orderStatus: "IN_PROGRESS");
        try
        {
            var staff = await LoginAsync(StaffEmail, Password);
            var upload = await UploadAsync(staff.AccessToken, seed.OrderId, ("xoa.pdf", "application/pdf", PdfBytes));
            Assert.Equal(HttpStatusCode.OK, upload.StatusCode);
            var fileId = (await upload.Content.ReadFromJsonAsync<DiagnosticResultFileListResponseDto>())!.Files.Single().FileId;

            var file = await Db.DiagnosticResultFiles.SingleAsync(row => row.Id == fileId);
            file.UploadedAt = HospitalClock.GetNow(TimeProvider.System).AddMinutes(-31);
            await Db.SaveChangesAsync();

            var lateDelete = await DeleteAsync(staff.AccessToken, fileId);
            Assert.Equal(HttpStatusCode.Forbidden, lateDelete.StatusCode);

            file.UploadedAt = HospitalClock.GetNow(TimeProvider.System);
            await Db.SaveChangesAsync();

            var delete = await DeleteAsync(staff.AccessToken, fileId);
            Assert.Equal(HttpStatusCode.OK, delete.StatusCode);
            var deleted = await delete.Content.ReadFromJsonAsync<DiagnosticResultFileDto>();
            Assert.Equal("DELETED", deleted!.Status);

            Assert.Equal(HttpStatusCode.NotFound, (await DownloadAsync(staff.AccessToken, fileId)).StatusCode);

            var audit = await Db.AuditLogs.AsNoTracking()
                .CountAsync(log => log.Action == "DIAGNOSTIC_RESULT_FILE_DELETED" && log.EntityId == fileId.ToString());
            Assert.Equal(1, audit);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task UploadBeforeResultEntry_SyncsAcrossEntry_PatientResult_AndReportFileEndpoint()
    {
        var seed = await SeedOrderAsync(patientId: 1, assignedDoctorId: 1, createResult: false, orderStatus: "IN_PROGRESS");
        try
        {
            var staff = await LoginAsync(StaffEmail, Password);
            var patient = await LoginAsync(PatientEmail, Password);

            var upload = await UploadAsync(staff.AccessToken, seed.OrderId, ("ketqua-upload.pdf", "application/pdf", PdfBytes));
            Assert.Equal(HttpStatusCode.OK, upload.StatusCode);
            var uploaded = await upload.Content.ReadFromJsonAsync<DiagnosticResultFileListResponseDto>();
            Assert.NotNull(uploaded);
            var uploadedFile = Assert.Single(uploaded!.Files);
            Assert.Null(uploadedFile.DiagnosticResultId);

            // Patient cannot download or list unpublished attachments before finalization.
            Assert.Equal(HttpStatusCode.Forbidden, (await DownloadAsync(patient.AccessToken, uploadedFile.FileId)).StatusCode);

            // Staff submits finalized result WITHOUT manually providing ReportFileUrl.
            var enterRequest = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/diagnostic/orders/{seed.OrderCode}/result")
            {
                Content = JsonContent.Create(new
                {
                    resultText = "Kết quả công thức máu bình thường.",
                    conclusion = "Bình thường",
                    status = "FINALIZED",
                    isFinalized = true,
                }),
            };
            enterRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", staff.AccessToken);
            var enterResponse = await Client.SendAsync(enterRequest);
            Assert.Equal(HttpStatusCode.OK, enterResponse.StatusCode);

            var expectedContentUrl = $"/api/v1/diagnostic/result-files/{uploadedFile.FileId}/content";

            // 1. Diagnostic result detail returns synced ReportFileUrl and ResultFiles
            var entryDetail = await GetAsync($"/api/v1/diagnostic/results/{seed.OrderCode}", staff.AccessToken);
            Assert.Equal(HttpStatusCode.OK, entryDetail.StatusCode);
            var entryBody = await entryDetail.Content.ReadFromJsonAsync<DiagnosticResultEntryDetailResponseDto>();
            Assert.Equal(expectedContentUrl, entryBody!.Order.ReportFileUrl);
            Assert.Single(entryBody.Order.ResultFiles!);

            // 2. Patient result detail returns synced ReportFileUrl, real FileName, and ResultFiles
            var patientDetail = await GetAsync($"/api/v1/patients/me/diagnostic-results/{seed.OrderCode}", patient.AccessToken);
            Assert.Equal(HttpStatusCode.OK, patientDetail.StatusCode);
            var patientBody = await patientDetail.Content.ReadFromJsonAsync<MedFlow.Application.DTOs.Patients.PatientDiagnosticResultDetailDto>();
            Assert.True(patientBody!.IsPublishedToPatient);
            Assert.Equal(expectedContentUrl, patientBody.ReportFileUrl);
            Assert.Equal("ketqua-upload.pdf", patientBody.FileName);
            Assert.Single(patientBody.ResultFiles!);

            // 3. Report-file endpoint streams the uploaded PDF bytes
            var reportFileResp = await GetAsync($"/api/v1/diagnostic/orders/{seed.OrderCode}/report-file", patient.AccessToken);
            Assert.Equal(HttpStatusCode.OK, reportFileResp.StatusCode);
            Assert.Equal(PdfBytes, await reportFileResp.Content.ReadAsByteArrayAsync());

            // 4. Direct content endpoint now allows Patient download after finalization
            var directResp = await DownloadAsync(patient.AccessToken, uploadedFile.FileId);
            Assert.Equal(HttpStatusCode.OK, directResp.StatusCode);
            Assert.Equal(PdfBytes, await directResp.Content.ReadAsByteArrayAsync());
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task UploadAndDelete_BlockedWith409_WhenOrderCancelledOrResultFinalizedOrVisitClosed()
    {
        var finalizedSeed = await SeedOrderAsync(patientId: 1, assignedDoctorId: 1, createResult: false, orderStatus: "IN_PROGRESS");
        var cancelledSeed = await SeedOrderAsync(patientId: 1, assignedDoctorId: 1, createResult: false, orderStatus: "CANCELLED");
        try
        {
            var staff = await LoginAsync(StaffEmail, Password);
            var uploadOk = await UploadAsync(staff.AccessToken, finalizedSeed.OrderId, ("draft.pdf", "application/pdf", PdfBytes));
            Assert.Equal(HttpStatusCode.OK, uploadOk.StatusCode);
            var fileId = (await uploadOk.Content.ReadFromJsonAsync<DiagnosticResultFileListResponseDto>())!.Files.Single().FileId;

            // Finalize result -> further uploads AND even inside-30-min deletes MUST return 409 Conflict (#1062).
            Db.DiagnosticResults.Add(new DiagnosticResult
            {
                DiagnosticOrderId = finalizedSeed.OrderId,
                Status = "FINALIZED",
                FinalizedAt = DateTime.Now,
            });
            await Db.SaveChangesAsync();

            var blockedUploadFinalized = await UploadAsync(staff.AccessToken, finalizedSeed.OrderId, ("extra.pdf", "application/pdf", PdfBytes));
            Assert.Equal(HttpStatusCode.Conflict, blockedUploadFinalized.StatusCode);

            var blockedDeleteFinalized = await DeleteAsync(staff.AccessToken, fileId);
            Assert.Equal(HttpStatusCode.Conflict, blockedDeleteFinalized.StatusCode);

            // Cancelled order MUST reject uploads with 409 Conflict.
            var blockedUploadCancelled = await UploadAsync(staff.AccessToken, cancelledSeed.OrderId, ("cancelled.pdf", "application/pdf", PdfBytes));
            Assert.Equal(HttpStatusCode.Conflict, blockedUploadCancelled.StatusCode);
        }
        finally
        {
            await CleanupAsync(finalizedSeed);
            await CleanupAsync(cancelledSeed);
        }
    }

    private async Task<Seed> SeedOrderAsync(
        long patientId,
        long assignedDoctorId,
        bool createResult = true,
        string orderStatus = "COMPLETED")
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var servicePointId = await Db.QueueServicePoints.AsNoTracking()
            .Where(point => point.ServiceId == CbcServiceId && point.HospitalId == HospitalId)
            .Select(point => point.Id)
            .FirstAsync();

        var visit = new Visit
        {
            VisitCode = $"VIS-RF-{suffix}",
            PatientId = patientId,
            AssignedDoctorId = assignedDoctorId,
            Status = "AWAITING_DIAGNOSTIC",
            CheckedInAt = DateTime.Now,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var order = new DiagnosticOrder
        {
            OrderCode = $"ORD-RF-{suffix}",
            VisitId = visit.Id,
            OrderingDoctorId = assignedDoctorId,
            ServiceId = CbcServiceId,
            Status = orderStatus,
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            AssignedServicePointId = servicePointId,
            OrderedAt = DateTime.Now,
        };
        Db.DiagnosticOrders.Add(order);
        await Db.SaveChangesAsync();

        if (createResult)
        {
            Db.DiagnosticResults.Add(new DiagnosticResult
            {
                DiagnosticOrderId = order.Id,
                Status = "FINALIZED",
                FinalizedAt = DateTime.Now,
            });
            await Db.SaveChangesAsync();
        }

        return new Seed(order.Id, order.OrderCode!, visit.Id);
    }

    private async Task<HttpResponseMessage> UploadAsync(
        string accessToken,
        long orderId,
        params (string FileName, string ContentType, byte[] Bytes)[] files)
    {
        var multipart = new MultipartFormDataContent();
        foreach (var file in files)
        {
            var part = new ByteArrayContent(file.Bytes);
            part.Headers.ContentType = new MediaTypeHeaderValue(file.ContentType);
            multipart.Add(part, "files", file.FileName);
        }

        var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/diagnostic/orders/{orderId}/result-files")
        {
            Content = multipart,
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return await Client.SendAsync(request);
    }

    private Task<HttpResponseMessage> DownloadAsync(string accessToken, long fileId)
        => GetAsync($"/api/v1/diagnostic/result-files/{fileId}/content", accessToken);

    private async Task<HttpResponseMessage> DeleteAsync(string accessToken, long fileId)
    {
        var request = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/diagnostic/result-files/{fileId}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return await Client.SendAsync(request);
    }

    private async Task<HttpResponseMessage> GetAsync(string url, string accessToken)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return await Client.SendAsync(request);
    }

    private async Task CleanupAsync(Seed seed)
    {
        var keys = await Db.DiagnosticResultFiles.AsNoTracking()
            .Where(file => file.DiagnosticOrderId == seed.OrderId)
            .Select(file => file.StorageKey)
            .ToListAsync();
        foreach (var key in keys)
        {
            var path = Path.Combine(
                TestWebAppFactory.DiagnosticResultStorageRoot,
                key.Replace('/', Path.DirectorySeparatorChar));
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }

        var ids = await Db.DiagnosticResultFiles.AsNoTracking()
            .Where(file => file.DiagnosticOrderId == seed.OrderId)
            .Select(file => file.Id.ToString())
            .ToListAsync();
        if (ids.Count > 0)
        {
            await Db.AuditLogs
                .Where(log => log.EntityType == "DIAGNOSTIC_RESULT_FILE" && ids.Contains(log.EntityId!))
                .ExecuteDeleteAsync();
        }

        await Db.DiagnosticResultFiles.Where(file => file.DiagnosticOrderId == seed.OrderId).ExecuteDeleteAsync();
        var resultIds = await Db.DiagnosticResults.AsNoTracking()
            .Where(result => result.DiagnosticOrderId == seed.OrderId)
            .Select(result => result.Id)
            .ToListAsync();
        if (resultIds.Count > 0)
        {
            await Db.DiagnosticResultVersions.Where(v => v.DiagnosticResultId != null && resultIds.Contains(v.DiagnosticResultId.Value)).ExecuteDeleteAsync();
            var resultIdStrings = resultIds.Select(id => id.ToString()).ToList();
            await Db.AuditLogs.Where(log => log.EntityType == "DIAGNOSTIC_RESULT" && resultIdStrings.Contains(log.EntityId!)).ExecuteDeleteAsync();
        }
        await Db.AuditLogs.Where(log => log.EntityType == "DIAGNOSTIC_ORDER" && log.EntityId == seed.OrderId.ToString()).ExecuteDeleteAsync();
        await Db.Notifications.Where(n => n.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.DiagnosticResults.Where(result => result.DiagnosticOrderId == seed.OrderId).ExecuteDeleteAsync();
        await Db.DiagnosticOrders.Where(order => order.Id == seed.OrderId).ExecuteDeleteAsync();
        await Db.Visits.Where(visit => visit.Id == seed.VisitId).ExecuteDeleteAsync();
    }

    private sealed record Seed(long OrderId, string OrderCode, long VisitId);
}
