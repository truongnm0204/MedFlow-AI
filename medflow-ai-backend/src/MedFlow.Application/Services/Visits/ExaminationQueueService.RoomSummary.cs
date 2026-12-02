using MedFlow.Application.DTOs.Visits;
using MedFlow.Domain.Exceptions;

namespace MedFlow.Application.Services.Visits;

public sealed partial class ExaminationQueueService
{
    /// <summary>
    /// Tóm tắt trạng thái từng phòng khám cho lưới thẻ phòng trên dashboard tiếp đón.
    /// Dùng lại queue board hiện có (queue entries + visits + rooms), không tạo bảng mới.
    /// </summary>
    public async Task<RoomSummaryResponseDto> GetRoomSummaryAsync(
        long actorUserId,
        GetRoomSummaryRequest? request = null,
        CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        request ??= new GetRoomSummaryRequest();
        var explicitQueueDate = ParseAndValidateQueueDate(request.Date, request.QueueDate);
        var departmentId = NormalizeAndValidateDepartmentFilter(request.DepartmentId);

        var board = await BuildQueueBoardAsync(actorUserId, explicitQueueDate, ct);

        var scopedBuckets = departmentId.HasValue
            ? board.Buckets.Where(b => b.Bucket.DepartmentId == departmentId.Value).ToList()
            : board.Buckets.ToList();

        var rooms = new List<RoomSummaryItemDto>(scopedBuckets.Count);
        foreach (var boardBucket in scopedBuckets)
        {
            var bucket = boardBucket.Bucket;
            var entries = boardBucket.Entries.Select(e => e.Dto).ToList();

            var current = entries.FirstOrDefault(e => e.Status == "IN_PROGRESS")
                ?? entries.FirstOrDefault(e => e.Status == "CALLED");
            var next = entries.FirstOrDefault(e =>
                e.Status is "READY" or "WAITING" &&
                !string.Equals(e.PresenceStatus, "LEFT", StringComparison.OrdinalIgnoreCase));

            rooms.Add(new RoomSummaryItemDto(
                ServicePointId: bucket.ServicePointId,
                RoomId: bucket.RoomId,
                RoomCode: bucket.RoomCode,
                RoomName: bucket.RoomName,
                DepartmentName: bucket.DepartmentName,
                DoctorName: bucket.DoctorName,
                IsActive: bucket.IsActive,
                Status: bucket.IsActive ? "ACTIVE" : "SUSPENDED",
                CurrentPatientName: current?.PatientName,
                CurrentTicketNo: current?.TicketNo,
                NextPatientName: next?.PatientName,
                NextTicketNo: next?.TicketNo,
                WaitingCount: entries.Count(e => e.Status is "WAITING" or "READY"),
                InProgressCount: entries.Count(e => e.Status is "CALLED" or "IN_PROGRESS"),
                CompletedCount: entries.Count(e => e.Status == "COMPLETED"),
                SkippedCount: entries.Count(e => e.Status == "SKIPPED")));
        }

        return new RoomSummaryResponseDto(
            QueueDate: board.EffectiveQueueDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
            GeneratedAtUtc: board.NowUtc,
            TotalRooms: rooms.Count,
            ActiveRooms: rooms.Count(r => r.IsActive),
            SuspendedRooms: rooms.Count(r => !r.IsActive),
            WaitingCount: rooms.Sum(r => r.WaitingCount),
            InProgressCount: rooms.Sum(r => r.InProgressCount),
            CompletedCount: rooms.Sum(r => r.CompletedCount),
            Rooms: rooms);
    }
}
