using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class DiagnosticResultFileConfiguration : IEntityTypeConfiguration<DiagnosticResultFile>
{
    public void Configure(EntityTypeBuilder<DiagnosticResultFile> builder)
    {
        builder.ToTable("diagnostic_result_files");

        builder.HasKey(x => x.Id);
        builder.Property(x => x.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(x => x.HospitalId)
            .HasColumnName("hospital_id");

        builder.Property(x => x.DiagnosticOrderId)
            .HasColumnName("diagnostic_order_id");

        builder.Property(x => x.DiagnosticResultId)
            .HasColumnName("diagnostic_result_id");

        builder.Property(x => x.FileName)
            .HasColumnName("file_name")
            .HasMaxLength(255);

        builder.Property(x => x.MimeType)
            .HasColumnName("mime_type")
            .HasMaxLength(100);

        builder.Property(x => x.SizeBytes)
            .HasColumnName("size_bytes");

        builder.Property(x => x.StorageKey)
            .HasColumnName("storage_key")
            .HasMaxLength(400);

        builder.Property(x => x.ChecksumSha256)
            .HasColumnName("checksum_sha256")
            .HasMaxLength(64);

        builder.Property(x => x.UploadedByUserId)
            .HasColumnName("uploaded_by_user_id");

        builder.Property(x => x.UploadedAt)
            .HasColumnName("uploaded_at")
            .HasColumnType("timestamp without time zone");

        builder.Property(x => x.Status)
            .HasColumnName("status")
            .HasMaxLength(16);

        builder.Property(x => x.Note)
            .HasColumnName("note")
            .HasMaxLength(500);

        builder.HasIndex(x => x.StorageKey)
            .HasDatabaseName("uq_diagnostic_result_files_storage_key")
            .IsUnique();

        builder.HasIndex(x => new { x.DiagnosticOrderId, x.Status })
            .HasDatabaseName("ix_diagnostic_result_files_order_status");

        builder.HasIndex(x => new { x.HospitalId, x.UploadedAt })
            .HasDatabaseName("ix_diagnostic_result_files_hospital_uploaded")
            .IsDescending(false, true);
    }
}
