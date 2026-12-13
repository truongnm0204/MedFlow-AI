using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace MedFlow.Infrastructure.BackgroundJobs;

/// <summary>
/// Job đóng queue entry cuối ngày (#874 / BR-BF02-15, BR-BF05-11).
/// Mỗi chu kỳ luôn đóng entry ngày cũ chưa bắt đầu; sau giờ đóng cửa cấu hình
/// (mặc định 23:55 Asia/Ho_Chi_Minh) đóng thêm entry WAITING/READY/CALLED/SKIPPED chưa bắt đầu của chính hôm nay.
/// IN_PROGRESS/IN_CONSULTATION/SERVING và mọi vé đã StartedAt không bao giờ bị đóng.
/// </summary>
public sealed class QueueDayCloseProcessor : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IOptionsMonitor<ScheduleJobsOptions> _options;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<QueueDayCloseProcessor> _logger;

    public QueueDayCloseProcessor(
        IServiceScopeFactory scopeFactory,
        IOptionsMonitor<ScheduleJobsOptions> options,
        TimeProvider timeProvider,
        ILogger<QueueDayCloseProcessor> logger)
    {
        _scopeFactory = scopeFactory;
        _options = options;
        _timeProvider = timeProvider;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var initialOpts = _options.CurrentValue;
        if (!initialOpts.Enabled)
        {
            _logger.LogInformation("QueueDayCloseProcessor is disabled via ScheduleJobs:Enabled=false.");
            return;
        }

        // Chạy ngay khi khởi động để dọn entry cũ bị bỏ lỡ qua đêm/restart.
        try
        {
            await ProcessCycleAsync(stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            return;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unhandled error during startup QueueDayCloseProcessor check.");
        }

        var interval = TimeSpan.FromMinutes(Math.Max(1, initialOpts.QueueDayCloseIntervalMinutes));
        using var timer = new PeriodicTimer(interval);

        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            if (!_options.CurrentValue.Enabled)
            {
                continue;
            }

            try
            {
                await ProcessCycleAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Unhandled error while running QueueDayCloseProcessor cycle.");
            }
        }
    }

    public async Task<QueueDayCloseSummary> ProcessCycleAsync(CancellationToken ct = default)
    {
        await using var scope = _scopeFactory.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<IQueueDayCloseService>();
        var options = _options.CurrentValue;
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var todayLocal = DateOnly.FromDateTime(nowLocal);
        var closeAt = new TimeSpan(options.QueueDayCloseHour, options.QueueDayCloseMinute, 0);
        var includeToday = nowLocal.TimeOfDay >= closeAt;

        var summary = await service.CloseEndOfDayQueueEntriesAsync(
            todayLocal,
            includeToday,
            nowLocal,
            ct);

        if (summary.ClosedCount > 0)
        {
            _logger.LogInformation(
                "Queue day close: {Closed} entries closed ({PriorDay} prior-day, {SameDay} same-day), {InProgress} in-progress preserved.",
                summary.ClosedCount,
                summary.PriorDayClosedCount,
                summary.SameDayClosedCount,
                summary.PreservedInProgressCount);
        }

        return summary;
    }
}
