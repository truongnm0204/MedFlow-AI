using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

public sealed class PharmacyDispenseContextService : IPharmacyDispenseContextService
{
    public const string StepReviewPayment = "review-payment";
    public const string StepPrepareFefo = "prepare-fefo";
    public const string StepVerifyCounsel = "verify-counsel";
    public const string StepConfirmDispense = "confirm-dispense";

    public const string ReasonPaymentRequired = "PAYMENT_REQUIRED";
    public const string ReasonUnpricedMedicine = "UNPRICED_MEDICINE";
    public const string ReasonHoldExpired = "HOLD_EXPIRED";
    public const string ReasonStockShortage = "STOCK_SHORTAGE";
    public const string ReasonNotPrepared = "NOT_PREPARED";
    public const string ReasonAlreadyDispensed = "ALREADY_DISPENSED";

    private const string UnknownShelfLocation = "Chưa cập nhật";

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IPharmacyAccessGuard _accessGuard;
    private readonly IPrescriptionPaymentSummaryReader _paymentReader;

    public PharmacyDispenseContextService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IPharmacyAccessGuard? accessGuard = null,
        IPrescriptionPaymentSummaryReader? paymentReader = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _accessGuard = accessGuard ?? new PharmacyAccessGuard(db);
        _paymentReader = paymentReader ?? new PrescriptionPaymentSummaryReader(db);
    }

    public async Task<PharmacyDispenseContextDto> GetContextAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã hoặc định danh đơn thuốc không được để trống.");
        }

        var trimmed = idOrCode.Trim();
        if (trimmed.Length > 100)
        {
            throw new ValidationException("Mã hoặc định danh đơn thuốc không được vượt quá 100 ký tự.");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocalUnspecified = DateTime.SpecifyKind(nowUtc, DateTimeKind.Unspecified);
        var today = HospitalClock.GetToday(_timeProvider);
        var access = await _accessGuard.RequireAsync(actorUserId, PermissionCodes.MedicineDispense, nowUtc, ct);

        var record = await ResolveAsync(trimmed, access.HospitalId, ct);
        var prescription = record.Prescription;
        var visit = record.Visit;
        var patient = record.Patient;

        EnsureVisitActive(visit);

        var items = await (
            from pi in _db.PrescriptionItems.AsNoTracking()
            join m in _db.Medicines.AsNoTracking() on pi.MedicineId equals (long?)m.Id
            where pi.PrescriptionId == prescription.Id && m.HospitalId == access.HospitalId
            orderby pi.Id
            select new ContextItemRow
            {
                Item = pi,
                Medicine = m,
            }).ToListAsync(ct);

        if (items.Count == 0)
        {
            throw new NotFoundException("PrescriptionItems", prescription.Id);
        }

        var latestDispense = await _db.MedicationDispenses.AsNoTracking()
            .Where(md => md.PrescriptionId == prescription.Id)
            .OrderByDescending(md => md.DispensedAt ?? md.PreparedAt)
            .ThenByDescending(md => md.Id)
            .FirstOrDefaultAsync(ct);

        var dispenseItems = latestDispense is null
            ? new List<DispenseItem>()
            : await _db.DispenseItems.AsNoTracking()
                .Where(di => di.DispenseId == latestDispense.Id)
                .OrderBy(di => di.Id)
                .ToListAsync(ct);

        var dispenseItemsByPrescriptionItem = dispenseItems
            .Where(di => di.PrescriptionItemId.HasValue)
            .GroupBy(di => di.PrescriptionItemId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var medicineIds = items.Select(x => x.Medicine.Id).Distinct().ToList();
        var batches = await _db.MedicineBatches.AsNoTracking()
            .Where(b => b.MedicineId.HasValue && medicineIds.Contains(b.MedicineId.Value))
            .OrderBy(b => b.ExpiryDate)
            .ThenBy(b => b.Id)
            .ToListAsync(ct);

        var batchIds = batches.Select(b => b.Id).ToList();
        var reservedByOtherPrescriptions = batchIds.Count == 0
            ? new Dictionary<long, decimal>()
            : (await _db.MedicineStockReservations.AsNoTracking()
                .Where(r =>
                    batchIds.Contains(r.MedicineBatchId) &&
                    r.Status == StockReservationStatuses.Active &&
                    (r.IsPaidHold || r.ExpiresAt > nowLocalUnspecified) &&
                    r.PrescriptionId != prescription.Id)
                .GroupBy(r => r.MedicineBatchId)
                .Select(g => new { BatchId = g.Key, Quantity = g.Sum(x => x.Quantity) })
                .ToListAsync(ct))
                .ToDictionary(x => x.BatchId, x => x.Quantity);

        var reservations = await _db.MedicineStockReservations.AsNoTracking()
            .Where(r => r.PrescriptionId == prescription.Id && r.Status == StockReservationStatuses.Active)
            .OrderBy(r => r.Id)
            .ToListAsync(ct);

        var paymentSummaries = await _paymentReader.LoadAsync([prescription.Id], ct);
        var payment = paymentSummaries.GetValueOrDefault(prescription.Id)
            ?? new PharmacyPaymentSummaryDto(
                PrescriptionPaymentSummaryReader.StatusUnpriced, 0m, 0m, 0m, true,
                PrescriptionPaymentSummaryReader.CurrencyVnd, null, null, 0, 0);

        var effectiveStatus = ResolveEffectiveStatus(prescription.Status, latestDispense?.Status);
        var dispensed = effectiveStatus == "DISPENSED";

        var batchesByMedicine = batches
            .Where(b => b.MedicineId.HasValue)
            .GroupBy(b => b.MedicineId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var itemDtos = new List<PharmacyDispenseItemDto>(items.Count);
        var shortages = new List<PharmacyDispenseStockShortageDto>();
        var preparedComplete = true;

        foreach (var row in items)
        {
            var item = row.Item;
            var medicine = row.Medicine;
            var prescribedQuantity = item.PrescribedQuantity ?? 0m;
            var unit = medicine.DispensingUnit ?? item.SingleDoseUnit ?? "viên";

            batchesByMedicine.TryGetValue(medicine.Id, out var medicineBatches);
            medicineBatches ??= [];

            var candidates = medicineBatches
                .Select(b =>
                {
                    var available = Math.Max(0m, (b.QuantityOnHand ?? 0m) - reservedByOtherPrescriptions.GetValueOrDefault(b.Id));
                    var expired = b.ExpiryDate.HasValue && b.ExpiryDate.Value <= today;
                    var selectable = b.IsBlocked != true && !expired && available > 0m;
                    var blockReason = b.IsBlocked == true
                        ? "BATCH_BLOCKED"
                        : expired
                            ? "BATCH_EXPIRED"
                            : available <= 0m
                                ? "INSUFFICIENT_STOCK"
                                : null;
                    return new { Batch = b, Available = available, Selectable = selectable, BlockReason = blockReason };
                })
                .OrderBy(x => x.Batch.ExpiryDate)
                .ThenBy(x => x.Batch.Id)
                .ToList();

            var suggested = new List<PharmacyFefoSuggestedAllocationDto>();
            var remaining = prescribedQuantity;
            foreach (var candidate in candidates.Where(x => x.Selectable && x.Batch.ExpiryDate.HasValue))
            {
                if (remaining <= 0m)
                {
                    break;
                }

                var take = Math.Min(remaining, candidate.Available);
                if (take <= 0m)
                {
                    continue;
                }

                suggested.Add(new PharmacyFefoSuggestedAllocationDto(
                    MedicineBatchId: candidate.Batch.Id,
                    BatchCode: candidate.Batch.BatchNumber ?? $"LO-{candidate.Batch.Id}",
                    Quantity: take,
                    ExpiryDate: candidate.Batch.ExpiryDate!.Value,
                    IsFefoRecommended: true));
                remaining -= take;
            }

            var totalAvailable = candidates.Sum(x => x.Available);
            if (remaining > 0m)
            {
                shortages.Add(new PharmacyDispenseStockShortageDto(
                    PrescriptionItemId: item.Id,
                    MedicineId: medicine.Id,
                    MedicineName: medicine.Name,
                    RequiredQuantity: prescribedQuantity,
                    AvailableQuantity: Math.Max(0m, prescribedQuantity - remaining),
                    Unit: unit,
                    ReasonCode: candidates.Count == 0 ? "NO_BATCH" : "INSUFFICIENT_STOCK"));
            }

            var availableBatchDtos = candidates.Select(x => new PharmacyAvailableBatchDto(
                MedicineBatchId: x.Batch.Id,
                BatchCode: x.Batch.BatchNumber ?? $"LO-{x.Batch.Id}",
                ExpiryDate: x.Batch.ExpiryDate,
                AvailableStock: x.Available,
                ShelfLocation: UnknownShelfLocation,
                IsFefoRecommended: suggested.Count > 0 && suggested[0].MedicineBatchId == x.Batch.Id,
                IsSelectable: x.Selectable,
                BlockReason: x.BlockReason)).ToList();

            dispenseItemsByPrescriptionItem.TryGetValue(item.Id, out var preparedRows);
            preparedRows ??= [];
            var preparedQuantity = preparedRows.Count > 0
                ? preparedRows.Sum(di => di.PlannedQuantity ?? 0m)
                : (decimal?)null;
            var selectedBatches = preparedRows
                .Where(di => di.MedicineBatchId.HasValue)
                .Select(di => di.MedicineBatchId!.Value)
                .Distinct()
                .ToList();
            var selectedBatchId = selectedBatches.Count == 1 ? selectedBatches[0] : (long?)null;
            var selectedBatchCode = selectedBatchId.HasValue
                ? batches.FirstOrDefault(b => b.Id == selectedBatchId.Value)?.BatchNumber
                : null;

            if (preparedRows.Count == 0 || preparedQuantity.GetValueOrDefault() < prescribedQuantity)
            {
                preparedComplete = false;
            }

            // Instructions first, then the structured schedule fields, so step 1 shows how to take the
            // medicine instead of an empty placeholder.
            var usageInstruction = item.Instructions?.Trim();
            if (string.IsNullOrWhiteSpace(usageInstruction))
            {
                usageInstruction = item.DoseScheduleText?.Trim();
            }
            if (string.IsNullOrWhiteSpace(usageInstruction))
            {
                usageInstruction = item.Frequency?.Trim();
            }
            if (string.IsNullOrWhiteSpace(usageInstruction))
            {
                usageInstruction = null;
            }

            itemDtos.Add(new PharmacyDispenseItemDto(
                PrescriptionItemId: item.Id,
                MedicineId: medicine.Id,
                MedicineCode: medicine.MedicineCode,
                MedicineName: medicine.Name,
                Strength: medicine.Strength,
                DosageForm: medicine.DosageForm,
                Unit: unit,
                PrescribedQuantity: prescribedQuantity,
                PreparedQuantity: preparedQuantity,
                SelectedBatchId: selectedBatchId,
                SelectedBatchCode: selectedBatchCode,
                SuggestedAllocations: suggested,
                AvailableBatches: availableBatchDtos,
                CanSelect: availableBatchDtos.Any(b => b.IsSelectable),
                DisabledReason: availableBatchDtos.Any(b => b.IsSelectable)
                    ? null
                    : "Không có lô thuốc khả dụng (hết tồn/hết hạn/bị khóa).",
                UsageInstruction: usageInstruction));
        }

        if (items.Any(x => (x.Item.PrescribedQuantity ?? 0m) <= 0m))
        {
            preparedComplete = false;
        }

        var stockSufficient = shortages.Count == 0;
        var activeReservations = reservations.Where(r => r.Status == StockReservationStatuses.Active).ToList();
        var reservationActive = activeReservations.Count > 0;
        var reservationPaidHold = activeReservations.Any(r => r.IsPaidHold);
        var reservationExpiresAt = activeReservations.Count > 0
            ? activeReservations.Min(r => r.ExpiresAt)
            : (DateTime?)null;
        var holdExpired = !dispensed &&
                          preparedComplete &&
                          (!reservationActive ||
                           (!reservationPaidHold &&
                            reservationExpiresAt.HasValue &&
                            reservationExpiresAt.Value <= nowLocalUnspecified));

        var isPaid = payment.Status == PrescriptionPaymentSummaryReader.StatusPaid;
        var isUnpriced = payment.Status == PrescriptionPaymentSummaryReader.StatusUnpriced;
        var unpricedNames = isUnpriced
            ? await DescribeUnpricedMedicinesAsync(items.Select(x => x.Item).ToList(), prescription.Id, ct)
            : [];
        var canCollectPayment = !dispensed &&
                                !isUnpriced &&
                                payment.Status is PrescriptionPaymentSummaryReader.StatusUnpaid or PrescriptionPaymentSummaryReader.StatusPartial &&
                                access.PermissionCodes.Contains(PermissionCodes.PaymentCollect);
        var canPrepare = !dispensed && isPaid && effectiveStatus is "PENDING" or "PREPARING";
        var canDispense = !dispensed &&
                          isPaid &&
                          effectiveStatus == "READY" &&
                          preparedComplete &&
                          stockSufficient &&
                          !holdExpired;

        var steps = BuildSteps(
            isPaid,
            isUnpriced,
            preparedComplete,
            stockSufficient,
            reservationActive,
            holdExpired,
            dispensed,
            effectiveStatus,
            unpricedNames);

        var (blockedCode, blockedMessage) = ResolveBlockedReason(
            dispensed, isUnpriced, isPaid, preparedComplete, effectiveStatus, reservationActive, holdExpired, stockSufficient, unpricedNames);

        // Existing pharmacy rule: PHARMACY_FEFO_OVERRIDE (migration 039 grants it to PHARMACY_STAFF
        // scoped to the staff member's own hospital by the access guard). Override is meaningless once
        // the order is closed or when there is not enough stock to allocate at all.
        var rawPrescriptionStatus = prescription.Status?.Trim().ToUpperInvariant();
        var rawDispenseStatus = latestDispense?.Status?.Trim().ToUpperInvariant();
        var closedForOverride = dispensed ||
                                rawPrescriptionStatus == "NOT_COLLECTED" ||
                                rawDispenseStatus == "NOT_COLLECTED";
        var canOverrideFefo = !closedForOverride &&
                              stockSufficient &&
                              access.PermissionCodes.Contains(PermissionCodes.PharmacyFefoOverride);

        return new PharmacyDispenseContextDto(
            PrescriptionId: prescription.Id,
            PrescriptionCode: prescription.PrescriptionCode ?? $"RX-{prescription.Id:D6}",
            VisitId: visit.Id,
            VisitCode: visit.VisitCode ?? $"VIS-{visit.Id:D6}",
            Patient: new PharmacyDispenseContextPatientDto(
                PatientId: patient.Id,
                PatientCode: patient.PatientCode,
                FullName: patient.FullName,
                Gender: patient.Gender,
                DateOfBirth: patient.DateOfBirth,
                Age: patient.DateOfBirth.HasValue ? Math.Max(0, today.Year - patient.DateOfBirth.Value.Year) : 0,
                Phone: patient.Phone),
            DoctorName: record.DoctorName,
            DepartmentRoom: record.DepartmentRoom,
            PrescribedAt: prescription.IssuedAt ?? prescription.CreatedAt,
            Status: effectiveStatus,
            Payment: payment,
            Reservation: new PharmacyDispenseReservationDto(
                Active: reservationActive,
                IsPaidHold: reservationPaidHold,
                ExpiresAt: reservationExpiresAt,
                RemainingSeconds: reservationActive && reservationExpiresAt.HasValue
                    ? Math.Max(0, (int)(reservationExpiresAt.Value - nowLocalUnspecified).TotalSeconds)
                    : null,
                HoldMinutes: StockReservationPolicy.HoldMinutes),
            Stock: new PharmacyDispenseStockDto(stockSufficient, shortages),
            Items: itemDtos,
            Steps: steps,
            Flags: new PharmacyDispenseFlagsDto(canCollectPayment, canPrepare, canDispense),
            BlockedReasonCode: blockedCode,
            BlockedReasonMessage: blockedMessage,
            GeneratedAtUtc: nowUtc,
            CanOverrideFefo: canOverrideFefo);
    }

    private async Task<ResolvedContext> ResolveAsync(string idOrCode, long hospitalId, CancellationToken ct)
    {
        var isNumeric = long.TryParse(idOrCode, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedId) &&
                        parsedId > 0;
        var upper = idOrCode.ToUpperInvariant();

        var query =
            from p in _db.Prescriptions.AsNoTracking()
            join v in _db.Visits.AsNoTracking() on p.VisitId equals (long?)v.Id
            join pt in _db.Patients.AsNoTracking() on v.PatientId equals (long?)pt.Id
            from room in _db.HospitalRooms.AsNoTracking().Where(r => r.Id == v.ExaminationRoomId).DefaultIfEmpty()
            from assignedDoctor in _db.Doctors.AsNoTracking().Where(d => d.Id == v.AssignedDoctorId).DefaultIfEmpty()
            from prescribingDoctor in _db.Doctors.AsNoTracking().Where(d => d.Id == p.PrescribingDoctorId).DefaultIfEmpty()
            from prescribingStaff in _db.Staff.AsNoTracking()
                .Where(s => _db.Doctors.Any(d => d.Id == p.PrescribingDoctorId && d.StaffId == s.Id))
                .DefaultIfEmpty()
            from department in _db.Departments.AsNoTracking()
                .Where(dept => dept.Id == (room != null ? room.DepartmentId : null))
                .DefaultIfEmpty()
            where (isNumeric
                      ? p.Id == parsedId || (p.PrescriptionCode != null && p.PrescriptionCode.ToUpper() == upper)
                      : p.PrescriptionCode != null && p.PrescriptionCode.ToUpper() == upper)
            where (room != null && room.HospitalId == hospitalId) ||
                  (assignedDoctor != null && assignedDoctor.HospitalId == hospitalId) ||
                  (prescribingDoctor != null && prescribingDoctor.HospitalId == hospitalId)
            where p.FulfillmentChoice == null ||
                  p.FulfillmentChoice!.ToUpper() == "HOSPITAL" ||
                  p.FulfillmentChoice!.ToUpper() == "HOSPITAL_PHARMACY"
            select new
            {
                Prescription = p,
                Visit = v,
                Patient = pt,
                Room = room,
                Department = department,
                PrescribingDoctor = prescribingDoctor,
                PrescribingStaff = prescribingStaff,
            };

        var record = await query.OrderByDescending(x => x.Prescription.Id).FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException("Prescription", idOrCode);

        if (string.Equals(record.Prescription.Status, "DRAFT", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(record.Prescription.Status, "CANCELLED", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Đơn thuốc chưa phát hành hoặc đã bị hủy, không thể thao tác tại nhà thuốc.");
        }

        var isSuperseded = await _db.Prescriptions.AsNoTracking().AnyAsync(replacement =>
            replacement.ReplacesPrescriptionId == record.Prescription.Id &&
            replacement.Status != null &&
            replacement.Status!.ToUpper() != "CANCELLED", ct);
        if (isSuperseded)
        {
            throw new ConflictException("Đơn thuốc đã bị thay thế bởi đơn thuốc mới hơn.");
        }

        var doctorName = PharmacyDisplayHelper.FormatDoctorName(
            record.PrescribingDoctor,
            record.PrescribingStaff,
            fallback: null);
        var roomLabel = record.Room is null
            ? null
            : (!string.IsNullOrWhiteSpace(record.Room.RoomCode) ? record.Room.RoomCode : record.Room.Name);
        var deptLabel = record.Department?.Name;
        var departmentRoom = !string.IsNullOrWhiteSpace(roomLabel) && !string.IsNullOrWhiteSpace(deptLabel)
            ? $"{roomLabel} • {deptLabel}"
            : (!string.IsNullOrWhiteSpace(deptLabel) ? deptLabel : roomLabel);

        return new ResolvedContext(record.Prescription, record.Visit, record.Patient, doctorName, departmentRoom);
    }

    private async Task<IReadOnlyList<string>> DescribeUnpricedMedicinesAsync(
        IReadOnlyList<PrescriptionItem> items,
        long prescriptionId,
        CancellationToken ct)
    {
        try
        {
            var charges = await _db.VisitCharges.AsNoTracking()
                .Where(c => c.PrescriptionId == prescriptionId)
                .Where(c => c.ChargeType != null && c.ChargeType.ToUpper() == "MEDICINE")
                .Where(c => c.Status == null || c.Status.ToUpper() == "ACTIVE")
                .OrderBy(c => c.Id)
                .ToListAsync(ct);

            return await MedicinePricingGuard.DescribeUnpricedAsync(_db, items, charges, ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private static IReadOnlyList<PharmacyDispenseStepDto> BuildSteps(
        bool isPaid,
        bool isUnpriced,
        bool preparedComplete,
        bool stockSufficient,
        bool reservationActive,
        bool holdExpired,
        bool dispensed,
        string effectiveStatus,
        IReadOnlyList<string> unpricedNames)
    {
        var unpricedLabel = string.Join(", ", unpricedNames);

        (string? Code, string? Message) reviewReason = isPaid
            ? (null, null)
            : dispensed
                ? (ReasonAlreadyDispensed, "Đơn thuốc đã được phát đủ.")
                : isUnpriced
                    ? (ReasonUnpricedMedicine, $"Đơn thuốc chưa có đủ giá thuốc cho: {unpricedLabel}. Không thể thu tiền.")
                    : (ReasonPaymentRequired, "Chưa thanh toán đủ tiền thuốc của đơn tại quầy thuốc.");

        (string? Code, string? Message) prepareReason = (isPaid || dispensed)
            ? (!stockSufficient
                ? (ReasonStockShortage, "Không đủ tồn kho khả dụng để soạn đủ đơn.")
                : !preparedComplete
                    ? (ReasonNotPrepared, "Chưa xác nhận soạn đủ thuốc và chọn lô FEFO.")
                    : (null, null))
            : (isUnpriced ? ReasonUnpricedMedicine : ReasonPaymentRequired,
                isUnpriced ? $"Chưa thể soạn vì thuốc chưa có giá: {unpricedLabel}." : "Phải thu đủ tiền thuốc trước khi soạn.");

        (string? Code, string? Message) verifyReason = !preparedComplete
            ? (ReasonNotPrepared, "Đơn chưa được soạn đủ 100% số lượng.")
            : (null, null);

        (string? Code, string? Message) confirmReason = dispensed
            ? (ReasonAlreadyDispensed, "Đơn thuốc đã được phát đủ.")
            : isUnpriced
                ? (ReasonUnpricedMedicine, $"Thuốc chưa có giá: {unpricedLabel}; không được coi là miễn phí.")
                : !isPaid
                    ? (ReasonPaymentRequired, "Chưa thanh toán đủ tiền thuốc của đơn.")
                    : !preparedComplete
                        ? (ReasonNotPrepared, "Đơn chưa được soạn đủ trước khi bàn giao.")
                        : effectiveStatus != "READY"
                            ? (ReasonNotPrepared, "Đơn chưa ở trạng thái Sẵn sàng phát.")
                            : !reservationActive || holdExpired
                                ? (ReasonHoldExpired, "Thời gian giữ thuốc đã hết; cần soạn lại.")
                                : !stockSufficient
                                    ? (ReasonStockShortage, "Không đủ tồn kho/lô hợp lệ để phát.")
                                    : (null, null);

        return
        [
            new PharmacyDispenseStepDto(
                StepReviewPayment,
                "Xác nhận thanh toán tiền thuốc",
                dispensed || isPaid ? "COMPLETED" : "CURRENT",
                CanEnter: true,
                CanProceed: isPaid || dispensed,
                reviewReason.Item2,
                reviewReason.Item1),
            new PharmacyDispenseStepDto(
                StepPrepareFefo,
                "Soạn thuốc & chọn lô FEFO",
                preparedComplete ? "COMPLETED" : isPaid ? "CURRENT" : "PENDING",
                CanEnter: dispensed || isPaid,
                CanProceed: (dispensed || isPaid) && stockSufficient && preparedComplete,
                prepareReason.Item2,
                prepareReason.Item1),
            new PharmacyDispenseStepDto(
                StepVerifyCounsel,
                "Đối chiếu & tư vấn sử dụng thuốc",
                dispensed ? "COMPLETED" : preparedComplete ? "CURRENT" : "PENDING",
                CanEnter: preparedComplete,
                CanProceed: preparedComplete,
                verifyReason.Item2,
                verifyReason.Item1),
            new PharmacyDispenseStepDto(
                StepConfirmDispense,
                "Xác nhận bàn giao thuốc",
                dispensed ? "COMPLETED" : preparedComplete && isPaid ? "CURRENT" : "PENDING",
                CanEnter: preparedComplete && isPaid && effectiveStatus == "READY" && !dispensed,
                CanProceed: confirmReason.Item1 is null,
                confirmReason.Item2,
                confirmReason.Item1),
        ];
    }

    private static (string? Code, string? Message) ResolveBlockedReason(
        bool dispensed,
        bool isUnpriced,
        bool isPaid,
        bool preparedComplete,
        string effectiveStatus,
        bool reservationActive,
        bool holdExpired,
        bool stockSufficient,
        IReadOnlyList<string> unpricedNames)
    {
        if (dispensed)
        {
            return (ReasonAlreadyDispensed, "Đơn thuốc đã được phát đủ.");
        }

        if (isUnpriced)
        {
            var names = string.Join(", ", unpricedNames);
            return (ReasonUnpricedMedicine, $"Đơn thuốc thiếu giá thuốc cho: {names}; không thể thu tiền hoặc phát thuốc.");
        }

        if (!isPaid)
        {
            return (ReasonPaymentRequired, "Chưa thanh toán đủ tiền thuốc của đơn tại quầy thuốc.");
        }

        if (!preparedComplete)
        {
            return (ReasonNotPrepared, "Đơn thuốc chưa được soạn đủ trước khi bàn giao.");
        }

        if (effectiveStatus != "READY")
        {
            return (ReasonNotPrepared, "Đơn thuốc chưa ở trạng thái Sẵn sàng phát.");
        }

        if (!reservationActive || holdExpired)
        {
            return (ReasonHoldExpired, "Thời gian giữ thuốc 60 phút đã hết; cần soạn lại.");
        }

        if (!stockSufficient)
        {
            return (ReasonStockShortage, "Không đủ tồn kho khả dụng để phát thuốc.");
        }

        return (null, null);
    }

    private static string ResolveEffectiveStatus(string? prescriptionStatus, string? dispenseStatus)
    {
        var rx = prescriptionStatus?.Trim().ToUpperInvariant();
        var disp = dispenseStatus?.Trim().ToUpperInvariant();

        if (rx == "DISPENSED" || disp is "DISPENSED" or "COMPLETED")
        {
            return "DISPENSED";
        }

        if (rx == "READY" || disp is "READY" or "PREPARED")
        {
            return "READY";
        }

        if (rx == "PREPARING" || disp is "PREPARING" or "IN_PROGRESS")
        {
            return "PREPARING";
        }

        return "PENDING";
    }

    private static void EnsureVisitActive(Visit visit)
    {
        var status = visit.Status?.Trim().ToUpperInvariant();
        if (status is "CANCELLED" or "NO_SHOW")
        {
            throw new ConflictException("Lượt khám đã hủy hoặc không đến, không thể thao tác tại nhà thuốc.");
        }
    }

    private sealed record ResolvedContext(
        Prescription Prescription,
        Visit Visit,
        Patient Patient,
        string? DoctorName,
        string? DepartmentRoom);

    private sealed class ContextItemRow
    {
        public PrescriptionItem Item { get; set; } = new();
        public Medicine Medicine { get; set; } = new();
    }
}
