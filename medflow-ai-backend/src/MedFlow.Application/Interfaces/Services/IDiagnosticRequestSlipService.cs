using MedFlow.Application.DTOs.Diagnostic;

namespace MedFlow.Application.Interfaces.Services;

public interface IDiagnosticRequestSlipService
{
    /// <summary>Dữ liệu phiếu chỉ định CLS theo lượt khám cho bác sĩ in. Read-only.</summary>
    Task<DiagnosticRequestSlipDto> GetSlipAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default);
}
