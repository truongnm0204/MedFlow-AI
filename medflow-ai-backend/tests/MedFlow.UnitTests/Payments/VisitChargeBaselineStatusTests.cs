using MedFlow.Domain.Constants;

namespace MedFlow.UnitTests.Payments;

public sealed class VisitChargeBaselineStatusTests
{
    [Theory]
    [InlineData(VisitChargeStatuses.Active, "UNPAID", VisitChargeBaselineStatuses.Unpaid)]
    [InlineData(VisitChargeStatuses.Active, null, VisitChargeBaselineStatuses.Unpaid)]
    [InlineData(VisitChargeStatuses.Active, "PENDING", VisitChargeBaselineStatuses.Unpaid)]
    [InlineData(VisitChargeStatuses.Active, "PAID", VisitChargeBaselineStatuses.Paid)]
    [InlineData(VisitChargeStatuses.Active, "PAID_LEGACY", VisitChargeBaselineStatuses.Paid)]
    [InlineData(VisitChargeStatuses.Active, "WAIVED", VisitChargeBaselineStatuses.Paid)]
    [InlineData(VisitChargeStatuses.PaidNotPerformed, null, VisitChargeBaselineStatuses.Paid)]
    [InlineData(VisitChargeStatuses.Cancelled, "PAID", VisitChargeBaselineStatuses.Cancelled)]
    [InlineData(VisitChargeStatuses.CancelledRefundPending, null, VisitChargeBaselineStatuses.Cancelled)]
    [InlineData(VisitChargeStatuses.Active, "CANCELLED", VisitChargeBaselineStatuses.Cancelled)]
    public void Resolve_MapsLifecycleAndSettlementToBaselineVocabulary(
        string chargeStatus,
        string? settlementStatus,
        string expected)
    {
        Assert.Equal(expected, VisitChargeBaselineStatuses.Resolve(chargeStatus, settlementStatus));
    }

    [Fact]
    public void Resolve_IsCaseAndWhitespaceInsensitive()
    {
        Assert.Equal(
            VisitChargeBaselineStatuses.Paid,
            VisitChargeBaselineStatuses.Resolve(" active ", " paid "));
    }
}
