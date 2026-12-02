using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class DoctorServicePriceConfiguration : IEntityTypeConfiguration<DoctorServicePrice>
{
    public void Configure(EntityTypeBuilder<DoctorServicePrice> builder)
    {
        builder.ToTable("doctor_service_prices");

        builder.HasKey(p => p.Id);
        builder.Property(p => p.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(p => p.DoctorId).HasColumnName("doctor_id");
        builder.Property(p => p.ServiceId).HasColumnName("service_id");
        builder.Property(p => p.PriceAmount).HasColumnName("price_amount").HasPrecision(14, 2);
        builder.Property(p => p.EffectiveFrom)
            .HasColumnName("effective_from")
            .HasColumnType("timestamp without time zone");
        builder.Property(p => p.EffectiveTo)
            .HasColumnName("effective_to")
            .HasColumnType("timestamp without time zone");
        builder.Property(p => p.SetByUserId).HasColumnName("set_by_user_id");
        builder.Property(p => p.Reason).HasColumnName("reason").HasMaxLength(500);
        builder.Property(p => p.CreatedAt)
            .HasColumnName("created_at")
            .HasColumnType("timestamp without time zone");

        builder.HasIndex(p => new { p.DoctorId, p.ServiceId, p.EffectiveFrom })
            .HasDatabaseName("ix_doctor_service_prices_lookup");

        builder.HasIndex(p => p.ServiceId)
            .HasDatabaseName("ix_doctor_service_prices_service");

        builder.HasOne(p => p.Doctor)
            .WithMany(d => d.ServicePrices)
            .HasForeignKey(p => p.DoctorId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasOne(p => p.Service)
            .WithMany(s => s.DoctorServicePrices)
            .HasForeignKey(p => p.ServiceId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}
