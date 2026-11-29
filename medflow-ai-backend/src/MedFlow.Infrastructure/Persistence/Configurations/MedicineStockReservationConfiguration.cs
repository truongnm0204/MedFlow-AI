using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class MedicineStockReservationConfiguration : IEntityTypeConfiguration<MedicineStockReservation>
{
    public void Configure(EntityTypeBuilder<MedicineStockReservation> builder)
    {
        builder.ToTable("medicine_stock_reservations", t =>
        {
            t.HasCheckConstraint(
                "chk_medicine_stock_reservations_quantity_positive",
                "\"quantity\" > 0");
            t.HasCheckConstraint(
                "chk_medicine_stock_reservations_status",
                "\"status\" IN ('ACTIVE', 'RELEASED', 'CONSUMED', 'EXPIRED')");
            t.HasCheckConstraint(
                "chk_medicine_stock_reservations_expiry_after_reserved",
                "\"expires_at\" > \"reserved_at\"");
        });

        builder.HasKey(r => r.Id);
        builder.Property(r => r.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(r => r.HospitalId)
            .HasColumnName("hospital_id")
            .IsRequired();

        builder.Property(r => r.PrescriptionId)
            .HasColumnName("prescription_id")
            .IsRequired();

        builder.Property(r => r.PrescriptionItemId)
            .HasColumnName("prescription_item_id")
            .IsRequired();

        builder.Property(r => r.MedicineId)
            .HasColumnName("medicine_id")
            .IsRequired();

        builder.Property(r => r.MedicineBatchId)
            .HasColumnName("medicine_batch_id")
            .IsRequired();

        builder.Property(r => r.Quantity)
            .HasColumnName("quantity")
            .HasColumnType("numeric(14,3)")
            .IsRequired();

        builder.Property(r => r.ReservedAt)
            .HasColumnName("reserved_at")
            .HasColumnType("timestamp without time zone")
            .IsRequired();

        builder.Property(r => r.ExpiresAt)
            .HasColumnName("expires_at")
            .HasColumnType("timestamp without time zone")
            .IsRequired();

        builder.Property(r => r.Status)
            .HasColumnName("status")
            .HasMaxLength(16)
            .IsRequired();

        builder.Property(r => r.IsPaidHold)
            .HasColumnName("is_paid_hold")
            .IsRequired();

        builder.Property(r => r.ReleasedAt)
            .HasColumnName("released_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(r => r.ConsumedAt)
            .HasColumnName("consumed_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(r => r.CreatedAt)
            .HasColumnName("created_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(r => r.CreatedByUserId)
            .HasColumnName("created_by_user_id");

        builder.Property(r => r.UpdatedAt)
            .HasColumnName("updated_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(r => r.UpdatedByUserId)
            .HasColumnName("updated_by_user_id");

        builder.HasIndex(r => new { r.MedicineBatchId, r.Status, r.ExpiresAt })
            .HasDatabaseName("ix_medicine_stock_reservations_batch_status_expiry");

        builder.HasIndex(r => new { r.PrescriptionId, r.Status })
            .HasDatabaseName("ix_medicine_stock_reservations_prescription_status");

        builder.HasIndex(r => new { r.Status, r.ExpiresAt })
            .HasDatabaseName("ix_medicine_stock_reservations_status_expires_at");
    }
}
