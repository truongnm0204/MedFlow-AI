using MedFlow.Application.DTOs.Appointments;

namespace MedFlow.Application.Services.Appointments;

public interface IAppointmentQuickSlotService
{
    Task<IReadOnlyList<QuickSlotItemDto>> SearchQuickSlotsAsync(
        long userId,
        QuickSlotSearchRequest request,
        CancellationToken ct = default);
}
