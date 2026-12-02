using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Diagnostic;

/// <summary>
/// Phiếu chỉ định CLS theo lượt khám cho bác sĩ in. Chỉ đọc dữ liệu charge/payment hiện có;
/// không tạo payment, không phát hành QR mới.
/// </summary>
public sealed class DiagnosticRequestSlipService : IDiagnosticRequestSlipService
{
    private const string ForbiddenMessage =
        "Bạn không có quyền xem phiếu chỉ định cận lâm sàng của lượt khám này.";

    private static readonly HashSet<string> AllowedRoles = new(StringComparer.OrdinalIgnoreCase)
    {
        RoleNames.Doctor,
        RoleNames.Reception,
        RoleNames.HospitalAdmin,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public DiagnosticRequestSlipService(
        IApplicationDbContext db,
        TimeProvider timeProvider)
    {
        _db = db;
        _timeProvider = timeProvider;
    }

    public async Task<DiagnosticRequestSlipDto> GetSlipAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (_, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);
        if (!roleCodes.Any(role => AllowedRoles.Contains(role)))
            throw new ForbiddenException(ForbiddenMessage);

        var parsed = VisitPaymentAccess.ParseVisitIdentifier(visitIdOrCode);
        var visit = await VisitPaymentAccess.FindVisitAsync(_db, parsed, ct)
            ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        if (hospitalIds.Count == 0)
            throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
        if (hospitalIds.Count > 1)
            throw new ConflictException(VisitPaymentAccess.HospitalConflictMessage);

        var hospitalId = hospitalIds.First();
        Doctor? actorDoctor = null;

        if (roleCodes.Contains(RoleNames.Doctor))
        {
            (_, actorDoctor) = await VisitPaymentAccess.RequireActiveDoctorStaffAsync(
                _db,
                actorUserId,
                ForbiddenMessage,
                ct);
            await VisitPaymentAccess.EnsureDoctorAssignedToVisitAsync(
                _db,
                actorDoctor,
                visit,
                hospitalId,
                ForbiddenMessage,
                ct);
        }
        else
        {
            var staff = await _db.Staff.AsNoTracking()
                .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
            if (staff is null ||
                !string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                staff.HospitalId != hospitalId)
            {
                throw new ForbiddenException(ForbiddenMessage);
            }
        }

        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;

        var orders = await _db.DiagnosticOrders.AsNoTracking()
            .Where(o => o.VisitId == visit.Id &&
                        (o.Status == null || o.Status.ToUpper() != "CANCELLED"))
            .OrderBy(o => o.SequenceNo ?? int.MaxValue)
            .ThenBy(o => o.OrderedAt)
            .ThenBy(o => o.Id)
            .ToListAsync(ct);

        var charges = await _db.VisitCharges.AsNoTracking()
            .Where(c => c.VisitId == visit.Id)
            .OrderBy(c => c.Id)
            .ToListAsync(ct);
        var activeCharges = charges
            .Where(c => VisitBillingReadModel.Normalize(c.Status) == VisitChargeStatuses.Active)
            .ToList();

        var payments = await _db.Payments.AsNoTracking()
            .Where(p => p.VisitId == visit.Id)
            .OrderByDescending(p => p.Id)
            .ToListAsync(ct);
        var allocations = await _db.PaymentAllocations.AsNoTracking()
            .Where(a => a.VisitId == visit.Id)
            .OrderByDescending(a => a.Id)
            .ToListAsync(ct);
        var (effectiveAllocations, _) =
            PaymentAllocationLookup.BuildEffectiveAllocations(visit.Id, payments, allocations);

        var serviceIds = orders
            .Where(o => o.ServiceId.HasValue)
            .Select(o => o.ServiceId!.Value)
            .Distinct()
            .ToList();
        var services = serviceIds.Count == 0
            ? new Dictionary<long, Service>()
            : await _db.Services.AsNoTracking()
                .Where(s => serviceIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct);

        var queues = await _db.QueueEntries.AsNoTracking()
            .Where(q => q.VisitId == visit.Id)
            .ToListAsync(ct);

        var pointIds = orders
            .Where(o => o.AssignedServicePointId.HasValue)
            .Select(o => o.AssignedServicePointId!.Value)
            .Concat(queues
                .SelectMany(q => new long?[] { q.ServicePointId, q.CurrentServicePointId })
                .Where(id => id.HasValue)
                .Select(id => id!.Value))
            .Distinct()
            .ToList();
        var points = pointIds.Count == 0
            ? new Dictionary<long, QueueServicePoint>()
            : await _db.QueueServicePoints.AsNoTracking()
                .Where(p => pointIds.Contains(p.Id))
                .ToDictionaryAsync(p => p.Id, ct);
        var roomIds = points.Values
            .Where(p => p.RoomId.HasValue)
            .Select(p => p.RoomId!.Value)
            .Distinct()
            .ToList();
        var rooms = roomIds.Count == 0
            ? new Dictionary<long, HospitalRoom>()
            : await _db.HospitalRooms.AsNoTracking()
                .Where(r => roomIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);

        Patient? patient = visit.PatientId.HasValue
            ? await _db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == visit.PatientId.Value, ct)
            : null;

        var diagnosticChargeIds = activeCharges
            .Where(c => c.DiagnosticOrderId.HasValue)
            .Select(c => c.Id)
            .ToHashSet();
        var activePendingQr = VisitBillingReadModel.FindActivePendingQr(
            effectiveAllocations.Where(a => diagnosticChargeIds.Contains(a.VisitChargeId)).ToList(),
            nowLocal);

        var items = new List<DiagnosticRequestSlipItemDto>(orders.Count);
        decimal totalAmount = 0m;
        decimal paidAmount = 0m;
        decimal amountDue = 0m;
        var hasWaived = false;

        foreach (var order in orders)
        {
            services.TryGetValue(order.ServiceId ?? 0, out var service);
            var charge = charges.FirstOrDefault(c => c.DiagnosticOrderId == order.Id);
            var settlement = VisitBillingReadModel.Resolve(
                charge,
                effectiveAllocations,
                activeCharges,
                payments,
                nowLocal);

            if (charge?.UnitPrice is decimal chargeAmount)
                totalAmount += chargeAmount;

            if (settlement.Status == VisitJourneyDiagnosticPaymentStatuses.Paid)
                paidAmount += charge?.UnitPrice ?? 0m;
            else if (settlement.Status == VisitJourneyDiagnosticPaymentStatuses.Waived)
                hasWaived = true;
            else if (settlement.Status == VisitJourneyDiagnosticPaymentStatuses.Unpaid ||
                     settlement.Status == VisitJourneyDiagnosticPaymentStatuses.PaymentPending)
                amountDue += charge?.UnitPrice ?? 0m;

            var queue = queues.FirstOrDefault(q =>
                q.DiagnosticOrderId == order.Id ||
                (order.QueueEntryId.HasValue && q.Id == order.QueueEntryId.Value));
            var pointId = queue?.CurrentServicePointId
                ?? queue?.ServicePointId
                ?? order.AssignedServicePointId;
            points.TryGetValue(pointId ?? 0, out var point);
            var room = point?.RoomId is long roomId
                ? rooms.GetValueOrDefault(roomId)
                : null;

            var orderStatus = VisitBillingReadModel.Normalize(order.Status);
            items.Add(new DiagnosticRequestSlipItemDto(
                OrderId: order.Id,
                OrderCode: order.OrderCode,
                SequenceNo: order.SequenceNo,
                ServiceId: service?.Id ?? order.ServiceId ?? 0,
                ServiceCode: service?.ServiceCode ?? string.Empty,
                ServiceName: service?.Name ?? string.Empty,
                DiagnosticGroup: service?.DiagnosticGroup,
                RoomCode: room?.RoomCode,
                RoomName: room?.Name ?? point?.Name,
                RoomLocation: room?.Location,
                Amount: charge?.UnitPrice ?? 0m,
                PaymentStatus: settlement.Status,
                PaymentStatusLabel: VisitBillingReadModel.PaymentStatusLabel(settlement.Status),
                HasQr: settlement.HasQr,
                PaymentCode: settlement.PaymentCode));
        }

        var paymentStatus = amountDue <= 0m
            ? (items.Count == 0 ? "NO_CHARGE" : hasWaived ? "WAIVED" : "PAID")
            : activePendingQr is not null
                ? VisitJourneyDiagnosticPaymentStatuses.PaymentPending
                : VisitJourneyDiagnosticPaymentStatuses.Unpaid;

        var payment = await BuildPaymentAsync(
            visit,
            hospitalId,
            totalAmount,
            paidAmount,
            amountDue,
            paymentStatus,
            activePendingQr,
            nowLocal,
            nowUtc,
            ct);

        var doctorDisplay = await ResolveDoctorDisplayAsync(visit, orders, actorDoctor, ct);

        return new DiagnosticRequestSlipDto(
            VisitId: visit.Id,
            VisitCode: string.IsNullOrWhiteSpace(visit.VisitCode) ? $"#{visit.Id}" : visit.VisitCode!.Trim(),
            PatientId: patient?.Id ?? visit.PatientId,
            PatientCode: patient?.PatientCode,
            PatientName: patient?.FullName,
            PatientDateOfBirth: patient?.DateOfBirth,
            PatientGender: patient?.Gender,
            AssignedDoctorDisplay: doctorDisplay,
            GeneratedAtUtc: _timeProvider.GetUtcNow().UtcDateTime,
            Orders: items,
            Payment: payment);
    }

    private async Task<DiagnosticRequestSlipPaymentDto> BuildPaymentAsync(
        Visit visit,
        long hospitalId,
        decimal totalAmount,
        decimal paidAmount,
        decimal amountDue,
        string status,
        Payment? activePendingQr,
        DateTime nowLocal,
        DateTime nowUtc,
        CancellationToken ct)
    {
        string? qrPayload = null;
        string? bankBin = null;
        string? accountNumber = null;
        string? accountName = null;

        if (activePendingQr?.PaymentCode is string paymentCode)
        {
            try
            {
                var account = await VietQrAccountPolicyReader.ReadAsync(_db, hospitalId, nowUtc, ct);
                var hospital = await _db.Hospitals.AsNoTracking()
                    .FirstOrDefaultAsync(h => h.Id == hospitalId, ct);
                var merchant = VietQrPayloadBuilder.MerchantName(hospital?.Name);
                qrPayload = VietQrPayloadBuilder.Build(
                    account,
                    activePendingQr.Amount ?? amountDue,
                    paymentCode,
                    merchant);
                bankBin = account.Bin;
                accountNumber = account.AccountNumber;
                accountName = account.AccountName;
            }
            catch (ConflictException)
            {
                // Cơ sở chưa cấu hình VietQR: phiếu vẫn in được, chỉ không kèm payload QR.
            }
        }

        DateTime? expiresAtLocal = activePendingQr is null
            ? null
            : (activePendingQr.CreatedAt ?? nowLocal)
                .AddMinutes(GenerateQrPaymentService.PendingExpiryMinutes);

        return new DiagnosticRequestSlipPaymentDto(
            TotalAmount: totalAmount,
            PaidAmount: paidAmount,
            AmountDue: amountDue,
            Status: status,
            StatusLabel: status switch
            {
                "PAID" => "Đã thanh toán đủ",
                VisitJourneyDiagnosticPaymentStatuses.PaymentPending => "Chờ thanh toán qua QR",
                VisitJourneyDiagnosticPaymentStatuses.Waived => "Miễn phí",
                "NO_CHARGE" => "Không có khoản phí",
                _ => "Chưa thanh toán",
            },
            PaymentCode: activePendingQr?.PaymentCode,
            QrPayload: qrPayload,
            BankBin: bankBin,
            AccountNumber: accountNumber,
            AccountName: accountName,
            TransferContent: activePendingQr?.PaymentCode,
            ExpiresAtLocal: expiresAtLocal);
    }

    private async Task<string?> ResolveDoctorDisplayAsync(
        Visit visit,
        IReadOnlyList<DiagnosticOrder> orders,
        Doctor? actorDoctor,
        CancellationToken ct)
    {
        var doctorId = visit.AssignedDoctorId
            ?? orders.Select(o => o.OrderingDoctorId).FirstOrDefault(id => id.HasValue)
            ?? actorDoctor?.Id;
        if (!doctorId.HasValue)
            return null;

        var doctor = await _db.Doctors.AsNoTracking()
            .Include(d => d.Staff)
            .FirstOrDefaultAsync(d => d.Id == doctorId.Value, ct);
        if (doctor is null)
            return null;

        var title = string.IsNullOrWhiteSpace(doctor.ProfessionalTitle) ? "BS" : doctor.ProfessionalTitle.Trim();
        var name = doctor.Staff?.FullName ?? doctor.DoctorCode;
        return DoctorCatalogService.FormatDisplayName(name, title);
    }
}
