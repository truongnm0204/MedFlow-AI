using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Visits;

/// <summary>
/// Journey B9/B10 trên PostgreSQL thật: đơn thuốc có giá/thiếu giá, thanh toán MEDICINE,
/// phiếu soạn/phát và quầy PHARMACY của cơ sở. Additive, không tạo dữ liệu giá giả.
/// </summary>
[Collection("PatientVisitJourneySerial")]
public sealed class VisitJourneyPharmacyFieldsPostgresTests : AuthTestBase
{
    public VisitJourneyPharmacyFieldsPostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task Journey_PricedAndUnpricedMedicine_ReturnsLineTotalsUnpricedNamesAndReadyState()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var visit = new Visit
        {
            VisitCode = $"VIS-JP-{suffix}",
            PatientId = 1,
            ExaminationRoomId = 1,
            Status = "COMPLETED",
            CheckedInAt = nowLocal.AddHours(-2),
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var prescription = new Prescription
        {
            VisitId = visit.Id,
            PrescriptionCode = $"RX-JP-{suffix}",
            FulfillmentChoice = "HOSPITAL_PHARMACY",
            Status = "ISSUED",
            IssuedAt = nowLocal.AddHours(-1),
            CreatedAt = nowLocal.AddHours(-1),
        };
        Db.Prescriptions.Add(prescription);
        await Db.SaveChangesAsync();

        var pricedMedicine = new Medicine
        {
            HospitalId = 1,
            MedicineCode = $"MED-JP1-{suffix}",
            Name = $"Paracetamol JP {suffix}",
            DispensingUnit = "viên",
            IsActive = true,
        };
        var unpricedMedicine = new Medicine
        {
            HospitalId = 1,
            MedicineCode = $"MED-JP2-{suffix}",
            Name = $"Thuốc thiếu giá JP {suffix}",
            DispensingUnit = "viên",
            IsActive = true,
        };
        Db.Medicines.AddRange(pricedMedicine, unpricedMedicine);
        await Db.SaveChangesAsync();

        var pricedItem = new PrescriptionItem
        {
            PrescriptionId = prescription.Id,
            MedicineId = pricedMedicine.Id,
            PrescribedQuantity = 2m,
            SingleDoseQuantity = 1m,
            SingleDoseUnit = "viên",
            Frequency = "2 lần/ngày",
            DurationDays = 5,
            Instructions = "Uống sau ăn",
        };
        var unpricedItem = new PrescriptionItem
        {
            PrescriptionId = prescription.Id,
            MedicineId = unpricedMedicine.Id,
            PrescribedQuantity = 1m,
        };
        Db.PrescriptionItems.AddRange(pricedItem, unpricedItem);
        await Db.SaveChangesAsync();

        var charge = new VisitCharge
        {
            VisitId = visit.Id,
            PrescriptionId = prescription.Id,
            PrescriptionItemId = pricedItem.Id,
            MedicineId = pricedMedicine.Id,
            ChargeType = VisitChargeTypes.Medicine,
            Quantity = 2m,
            MedicineUnitPrice = 20_000m,
            UnitPrice = 40_000m,
            PaymentRequirement = "REQUIRED",
            Status = VisitChargeStatuses.Active,
            CreatedAt = nowLocal.AddMinutes(-50),
        };
        Db.VisitCharges.Add(charge);
        await Db.SaveChangesAsync();

        Db.Payments.Add(new Payment
        {
            PaymentCode = $"MFJP{suffix}",
            VisitId = visit.Id,
            VisitChargeId = charge.Id,
            PaymentScope = PaymentScopes.Charge,
            Amount = 40_000m,
            Status = PaymentStatuses.Paid,
            PaymentMethod = PaymentMethods.VietQr,
            PaidAt = nowLocal.AddMinutes(-40),
            CreatedAt = nowLocal.AddMinutes(-45),
        });
        Db.MedicationDispenses.Add(new MedicationDispense
        {
            PrescriptionId = prescription.Id,
            Status = "PREPARED",
            PreparedAt = nowLocal.AddMinutes(-30),
        });
        Db.QueueEntries.Add(new QueueEntry
        {
            VisitId = visit.Id,
            PrescriptionId = prescription.Id,
            QueueDate = DateOnly.FromDateTime(nowLocal),
            QueueNumber = 7,
            QueueType = "PHARMACY",
            Status = "WAITING",
        });
        await Db.SaveChangesAsync();

        var (pharmacyPointId, temporaryRoomId) = await EnsurePharmacyPointAsync();
        try
        {
            var journey = await new VisitJourneyService(
                    Db,
                    Factory.Services.GetRequiredService<TimeProvider>())
                .GetJourneyAsync(visit);

            Assert.NotNull(journey);
            var rx = Assert.IsType<VisitJourneyPrescriptionDto>(journey!.Prescription);
            Assert.Equal(prescription.Id, rx.PrescriptionId);
            Assert.Equal(2, rx.Items.Count);
            var priced = rx.Items.Single(i => i.MedicineName == pricedMedicine.Name);
            Assert.Equal("1 viên, 2 lần/ngày, 5 ngày", priced.Dose);
            Assert.Equal("Uống sau ăn", priced.Usage);
            Assert.Equal(40_000m, priced.LineTotal);
            Assert.Null(rx.Items.Single(i => i.MedicineName == unpricedMedicine.Name).LineTotal);
            Assert.Equal(40_000m, rx.TotalAmount);
            Assert.Equal(40_000m, rx.PaidAmount);
            Assert.Equal(0m, rx.OutstandingAmount);
            // Còn 1 dòng chưa có khoản phí nên chưa thể coi là đã thanh toán đủ.
            Assert.True(rx.PaymentPending);
            Assert.True(rx.CanDeclinePickup);

            var unpriced = Assert.Single(journey.UnpricedItems!);
            Assert.Equal(unpricedMedicine.Name, unpriced.MedicineName);

            Assert.Equal(VisitJourneyPharmacyStates.Ready, journey.Pharmacy!.State);
            Assert.Equal("P007", journey.Pharmacy.TicketNo);
            Assert.Equal("WAITING", journey.Pharmacy.QueueStatus);
            Assert.NotNull(journey.Pharmacy.Counter);
            Assert.NotNull(journey.PharmacyQueue);
            Assert.Equal(VisitJourneyPharmacyStates.Ready, journey.PharmacyQueue!.State);
            Assert.Equal("P007", journey.PharmacyQueue.TicketNo);
            Assert.Equal("WAITING", journey.PharmacyQueue.QueueStatus);
            Assert.Equal(journey.Pharmacy.Counter!.Name, journey.PharmacyQueue.ServicePointName);
            Assert.NotNull(journey.PharmacyCounter);
        }
        finally
        {
            await CleanupAsync(visit.Id, prescription.Id, pharmacyPointId, temporaryRoomId, suffix);
        }
    }

    [Fact]
    public async Task Journey_UnpaidMedicine_StateWaitingPayment()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var visit = new Visit
        {
            VisitCode = $"VIS-JP-{suffix}",
            PatientId = 1,
            ExaminationRoomId = 1,
            Status = "COMPLETED",
            CheckedInAt = nowLocal.AddHours(-2),
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var prescription = new Prescription
        {
            VisitId = visit.Id,
            PrescriptionCode = $"RX-JP-{suffix}",
            FulfillmentChoice = "HOSPITAL_PHARMACY",
            Status = "ISSUED",
            IssuedAt = nowLocal.AddHours(-1),
            CreatedAt = nowLocal.AddHours(-1),
        };
        Db.Prescriptions.Add(prescription);
        await Db.SaveChangesAsync();

        var medicine = new Medicine
        {
            HospitalId = 1,
            MedicineCode = $"MED-JP3-{suffix}",
            Name = $"Amoxicillin JP {suffix}",
            DispensingUnit = "viên",
            IsActive = true,
        };
        Db.Medicines.Add(medicine);
        await Db.SaveChangesAsync();

        var item = new PrescriptionItem
        {
            PrescriptionId = prescription.Id,
            MedicineId = medicine.Id,
            PrescribedQuantity = 1m,
        };
        Db.PrescriptionItems.Add(item);
        await Db.SaveChangesAsync();

        Db.VisitCharges.Add(new VisitCharge
        {
            VisitId = visit.Id,
            PrescriptionId = prescription.Id,
            PrescriptionItemId = item.Id,
            MedicineId = medicine.Id,
            ChargeType = VisitChargeTypes.Medicine,
            Quantity = 1m,
            MedicineUnitPrice = 30_000m,
            UnitPrice = 30_000m,
            PaymentRequirement = "REQUIRED",
            Status = VisitChargeStatuses.Active,
            CreatedAt = nowLocal.AddMinutes(-50),
        });
        await Db.SaveChangesAsync();

        try
        {
            var journey = await new VisitJourneyService(
                    Db,
                    Factory.Services.GetRequiredService<TimeProvider>())
                .GetJourneyAsync(visit);

            Assert.NotNull(journey);
            Assert.True(journey!.Prescription!.PaymentPending);
            Assert.Equal(30_000m, journey.Prescription.TotalAmount);
            Assert.Equal(0m, journey.Prescription.PaidAmount);
            Assert.Equal(30_000m, journey.Prescription.OutstandingAmount);
            Assert.Equal(VisitJourneyPharmacyStates.WaitingPayment, journey.Pharmacy!.State);
        }
        finally
        {
            await CleanupAsync(visit.Id, prescription.Id, pharmacyPointId: null, temporaryRoomId: null, suffix);
        }
    }

    [Fact]
    public async Task Journey_NoPrescription_PharmacyFieldsAreNull()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var visit = new Visit
        {
            VisitCode = $"VIS-JP-{suffix}",
            PatientId = 1,
            ExaminationRoomId = 1,
            Status = "COMPLETED",
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();
        try
        {
            var journey = await new VisitJourneyService(
                    Db,
                    Factory.Services.GetRequiredService<TimeProvider>())
                .GetJourneyAsync(visit);

            Assert.NotNull(journey);
            Assert.Null(journey!.Prescription);
            Assert.Null(journey.Pharmacy);
            Assert.Null(journey.PharmacyQueue);
            Assert.Null(journey.PharmacyCounter);
            Assert.Empty(journey.UnpricedItems!);
        }
        finally
        {
            await CleanupAsync(visit.Id, prescriptionId: null, pharmacyPointId: null, temporaryRoomId: null, suffix);
        }
    }

    private async Task<(long? PointId, long? TemporaryRoomId)> EnsurePharmacyPointAsync()
    {
        // Reusing an existing (shared or seed) pharmacy point: report no point/room so cleanup
        // never deletes a row other tests still reference. Only a point this test created is cleaned up.
        var existing = await Db.QueueServicePoints.AsNoTracking()
            .FirstOrDefaultAsync(p =>
                p.HospitalId == 1 &&
                p.PointType != null &&
                p.PointType.ToUpper() == "PHARMACY" &&
                (p.IsActive == null || p.IsActive == true));
        if (existing is not null)
            return (null, null);

        var room = new HospitalRoom
        {
            HospitalId = 1,
            DepartmentId = 2,
            RoomCode = $"PHR-JP-{Guid.NewGuid():N}"[..20],
            Name = "Nhà thuốc bệnh viện",
            RoomType = "PHARMACY",
            Location = "Tầng 1, Khu A",
            Status = "ACTIVE",
        };
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();
        var point = new QueueServicePoint
        {
            HospitalId = 1,
            RoomId = room.Id,
            PointType = "PHARMACY",
            Name = "Nhà thuốc bệnh viện",
            IsActive = true,
        };
        Db.QueueServicePoints.Add(point);
        await Db.SaveChangesAsync();
        return (point.Id, room.Id);
    }

    private async Task CleanupAsync(
        long visitId,
        long? prescriptionId,
        long? pharmacyPointId,
        long? temporaryRoomId,
        string suffix)
    {
        Db.ChangeTracker.Clear();
        await Db.Payments.Where(p => p.VisitId == visitId).ExecuteDeleteAsync();
        await Db.PaymentAllocations.Where(a => a.VisitId == visitId).ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId == visitId).ExecuteDeleteAsync();
        await Db.QueueEntries.Where(q => q.VisitId == visitId).ExecuteDeleteAsync();
        if (prescriptionId is long rxId)
        {
            await Db.MedicationDispenses.Where(d => d.PrescriptionId == rxId).ExecuteDeleteAsync();
            await Db.PrescriptionItems.Where(i => i.PrescriptionId == rxId).ExecuteDeleteAsync();
            await Db.Prescriptions.Where(p => p.Id == rxId).ExecuteDeleteAsync();
        }

        await Db.Medicines
            .Where(m => m.MedicineCode != null && m.MedicineCode.EndsWith(suffix))
            .ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == visitId).ExecuteDeleteAsync();
        if (pharmacyPointId is long pointId)
            await Db.QueueServicePoints.Where(p => p.Id == pointId).ExecuteDeleteAsync();
        if (temporaryRoomId is long roomId)
            await Db.HospitalRooms.Where(r => r.Id == roomId).ExecuteDeleteAsync();
    }
}
