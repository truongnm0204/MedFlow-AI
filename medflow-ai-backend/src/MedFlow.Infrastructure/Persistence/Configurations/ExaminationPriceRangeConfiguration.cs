using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class ExaminationPriceRangeConfiguration : IEntityTypeConfiguration<ExaminationPriceRange>
{
    public void Configure(EntityTypeBuilder<ExaminationPriceRange> builder)
    {
        builder.ToTable("examination_price_ranges");

        builder.HasKey(r => r.Id);
        builder.Property(r => r.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(r => r.ServiceId).HasColumnName("service_id");
        builder.Property(r => r.MinPrice).HasColumnName("min_price").HasPrecision(14, 2);
        builder.Property(r => r.MaxPrice).HasColumnName("max_price").HasPrecision(14, 2);
        builder.Property(r => r.EffectiveFrom)
            .HasColumnName("effective_from")
            .HasColumnType("timestamp without time zone");
        builder.Property(r => r.EffectiveTo)
            .HasColumnName("effective_to")
            .HasColumnType("timestamp without time zone");
        builder.Property(r => r.CreatedByUserId).HasColumnName("created_by_user_id");
        builder.Property(r => r.Reason).HasColumnName("reason").HasMaxLength(500);
        builder.Property(r => r.CreatedAt)
            .HasColumnName("created_at")
            .HasColumnType("timestamp without time zone");

        builder.HasIndex(r => new { r.ServiceId, r.EffectiveFrom })
            .HasDatabaseName("ix_examination_price_ranges_service_start");

        builder.HasOne(r => r.Service)
            .WithMany(s => s.PriceRanges)
            .HasForeignKey(r => r.ServiceId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
