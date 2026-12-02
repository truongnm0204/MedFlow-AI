using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class DoctorCapacitySettingConfiguration : IEntityTypeConfiguration<DoctorCapacitySetting>
{
    public void Configure(EntityTypeBuilder<DoctorCapacitySetting> builder)
    {
        builder.ToTable("doctor_capacity_settings", t =>
        {
            t.HasCheckConstraint(
                "chk_doctor_capacity_settings_daily_limit",
                "daily_limit IS NULL OR daily_limit > 0");
            t.HasCheckConstraint(
                "chk_doctor_capacity_settings_shift_limit",
                "shift_limit IS NULL OR shift_limit > 0");
        });

        builder.HasKey(s => s.Id);
        builder.Property(s => s.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(s => s.HospitalId)
            .HasColumnName("hospital_id")
            .IsRequired();

        builder.Property(s => s.DoctorId)
            .HasColumnName("doctor_id")
            .IsRequired();

        builder.Property(s => s.DailyLimit).HasColumnName("daily_limit");
        builder.Property(s => s.ShiftLimit).HasColumnName("shift_limit");
        builder.Property(s => s.Version).HasColumnName("version").HasDefaultValue(1).IsRequired();

        builder.Property(s => s.EffectiveFrom)
            .HasColumnName("effective_from")
            .HasColumnType("timestamp without time zone")
            .IsRequired();

        builder.Property(s => s.EffectiveTo)
            .HasColumnName("effective_to")
            .HasColumnType("timestamp without time zone");

        builder.HasIndex(s => new { s.DoctorId, s.EffectiveFrom })
            .HasDatabaseName("ix_doctor_capacity_settings_doctor_effective");

        builder.HasIndex(s => s.HospitalId)
            .HasDatabaseName("ix_doctor_capacity_settings_hospital_id");

        // At most one open (currently effective) row per doctor/hospital.
        builder.HasIndex(s => new { s.HospitalId, s.DoctorId })
            .IsUnique()
            .HasFilter("effective_to IS NULL")
            .HasDatabaseName("uq_doctor_capacity_settings_open");

        builder.HasOne(s => s.Doctor)
            .WithMany()
            .HasForeignKey(s => s.DoctorId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
