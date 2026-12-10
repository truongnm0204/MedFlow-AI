# ADR 0080 — Room capacity counts only CALLED/IN_PROGRESS; intake never blocked by waiting patients

- Status: accepted
- Date: 2026-12-10

## Context

Owner chốt 10/12/2026: sức chứa phòng khám CHỈ giới hạn số bệnh nhân đang ở trạng thái CALLED / IN_PROGRESS (được gọi vào hoặc đang khám). Quy tắc cũ đếm tới 10 trạng thái "đang hoạt động" (CHECKED_IN, CONFIRMED, ROUTED, WAITING, CALLED, IN_PROGRESS, IN_CONSULTATION, AWAITING_DIAGNOSTIC, AWAITING_RESULTS, RETURN_CONSULTATION) vào sức chứa phòng ở mọi bước tiếp nhận/phân bổ. Hệ quả vận hành nghiêm trọng: một ca `AWAITING_RESULTS` cũ nhiều ngày (bệnh nhân đi làm xét nghiệm/chẩn đoán hình ảnh rồi bỏ quên, hoặc chờ kết quả trả sau) vẫn chiếm "chỗ phòng" vĩnh viễn, khiến phòng sức chứa 1–2 không thể tiếp nhận walk-in mới, không phân/đổi bác sĩ được, không phân phòng được — lễ tân bị kẹt hoàn toàn dù buồng khám thực tế đang trống.

Bước gọi số (call-next trong `ExaminationQueueService` và chuyển trạng thái CALLED/IN_PROGRESS trong `QueueStatusService`) vốn đã có gatekeeper riêng chỉ đếm CALLED/IN_PROGRESS/IN_CONSULTATION/SERVING — đây mới là điểm kiểm soát đúng nghĩa của sức chứa phòng.

## Decision

1. **Sức chứa phòng chỉ tính bệnh nhân đang trong buồng khám thật**: `CALLED`, `IN_PROGRESS`, `IN_CONSULTATION` (cùng `SERVING` ở queue-entry level, theo hiện trạng gatekeeper). Mọi trạng thái chờ — `CHECKED_IN`, `CONFIRMED`, `ROUTED`, `WAITING`, `AWAITING_DIAGNOSTIC`, `AWAITING_RESULTS` (kể cả ca cũ nhiều ngày), `RETURN_CONSULTATION` — KHÔNG chiếm chỗ phòng.
2. **Tiếp nhận/phân bổ không bao giờ bị chặn vì sức chứa phòng**: tiếp nhận vãng lai (walk-in), phân bác sĩ/đổi bác sĩ, phân phòng, chuyển phòng, điều phối lại sau hủy hàng đợi (reassign-requeue) đều không còn kiểm tra occupancy. Các nhánh throw "Buồng khám đã đầy" / "đã đạt sức chứa tối đa" ở `CreateWalkInVisitService`, `VisitDoctorAssignmentService`, `VisitRoomAssignmentService`, `VisitRoomTransferService`, `QueueStatusService.CancelQueueEntryAsync` (nhánh reassign) bị xóa — kể cả khi phòng thật sự đang đầy người đang khám, vì bước gọi số mới là gatekeeper. Giới hạn nhận bệnh vẫn do `DoctorCapacityGuard` (ngày/ca) và slot capacity quyết định như hiện hữu — không đổi.
3. **Gatekeeper lúc gọi/khám giữ nguyên tuyệt đối**: `ExaminationQueueService.EnsureRoomHasAvailableCallCapacityAsync` (call-next) và `QueueStatusService.EnsureRoomCallCapacityAsync` + `EnsureNoOtherActiveInProgressEntryAsync` không thay đổi — phòng chỉ nhận thêm bệnh nhân được gọi khi số ca CALLED/IN_PROGRESS/IN_CONSULTATION/SERVING trong phòng chưa đạt capacity.
4. **Danh sách phòng có thể phân (assignable/compatible rooms)**: occupancy hiển thị (`CurrentOccupancy`, `ActiveVisitCount`, `AvailableCapacity`) chuyển sang chỉ đếm CALLED/IN_PROGRESS/IN_CONSULTATION — phản ánh đúng "người đang trong phòng". Phòng không còn bị đánh dấu `IsAvailable = false` hay gán `UnavailableReason` vì đầy chỗ; cờ khả dụng chỉ còn phụ thuộc trạng thái phòng/khoa và tương thích chuyên khoa. `GetAssignableDoctorsAsync` vốn không chặn theo occupancy phòng — giữ nguyên.
5. **`CurrentRoomOccupancy` trong response phân phòng** trở thành số liệu thông tin (informational) theo ngữ nghĩa mới, không còn vai trò ràng buộc.

## Consequences

- Walk-in/phân bổ vào phòng có ca `AWAITING_RESULTS` cũ nhiều ngày hoặc nhiều bệnh nhân chờ được chấp nhận ngay — đây là hành vi mong muốn của owner; kẹt tiếp nhận vì "phòng đầy ảo" không còn xảy ra.
- Số bệnh nhân chờ trong phòng có thể vượt xa capacity: capacity chỉ giới hạn số người ĐANG ĐƯỢC GỌI/KHÁM cùng lúc, không giới hạn hàng chờ. Bác sĩ/lễ tân điều tiết qua thao tác gọi số.
- Có thể xảy ra tình huống bệnh nhân đã trả phí/vào hàng nhưng phải chờ lâu vì phòng liên tục đầy người đang khám — gatekeeper vẫn chặn đúng ở bước gọi, thông báo "Hoàn tất hoặc đánh dấu qua lượt trước khi gọi bệnh nhân tiếp theo".
- `CallQueueEntryManuallyAsync` (gọi tay một entry cụ thể) vốn không qua `EnsureRoomCallCapacityAsync` từ trước thay đổi này. **Bổ sung 2026-12-10 (cùng ngày, follow-up owner chốt): đường gọi tay đã được áp CÙNG gatekeeper — sau khi resolve context và trước khi flip sang CALLED, `CallQueueEntryManuallyAsync` gọi `await EnsureRoomCallCapacityAsync(queueEntry, context.Room, ct)` khi entry gắn phòng. Tái dùng nguyên hàm đếm sẵn có (chỉ CALLED/IN_PROGRESS/IN_CONSULTATION/SERVING, loại chính entry đang gọi qua `q.Id != currentEntry.Id`), cùng thông báo 409 như call-next; entry không gắn phòng (`context.Room == null`) bỏ qua vì không có sức chứa phòng.**
- FE đọc `CurrentOccupancy`/`AvailableCapacity` sẽ thấy số liệu thấp hơn trước (chỉ người đang khám) — đúng ngữ nghĩa mới; FE không cần khóa phòng "đầy" vì backend không còn báo đầy cho thao tác phân bổ.
- Test cũ pin hành vi "phòng đầy vì người chờ → chặn walk-in/assign/transfer" được cập nhật theo hành vi mới (chủ đích); các test pin gatekeeper lúc gọi giữ nguyên và phải xanh.

## Follow-up 2026-12-10 — manual call qua cùng gatekeeper

Owner xác nhận lỗ hổng ghi nhận ở Consequences là không chấp nhận được: gọi tay một số cụ thể (manual early call) phải chịu cùng kiểm soát sức chứa phòng như call-next. Thay đổi tối thiểu: một nhánh `if (context.Room is not null) await EnsureRoomCallCapacityAsync(queueEntry, context.Room, ct);` trong `QueueStatusService.CallQueueEntryManuallyAsync`, đặt sau khi resolve context (bản track, sau lock) và trước `ApplyStatusTransition` — cùng vị trí vòng đời gọi như `ExaminationQueueService` (call-next kiểm capacity sau khi build board/khóa và trước khi mutate entry). Không viết lại logic đếm, không đổi chữ ký public, không đổi thông báo lỗi. Vì hàm gatekeeper đã loại `q.Id != currentEntry.Id`, gọi lại cùng một entry không bao giờ tự chặn chính nó. Hệ quả: test cũ pin hành vi "manual override vượt capacity" (`Call_AnotherPatientWhileDoctorRoomHasInConsultation_Returns200ByManualOverride`) được cập nhật thành assert 409 — hành vi vượt capacity bằng gọi tay không còn tồn tại.
