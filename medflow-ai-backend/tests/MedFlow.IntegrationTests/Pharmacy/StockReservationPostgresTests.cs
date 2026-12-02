using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Pharmacy;

/// <summary>
/// Issue #868 — giữ thuốc 60 phút + ép FEFO, chạy trên PostgreSQL thật (medflow_test).
/// Mọi fixture dùng suffix ngẫu nhiên và tự dọn dẹp; không phụ thuộc dữ liệu seed có sẵn.
/// </summary>
public sealed class StockReservationPostgresTests : AuthTestBase
{
    public StockReservationPostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task ConcurrentPreparesForSameBatch_DoNotOversell_AndCreateSingleActiveReservation()
    {
        var fx = await CreateIsolatedFixtureAsync(batchQuantity: 30m);
        try
        {
            var visit1 = await AddVisitAsync(fx, "V1");
            var visit2 = await AddVisitAsync(fx, "V2");
            var rx1 = await AddPrescriptionAsync(fx, visit1.Id, "RX1", 20m, payMedicine: true);
            var rx2 = await AddPrescriptionAsync(fx, visit2.Id, "RX2", 20m, payMedicine: true);

            using var ready = new SemaphoreSlim(0, 2);
            using var gate = new SemaphoreSlim(0, 2);

            async Task<Exception?> PrepareAsync(SeededRx rx)
            {
                await using var scope = Factory.Services.CreateAsyncScope();
                var service = scope.ServiceProvider.GetRequiredService<IPrepareMedicinesService>();
                ready.Release();
                await gate.WaitAsync(TimeSpan.FromSeconds(10));

                try
                {
                    await service.PreparePrescriptionAsync(
                        fx.PharmacistUserId,
                        rx.Prescription.PrescriptionCode!,
                        new PreparePrescriptionRequest(
                            Items:
                            [
                                new PrepareMedicineItemRequest(
                                    rx.ItemIds[0],
                                    fx.BatchId,
                                    BatchCode: null,
                                    PickedQuantity: 20m),
                            ]),
                        CancellationToken.None);
                    return null;
                }
                catch (Exception ex)
                {
                    return ex;
                }
            }

            var t1 = PrepareAsync(rx1);
            var t2 = PrepareAsync(rx2);
            await ready.WaitAsync(TimeSpan.FromSeconds(10));
            await ready.WaitAsync(TimeSpan.FromSeconds(10));
            gate.Release(2);

            var outcomes = await Task.WhenAll(t1, t2);

            Assert.Equal(1, outcomes.Count(e => e is null));
            Assert.Equal(1, outcomes.Count(e => e is ConflictException));

            Db.ChangeTracker.Clear();

            var reservations = await Db.MedicineStockReservations.AsNoTracking()
                .Where(r => r.MedicineBatchId == fx.BatchId && r.Status == StockReservationStatuses.Active)
                .ToListAsync();
            var reservation = Assert.Single(reservations);
            Assert.Equal(20m, reservation.Quantity);
            Assert.True(reservation.ExpiresAt > reservation.ReservedAt);
            Assert.Equal(
                StockReservationPolicy.HoldMinutes,
                (reservation.ExpiresAt - reservation.ReservedAt).TotalMinutes,
                precision: 3);

            var batch = await Db.MedicineBatches.AsNoTracking().SingleAsync(b => b.Id == fx.BatchId);
            Assert.Equal(30m, batch.QuantityOnHand);

            var dispenses = await Db.MedicationDispenses.AsNoTracking()
                .CountAsync(md => md.PrescriptionId == rx1.Prescription.Id || md.PrescriptionId == rx2.Prescription.Id);
            Assert.Equal(1, dispenses);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task ExpiredUnpaidReservation_IsReleased_AndRestoresAvailableStock()
    {
        var fx = await CreateIsolatedFixtureAsync(batchQuantity: 100m);
        try
        {
            var visit = await AddVisitAsync(fx, "VU");
            var rx = await AddPrescriptionAsync(fx, visit.Id, "RXU", 30m);

            await CreateReservationAsync(fx, visit.Id, rx);

            var nowUtc = DateTime.UtcNow;
            await MarkReservationExpiredInPastAsync(rx.Prescription.Id, nowUtc);

            StockReservationExpirySummary summary;
            await using (var scope = Factory.Services.CreateAsyncScope())
            {
                var svc = scope.ServiceProvider.GetRequiredService<IStockReservationService>();
                summary = await svc.ReleaseExpiredAsync(nowUtc);
            }

            Assert.Equal(1, summary.ExpiredCount);
            Assert.Equal(0, summary.PaidHoldCount);

            Db.ChangeTracker.Clear();
            var reservation = await Db.MedicineStockReservations.AsNoTracking()
                .SingleAsync(r => r.PrescriptionId == rx.Prescription.Id);
            Assert.Equal(StockReservationStatuses.Expired, reservation.Status);
            Assert.NotNull(reservation.ReleasedAt);
            Assert.False(reservation.IsPaidHold);

            var audit = await Db.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.Action == StockReservationService.MedicineReservationExpiredAction &&
                                  a.EntityId == rx.Prescription.Id.ToString());
            Assert.Contains("60", audit.Reason);

            await using var scope2 = Factory.Services.CreateAsyncScope();
            var reservationService = scope2.ServiceProvider.GetRequiredService<IStockReservationService>();
            var reserved = await reservationService.GetReservedQuantitiesByBatchAsync(
                [fx.BatchId], nowUtc, excludePrescriptionId: null);
            Assert.False(reserved.ContainsKey(fx.BatchId));
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task ExpiredReservationForPaidVisit_IsHeldNotReleased_ThenConsumedOnDispense()
    {
        var fx = await CreateIsolatedFixtureAsync(batchQuantity: 100m);
        try
        {
            var visit = await AddVisitAsync(fx, "VP");
            var rx = await AddPrescriptionAsync(fx, visit.Id, "RXP", 30m);

            await CreateReservationAsync(fx, visit.Id, rx);

            // Thanh toán hoàn tất SAU khi giữ thuốc (giao dịch đến muộn) — reservation phải được giữ.
            await AddPaidExamChargeAsync(fx, visit.Id);

            var nowUtc = DateTime.UtcNow;
            await MarkReservationExpiredInPastAsync(rx.Prescription.Id, nowUtc);

            StockReservationExpirySummary summary;
            await using (var scope = Factory.Services.CreateAsyncScope())
            {
                var svc = scope.ServiceProvider.GetRequiredService<IStockReservationService>();
                summary = await svc.ReleaseExpiredAsync(nowUtc);
            }

            Assert.Equal(0, summary.ExpiredCount);
            Assert.Equal(1, summary.PaidHoldCount);

            Db.ChangeTracker.Clear();
            var held = await Db.MedicineStockReservations.AsNoTracking()
                .SingleAsync(r => r.PrescriptionId == rx.Prescription.Id);
            Assert.Equal(StockReservationStatuses.Active, held.Status);
            Assert.True(held.IsPaidHold);
            Assert.Null(held.ReleasedAt);

            // Prepare (once medicine money is settled) materialises the READY hand-over state.
            await AddPaidMedicineChargeAsync(fx, visit.Id, rx);
            await PrepareAsync(fx, rx);

            await using (var scope = Factory.Services.CreateAsyncScope())
            {
                var svc = scope.ServiceProvider.GetRequiredService<IConfirmMedicineDispensingService>();
                var detail = await svc.ConfirmDispenseAsync(
                    fx.PharmacistUserId,
                    rx.Prescription.PrescriptionCode!,
                    new ConfirmDispenseRequest(
                        ReceiverName: "Nguyễn Văn Bệnh Nhân",
                        Relationship: "Bản thân",
                        IsIdentityVerified: true,
                        ChecksConfirmed: true,
                        IdempotencyKey: $"G3-{fx.Suffix}-CONFIRM",
                        ScannedCode: rx.Prescription.PrescriptionCode!,
                        Items:
                        [
                            new ConfirmDispenseItemRequest(rx.ItemIds[0], fx.BatchId, 30m),
                        ]));

                Assert.Equal(rx.Prescription.Id, detail.PrescriptionId);
            }

            Db.ChangeTracker.Clear();
            var consumed = await Db.MedicineStockReservations.AsNoTracking()
                .SingleAsync(r => r.PrescriptionId == rx.Prescription.Id);
            Assert.Equal(StockReservationStatuses.Consumed, consumed.Status);
            Assert.NotNull(consumed.ConsumedAt);

            var batch = await Db.MedicineBatches.AsNoTracking().SingleAsync(b => b.Id == fx.BatchId);
            Assert.Equal(70m, batch.QuantityOnHand);

            var stockTx = await Db.StockTransactions.AsNoTracking()
                .SingleAsync(st => st.MedicineBatchId == fx.BatchId);
            Assert.Equal(-30m, stockTx.QuantityDelta);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    // =========================================================================
    // Fixture
    // =========================================================================

    private sealed record IsolatedFixture(
        string Suffix,
        long HospitalId,
        long DepartmentId,
        long RoomId,
        long ServiceId,
        long PharmacistUserId,
        long PharmacistStaffId,
        long DoctorUserId,
        long DoctorStaffId,
        long DoctorId,
        long PatientId,
        long MedicineId,
        long BatchId);

    private sealed record SeededRx(Prescription Prescription, IReadOnlyList<long> ItemIds, decimal Quantity);

    private async Task<IsolatedFixture> CreateIsolatedFixtureAsync(decimal batchQuantity)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var today = HospitalClock.GetToday(TimeProvider.System);
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);

        var pharmacyRole = await Db.Roles.AsNoTracking().FirstAsync(r => r.Code == RoleNames.PharmacyStaff);
        var doctorRole = await Db.Roles.AsNoTracking().FirstAsync(r => r.Code == RoleNames.Doctor);

        var hospital = new Hospital
        {
            HospitalCode = $"G3{suffix}"[..10],
            Name = $"Bệnh viện Test G3 {suffix}",
            IsActive = true,
        };
        Db.Hospitals.Add(hospital);
        await Db.SaveChangesAsync();

        var department = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"DG{suffix}"[..10],
            Name = "Khoa Dược G3",
            IsActive = true,
        };
        Db.Departments.Add(department);
        await Db.SaveChangesAsync();

        var service = new Service
        {
            DepartmentId = department.Id,
            ServiceCode = $"SG{suffix}"[..10],
            Name = "Khám Nội G3",
            ServiceType = "EXAMINATION",
            IsActive = true,
        };
        var room = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            RoomCode = $"RG{suffix}"[..10],
            Name = "Phòng khám G3",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
        };
        Db.Services.Add(service);
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();

        var pharmacistUser = new User { Email = $"g3pha-{suffix}@medflow.test", AccountStatus = AccountStatus.ACTIVE };
        var doctorUser = new User { Email = $"g3doc-{suffix}@medflow.test", AccountStatus = AccountStatus.ACTIVE };
        Db.Users.AddRange(pharmacistUser, doctorUser);
        await Db.SaveChangesAsync();

        Db.UserRoles.AddRange(
            new UserRole { UserId = pharmacistUser.Id, RoleId = pharmacyRole.Id },
            new UserRole { UserId = doctorUser.Id, RoleId = doctorRole.Id });

        var pharmacistStaff = new Staff
        {
            UserId = pharmacistUser.Id,
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            StaffCode = $"P3{suffix}"[..10],
            FullName = "Dược sĩ G3",
            Status = "ACTIVE",
        };
        var doctorStaff = new Staff
        {
            UserId = doctorUser.Id,
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            StaffCode = $"D3{suffix}"[..10],
            FullName = "Bác sĩ G3",
            Status = "ACTIVE",
        };
        Db.Staff.AddRange(pharmacistStaff, doctorStaff);
        await Db.SaveChangesAsync();

        var doctor = new Doctor
        {
            StaffId = doctorStaff.Id,
            HospitalId = hospital.Id,
            DoctorCode = $"DO{suffix}"[..10],
            ProfessionalTitle = "BS.CKI",
        };
        Db.Doctors.Add(doctor);

        var patient = new Patient
        {
            PatientCode = $"PG{suffix}",
            FullName = "Nguyễn Văn G3",
            Gender = "MALE",
            Phone = "0909123456",
            IdentificationHash = $"g3-hash-{suffix}",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);

        var medicine = new Medicine
        {
            HospitalId = hospital.Id,
            MedicineCode = $"MG{suffix}",
            Name = $"Thuốc G3 {suffix}",
            DosageForm = "Viên nén",
            DispensingUnit = "viên",
            IsActive = true,
        };
        Db.Medicines.Add(medicine);
        await Db.SaveChangesAsync();

        var batch = new MedicineBatch
        {
            MedicineId = medicine.Id,
            BatchNumber = $"LOT-G3-{suffix}",
            ExpiryDate = today.AddMonths(8),
            QuantityOnHand = batchQuantity,
            IsBlocked = false,
        };
        Db.MedicineBatches.Add(batch);
        await Db.SaveChangesAsync();

        return new IsolatedFixture(
            suffix,
            hospital.Id,
            department.Id,
            room.Id,
            service.Id,
            pharmacistUser.Id,
            pharmacistStaff.Id,
            doctorUser.Id,
            doctorStaff.Id,
            doctor.Id,
            patient.Id,
            medicine.Id,
            batch.Id);
    }

    private async Task<Visit> AddVisitAsync(IsolatedFixture fx, string tag)
    {
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);
        var visit = new Visit
        {
            VisitCode = $"{tag}-{fx.Suffix}",
            PatientId = fx.PatientId,
            AssignedDoctorId = fx.DoctorId,
            ExaminationRoomId = fx.RoomId,
            Status = "COMPLETED",
            CheckedInAt = nowLocal.AddHours(-1),
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();
        return visit;
    }

    private async Task<SeededRx> AddPrescriptionAsync(
        IsolatedFixture fx,
        long visitId,
        string prefix,
        decimal quantity,
        bool payMedicine = false)
    {
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);
        var prescription = new Prescription
        {
            PrescriptionCode = $"{prefix}-{fx.Suffix}",
            VisitId = visitId,
            PrescribingDoctorId = fx.DoctorId,
            FulfillmentChoice = "HOSPITAL",
            Status = "ISSUED",
            IssuedAt = nowLocal,
            CreatedAt = nowLocal,
        };
        Db.Prescriptions.Add(prescription);
        await Db.SaveChangesAsync();

        var item = new PrescriptionItem
        {
            PrescriptionId = prescription.Id,
            MedicineId = fx.MedicineId,
            PrescribedQuantity = quantity,
            SingleDoseQuantity = 1m,
            SingleDoseUnit = "viên",
            Instructions = "Uống sau ăn",
        };
        Db.PrescriptionItems.Add(item);
        await Db.SaveChangesAsync();

        if (payMedicine)
        {
            await AddPaidMedicineChargeCoreAsync(fx, visitId, prescription, item, quantity);
        }

        return new SeededRx(prescription, [item.Id], quantity);
    }

    private async Task AddPaidMedicineChargeAsync(IsolatedFixture fx, long visitId, SeededRx rx)
    {
        Db.ChangeTracker.Clear();
        var prescription = await Db.Prescriptions.AsNoTracking().FirstAsync(p => p.Id == rx.Prescription.Id);
        var item = await Db.PrescriptionItems.AsNoTracking().FirstAsync(i => i.Id == rx.ItemIds[0]);
        await AddPaidMedicineChargeCoreAsync(fx, visitId, prescription, item, rx.Quantity);
    }

    private async Task AddPaidMedicineChargeCoreAsync(
        IsolatedFixture fx,
        long visitId,
        Prescription prescription,
        PrescriptionItem item,
        decimal quantity)
    {
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);
        var charge = VisitCharge.CreateMedicine(
            visitId,
            prescription.Id,
            item.Id,
            fx.MedicineId,
            10_000m,
            quantity,
            nowLocal);
        Db.VisitCharges.Add(charge);
        await Db.SaveChangesAsync();

        var payment = Payment.CreateForCharge(
            visitId,
            charge.Id,
            charge.UnitPrice ?? quantity * 10_000m,
            nowLocal,
            PaymentStatuses.Paid);
        payment.PaymentCode = $"MFMED-{charge.Id}";
        payment.PaymentMethod = PaymentMethods.VietQr;
        payment.PaidAt = nowLocal;
        Db.Payments.Add(payment);
        await Db.SaveChangesAsync();
    }

    private async Task CreateReservationAsync(IsolatedFixture fx, long visitId, SeededRx rx)
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<IStockReservationService>();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
        await service.ReconcileForPrepareAsync(
            fx.HospitalId,
            visitId,
            rx.Prescription.Id,
            [new StockReservationAllocation(rx.ItemIds[0], fx.MedicineId, fx.BatchId, rx.Quantity)],
            fx.PharmacistUserId,
            DateTime.UtcNow);
        await db.SaveChangesAsync();
    }

    private async Task PrepareAsync(IsolatedFixture fx, SeededRx rx)
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<IPrepareMedicinesService>();
        await service.PreparePrescriptionAsync(
            fx.PharmacistUserId,
            rx.Prescription.PrescriptionCode!,
            new PreparePrescriptionRequest(
                Items:
                [
                    new PrepareMedicineItemRequest(
                        rx.ItemIds[0],
                        fx.BatchId,
                        BatchCode: null,
                        PickedQuantity: rx.Quantity),
                ]));
    }

    private async Task AddPaidExamChargeAsync(IsolatedFixture fx, long visitId)
    {
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);
        var charge = VisitCharge.CreateExamination(visitId, fx.ServiceId, 150_000m, nowLocal);
        Db.VisitCharges.Add(charge);
        await Db.SaveChangesAsync();

        var payment = Payment.CreateForCharge(
            visitId,
            charge.Id,
            150_000m,
            nowLocal,
            PaymentStatuses.Paid);
        payment.PaidAt = nowLocal;
        Db.Payments.Add(payment);
        await Db.SaveChangesAsync();
        payment.PaymentCode = $"MF{payment.Id}";
        await Db.SaveChangesAsync();
    }

    private async Task MarkReservationExpiredInPastAsync(long prescriptionId, DateTime nowUtc)
    {
        Db.ChangeTracker.Clear();
        var reservation = await Db.MedicineStockReservations
            .SingleAsync(r => r.PrescriptionId == prescriptionId);
        reservation.ReservedAt = DateTime.SpecifyKind(nowUtc.AddHours(-2), DateTimeKind.Unspecified);
        reservation.ExpiresAt = DateTime.SpecifyKind(nowUtc.AddMinutes(-1), DateTimeKind.Unspecified);
        await Db.SaveChangesAsync();
    }

    private async Task CleanupAsync(IsolatedFixture fx)
    {
        Db.ChangeTracker.Clear();

        var visitIds = await Db.Visits
            .Where(v => v.PatientId == fx.PatientId)
            .Select(v => v.Id)
            .ToListAsync();

        var rxIds = await Db.Prescriptions
            .Where(p => p.VisitId.HasValue && visitIds.Contains(p.VisitId.Value))
            .Select(p => p.Id)
            .ToListAsync();

        if (rxIds.Count > 0)
        {
            await Db.MedicineStockReservations
                .Where(r => rxIds.Contains(r.PrescriptionId))
                .ExecuteDeleteAsync();
        }

        var dispenseIds = await Db.MedicationDispenses
            .Where(md => md.PrescriptionId.HasValue && rxIds.Contains(md.PrescriptionId.Value))
            .Select(md => md.Id)
            .ToListAsync();

        await Db.StockTransactions
            .Where(st => st.MedicineBatchId == fx.BatchId)
            .ExecuteDeleteAsync();

        if (dispenseIds.Count > 0)
        {
            await Db.DispenseItems
                .Where(di => di.DispenseId.HasValue && dispenseIds.Contains(di.DispenseId.Value))
                .ExecuteDeleteAsync();
            await Db.MedicationDispenses
                .Where(md => dispenseIds.Contains(md.Id))
                .ExecuteDeleteAsync();
        }

        if (rxIds.Count > 0)
        {
            await Db.PaymentAllocations
                .Where(a => a.VisitId != 0 && visitIds.Contains(a.VisitId))
                .ExecuteDeleteAsync();
            await Db.Payments
                .Where(p => p.VisitId.HasValue && visitIds.Contains(p.VisitId.Value))
                .ExecuteDeleteAsync();
            await Db.VisitCharges
                .Where(c => c.VisitId.HasValue && visitIds.Contains(c.VisitId.Value))
                .ExecuteDeleteAsync();
            await Db.PrescriptionItems
                .Where(pi => pi.PrescriptionId.HasValue && rxIds.Contains(pi.PrescriptionId.Value))
                .ExecuteDeleteAsync();
            await Db.Prescriptions
                .Where(p => rxIds.Contains(p.Id))
                .ExecuteDeleteAsync();
        }

        if (visitIds.Count > 0)
        {
            await Db.Visits
                .Where(v => visitIds.Contains(v.Id))
                .ExecuteDeleteAsync();
        }

        await Db.MedicineBatches.Where(b => b.Id == fx.BatchId).ExecuteDeleteAsync();
        await Db.Medicines.Where(m => m.Id == fx.MedicineId).ExecuteDeleteAsync();
        await Db.Patients.Where(p => p.Id == fx.PatientId).ExecuteDeleteAsync();
        await Db.Doctors.Where(d => d.Id == fx.DoctorId).ExecuteDeleteAsync();
        await Db.AuditLogs.Where(a => a.HospitalId == fx.HospitalId).ExecuteDeleteAsync();
        await Db.Staff
            .Where(s => s.Id == fx.PharmacistStaffId || s.Id == fx.DoctorStaffId)
            .ExecuteDeleteAsync();
        await Db.UserRoles
            .Where(ur => ur.UserId == fx.PharmacistUserId || ur.UserId == fx.DoctorUserId)
            .ExecuteDeleteAsync();
        await Db.Users
            .Where(u => u.Id == fx.PharmacistUserId || u.Id == fx.DoctorUserId)
            .ExecuteDeleteAsync();
        await Db.HospitalRooms.Where(r => r.Id == fx.RoomId).ExecuteDeleteAsync();
        await Db.Services.Where(s => s.Id == fx.ServiceId).ExecuteDeleteAsync();
        await Db.Departments.Where(d => d.Id == fx.DepartmentId).ExecuteDeleteAsync();
        await Db.Hospitals.Where(h => h.Id == fx.HospitalId).ExecuteDeleteAsync();
    }
}
