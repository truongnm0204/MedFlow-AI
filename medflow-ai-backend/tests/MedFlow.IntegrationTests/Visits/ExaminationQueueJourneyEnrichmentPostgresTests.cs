using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.IntegrationTests.Visits;

[CollectionDefinition("QueueJourneyEnrichmentSerial", DisableParallelization = true)]
public sealed class QueueJourneyEnrichmentSerialCollection
{
}

/// <summary>
/// Hàng đợi lễ tân trả thêm bước journey và số khoản chưa thu từ dữ liệu thật
/// (visits/diagnostic_orders/visit_charges/payments), cho cả list và keyword search.
/// </summary>
[Collection("QueueJourneyEnrichmentSerial")]
public sealed class ExaminationQueueJourneyEnrichmentPostgresTests : AuthTestBase
{
    public ExaminationQueueJourneyEnrichmentPostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task QueueListAndKeywordSearch_ReturnVisitStepAndUnpaidTotals()
    {
        var seed = await SeedQueueVisitAsync();
        try
        {
            var tokens = await LoginAsync("reception01@medflow.test", "Demo@12345");
            var date = seed.QueueDate.ToString("yyyy-MM-dd");

            var listUrl = $"/api/v1/reception/examination-queue?date={date}";
            var list = await GetQueueAsync(listUrl, tokens.AccessToken);
            var listEntry = Assert.Single(
                list.ServicePoints.SelectMany(sp => sp.Entries),
                e => e.VisitCode == seed.VisitCode);
            Assert.Equal("AWAITING_DIAGNOSTIC", listEntry.VisitStatus);
            Assert.Equal(VisitJourneySteps.ClsPaymentPending, listEntry.CurrentStep);
            Assert.Equal(300_000m, listEntry.UnpaidAmount);
            Assert.Equal(2, listEntry.UnpaidCount);

            var searchUrl = $"/api/v1/reception/examination-queue?date={date}&keyword={seed.VisitCode}";
            var searchEntry = Assert.Single(
                (await GetQueueAsync(searchUrl, tokens.AccessToken)).ServicePoints.SelectMany(sp => sp.Entries));
            Assert.Equal(seed.VisitCode, searchEntry.VisitCode);
            Assert.Equal(VisitJourneySteps.ClsPaymentPending, searchEntry.CurrentStep);
            Assert.Equal(300_000m, searchEntry.UnpaidAmount);
            Assert.Equal(2, searchEntry.UnpaidCount);

            var doctor = await LoginAsync("doctor01@medflow.test", "Demo@12345");
            using var doctorRequest = new HttpRequestMessage(HttpMethod.Get, "/api/v1/doctor/assigned-queue");
            doctorRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", doctor.AccessToken);
            var doctorResponse = await Client.SendAsync(doctorRequest);
            Assert.Equal(HttpStatusCode.OK, doctorResponse.StatusCode);
            var doctorQueue = await doctorResponse.Content.ReadFromJsonAsync<DoctorAssignedQueueResponseDto>();
            Assert.NotNull(doctorQueue);
            var doctorEntry = Assert.Single(
                doctorQueue!.ServicePoints.SelectMany(sp => sp.Entries),
                e => e.VisitCode == seed.VisitCode);
            Assert.Equal("AWAITING_DIAGNOSTIC", doctorEntry.VisitStatus);
            Assert.Equal(VisitJourneySteps.ClsPaymentPending, doctorEntry.CurrentStep);
            Assert.Equal(300_000m, doctorEntry.UnpaidAmount);
            Assert.Equal(2, doctorEntry.UnpaidCount);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    private async Task<ExaminationQueueResponseDto> GetQueueAsync(string url, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var response = await Client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var dto = await response.Content.ReadFromJsonAsync<ExaminationQueueResponseDto>();
        Assert.NotNull(dto);
        return dto!;
    }

    private async Task<SeededQueueVisit> SeedQueueVisitAsync()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var queueDate = DateOnly.FromDateTime(nowLocal);

        var patient = new Patient
        {
            PatientCode = $"QUEUE-{suffix}",
            FullName = $"Bệnh nhân queue {suffix}",
            DateOfBirth = new DateOnly(1990, 2, 3),
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var doctorId = await Db.Doctors.AsNoTracking()
            .Where(d => d.Staff!.UserId == 3)
            .Select(d => d.Id)
            .FirstAsync();
        var visit = new Visit
        {
            VisitCode = $"VIS-ENRICH-{suffix}",
            PatientId = patient.Id,
            AssignedDoctorId = doctorId,
            ExaminationRoomId = 1,
            CheckedInByStaffId = 3,
            Status = "AWAITING_DIAGNOSTIC",
            CheckedInAt = nowLocal.AddMinutes(-20),
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var servicePointId = await Db.QueueServicePoints.AsNoTracking()
            .Where(p => p.RoomId == 1)
            .Select(p => p.Id)
            .FirstAsync();
        var maxQueueNumber = await Db.QueueEntries.AsNoTracking()
            .Where(q => q.ServicePointId == servicePointId && q.QueueDate == queueDate)
            .MaxAsync(q => (int?)q.QueueNumber) ?? 0;
        Db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            ServicePointId = servicePointId,
            CurrentServicePointId = servicePointId,
            QueueDate = queueDate,
            QueueNumber = maxQueueNumber + 1,
            QueueType = "EXAMINATION",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ArrivalClass = "WALK_IN",
            ManualPriority = "NORMAL",
            StateVersion = 1,
            ArrivedAt = nowLocal.AddMinutes(-20),
        });
        await Db.SaveChangesAsync();

        var serviceId = await Db.Services.AsNoTracking()
            .Where(s => s.ServiceCode == "DIA-CBC")
            .Select(s => s.Id)
            .FirstAsync();
        var order1 = new DiagnosticOrder
        {
            VisitId = visit.Id,
            ServiceId = serviceId,
            OrderCode = $"DO-ENRICH-{suffix}-1",
            OrderingDoctorId = doctorId,
            Status = "ORDERED",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            RequiredForConclusion = true,
            OrderedAt = nowLocal.AddMinutes(-10),
            SequenceNo = 1,
        };
        var order2 = new DiagnosticOrder
        {
            VisitId = visit.Id,
            ServiceId = serviceId,
            OrderCode = $"DO-ENRICH-{suffix}-2",
            OrderingDoctorId = doctorId,
            Status = "ORDERED",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            RequiredForConclusion = true,
            OrderedAt = nowLocal.AddMinutes(-9),
            SequenceNo = 2,
        };
        Db.DiagnosticOrders.AddRange(order1, order2);
        await Db.SaveChangesAsync();

        Db.VisitCharges.AddRange(
            new VisitCharge
            {
                VisitId = visit.Id,
                ServiceId = serviceId,
                DiagnosticOrderId = order1.Id,
                ChargeType = VisitChargeTypes.Diagnostic,
                UnitPrice = 180_000m,
                PaymentRequirement = "REQUIRED",
                Status = VisitChargeStatuses.Active,
                CreatedAt = nowLocal.AddMinutes(-10),
            },
            new VisitCharge
            {
                VisitId = visit.Id,
                ServiceId = serviceId,
                DiagnosticOrderId = order2.Id,
                ChargeType = VisitChargeTypes.Diagnostic,
                UnitPrice = 120_000m,
                PaymentRequirement = "REQUIRED",
                Status = VisitChargeStatuses.Active,
                CreatedAt = nowLocal.AddMinutes(-9),
            });
        await Db.SaveChangesAsync();

        return new SeededQueueVisit(visit.Id, visit.VisitCode!, patient.Id, queueDate);
    }

    private async Task CleanupAsync(SeededQueueVisit seed)
    {
        Db.ChangeTracker.Clear();
        await Db.PaymentAllocations.Where(a => a.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.Payments.Where(p => p.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.QueueEntries.Where(q => q.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.DiagnosticOrders.Where(o => o.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == seed.VisitId).ExecuteDeleteAsync();
        await Db.Patients.Where(p => p.Id == seed.PatientId).ExecuteDeleteAsync();
    }

    private sealed record SeededQueueVisit(
        long VisitId,
        string VisitCode,
        long PatientId,
        DateOnly QueueDate);
}
