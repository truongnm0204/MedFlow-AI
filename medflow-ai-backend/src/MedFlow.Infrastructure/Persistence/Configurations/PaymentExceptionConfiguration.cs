using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class PaymentExceptionConfiguration : IEntityTypeConfiguration<PaymentException>
{
    public void Configure(EntityTypeBuilder<PaymentException> builder)
    {
        builder.ToTable("payment_exceptions");

        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(e => e.ExceptionCode)
            .HasColumnName("exception_code")
            .HasMaxLength(40)
            .IsRequired();

        builder.Property(e => e.HospitalId).HasColumnName("hospital_id");
        builder.Property(e => e.VisitId).HasColumnName("visit_id");
        builder.Property(e => e.VisitChargeId).HasColumnName("visit_charge_id");
        builder.Property(e => e.PaymentId).HasColumnName("payment_id");
        builder.Property(e => e.PaymentGatewayEventId).HasColumnName("payment_gateway_event_id");

        builder.Property(e => e.Category)
            .HasColumnName("category")
            .HasMaxLength(32)
            .IsRequired();

        builder.Property(e => e.Status)
            .HasColumnName("status")
            .HasMaxLength(16)
            .HasDefaultValue("OPEN")
            .IsRequired();

        builder.Property(e => e.Amount)
            .HasColumnName("amount")
            .HasColumnType("numeric(14,2)");

        builder.Property(e => e.Currency)
            .HasColumnName("currency")
            .HasMaxLength(3)
            .HasDefaultValue("VND")
            .IsRequired();

        builder.Property(e => e.Reason)
            .HasColumnName("reason")
            .HasMaxLength(500)
            .IsRequired();

        builder.Property(e => e.OpenedAt)
            .HasColumnName("opened_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(e => e.OpenedByUserId).HasColumnName("opened_by_user_id");

        builder.Property(e => e.ResolvedAt)
            .HasColumnName("resolved_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(e => e.ResolvedByUserId).HasColumnName("resolved_by_user_id");

        builder.Property(e => e.ResolutionMethod)
            .HasColumnName("resolution_method")
            .HasMaxLength(32);

        builder.Property(e => e.RefundAmount)
            .HasColumnName("refund_amount")
            .HasColumnType("numeric(14,2)");

        builder.Property(e => e.RefundReceiptCode)
            .HasColumnName("refund_receipt_code")
            .HasMaxLength(50);

        builder.Property(e => e.RefundedAt)
            .HasColumnName("refunded_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(e => e.ResolutionNote)
            .HasColumnName("resolution_note")
            .HasMaxLength(500);

        builder.Property(e => e.UpdatedAt)
            .HasColumnName("updated_at")
            .HasColumnType("timestamp without time zone");

        builder.HasIndex(e => e.ExceptionCode)
            .IsUnique()
            .HasDatabaseName("uq_payment_exceptions_code");

        builder.HasIndex(e => new { e.HospitalId, e.Status, e.OpenedAt })
            .HasDatabaseName("ix_payment_exceptions_hospital_status_opened");

        builder.HasIndex(e => new { e.VisitId, e.Status })
            .HasDatabaseName("ix_payment_exceptions_visit_status");

        builder.HasIndex(e => e.PaymentId)
            .HasDatabaseName("ix_payment_exceptions_payment_id");

        builder.HasOne<Hospital>()
            .WithMany()
            .HasForeignKey(e => e.HospitalId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne<Visit>()
            .WithMany()
            .HasForeignKey(e => e.VisitId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne<VisitCharge>()
            .WithMany()
            .HasForeignKey(e => e.VisitChargeId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne<Payment>()
            .WithMany()
            .HasForeignKey(e => e.PaymentId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasOne<PaymentGatewayEvent>()
            .WithMany()
            .HasForeignKey(e => e.PaymentGatewayEventId)
            .OnDelete(DeleteBehavior.SetNull);
    }
}
