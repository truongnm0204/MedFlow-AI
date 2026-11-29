using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Payments;

/// <summary>
/// Payment receipt projection (#875, BF-04 CL-8 / UC Print Payment Receipt).
/// Derived on demand from the PAID payment and its PAID allocations: no receipt row is persisted,
/// so the printed document always reflects the immutable payment ledger.
/// View/print are audited; nothing is mutated.
/// </summary>
public sealed class PaymentReceiptService : IPaymentReceiptService
{
    public const string ViewedAuditAction = "PAYMENT_RECEIPT_VIEWED";
    public const string PrintedAuditAction = "PAYMENT_RECEIPT_PRINTED";
    public const string EntityType = "PAYMENT";

    public const string ForbiddenMessage = "Bạn không có quyền xem biên nhận của lượt khám này.";
    public const string StaffMissingHospitalMessage = "Tài khoản nhân sự chưa được gán cơ sở y tế.";
    public const string InactiveStaffMessage = "Hồ sơ nhân sự của người dùng hiện không ở trạng thái hoạt động.";
    public const string InactiveHospitalMessage = "Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.";
    public const string PaymentNotFoundMessage = "Không tìm thấy giao dịch thanh toán của lượt khám.";
    public const string PaymentNotPaidMessage = "Chỉ có thể xem/in biên nhận cho giao dịch đã thanh toán (PAID).";
    public const string InvalidPaymentIdentifierMessage = "Mã giao dịch thanh toán không hợp lệ.";
    public const string ReceiptKindCash = "CASH_RECEIPT";
    public const string ReceiptKindTransfer = "TRANSFER_RECEIPT";
    public const string CurrencyVnd = "VND";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private static readonly string[] AllowedStaffPermissions =
    [
        PermissionCodes.PaymentView,
        PermissionCodes.PaymentCollect,
        PermissionCodes.PatientCheckin,
        PermissionCodes.HospitalConfig,
    ];

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public PaymentReceiptService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public Task<PaymentReceiptDto> GetReceiptAsync(
        long actorUserId,
        string visitIdOrCode,
        string paymentIdOrCode,
        string? ipAddress = null,
        CancellationToken ct = default)
        => BuildAsync(actorUserId, visitIdOrCode, paymentIdOrCode, printed: false, ipAddress, ct);

    public Task<PaymentReceiptDto> PrintReceiptAsync(
        long actorUserId,
        string visitIdOrCode,
        string paymentIdOrCode,
        string? ipAddress = null,
        CancellationToken ct = default)
        => BuildAsync(actorUserId, visitIdOrCode, paymentIdOrCode, printed: true, ipAddress, ct);

    private async Task<PaymentReceiptDto> BuildAsync(
        long actorUserId,
        string visitIdOrCode,
        string paymentIdOrCode,
        bool printed,
        string? ipAddress,
        CancellationToken ct)
    {
        var actor = await LoadActorAsync(actorUserId, ct);
        var parsedVisit = VisitPaymentAccess.ParseVisitIdentifier(visitIdOrCode);
        var visit = await VisitPaymentAccess.FindVisitAsync(_db, parsedVisit, ct);

        if (actor.IsPatient)
        {
            if (visit is null || !actor.OwnedPatientIds.Contains(visit.PatientId ?? 0))
                throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
        }
        else if (visit is null)
        {
            throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
        }

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit!, ct);
        if (hospitalIds.Count == 0)
            throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
        if (hospitalIds.Count > 1)
            throw new ConflictException(VisitPaymentAccess.HospitalConflictMessage);

        var hospitalId = hospitalIds.First();
        if (!actor.IsPatient && !actor.IsSystemAdmin && actor.HospitalId != hospitalId)
            throw new ForbiddenException(ForbiddenMessage);

        if (actor.Doctor is not null)
        {
            await VisitPaymentAccess.EnsureDoctorAssignedToVisitAsync(
                _db,
                actor.Doctor,
                visit!,
                hospitalId,
                ForbiddenMessage,
                ct);
        }

        var payment = await FindPaymentAsync(visit!.Id, paymentIdOrCode, ct);
        if (!string.Equals(payment.Status?.Trim(), PaymentStatuses.Paid, StringComparison.OrdinalIgnoreCase))
            throw new ConflictException(PaymentNotPaidMessage);

        var patient = visit.PatientId.HasValue
            ? await _db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == visit.PatientId.Value, ct)
            : null;
        var hospital = await _db.Hospitals.AsNoTracking().FirstOrDefaultAsync(h => h.Id == hospitalId, ct);

        var allocations = await _db.PaymentAllocations.AsNoTracking()
            .Where(a => a.PaymentId == payment.Id && a.VisitId == visit.Id)
            .OrderBy(a => a.Id)
            .ToListAsync(ct);

        var paidAllocations = allocations
            .Where(a => string.Equals(a.Status?.Trim(), PaymentAllocationStatuses.Paid, StringComparison.OrdinalIgnoreCase))
            .ToList();

        var chargeIds = paidAllocations.Select(a => a.VisitChargeId).Distinct().ToList();
        if (chargeIds.Count == 0 && payment.VisitChargeId is > 0)
            chargeIds.Add(payment.VisitChargeId!.Value);

        List<VisitCharge> charges = chargeIds.Count == 0
            ? []
            : await _db.VisitCharges.AsNoTracking()
                .Where(c => chargeIds.Contains(c.Id))
                .ToListAsync(ct);
        var serviceNames = await LoadServiceNamesAsync(charges, ct);

        var lines = new List<PaymentReceiptLineDto>();
        if (paidAllocations.Count > 0)
        {
            foreach (var allocation in paidAllocations)
            {
                var charge = charges.FirstOrDefault(c => c.Id == allocation.VisitChargeId);
                lines.Add(new PaymentReceiptLineDto(
                    allocation.VisitChargeId,
                    charge?.ChargeType ?? VisitChargeTypes.Examination,
                    charge?.ServiceId is long sid && serviceNames.TryGetValue(sid, out var svc) ? svc.Code : null,
                    charge?.ServiceId is long sid2 && serviceNames.TryGetValue(sid2, out var svc2) ? svc2.Name : null,
                    allocation.AllocatedAmount));
            }
        }
        else if (payment.VisitChargeId is > 0)
        {
            var charge = charges.FirstOrDefault(c => c.Id == payment.VisitChargeId.Value);
            lines.Add(new PaymentReceiptLineDto(
                charge?.Id,
                charge?.ChargeType ?? VisitChargeTypes.Examination,
                charge?.ServiceId is long sid && serviceNames.TryGetValue(sid, out var svc) ? svc.Code : null,
                charge?.ServiceId is long sid2 && serviceNames.TryGetValue(sid2, out var svc2) ? svc2.Name : null,
                payment.Amount ?? charge?.UnitPrice ?? 0m));
        }
        else
        {
            lines.Add(new PaymentReceiptLineDto(
                null,
                "VISIT",
                null,
                "Phí khám và dịch vụ của lượt khám",
                payment.Amount ?? 0m));
        }

        var collectedBy = payment.CollectedByStaffId is long staffId
            ? await _db.Staff.AsNoTracking()
                .Where(s => s.Id == staffId)
                .Select(s => s.FullName)
                .FirstOrDefaultAsync(ct)
            : null;

        var method = payment.PaymentMethod?.Trim().ToUpperInvariant();
        var receiptNumber = string.IsNullOrWhiteSpace(payment.PaymentCode)
            ? "PT-" + payment.Id.ToString("D8", CultureInfo.InvariantCulture)
            : payment.PaymentCode.Trim();

        var receipt = new PaymentReceiptDto(
            payment.Id,
            receiptNumber,
            string.Equals(method, PaymentMethods.Cash, StringComparison.OrdinalIgnoreCase)
                ? ReceiptKindCash
                : ReceiptKindTransfer,
            payment.PaidAt ?? payment.CreatedAt,
            CurrencyVnd,
            hospitalId,
            hospital?.HospitalCode,
            hospital?.Name,
            visit.VisitCode,
            patient?.PatientCode,
            patient?.FullName,
            lines,
            payment.Amount ?? lines.Sum(l => l.Amount),
            method,
            MethodLabel(method),
            collectedBy,
            payment.ExternalReference);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = printed ? PrintedAuditAction : ViewedAuditAction,
            EntityType = EntityType,
            EntityId = payment.Id.ToString(CultureInfo.InvariantCulture),
            ChangeData = JsonSerializer.Serialize(new
            {
                paymentId = payment.Id,
                paymentCode = receipt.ReceiptNumber,
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                totalAmount = receipt.TotalAmount,
                paymentMethod = method,
                receiptKind = receipt.ReceiptKind,
                lineCount = receipt.Lines.Count,
            }, JsonOptions),
            IpAddress = ParseIp(ipAddress),
            OccurredAt = nowUtc,
        });
        await _db.SaveChangesAsync(ct);

        return receipt;
    }

    private async Task<Payment> FindPaymentAsync(long visitId, string paymentIdOrCode, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(paymentIdOrCode))
            throw new ValidationException(InvalidPaymentIdentifierMessage);

        var trimmed = paymentIdOrCode.Trim();
        if (trimmed.Length > 40)
            throw new ValidationException(InvalidPaymentIdentifierMessage);

        if (long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id) && id > 0)
        {
            return await _db.Payments.AsNoTracking()
                .FirstOrDefaultAsync(p => p.Id == id && p.VisitId == visitId, ct)
                ?? throw new NotFoundException(PaymentNotFoundMessage);
        }

        var code = trimmed.ToUpperInvariant();
        return await _db.Payments.AsNoTracking()
            .FirstOrDefaultAsync(p => p.VisitId == visitId
                && p.PaymentCode != null
                && p.PaymentCode.ToUpper() == code, ct)
            ?? throw new NotFoundException(PaymentNotFoundMessage);
    }

    private async Task<Dictionary<long, (string Code, string Name)>> LoadServiceNamesAsync(
        IReadOnlyList<VisitCharge> charges,
        CancellationToken ct)
    {
        var serviceIds = charges.Where(c => c.ServiceId.HasValue)
            .Select(c => c.ServiceId!.Value)
            .Distinct()
            .ToList();

        var diagnosticOrderIds = charges
            .Where(c => c.ServiceId is null && c.DiagnosticOrderId.HasValue)
            .Select(c => c.DiagnosticOrderId!.Value)
            .Distinct()
            .ToList();

        if (diagnosticOrderIds.Count > 0)
        {
            var orderServiceIds = await _db.DiagnosticOrders.AsNoTracking()
                .Where(o => diagnosticOrderIds.Contains(o.Id) && o.ServiceId.HasValue)
                .Select(o => o.ServiceId!.Value)
                .ToListAsync(ct);
            serviceIds.AddRange(orderServiceIds);
        }

        serviceIds = serviceIds.Distinct().ToList();
        if (serviceIds.Count == 0)
            return [];

        var rows = await _db.Services.AsNoTracking()
            .Where(s => serviceIds.Contains(s.Id))
            .Select(s => new { s.Id, s.ServiceCode, s.Name })
            .ToListAsync(ct);

        return rows.ToDictionary(s => s.Id, s => (s.ServiceCode, s.Name));
    }

    private static string? MethodLabel(string? method) => method switch
    {
        PaymentMethods.Cash => "Tiền mặt",
        PaymentMethods.VietQr => "Chuyển khoản VietQR",
        _ => method,
    };

    private static System.Net.IPAddress? ParseIp(string? ipAddress)
    {
        if (string.IsNullOrWhiteSpace(ipAddress))
            return null;
        return System.Net.IPAddress.TryParse(ipAddress.Trim(), out var parsed) ? parsed : null;
    }

    private async Task<ReceiptActor> LoadActorAsync(long actorUserId, CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);

        var isSystemAdmin = roleCodes.Contains(RoleNames.SystemAdmin);
        var isHospitalAdmin = roleCodes.Contains(RoleNames.HospitalAdmin);
        var isReception = roleCodes.Contains(RoleNames.Reception);
        var isDoctor = roleCodes.Contains(RoleNames.Doctor);
        var isPatient = roleCodes.Contains(RoleNames.Patient);

        if (isSystemAdmin || isHospitalAdmin || isReception)
        {
            var permissions = await VisitPaymentAccess.LoadRolePermissionCodesAsync(_db, roleIds, ct);
            var allowed = isSystemAdmin
                ? permissions.Contains(PermissionCodes.PaymentView) ||
                  permissions.Contains(PermissionCodes.PaymentCollect) ||
                  permissions.Contains(PermissionCodes.AuditRead) ||
                  permissions.Contains(PermissionCodes.HospitalConfig)
                : AllowedStaffPermissions.Any(permissions.Contains);

            if (!allowed)
                throw new ForbiddenException(ForbiddenMessage);

            var staff = await _db.Staff.AsNoTracking().FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
            if (staff is not null &&
                !string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ForbiddenException(InactiveStaffMessage);
            }

            if (!isSystemAdmin)
            {
                if (staff?.HospitalId is null)
                    throw new ForbiddenException(StaffMissingHospitalMessage);

                var hospital = await _db.Hospitals.AsNoTracking()
                    .FirstOrDefaultAsync(h => h.Id == staff.HospitalId.Value, ct);
                if (hospital is null || hospital.IsActive == false)
                    throw new ForbiddenException(InactiveHospitalMessage);
            }

            return new ReceiptActor(false, isSystemAdmin, staff?.HospitalId, null, []);
        }

        if (isDoctor)
        {
            var (staff, doctor) = await VisitPaymentAccess.RequireActiveDoctorStaffAsync(
                _db,
                actorUserId,
                ForbiddenMessage,
                ct);
            return new ReceiptActor(false, false, staff.HospitalId, doctor, []);
        }

        if (!isPatient)
            throw new ForbiddenException(ForbiddenMessage);

        var ownedPatientIds = await VisitPaymentAccess.LoadOwnedPatientIdsAsync(_db, actorUserId, _timeProvider, ct);
        return new ReceiptActor(true, false, null, null, ownedPatientIds);
    }

    private sealed record ReceiptActor(
        bool IsPatient,
        bool IsSystemAdmin,
        long? HospitalId,
        Doctor? Doctor,
        HashSet<long> OwnedPatientIds);
}
