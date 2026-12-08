using MedFlow.Application.Services.Notifications;
using MedFlow.Domain.Entities;

namespace MedFlow.UnitTests.Notifications;

public sealed class AppointmentLateNotificationChannelsTests
{
    private static readonly DateTime StartsAt = new(2026, 11, 25, 9, 40, 0, DateTimeKind.Unspecified);
    private static readonly DateTime EndsAt = new(2026, 11, 25, 10, 20, 0, DateTimeKind.Unspecified);
    private static readonly DateTime NowLocal = new(2026, 11, 25, 10, 0, 0, DateTimeKind.Unspecified);

    [Fact]
    public void CreateLateNotifications_WithValidEmail_ReturnsInAppAndEmail()
    {
        var notifications = AppointmentNotificationComposer.CreateLateNotifications(
            patientId: 11,
            appointmentId: 600,
            slotId: 200,
            appointmentCode: "APT-LATE-600",
            serviceName: "Khám Nội",
            startsAt: StartsAt,
            endsAt: EndsAt,
            authorizedEmail: "patient01@medflow.test",
            nowLocal: NowLocal);

        Assert.Equal(2, notifications.Count);

        var inApp = Assert.Single(notifications, n => n.Channel == Notification.ChannelInApp);
        Assert.Equal(Notification.StatusDelivered, inApp.Status);
        Assert.Null(inApp.Recipient);
        Assert.Equal(11, inApp.PatientId);
        Assert.Equal(600, inApp.AppointmentId);
        Assert.Equal(Notification.TypeAppointmentLate, inApp.NotificationType);

        var email = Assert.Single(notifications, n => n.Channel == Notification.ChannelEmail);
        Assert.Equal(Notification.StatusPending, email.Status);
        Assert.Equal("patient01@medflow.test", email.Recipient);
        Assert.Equal(Notification.TypeAppointmentLate, email.NotificationType);

        // Content is shared across both channels.
        Assert.Equal(inApp.Subject, email.Subject);
        Assert.Equal(inApp.Body, email.Body);
        Assert.Contains("10:20", email.Body);
        Assert.Contains("check-in", email.Body);
    }

    [Fact]
    public void CreateLateNotifications_WithoutEmail_ReturnsInAppOnly()
    {
        var notifications = AppointmentNotificationComposer.CreateLateNotifications(
            patientId: 11,
            appointmentId: 600,
            slotId: 200,
            appointmentCode: "APT-LATE-600",
            serviceName: "Khám Nội",
            startsAt: StartsAt,
            endsAt: EndsAt,
            authorizedEmail: null,
            nowLocal: NowLocal);

        var inApp = Assert.Single(notifications);
        Assert.Equal(Notification.ChannelInApp, inApp.Channel);
        Assert.Equal(Notification.StatusDelivered, inApp.Status);
        Assert.Null(inApp.Recipient);
    }

    [Fact]
    public void CreateLateNotifications_IdempotencyKeysDifferByChannel()
    {
        var notifications = AppointmentNotificationComposer.CreateLateNotifications(
            patientId: 11,
            appointmentId: 600,
            slotId: 200,
            appointmentCode: "APT-LATE-600",
            serviceName: "Khám Nội",
            startsAt: StartsAt,
            endsAt: EndsAt,
            authorizedEmail: "patient01@medflow.test",
            nowLocal: NowLocal);

        var keys = notifications.Select(n => n.IdempotencyKey).ToList();
        Assert.Equal(2, keys.Distinct().Count());
        Assert.Equal("appt-late:600:200:IN_APP", notifications.Single(n => n.Channel == Notification.ChannelInApp).IdempotencyKey);
        Assert.Equal("appt-late:600:200:EMAIL", notifications.Single(n => n.Channel == Notification.ChannelEmail).IdempotencyKey);
    }
}
