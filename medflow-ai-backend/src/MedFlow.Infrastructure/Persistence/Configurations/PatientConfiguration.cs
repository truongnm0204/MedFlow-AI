using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace MedFlow.Infrastructure.Persistence.Configurations;

public class PatientConfiguration : IEntityTypeConfiguration<Patient>
{
    public void Configure(EntityTypeBuilder<Patient> builder)
    {
        builder.ToTable("patients", table =>
        {
            table.HasCheckConstraint(
                "chk_patients_identity_status",
                "\"identity_status\" IN ('VERIFIED','UNVERIFIED')");
            table.HasCheckConstraint(
                "chk_patients_unverified_reason",
                "\"unverified_reason\" IS NULL OR (\"identity_status\" = 'UNVERIFIED' AND \"unverified_reason\" IN ('CHILD','FOREIGNER','NO_VALID_DOCUMENT','CONSENT_DECLINED','VNPT_UNAVAILABLE','QUOTA_EXHAUSTED'))");
        });

        builder.HasKey(p => p.Id);
        builder.Property(p => p.Id)
            .HasColumnName("id")
            .UseIdentityByDefaultColumn();

        builder.Property(p => p.PatientCode).HasColumnName("patient_code").HasMaxLength(40).IsRequired();
        builder.HasIndex(p => p.PatientCode).IsUnique().HasDatabaseName("uq_patients_patient_code");

        builder.Property(p => p.UserId).HasColumnName("user_id");
        builder.HasIndex(p => p.UserId)
            .IsUnique()
            .HasFilter("user_id IS NOT NULL")
            .HasDatabaseName("uq_patients_user_id");
        // FK + one-to-one with User is configured in UserConfiguration.

        builder.Property(p => p.FullName).HasColumnName("full_name").HasMaxLength(200).IsRequired();
        builder.Property(p => p.DateOfBirth).HasColumnName("date_of_birth");
        builder.Property(p => p.Gender).HasColumnName("gender").HasMaxLength(16);
        builder.Property(p => p.Phone).HasColumnName("phone").HasMaxLength(30);
        builder.Property(p => p.Email).HasColumnName("email").HasMaxLength(255);

        builder.Property(p => p.IdentificationHash).HasColumnName("identification_hash").HasMaxLength(128);
        builder.HasIndex(p => p.IdentificationHash)
            .IsUnique()
            .HasDatabaseName("uq_patients_identification_hash");

        builder.Property(p => p.IdentificationLast4)
            .HasColumnName("identification_last4")
            .HasMaxLength(4)
            .IsFixedLength();

        builder.Property(p => p.IdentificationHashHmac)
            .HasColumnName("identification_hash_hmac")
            .HasMaxLength(128);
        builder.HasIndex(p => p.IdentificationHashHmac)
            .IsUnique()
            .HasDatabaseName("uq_patients_identification_hash_hmac");

        builder.Property(p => p.HashVersion).HasColumnName("hash_version").HasColumnType("smallint");

        builder.Property(p => p.IdentityStatus)
            .HasColumnName("identity_status")
            .HasMaxLength(16)
            .HasDefaultValue(MedFlow.Domain.Constants.PatientIdentityStatuses.Unverified)
            .IsRequired();
        builder.Property(p => p.UnverifiedReason).HasColumnName("unverified_reason").HasMaxLength(32);
        builder.Property(p => p.IdentityNote).HasColumnName("identity_note");
        builder.HasIndex(p => p.IdentityStatus).HasDatabaseName("ix_patients_identity_status");

        builder.Property(p => p.Address).HasColumnName("address");
        builder.Property(p => p.Status).HasColumnName("status").HasMaxLength(16);
        builder.Property(p => p.BloodType).HasColumnName("blood_type").HasMaxLength(8);
        builder.Property(p => p.EmergencyContactName).HasColumnName("emergency_contact_name").HasMaxLength(200);
        builder.Property(p => p.EmergencyContactRelationship).HasColumnName("emergency_contact_relationship").HasMaxLength(60);
        builder.Property(p => p.EmergencyContactPhone).HasColumnName("emergency_contact_phone").HasMaxLength(30);
    }
}
