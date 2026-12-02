using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Infrastructure.Identity;
using MedFlow.Infrastructure.Integrations.Notification;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("Connection string 'DefaultConnection' not found.");

        services.AddDbContext<MedFlowDbContext>(options =>
            options.UseNpgsql(connectionString));

        services.AddScoped<IApplicationDbContext>(sp =>
            sp.GetRequiredService<MedFlowDbContext>());
        services.AddSingleton<IDiagnosticResultFileStorage, Storage.LocalDiagnosticResultFileStorage>();
        services.AddScoped<IAppointmentBookingLock, AppointmentBookingLock>();
        services.AddScoped<IPaymentGatewayEventStore, PaymentGatewayEventStore>();
        services.AddScoped<IPatientIdentityClaimStore, PatientIdentityClaimStore>();

        services.AddScoped<IJwtTokenService, JwtTokenService>();
        services.AddScoped<IAuthSessionService, AuthSessionService>();
        services.AddTransient<IEmailSender, SmtpEmailSender>();

        // VNPT eKYC upstream client — no Origin header ever added (VNPT domain check rejects any
        // Origin, probe Q4); credentials injected per-request by EkycProxyService from env config.
        // No automatic retries: inference idempotency is unknown (double-charge risk) — see service docs.
        services.AddHttpClient("vnpt-ekyc")
            .ConfigureHttpClient(client =>
            {
                client.DefaultRequestHeaders.UserAgent.ParseAdd("MedFlowAI-EkycProxy/1.0");
                client.MaxResponseContentBufferSize = 4 * 1024 * 1024;
            });

        services.AddOptions<MedFlow.Application.Options.ScheduleJobsOptions>()
            .Bind(configuration.GetSection(MedFlow.Application.Options.ScheduleJobsOptions.SectionName))
            .Validate(
                o => o.OutboxIntervalSeconds > 0 &&
                     o.LifecycleIntervalMinutes > 0 &&
                     o.RollingSlotCheckHours > 0 &&
                     o.BatchSize > 0 &&
                     o.MaxEmailConcurrency > 0 &&
                     o.MaxRetryCount > 0 &&
                     o.SmtpTimeoutSeconds > 0 &&
                     o.ProcessingLeaseSeconds > o.SmtpTimeoutSeconds &&
                     o.DefaultReminderHours > 0 &&
                     o.DefaultRollingSlotWindowDays > 0 &&
                     o.MaxRollingSlotWindowDays >= o.DefaultRollingSlotWindowDays &&
                     o.DefaultSlotDurationMinutes >= 10 &&
                     o.DefaultSlotCapacity > 0 &&
                     o.StockReservationExpiryIntervalMinutes > 0 &&
                     o.VisitReturnScheduleSweepIntervalMinutes > 0 &&
                     o.QueueDayCloseIntervalMinutes > 0 &&
                     o.QueueDayCloseHour is >= 0 and <= 23 &&
                     o.QueueDayCloseMinute is >= 0 and <= 59,
                "ScheduleJobs options must specify positive intervals/capacities and ProcessingLeaseSeconds > SmtpTimeoutSeconds.")
            .ValidateOnStart();

        services.AddSingleton<BackgroundJobs.NotificationOutboxProcessor>();
        services.AddHostedService(sp => sp.GetRequiredService<BackgroundJobs.NotificationOutboxProcessor>());

        services.AddSingleton<BackgroundJobs.AppointmentLifecycleProcessor>();
        services.AddHostedService(sp => sp.GetRequiredService<BackgroundJobs.AppointmentLifecycleProcessor>());

        services.AddSingleton<BackgroundJobs.RollingExaminationSlotGenerator>();
        services.AddHostedService(sp => sp.GetRequiredService<BackgroundJobs.RollingExaminationSlotGenerator>());

        services.AddSingleton<BackgroundJobs.PaymentEnrollmentIntentRecoveryProcessor>();
        services.AddHostedService(sp => sp.GetRequiredService<BackgroundJobs.PaymentEnrollmentIntentRecoveryProcessor>());

        services.AddSingleton<BackgroundJobs.StockReservationExpiryProcessor>();
        services.AddHostedService(sp => sp.GetRequiredService<BackgroundJobs.StockReservationExpiryProcessor>());

        services.AddSingleton<BackgroundJobs.VisitReturnScheduleProcessor>();
        services.AddHostedService(sp => sp.GetRequiredService<BackgroundJobs.VisitReturnScheduleProcessor>());

        services.AddSingleton<BackgroundJobs.QueueDayCloseProcessor>();
        services.AddHostedService(sp => sp.GetRequiredService<BackgroundJobs.QueueDayCloseProcessor>());

        return services;
    }
}
