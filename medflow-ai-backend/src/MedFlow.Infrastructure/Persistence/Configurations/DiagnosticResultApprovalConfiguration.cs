using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class DiagnosticResultApprovalConfiguration : IEntityTypeConfiguration<DiagnosticResultApproval>
{
    public void Configure(EntityTypeBuilder<DiagnosticResultApproval> builder)
    {
        builder.ToTable("diagnostic_result_approvals");

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(x => x.DiagnosticResultId)
            .HasColumnName("diagnostic_result_id");

        builder.Property(x => x.DiagnosticOrderId)
            .HasColumnName("diagnostic_order_id");

        builder.Property(x => x.ApproverUserId)
            .HasColumnName("approver_user_id");

        builder.Property(x => x.Role)
            .HasColumnName("role")
            .HasMaxLength(16);

        builder.Property(x => x.ApprovedAt)
            .HasColumnName("approved_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(x => x.Note)
            .HasColumnName("note")
            .HasMaxLength(500);

        builder.HasIndex(x => new { x.DiagnosticResultId, x.Role })
            .HasDatabaseName("uq_diagnostic_result_approvals_result_role")
            .IsUnique();

        builder.HasIndex(x => x.DiagnosticOrderId)
            .HasDatabaseName("ix_diagnostic_result_approvals_order_id");
    }
}
