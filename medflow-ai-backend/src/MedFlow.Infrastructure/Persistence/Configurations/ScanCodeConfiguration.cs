using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public sealed class ScanCodeConfiguration : IEntityTypeConfiguration<ScanCode>
{
    public void Configure(EntityTypeBuilder<ScanCode> builder)
    {
        builder.ToTable("scan_codes", t => t.HasCheckConstraint(
            "chk_scan_codes_target_type",
            "\"target_type\" IN ('RETURN_SCHEDULE', 'APPOINTMENT', 'VISIT', 'DIAGNOSTIC_ORDER')"));

        builder.HasKey(s => s.Id);
        builder.Property(s => s.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(s => s.Code)
            .HasColumnName("code")
            .HasMaxLength(16)
            .IsRequired();

        builder.Property(s => s.TargetType)
            .HasColumnName("target_type")
            .HasMaxLength(32)
            .IsRequired();

        builder.Property(s => s.TargetId)
            .HasColumnName("target_id")
            .IsRequired();

        builder.Property(s => s.HospitalId)
            .HasColumnName("hospital_id")
            .IsRequired();

        builder.Property(s => s.CreatedAt)
            .HasColumnName("created_at")
            .HasColumnType("timestamp without time zone")
            .IsRequired();

        builder.Property(s => s.CreatedByUserId)
            .HasColumnName("created_by_user_id");

        builder.Property(s => s.RevokedAt)
            .HasColumnName("revoked_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(s => s.RevokedByUserId)
            .HasColumnName("revoked_by_user_id");

        builder.HasIndex(s => s.Code)
            .IsUnique()
            .HasDatabaseName("ux_scan_codes_code");

        builder.HasIndex(s => new { s.TargetType, s.TargetId })
            .IsUnique()
            .HasDatabaseName("ux_scan_codes_active_target")
            .HasFilter("\"revoked_at\" IS NULL");

        builder.HasOne<Hospital>()
            .WithMany()
            .HasForeignKey(s => s.HospitalId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne<User>()
            .WithMany()
            .HasForeignKey(s => s.CreatedByUserId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne<User>()
            .WithMany()
            .HasForeignKey(s => s.RevokedByUserId)
            .OnDelete(DeleteBehavior.SetNull);
    }
}
