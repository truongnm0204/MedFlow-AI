using MedFlow.Application.Services.Scan;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;

namespace MedFlow.UnitTests.Scan;

public sealed class ScanCodeFormatTests
{
    [Theory]
    [InlineData(ScanCodePrefixes.ReturnSchedule)]
    [InlineData(ScanCodePrefixes.Appointment)]
    [InlineData(ScanCodePrefixes.Visit)]
    [InlineData(ScanCodePrefixes.DiagnosticOrder)]
    public void Generate_UsesPrefixAndSafeAlphabet(string prefix)
    {
        for (var i = 0; i < 100; i++)
        {
            var code = ScanCodeFormat.Generate(prefix);

            Assert.Equal(2 + 1 + ScanCodePrefixes.RandomLength, code.Length);
            Assert.StartsWith($"{prefix}-", code, StringComparison.Ordinal);
            var randomPart = code[3..];
            Assert.All(
                randomPart,
                ch => Assert.Contains(ch.ToString(), ScanCodePrefixes.Alphabet, StringComparison.Ordinal));
            Assert.DoesNotContain('0', randomPart);
            Assert.DoesNotContain('O', randomPart);
            Assert.DoesNotContain('1', randomPart);
            Assert.DoesNotContain('I', randomPart);
            Assert.DoesNotContain('L', randomPart);
            Assert.DoesNotContain('D', randomPart);
            Assert.DoesNotContain('W', randomPart);
        }
    }

    [Fact]
    public void Generate_RejectsUnknownPrefix()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => ScanCodeFormat.Generate("XX"));
    }

    [Theory]
    [InlineData("RS-7K2MPQ9XTB", ScanCodePrefixes.ReturnSchedule)]
    [InlineData("  rs-7k2mpq9xtb ", ScanCodePrefixes.ReturnSchedule)]
    [InlineData("AP-23456789BC", ScanCodePrefixes.Appointment)]
    [InlineData("VS-ZXCVBNMQRS", ScanCodePrefixes.Visit)]
    [InlineData("DO-9999999999", ScanCodePrefixes.DiagnosticOrder)]
    public void TryParse_AcceptsCanonicalCode_CaseInsensitiveAndTrimmed(string raw, string expectedPrefix)
    {
        Assert.True(ScanCodeFormat.TryParse(raw, out var prefix, out var code));
        Assert.Equal(expectedPrefix, prefix);
        Assert.Equal(raw.Trim().ToUpperInvariant(), code);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("RS-7K2MPQ9XT")] // thiếu 1 ký tự
    [InlineData("RS-7K2MPQ9XTBB")] // thừa 1 ký tự
    [InlineData("RS7K2MPQ9XTB")] // thiếu dấu gạch
    [InlineData("XX-7K2MPQ9XTB")] // prefix lạ
    [InlineData("RS-7K2MPQ9XTA")] // A không thuộc bảng ký tự
    [InlineData("RS-7K2MPQ9XT0")] // 0 không thuộc bảng ký tự
    [InlineData("https://medflow.test/s/RS-7K2MPQ9XTB")] // URL — FE phải tách mã
    public void TryParse_RejectsInvalidInput(string? raw)
    {
        Assert.False(ScanCodeFormat.TryParse(raw, out var prefix, out var code));
        Assert.Empty(prefix);
        Assert.Empty(code);
    }

    [Fact]
    public void Mask_KeepsPrefixAndLastFourOnly()
    {
        Assert.Equal("RS-******9XTB", ScanCodeFormat.Mask("RS-7K2MPQ9XTB"));
        Assert.Equal("****", ScanCodeFormat.Mask("AB"));
    }
}

public sealed class ScanResolveStateMapperTests
{
    private static VisitReturnSchedule Schedule(string status) =>
        new() { Status = status, ScheduleCode = "RTS-TEST" };

    private static Visit Visit(string? status) => new() { Status = status };

    [Theory]
    [InlineData(VisitReturnScheduleStatuses.Scheduled)]
    [InlineData(VisitReturnScheduleStatuses.Rescheduled)]
    public void Map_ActiveStatus_WithOpenVisit_ReturnsActive(string status)
    {
        var state = ScanResolveStateMapper.Map(Schedule(status), Visit("AWAITING_RESULTS"));

        Assert.Equal(ScanResolveStates.Active, state);
        Assert.Equal(
            new[] { ScanResolveActions.Arrive, ScanResolveActions.View },
            ScanResolveStateMapper.AllowedActions(state));
    }

    [Theory]
    [InlineData(VisitReturnScheduleStatuses.Arrived)]
    [InlineData(VisitReturnScheduleStatuses.NoShow)]
    [InlineData(VisitReturnScheduleStatuses.Cancelled)]
    public void Map_TerminalScheduleStatus_ReturnsProcessed(string status)
    {
        var state = ScanResolveStateMapper.Map(Schedule(status), Visit("AWAITING_RESULTS"));

        Assert.Equal(ScanResolveStates.Processed, state);
        Assert.Equal(new[] { ScanResolveActions.View }, ScanResolveStateMapper.AllowedActions(state));
    }

    [Theory]
    [InlineData("COMPLETED")]
    [InlineData("DONE")]
    [InlineData("CANCELLED")]
    [InlineData("NO_SHOW")]
    [InlineData("completed")]
    public void Map_ScheduledButTerminalVisit_ReturnsProcessed(string visitStatus)
    {
        var state = ScanResolveStateMapper.Map(Schedule(VisitReturnScheduleStatuses.Scheduled), Visit(visitStatus));

        Assert.Equal(ScanResolveStates.Processed, state);
    }

    [Fact]
    public void Map_IncompleteSchedule_ReturnsExpired()
    {
        var state = ScanResolveStateMapper.Map(Schedule(VisitReturnScheduleStatuses.Incomplete), Visit("AWAITING_RESULTS"));

        Assert.Equal(ScanResolveStates.Expired, state);
        Assert.Equal(new[] { ScanResolveActions.View }, ScanResolveStateMapper.AllowedActions(state));
    }

    [Fact]
    public void Map_UnknownScheduleStatus_FailsClosedToProcessed()
    {
        Assert.Equal(
            ScanResolveStates.Processed,
            ScanResolveStateMapper.Map(Schedule("BOGUS"), Visit("AWAITING_RESULTS")));
        Assert.Equal(
            ScanResolveStates.Processed,
            ScanResolveStateMapper.Map(Schedule(string.Empty), Visit("AWAITING_RESULTS")));
    }

    [Fact]
    public void Revoked_HasNoActions()
    {
        Assert.Empty(ScanResolveStateMapper.AllowedActions(ScanResolveStates.Revoked));
    }
}
