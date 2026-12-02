namespace MedFlow.Application.DTOs.Visits;

/// <summary>POST /api/v1/queue-entries/{idOrCode}/call — bác sĩ/lễ tân chủ động gọi một lượt cụ thể vào phòng (gọi sớm).</summary>
public sealed record CallQueueEntryRequest(string? Note = null);

public sealed record CallQueueEntryPatientDto(
    long? PatientId,
    string? Name,
    string? PatientCode);

public sealed record CallQueueEntryRoomDto(
    string? Name,
    string? Location);

public sealed record CallQueueEntryResponseDto(
    long QueueEntryId,
    string Status,
    string TicketNo,
    DateTime CalledAt,
    CallQueueEntryPatientDto Patient,
    CallQueueEntryRoomDto Room,
    bool CanCall,
    string? DisabledReason);
