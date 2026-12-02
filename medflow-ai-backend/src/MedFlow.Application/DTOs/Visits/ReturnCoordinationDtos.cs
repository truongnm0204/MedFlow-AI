namespace MedFlow.Application.DTOs.Visits;

public sealed record ReturnCoordinationDoctorCandidateDto(
    long DoctorId,
    string DoctorCode,
    string DoctorName,
    long? SpecialtyId,
    string? SpecialtyName,
    long? DepartmentId,
    string? DepartmentName,
    long? RoomId,
    string? RoomCode,
    string? RoomName,
    long? ServicePointId,
    string? ServicePointName,
    bool IsOriginalAssignedDoctor,
    bool IsEligible,
    bool IsAtCapacity,
    bool IsRecommended,
    string? RecommendationReason,
    int CurrentServingCount,
    int WaitingExaminationCount,
    int WaitingReturnCount,
    int UpcomingBookedAppointmentsTodayCount,
    int RemainingShiftBookedCount,
    int? RemainingShiftMinutes,
    int ProjectedLoadCount,
    IReadOnlyList<string> IneligibleReasons);

public sealed record ReturnCoordinationContextDto(
    long VisitId,
    string VisitCode,
    string VisitStatus,
    string PresenceState,
    bool IsPresentToday,
    int PresenceSessionNo,
    bool IsReadyForReturnConclusion,
    DateTime? ReadyForReturnAt,
    bool HasClinicalReviewItems,
    bool IsReturnOverdue,
    bool AllowDoctorReassignment,
    long? CurrentAssignedDoctorId,
    string? CurrentAssignedDoctorCode,
    string? CurrentAssignedDoctorName,
    long? CurrentExaminationRoomId,
    string? CurrentExaminationRoomCode,
    VisitQueueEnrollmentTicketDto? ActiveQueueEntry,
    ReturnCoordinationDoctorCandidateDto? OriginalDoctor,
    IReadOnlyList<ReturnCoordinationDoctorCandidateDto> EligibleDoctors,
    DateTime GeneratedAtUtc);

public sealed record CreateReturnEnrollmentRequestDto(
    long? DoctorId = null,
    long? RoomId = null,
    long? ServicePointId = null,
    string? Purpose = null,
    string? ReassignmentReason = null,
    string? Notes = null,
    string? IdempotencyKey = null,
    bool? ConfirmPresent = null);

public sealed record ConfirmVisitPresenceRequestDto(
    string? Method = null,
    string? Note = null);

public sealed record ReturnQueueSweepResultDto(
    int Scanned,
    int Created,
    int Skipped);

public sealed record ReturnAutoEnrollmentOutcomeDto(
    long VisitId,
    string OutcomeCode,
    long? QueueEntryId,
    string? TicketNo,
    int? QueueNumber,
    long? ServicePointId,
    string? Message);

public sealed record ReturnEnrollmentResponseDto(
    long VisitId,
    string VisitCode,
    string VisitStatus,
    string PresenceState,
    int PresenceSessionNo,
    long AssignedDoctorId,
    string AssignedDoctorCode,
    string AssignedDoctorName,
    bool DoctorWasReassigned,
    long? PreviousAssignedDoctorId,
    long? ExaminationRoomId,
    string? ExaminationRoomCode,
    string? ExaminationRoomName,
    string CoordinationPurpose,
    VisitQueueEnrollmentTicketDto Ticket);
