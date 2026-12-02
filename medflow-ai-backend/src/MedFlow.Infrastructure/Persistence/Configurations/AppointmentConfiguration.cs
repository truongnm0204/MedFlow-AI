using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class AppointmentConfiguration : IEntityTypeConfiguration<Appointment>
{
    public void Configure(EntityTypeBuilder<Appointment> builder)
    {
        builder.ToTable("appointments");

        builder.HasKey(a => a.Id);
        builder.Property(a => a.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(a => a.AppointmentCode)
            .HasColumnName("appointment_code")
            .HasMaxLength(40);

        builder.Property(a => a.PatientId)
            .HasColumnName("patient_id");

        builder.Property(a => a.SlotId)
            .HasColumnName("slot_id");

        builder.Property(a => a.BookingChannel)
            .HasColumnName("booking_channel")
            .HasMaxLength(12);

        builder.Property(a => a.IdempotencyKey)
            .HasColumnName("idempotency_key")
            .HasMaxLength(100);

        builder.Property(a => a.ReceptionNote)
            .HasColumnName("reception_note");

        builder.Property(a => a.ReasonForVisit)
            .HasColumnName("reason_for_visit");

        builder.Property(a => a.Status)
            .HasColumnName("status")
            .HasMaxLength(20);

        builder.Property(a => a.BookedByUserId)
            .HasColumnName("booked_by_user_id");

        builder.Property(a => a.BookedAt)
            .HasColumnName("booked_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(a => a.CancellationReason)
            .HasColumnName("cancellation_reason");

        builder.Property(a => a.CancelledAt)
            .HasColumnName("cancelled_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(a => a.CancelledByUserId)
            .HasColumnName("cancelled_by_user_id");

        builder.Property(a => a.RootAppointmentId)
            .HasColumnName("root_appointment_id");

        builder.Property(a => a.RescheduledFromAppointmentId)
            .HasColumnName("rescheduled_from_appointment_id");

        builder.Property(a => a.QuotedPriceAmount)
            .HasColumnName("quoted_price_amount")
            .HasPrecision(14, 2);

        builder.Property(a => a.QuotedPriceSource)
            .HasColumnName("quoted_price_source")
            .HasMaxLength(24);

        builder.Property(a => a.QuotedPriceMode)
            .HasColumnName("quoted_price_mode")
            .HasMaxLength(16);

        builder.Property(a => a.QuotedPriceVersion)
            .HasColumnName("quoted_price_version")
            .HasMaxLength(80);

        builder.Property(a => a.QuotedPriceDoctorId)
            .HasColumnName("quoted_price_doctor_id");

        builder.Property(a => a.QuotedPriceAt)
            .HasColumnName("quoted_price_at")
            .HasColumnType("timestamp without time zone");

        builder.Property<uint>("xmin")
            .HasColumnName("xmin")
            .IsRowVersion();

        builder.HasIndex(a => a.RootAppointmentId)
            .HasDatabaseName("ix_appointments_root_appointment_id");

        builder.HasOne(a => a.Slot)
            .WithMany(s => s.Appointments)
            .HasForeignKey(a => a.SlotId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(a => a.Patient)
            .WithMany()
            .HasForeignKey(a => a.PatientId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
