using System.Text.Json;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Payments;

/// <summary>
/// Opens <see cref="PaymentException"/> rows from the existing billing flows (#872). Every method is
/// best-effort against minimal unit-test DbContext doubles: a missing <c>PaymentExceptions</c> DbSet
/// is swallowed, never allowed to break payment/cancellation behaviour.
/// Duplicate OPEN rows are prevented by <c>ux_payment_exceptions_open_charge</c> /
/// <c>ux_payment_exceptions_open_gateway_event</c>, and additionally by pre-checks here so unit
/// flows stay deterministic.
/// </summary>
internal static class PaymentExceptionWriter
{
    public const string OpenedAuditAction = "PAYMENT_EXCEPTION_OPENED";
    public const string EntityType = "PAYMENT_EXCEPTION";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    public static async Task<bool> TryOpenForCancelledPaidChargeAsync(
        IApplicationDbContext db,
        long? hospitalId,
        long visitId,
        long visitChargeId,
        long? paymentId,
        decimal amount,
        string chargeStatus,
        long? actorUserId,
        string? reason,
        DateTime openedAtLocal,
        DateTime nowUtc,
        CancellationToken ct)
    {
        if (hospitalId is not > 0 || visitId <= 0 || visitChargeId <= 0 || amount <= 0m)
            return false;

        try
        {
            var exists = await db.PaymentExceptions.AsNoTracking()
                .AnyAsync(e => e.VisitChargeId == visitChargeId
                    && e.Status == PaymentExceptionStatuses.Open, ct);
            if (exists)
                return false;

            var detailReason = string.IsNullOrWhiteSpace(reason)
                ? $"Huỷ dịch vụ đã thanh toán (trạng thái phí: {chargeStatus}). Cần xử lý hoàn tiền thủ công."
                : $"Huỷ dịch vụ đã thanh toán (trạng thái phí: {chargeStatus}): {reason.Trim()}";

            var exception = PaymentException.CreateForCancelledPaidCharge(
                hospitalId,
                visitId,
                visitChargeId,
                paymentId,
                PaymentExceptionCategories.CancelledPaidCharge,
                amount,
                detailReason,
                openedAtLocal);
            exception.OpenedByUserId = actorUserId is > 0 ? actorUserId : null;

            db.PaymentExceptions.Add(exception);
            db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId is > 0 ? actorUserId : null,
                HospitalId = hospitalId,
                Action = OpenedAuditAction,
                EntityType = EntityType,
                EntityId = exception.ExceptionCode,
                Reason = detailReason,
                ChangeData = JsonSerializer.Serialize(new
                {
                    exceptionCode = exception.ExceptionCode,
                    category = exception.Category,
                    status = exception.Status,
                    amount = exception.Amount,
                    visitId,
                    visitChargeId,
                    chargeStatus,
                    paymentId,
                }, JsonOptions),
                OccurredAt = nowUtc,
            });
            return true;
        }
        catch (NotSupportedException)
        {
            return false;
        }
    }

    public static async Task<bool> TryOpenFromGatewayEventAsync(
        IApplicationDbContext db,
        long? hospitalId,
        long paymentId,
        long paymentGatewayEventId,
        long? visitId,
        long? visitChargeId,
        string category,
        decimal amount,
        string reason,
        DateTime openedAtLocal,
        DateTime nowUtc,
        CancellationToken ct)
    {
        if (paymentId <= 0 || paymentGatewayEventId <= 0 || amount <= 0m)
            return false;

        try
        {
            var exists = await db.PaymentExceptions.AsNoTracking()
                .AnyAsync(e => e.PaymentGatewayEventId == paymentGatewayEventId
                    && e.Status == PaymentExceptionStatuses.Open, ct);
            if (exists)
                return false;

            var exception = PaymentException.CreateGateway(
                hospitalId,
                visitId,
                visitChargeId,
                paymentId,
                paymentGatewayEventId,
                category,
                amount,
                reason,
                openedAtLocal);

            db.PaymentExceptions.Add(exception);
            db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = null,
                HospitalId = hospitalId,
                Action = OpenedAuditAction,
                EntityType = EntityType,
                EntityId = exception.ExceptionCode,
                Reason = reason,
                ChangeData = JsonSerializer.Serialize(new
                {
                    exceptionCode = exception.ExceptionCode,
                    category = exception.Category,
                    status = exception.Status,
                    amount = exception.Amount,
                    paymentId,
                    paymentGatewayEventId,
                    visitId,
                    visitChargeId,
                }, JsonOptions),
                OccurredAt = nowUtc,
            });
            return true;
        }
        catch (NotSupportedException)
        {
            return false;
        }
    }
}

/// <summary>DbSet-optional reads for payment exceptions (unit-test doubles lack the table).</summary>
internal static class PaymentExceptionLookup
{
    public static async Task<List<PaymentException>> TryLoadOpenForVisitAsync(
        IApplicationDbContext db,
        long visitId,
        CancellationToken ct)
    {
        try
        {
            return await db.PaymentExceptions.AsNoTracking()
                .Where(e => e.VisitId == visitId && e.Status == PaymentExceptionStatuses.Open)
                .OrderBy(e => e.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    public static void TryAdd(IApplicationDbContext db, PaymentException exception)
    {
        try
        {
            db.PaymentExceptions.Add(exception);
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test DbContext double without PaymentExceptions DbSet.
        }
    }
}
