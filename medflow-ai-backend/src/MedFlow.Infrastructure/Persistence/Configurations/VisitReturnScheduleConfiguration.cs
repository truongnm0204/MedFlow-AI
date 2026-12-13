using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public sealed class VisitReturnScheduleConfiguration : IEntityTypeConfiguration<VisitReturnSchedule>
{
    public void Configure(EntityTypeBuilder<VisitReturnSchedule> builder)
    {
        builder.ToTable("visit_return_schedules", t =>
        {
            t.HasCheckConstraint(
                "chk_visit_return_schedules_status",
                "\"status\" IN ('SCHEDULED', 'RESCHEDULED', 'ARRIVED', 'NO_SHOW', 'INCOMPLETE', 'CANCELLED')");
            t.HasCheckConstraint(
                "chk_visit_return_schedules_time_order",
                "\"scheduled_return_at\" >= \"expected_result_at\"");
            t.HasCheckConstraint(
                "chk_visit_return_schedules_reschedule_count_nonnegative",
                "\"reschedule_count\" >= 0");
            t.HasCheckConstraint(
                "chk_visit_return_schedules_version_positive",
                "\"version\" >= 1");
        });

        builder.HasKey(s => s.Id);
        builder.Property(s => s.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(s => s.HospitalId)
            .HasColumnName("hospital_id")
            .IsRequired();

        builder.Property(s => s.VisitId)
            .HasColumnName("visit_id")
            .IsRequired();

        builder.Property(s => s.DiagnosticOrderId)
            .HasColumnName("diagnostic_order_id");

        builder.Property(s => s.ScheduleCode)
            .HasColumnName("schedule_code")
            .HasMaxLength(40)
            .IsRequired();

        builder.Property(s => s.ExpectedResultAt)
            .HasColumnName("expected_result_at")
            .HasColumnType("timestamp without time zone")
            .IsRequired();

        builder.Property(s => s.ScheduledReturnAt)
            .HasColumnName("scheduled_return_at")
            .HasColumnType("timestamp without time zone")
            .IsRequired();

        builder.Property(s => s.Status)
            .HasColumnName("status")
            .HasMaxLength(20)
            .IsRequired();

        builder.Property(s => s.Instructions)
            .HasColumnName("instructions")
            .HasMaxLength(500);

        builder.Property(s => s.Note)
            .HasColumnName("note")
            .HasMaxLength(500);

        builder.Property(s => s.ArrivedAt)
            .HasColumnName("arrived_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(s => s.NoShowAt)
            .HasColumnName("no_show_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(s => s.IncompleteAt)
            .HasColumnName("incomplete_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(s => s.CancelledAt)
            .HasColumnName("cancelled_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(s => s.CancelledByUserId)
            .HasColumnName("cancelled_by_user_id");

        builder.Property(s => s.CancellationReason)
            .HasColumnName("cancellation_reason")
            .HasMaxLength(500);

        builder.Property(s => s.RescheduleCount)
            .HasColumnName("reschedule_count")
            .HasDefaultValue(0)
            .IsRequired();

        builder.Property(s => s.CreatedAt)
            .HasColumnName("created_at")
            .HasColumnType("timestamp without time zone")
            .IsRequired();

        builder.Property(s => s.CreatedByUserId)
            .HasColumnName("created_by_user_id");

        builder.Property(s => s.UpdatedAt)
            .HasColumnName("updated_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(s => s.UpdatedByUserId)
            .HasColumnName("updated_by_user_id");

        builder.Property(s => s.LastStatusChangedAt)
            .HasColumnName("last_status_changed_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(s => s.Version)
            .HasColumnName("version")
            .HasDefaultValue(1)
            .IsRequired();

        builder.HasIndex(s => s.ScheduleCode)
            .IsUnique()
            .HasDatabaseName("ux_visit_return_schedules_schedule_code");

        builder.HasIndex(s => new { s.Status, s.ScheduledReturnAt })
            .HasDatabaseName("ix_visit_return_schedules_status_scheduled_return");

        builder.HasIndex(s => new { s.HospitalId, s.ScheduledReturnAt })
            .HasDatabaseName("ix_visit_return_schedules_hospital_scheduled_return");

        builder.HasIndex(s => s.VisitId)
            .HasDatabaseName("ix_visit_return_schedules_visit_id");

        builder.HasIndex(s => s.VisitId)
            .IsUnique()
            .HasDatabaseName("ux_visit_return_schedules_active_visit")
            .HasFilter("\"status\" IN ('SCHEDULED', 'RESCHEDULED')");

        builder.HasOne<Hospital>()
            .WithMany()
            .HasForeignKey(s => s.HospitalId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne<Visit>()
            .WithMany()
            .HasForeignKey(s => s.VisitId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne<DiagnosticOrder>()
            .WithMany()
            .HasForeignKey(s => s.DiagnosticOrderId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
