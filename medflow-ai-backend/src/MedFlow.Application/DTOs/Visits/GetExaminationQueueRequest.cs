namespace MedFlow.Application.DTOs.Visits;

public sealed record GetExaminationQueueRequest(
    string? QueueDate = null,
    string? ServicePointId = null,
    string? Status = null,
    string? Priority = null,
    string? VisitType = null,
    string? Keyword = null,
    string? QueueType = null,
    string? Date = null,
    int Page = 1,
    int PageSize = 20,
    long? DepartmentId = null,
    bool ActiveOnly = false,
    string? State = null,
    string? Sort = null,
    string? OrderBy = null);
