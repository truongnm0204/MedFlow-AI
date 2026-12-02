namespace MedFlow.Domain.Entities;

public class Visit
{
    public long Id { get; set; }
    public string? VisitCode { get; set; }
    public long? PatientId { get; set; }
    public long? AppointmentId { get; set; }
    public long? AssignedDoctorId { get; set; }
    public long? ExaminationRoomId { get; set; }
    public long? CheckedInByStaffId { get; set; }
    public string? ReasonForVisit { get; set; }
    /// <summary>BF-05 classification: FIRST_VISIT, FOLLOW_UP, HEALTH_CHECKUP, CONSULTATION.</summary>
    public string? VisitPurpose { get; set; }
    /// <summary>Latest completed visit this follow-up continues (follow-up remains a new Visit).</summary>
    public long? FollowUpOfVisitId { get; set; }
    public string? Status { get; set; }
    public DateTime? CheckedInAt { get; set; }
    public DateOnly? LastPresentDate { get; set; }
    public string PresenceState { get; set; } = "PRESENT";
    public int PresenceSessionNo { get; set; } = 1;
    public DateTime? LastResumedAt { get; set; }
    public DateTime? ReadyForReturnAt { get; set; }
    /// <summary>
    /// Đánh dấu Visit thuộc diện chưa hoàn tất do quá 7 ngày kể từ ngày hẹn quay lại (#873).
    /// KHÔNG tự hoàn tất hồ sơ lâm sàng, KHÔNG ghi chẩn đoán, KHÔNG xoá kết quả CLS.
    /// </summary>
    public DateTime? ReturnIncompleteAt { get; set; }
    public string? ReturnIncompleteReason { get; set; }
    public long? OverdueReturnApprovedByDoctorId { get; set; }
    public DateTime? OverdueReturnApprovedAt { get; set; }
    public string? OverdueReturnApprovalNote { get; set; }
    public string? OverdueReturnResultSnapshot { get; set; }
    public DateTime? CompletedAt { get; set; }
    public long? CompletedByDoctorId { get; set; }

    /// <summary>
    /// Administrative lifecycle (#876, BR-BF04-14), independent of the clinical lifecycle:
    /// PENDING until reception/Hospital Admin runs the debt-aware check-out.
    /// </summary>
    public string AdministrativeStatus { get; set; } = Constants.VisitAdministrativeStatuses.Pending;
    public DateTime? AdministrativeCheckedOutAt { get; set; }
    public long? AdministrativeCheckedOutByUserId { get; set; }
    public string? AdministrativeNote { get; set; }

    /// <summary>Examination price confirmed for this visit (snapshot; charges/payments must read this).</summary>
    public decimal? ConfirmedPriceAmount { get; set; }

    /// <summary>SERVICE_DEFAULT or DOCTOR_SERVICE at confirmation time.</summary>
    public string? ConfirmedPriceSource { get; set; }

    /// <summary>Price schedule version (service price id and/or doctor price id) at confirmation time.</summary>
    public string? ConfirmedPriceVersion { get; set; }

    /// <summary>Doctor whose price was confirmed; NULL when the service default applies.</summary>
    public long? ConfirmedPriceDoctorId { get; set; }

    public DateTime? ConfirmedPriceAt { get; set; }
}
