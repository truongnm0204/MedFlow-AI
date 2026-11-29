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
/// Quét phiếu hẹn trả kết quả CLS (#873):
/// <list type="bullet">
/// <item>Đánh dấu Incomplete Visit khi quá 7 ngày kể từ <c>scheduled_return_at</c> (chỉ marker, không đụng lâm sàng).</item>
/// <item>Phát thông báo kết quả sớm/trễ (<c>VISIT_RESULT_EARLY</c>/<c>VISIT_RESULT_DELAYED</c>) idempotent.</item>
/// </list>
/// </summary>
public sealed class VisitReturnScheduleProcessor : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IOptionsMonitor<ScheduleJobsOptions> _options;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<VisitReturnScheduleProcessor> _logger;

    public VisitReturnScheduleProcessor(
        IServiceScopeFactory scopeFactory,
        IOptionsMonitor<ScheduleJobsOptions> options,
        TimeProvider timeProvider,
        ILogger<VisitReturnScheduleProcessor> logger)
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
            _logger.LogInformation("VisitReturnScheduleProcessor is disabled via ScheduleJobs:Enabled=false.");
            return;
        }

        var interval = TimeSpan.FromMinutes(Math.Max(1, initialOpts.VisitReturnScheduleSweepIntervalMinutes));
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
                _logger.LogError(ex, "Unhandled error while running VisitReturnScheduleProcessor cycle.");
            }
        }
    }

    public async Task<VisitReturnScheduleSweepSummary> ProcessCycleAsync(CancellationToken ct = default)
    {
        await using var scope = _scopeFactory.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<IVisitReturnScheduleService>();
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        var summary = await service.ProcessDueSchedulesAsync(nowLocal, ct);

        if (summary.IncompleteMarkedCount > 0 ||
            summary.EarlyNotificationCount > 0 ||
            summary.DelayedNotificationCount > 0)
        {
            _logger.LogInformation(
                "Visit return sweep: {Incomplete} incomplete, {Early} early notifications, {Delayed} delayed notifications.",
                summary.IncompleteMarkedCount,
                summary.EarlyNotificationCount,
                summary.DelayedNotificationCount);
        }

        return summary;
    }
}
