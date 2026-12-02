using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;

namespace MedFlow.UnitTests.Visits;

public sealed class ClinicalQueueRulesTests
{
    private static readonly DateOnly ReferenceDate = new(2026, 10, 27);

    [Theory]
    [InlineData("NORMAL", "NORMAL")]
    [InlineData("ELDERLY", "ELDERLY")]
    [InlineData("PREGNANT", "PREGNANT")]
    [InlineData("CHILD_UNDER_6", "CHILD_UNDER_6")]
    [InlineData("child_under_6", "CHILD_UNDER_6")]
    [InlineData("DISABLED_SEVERE", "DISABLED_SEVERE")]
    [InlineData("disabled_very_severe", "DISABLED_VERY_SEVERE")]
    [InlineData("MERITORIOUS", "MERITORIOUS")]
    public void NormalizePriorityOrThrow_AcceptsSupportedPriorityValues(string raw, string expected)
    {
        Assert.Equal(expected, ClinicalQueueRules.NormalizePriorityOrThrow(raw));
        Assert.Contains(expected, ClinicalQueueRules.ValidPriorities);
    }

    [Theory]
    [InlineData("URGENT")]
    [InlineData("EMERGENCY")]
    [InlineData("RETURN_RESULT")]
    [InlineData("UNKNOWN")]
    public void NormalizePriorityOrThrow_RejectsUnsupportedPriorityValues(string raw)
    {
        var ex = Assert.Throws<ValidationException>(() => ClinicalQueueRules.NormalizePriorityOrThrow(raw));
        Assert.Equal(ClinicalQueueRules.InvalidPriorityMessage, ex.Message);
        Assert.Contains("CHILD_UNDER_6", ex.Message);
        Assert.Contains("DISABLED_SEVERE", ex.Message);
        Assert.Contains("DISABLED_VERY_SEVERE", ex.Message);
        Assert.Contains("MERITORIOUS", ex.Message);
    }

    [Theory]
    [InlineData("NORMAL", false)]
    [InlineData("ELDERLY", true)]
    [InlineData("PREGNANT", true)]
    [InlineData("CHILD_UNDER_6", true)]
    [InlineData("DISABLED_SEVERE", true)]
    [InlineData("DISABLED_VERY_SEVERE", true)]
    [InlineData("MERITORIOUS", true)]
    public void IsElevated_RecognizesAllPriorityGroups(string priority, bool expected)
    {
        Assert.Equal(expected, ClinicalQueueRules.IsElevated(priority));
    }

    [Fact]
    public void ResolveEffectivePriority_DerivesChildUnderSixFromDateOfBirth()
    {
        Assert.Equal(
            ClinicalQueueRules.PriorityChildUnder6,
            ClinicalQueueRules.ResolveEffectivePriority("NORMAL", new DateOnly(2021, 10, 27), ReferenceDate));

        Assert.Equal(
            ClinicalQueueRules.PriorityChildUnder6,
            ClinicalQueueRules.ResolveEffectivePriority(null, new DateOnly(2022, 1, 1), ReferenceDate));
    }

    [Fact]
    public void ResolveEffectivePriority_DoesNotDeriveChildAtSixYearsOld()
    {
        Assert.Equal(
            ClinicalQueueRules.PriorityNormal,
            ClinicalQueueRules.ResolveEffectivePriority("NORMAL", new DateOnly(2020, 10, 27), ReferenceDate));
    }

    [Fact]
    public void ResolveEffectivePriority_KeepsStoredPriorityGroupsAndExistingAgeDerivations()
    {
        Assert.Equal(
            ClinicalQueueRules.PriorityPregnant,
            ClinicalQueueRules.ResolveEffectivePriority("PREGNANT", new DateOnly(1995, 1, 1), ReferenceDate));
        Assert.Equal(
            ClinicalQueueRules.PriorityElderly,
            ClinicalQueueRules.ResolveEffectivePriority("NORMAL", new DateOnly(1945, 1, 1), ReferenceDate));
        Assert.Equal(
            ClinicalQueueRules.PriorityDisabledSevere,
            ClinicalQueueRules.ResolveEffectivePriority("DISABLED_SEVERE", new DateOnly(1995, 1, 1), ReferenceDate));
        Assert.Equal(
            ClinicalQueueRules.PriorityDisabledVerySevere,
            ClinicalQueueRules.ResolveEffectivePriority("DISABLED_VERY_SEVERE", new DateOnly(1995, 1, 1), ReferenceDate));
        Assert.Equal(
            ClinicalQueueRules.PriorityMeritorious,
            ClinicalQueueRules.ResolveEffectivePriority("MERITORIOUS", new DateOnly(1995, 1, 1), ReferenceDate));
        Assert.Equal(
            ClinicalQueueRules.PriorityChildUnder6,
            ClinicalQueueRules.ResolveEffectivePriority("CHILD_UNDER_6", new DateOnly(1995, 1, 1), ReferenceDate));
    }

    [Fact]
    public void EnsurePatientEligible_AcceptsChildUnderSixAndRejectsSixOrOlder()
    {
        var fiveYearOld = new Patient { DateOfBirth = new DateOnly(2021, 6, 1), Gender = "FEMALE" };
        var sixYearOld = new Patient { DateOfBirth = new DateOnly(2020, 6, 1), Gender = "MALE" };

        ClinicalQueueRules.EnsurePatientEligible(ClinicalQueueRules.PriorityChildUnder6, fiveYearOld, ReferenceDate);

        var ex = Assert.Throws<ValidationException>(() =>
            ClinicalQueueRules.EnsurePatientEligible(ClinicalQueueRules.PriorityChildUnder6, sixYearOld, ReferenceDate));
        Assert.Contains("6 tuổi", ex.Message);
    }

    [Fact]
    public void EnsurePatientEligible_LeavesDocumentVerifiedGroupsUnrestricted()
    {
        var adult = new Patient { DateOfBirth = new DateOnly(1995, 1, 1), Gender = "MALE" };

        ClinicalQueueRules.EnsurePatientEligible(ClinicalQueueRules.PriorityDisabledSevere, adult, ReferenceDate);
        ClinicalQueueRules.EnsurePatientEligible(ClinicalQueueRules.PriorityDisabledVerySevere, adult, ReferenceDate);
        ClinicalQueueRules.EnsurePatientEligible(ClinicalQueueRules.PriorityMeritorious, adult, ReferenceDate);
    }

    [Fact]
    public void IsAwaitingPresenceConfirmation_BlocksAutoReturnUntilConfirmed()
    {
        var autoReturn = new QueueEntry
        {
            QueueType = "RETURN_CONSULTATION",
            Source = "AUTO_RETURN",
            PresenceStatus = "NOT_ARRIVED",
            PresenceConfirmedAt = null,
        };
        Assert.True(ClinicalQueueRules.IsAwaitingPresenceConfirmation(autoReturn));

        autoReturn.PresenceConfirmedAt = new DateTime(2026, 12, 3, 9, 0, 0, DateTimeKind.Unspecified);
        Assert.False(ClinicalQueueRules.IsAwaitingPresenceConfirmation(autoReturn));
    }

    [Fact]
    public void IsAwaitingPresenceConfirmation_KeepsLegacyManualPresentTicketsCallable()
    {
        var legacyManual = new QueueEntry
        {
            QueueType = "RETURN_CONSULTATION",
            Source = "MANUAL",
            PresenceStatus = "PRESENT",
            PresenceConfirmedAt = null,
        };
        Assert.False(ClinicalQueueRules.IsAwaitingPresenceConfirmation(legacyManual));

        var notArrivedManual = new QueueEntry
        {
            QueueType = "RETURN_CONSULTATION",
            Source = "MANUAL",
            PresenceStatus = "NOT_ARRIVED",
        };
        Assert.True(ClinicalQueueRules.IsAwaitingPresenceConfirmation(notArrivedManual));
    }

    [Fact]
    public void EnsurePatientEligible_KeepsElderlyAndPregnantRulesUnchanged()
    {
        var under75 = new Patient { DateOfBirth = new DateOnly(1952, 1, 1), Gender = "FEMALE" };
        var male = new Patient { DateOfBirth = new DateOnly(1995, 1, 1), Gender = "MALE" };

        Assert.Throws<ValidationException>(() =>
            ClinicalQueueRules.EnsurePatientEligible(ClinicalQueueRules.PriorityElderly, under75, ReferenceDate));
        Assert.Throws<ValidationException>(() =>
            ClinicalQueueRules.EnsurePatientEligible(ClinicalQueueRules.PriorityPregnant, male, ReferenceDate));
    }
}
