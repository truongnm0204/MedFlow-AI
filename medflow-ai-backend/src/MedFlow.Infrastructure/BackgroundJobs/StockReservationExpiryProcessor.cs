using MedFlow.Application.Common.Time;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace MedFlow.Infrastructure.BackgroundJobs;

/// <summary>
/// Quét reservation giữ thuốc quá 60 phút (Issue #868):
/// chưa thanh toán → EXPIRED (giải phóng tồn khả dụng);
/// đã thanh toán → is_paid_hold = true, KHÔNG giải phóng (owner decision 8a).
/// </summary>
public sealed class StockReservationExpiryProcessor : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IOptionsMonitor<ScheduleJobsOptions> _options;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<StockReservationExpiryProcessor> _logger;

    public StockReservationExpiryProcessor(
        IServiceScopeFactory scopeFactory,
        IOptionsMonitor<ScheduleJobsOptions> options,
        TimeProvider timeProvider,
        ILogger<StockReservationExpiryProcessor> logger)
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
            _logger.LogInformation("StockReservationExpiryProcessor is disabled via ScheduleJobs:Enabled=false.");
            return;
        }

        var interval = TimeSpan.FromMinutes(Math.Max(1, initialOpts.StockReservationExpiryIntervalMinutes));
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
                _logger.LogError(ex, "Unhandled error while running StockReservationExpiryProcessor cycle.");
            }
        }
    }

    public async Task<StockReservationExpirySummary> ProcessCycleAsync(CancellationToken ct = default)
    {
        await using var scope = _scopeFactory.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<IStockReservationService>();
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);

        var summary = await service.ReleaseExpiredAsync(nowUtc, ct);

        if (summary.ExpiredCount > 0 || summary.PaidHoldCount > 0)
        {
            _logger.LogInformation(
                "Stock reservation expiry: {Expired} released, {PaidHold} paid holds retained.",
                summary.ExpiredCount,
                summary.PaidHoldCount);
        }

        return summary;
    }
}
