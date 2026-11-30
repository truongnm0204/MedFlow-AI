using MedFlow.Application.Common.Time;

namespace MedFlow.UnitTests.Common;

public sealed class DemoTimeProviderTests
{
    [Fact]
    public void GetUtcNow_AddsConfiguredOffset_OnTopOfSystemClock()
    {
        var sut = new DemoTimeProvider();
        var offset = TimeSpan.FromDays(1) + TimeSpan.FromMinutes(30);

        sut.SetOffset(offset);

        var actual = sut.GetUtcNow();
        var expectedNow = TimeProvider.System.GetUtcNow() + offset;

        Assert.Equal(offset, sut.Offset);
        Assert.True(sut.IsShifted);
        Assert.InRange(actual, expectedNow - TimeSpan.FromSeconds(2), expectedNow + TimeSpan.FromSeconds(2));
    }

    [Fact]
    public void SetVietnamLocalTime_RoundTripsThroughHospitalClock()
    {
        var sut = new DemoTimeProvider();
        var target = new DateTime(2030, 1, 15, 8, 30, 0, DateTimeKind.Unspecified);

        sut.SetVietnamLocalTime(target);

        var actualLocal = HospitalClock.GetNow(sut);
        Assert.True(
            Math.Abs((actualLocal - target).TotalSeconds) < 1.5,
            $"Expected demo hospital time {target:O}, got {actualLocal:O}.");
        Assert.Equal(DateOnly.FromDateTime(target), HospitalClock.GetToday(sut));
        Assert.Equal(0d, sut.Offset.TotalMilliseconds % 1000);
    }

    [Fact]
    public void Reset_RestoresSystemTime()
    {
        var sut = new DemoTimeProvider();
        sut.SetOffset(TimeSpan.FromDays(-3));

        sut.Reset();

        Assert.Equal(TimeSpan.Zero, sut.Offset);
        Assert.False(sut.IsShifted);
        Assert.InRange(
            sut.GetUtcNow(),
            TimeProvider.System.GetUtcNow() - TimeSpan.FromSeconds(2),
            TimeProvider.System.GetUtcNow() + TimeSpan.FromSeconds(2));
    }

    [Fact]
    public void OffsetWritesAndReads_AreAtomicUnderConcurrentAccess()
    {
        var sut = new DemoTimeProvider();
        var oneHour = TimeSpan.FromHours(1);
        var twoHours = TimeSpan.FromHours(2);
        using var cts = new CancellationTokenSource();

        sut.SetOffset(oneHour);
        var writer = Task.Run(() =>
        {
            while (!cts.IsCancellationRequested)
            {
                sut.SetOffset(oneHour);
                sut.SetOffset(twoHours);
            }
        });

        try
        {
            for (var i = 0; i < 5_000; i++)
            {
                var offset = sut.Offset;
                Assert.True(offset == oneHour || offset == twoHours, $"Torn offset: {offset}.");

                var delta = sut.GetUtcNow() - TimeProvider.System.GetUtcNow();
                Assert.InRange(delta, TimeSpan.FromMinutes(59), TimeSpan.FromMinutes(121));
            }
        }
        finally
        {
            cts.Cancel();
            writer.Wait(TimeSpan.FromSeconds(5));
        }
    }
}
