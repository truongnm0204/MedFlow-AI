using MedFlow.Application.DTOs.Consultation;

namespace MedFlow.Application.Interfaces.Services;

public interface IConsultationWorkspaceService
{
    Task<ConsultationWorkspaceResponseDto> GetWorkspaceAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default);

    Task<ConsultationWorkspaceResponseDto> OpenWorkspaceAsync(
        long actorUserId,
        string visitIdOrCode,
        OpenConsultationWorkspaceRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<ConsultationWorkspaceResponseDto> RecordClinicalExaminationAsync(
        long actorUserId,
        string visitIdOrCode,
        RecordClinicalExaminationRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<DiagnosticOrderCatalogResponseDto> GetDiagnosticOrderCatalogAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default);

    Task<ConsultationWorkspaceResponseDto> CreateDiagnosticOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        CreateDiagnosticOrderRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<ConsultationWorkspaceResponseDto> CreateAdditionalDiagnosticOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        CreateAdditionalDiagnosticOrderRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<DiagnosticResultsReviewResponseDto> GetDiagnosticResultsAsync(
        long actorUserId,
        string visitIdOrCode,
        GetDiagnosticResultsRequest? request = null,
        CancellationToken ct = default);

    Task<ConsultationDiagnosticResultItemDto> GetDiagnosticResultByOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        string orderIdOrCode,
        CancellationToken ct = default);


    Task<DiagnosticResultsTrackingResponseDto> GetDiagnosticResultsTrackingAsync(
        long actorUserId,
        GetDiagnosticResultsTrackingRequest? request = null,
        CancellationToken ct = default);
    Task<ConsultationWorkspaceResponseDto> ReviewDiagnosticResultsAsync(
        long actorUserId,
        string visitIdOrCode,
        ReviewDiagnosticResultsRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);
    Task<ConsultationWorkspaceResponseDto> RecordDiagnosisAsync(
        long actorUserId,
        string visitIdOrCode,
        RecordDiagnosisRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<ConsultationWorkspaceResponseDto> CreatePrescriptionAsync(
        long actorUserId,
        string visitIdOrCode,
        CreatePrescriptionRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<IReadOnlyList<Icd10CatalogItemDto>> SearchIcd10CodesAsync(
        long actorUserId,
        string? query = null,
        bool primaryOnly = false,
        int limit = 50,
        CancellationToken ct = default);

    Task<ConsultationWorkspaceResponseDto> CompleteVisitAsync(
        long actorUserId,
        string visitIdOrCode,
        CompleteVisitRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<ConsultationWorkspaceResponseDto> CancelDiagnosticOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        string orderIdOrCode,
        CancelConsultationDiagnosticOrderRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
        => throw new NotSupportedException("CancelDiagnosticOrderAsync is not implemented by this test double.");

    Task<ConsultationWorkspaceResponseDto> RevalidateDiagnosticOrderAsync(
        long actorUserId,
        string visitIdOrCode,
        string orderIdOrCode,
        RevalidateDiagnosticOrderRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
        => throw new NotSupportedException("RevalidateDiagnosticOrderAsync is not implemented by this test double.");

    Task<ConsultationWorkspaceResponseDto> ApproveOverdueReturnResultsAsync(
        long actorUserId,
        string visitIdOrCode,
        ApproveOverdueReturnResultsRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
        => throw new NotSupportedException("ApproveOverdueReturnResultsAsync is not implemented by this test double.");

    Task<ConsultationWorkspaceResponseDto> CompleteClinicalReviewAsync(
        long actorUserId,
        string visitIdOrCode,
        CompleteClinicalReviewRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
        => throw new NotSupportedException("CompleteClinicalReviewAsync is not implemented by this test double.");

    Task<ConsultationWorkspaceResponseDto> HandoffToDiagnosticAsync(
        long actorUserId,
        string visitIdOrCode,
        HandoffToDiagnosticRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
        => throw new NotSupportedException("HandoffToDiagnosticAsync is not implemented by this test double.");

    Task<ConsultationWorkspaceResponseDto> DeleteDraftPrescriptionAsync(
        long actorUserId,
        string visitIdOrCode,
        int? expectedStateVersion = null,
        int? expectedRevisionNo = null,
        string? ipAddress = null,
        CancellationToken ct = default)
        => throw new NotSupportedException("DeleteDraftPrescriptionAsync is not implemented by this test double.");

    Task<ConsultationWorkspaceResponseDto> ReplacePrescriptionAsync(
        long actorUserId,
        string visitIdOrCode,
        long prescriptionId,
        ReplacePrescriptionRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
        => throw new NotSupportedException("ReplacePrescriptionAsync is not implemented by this test double.");

    Task<ConsultationWorkspaceResponseDto> CancelPrescriptionAsync(
        long actorUserId,
        string visitIdOrCode,
        long prescriptionId,
        CancelPrescriptionRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
        => throw new NotSupportedException("CancelPrescriptionAsync is not implemented by this test double.");
}
