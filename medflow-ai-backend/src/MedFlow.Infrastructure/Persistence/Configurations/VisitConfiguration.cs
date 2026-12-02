using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class VisitConfiguration : IEntityTypeConfiguration<Visit>
{
    public void Configure(EntityTypeBuilder<Visit> builder)
    {
        builder.ToTable("visits");

        builder.HasKey(v => v.Id);
        builder.Property(v => v.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(v => v.VisitCode)
            .HasColumnName("visit_code")
            .HasMaxLength(40);

        builder.Property(v => v.PatientId)
            .HasColumnName("patient_id");

        builder.Property(v => v.AppointmentId)
            .HasColumnName("appointment_id");

        builder.Property(v => v.AssignedDoctorId)
            .HasColumnName("assigned_doctor_id");

        builder.Property(v => v.ExaminationRoomId)
            .HasColumnName("examination_room_id");

        builder.Property(v => v.CheckedInByStaffId)
            .HasColumnName("checked_in_by_staff_id");

        builder.Property(v => v.ReasonForVisit)
            .HasColumnName("reason_for_visit");

        builder.Property(v => v.VisitPurpose)
            .HasColumnName("visit_purpose")
            .HasMaxLength(20);

        builder.Property(v => v.FollowUpOfVisitId)
            .HasColumnName("follow_up_of_visit_id");

        builder.HasOne<Visit>()
            .WithMany()
            .HasForeignKey(v => v.FollowUpOfVisitId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasIndex(v => v.FollowUpOfVisitId)
            .HasDatabaseName("ix_visits_follow_up_of_visit");

        builder.Property(v => v.Status)
            .HasColumnName("status")
            .HasMaxLength(30);

        builder.Property(v => v.CheckedInAt)
            .HasColumnName("checked_in_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(v => v.LastPresentDate)
            .HasColumnName("last_present_date")
            .HasColumnType("date");

        builder.Property(v => v.PresenceState)
            .HasColumnName("presence_state")
            .HasMaxLength(16)
            .HasDefaultValue("PRESENT")
            .IsRequired();

        builder.Property(v => v.PresenceSessionNo)
            .HasColumnName("presence_session_no")
            .HasDefaultValue(1)
            .IsRequired();

        builder.Property(v => v.LastResumedAt)
            .HasColumnName("last_resumed_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(v => v.ReadyForReturnAt)
            .HasColumnName("ready_for_return_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(v => v.ReturnIncompleteAt)
            .HasColumnName("return_incomplete_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(v => v.ReturnIncompleteReason)
            .HasColumnName("return_incomplete_reason")
            .HasMaxLength(500);

        builder.Property(v => v.OverdueReturnApprovedByDoctorId)
            .HasColumnName("overdue_return_approved_by_doctor_id");

        builder.Property(v => v.OverdueReturnApprovedAt)
            .HasColumnName("overdue_return_approved_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(v => v.OverdueReturnApprovalNote)
            .HasColumnName("overdue_return_approval_note");

        builder.Property(v => v.OverdueReturnResultSnapshot)
            .HasColumnName("overdue_return_result_snapshot")
            .HasMaxLength(128);

        builder.HasIndex(v => v.OverdueReturnApprovedByDoctorId)
            .HasDatabaseName("ix_visits_overdue_return_approved_by_doctor_id");

        builder.HasOne<Doctor>()
            .WithMany()
            .HasForeignKey(v => v.OverdueReturnApprovedByDoctorId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.Property(v => v.CompletedAt)
            .HasColumnName("completed_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(v => v.CompletedByDoctorId)
            .HasColumnName("completed_by_doctor_id");

        // #876 — administrative lifecycle, independent of clinical Finalize.
        builder.Property(v => v.AdministrativeStatus)
            .HasColumnName("administrative_status")
            .HasMaxLength(16)
            .HasDefaultValue("PENDING")
            .IsRequired();

        builder.Property(v => v.AdministrativeCheckedOutAt)
            .HasColumnName("administrative_checked_out_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(v => v.AdministrativeCheckedOutByUserId)
            .HasColumnName("administrative_checked_out_by_user_id");

        builder.Property(v => v.AdministrativeNote)
            .HasColumnName("administrative_note")
            .HasMaxLength(500);

        builder.HasIndex(v => new { v.AdministrativeStatus, v.CheckedInAt })
            .HasDatabaseName("ix_visits_administrative_status_checked_in");

        builder.HasOne<User>()
            .WithMany()
            .HasForeignKey(v => v.AdministrativeCheckedOutByUserId)
            .OnDelete(DeleteBehavior.SetNull);

        // B3 — confirmed examination price snapshot, read by charges/payments instead of re-resolving.
        builder.Property(v => v.ConfirmedPriceAmount)
            .HasColumnName("confirmed_price_amount")
            .HasPrecision(14, 2);

        builder.Property(v => v.ConfirmedPriceSource)
            .HasColumnName("confirmed_price_source")
            .HasMaxLength(24);

        builder.Property(v => v.ConfirmedPriceVersion)
            .HasColumnName("confirmed_price_version")
            .HasMaxLength(80);

        builder.Property(v => v.ConfirmedPriceDoctorId)
            .HasColumnName("confirmed_price_doctor_id");

        builder.Property(v => v.ConfirmedPriceAt)
            .HasColumnName("confirmed_price_at")
            .HasColumnType("timestamp without time zone");
    }
}
