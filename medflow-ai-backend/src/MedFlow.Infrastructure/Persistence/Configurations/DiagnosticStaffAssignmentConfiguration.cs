using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class DiagnosticStaffAssignmentConfiguration : IEntityTypeConfiguration<DiagnosticStaffAssignment>
{
    public void Configure(EntityTypeBuilder<DiagnosticStaffAssignment> builder)
    {
        builder.ToTable("diagnostic_staff_assignments");

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(x => x.StaffId).HasColumnName("staff_id").IsRequired();
        builder.Property(x => x.ServicePointId).HasColumnName("service_point_id").IsRequired();
        builder.Property(x => x.HospitalId).HasColumnName("hospital_id").IsRequired();
        builder.Property(x => x.EffectiveFrom)
            .HasColumnName("effective_from")
            .HasColumnType("date")
            .IsRequired();
        builder.Property(x => x.EffectiveTo)
            .HasColumnName("effective_to")
            .HasColumnType("date");
        builder.Property(x => x.IsActive).HasColumnName("is_active").HasDefaultValue(true);
        builder.Property(x => x.Reason).HasColumnName("reason").HasMaxLength(500);
        builder.Property(x => x.CreatedAt)
            .HasColumnName("created_at")
            .HasColumnType("timestamp without time zone")
            .IsRequired();
        builder.Property(x => x.CreatedByUserId).HasColumnName("created_by_user_id");

        builder.HasOne<Staff>()
            .WithMany()
            .HasForeignKey(x => x.StaffId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne<QueueServicePoint>()
            .WithMany()
            .HasForeignKey(x => x.ServicePointId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne<Hospital>()
            .WithMany()
            .HasForeignKey(x => x.HospitalId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne<User>()
            .WithMany()
            .HasForeignKey(x => x.CreatedByUserId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(x => x.StaffId).HasDatabaseName("ix_diagnostic_staff_assignments_staff_id");
        builder.HasIndex(x => x.ServicePointId).HasDatabaseName("ix_diagnostic_staff_assignments_service_point_id");
        builder.HasIndex(x => x.HospitalId).HasDatabaseName("ix_diagnostic_staff_assignments_hospital_id");
        builder.HasIndex(x => new { x.StaffId, x.ServicePointId })
            .HasDatabaseName("uq_diagnostic_staff_assignments_active")
            .IsUnique()
            .HasFilter("is_active");
    }
}
