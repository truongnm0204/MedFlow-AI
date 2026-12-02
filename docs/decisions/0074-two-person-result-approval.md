# 0074 — Duyệt kết quả cận lâm sàng theo luật 2 người (P2 mục E)

## Bối cảnh

`services.requires_result_verification` từ trước chỉ yêu cầu **một** người thứ hai thẩm định
(`POST .../verify`): người nhập lưu `PENDING_VERIFY`, người khác gọi verify để chốt. Không có
cách nào bắt buộc **hai lượt duyệt độc lập** trên cùng một kết quả, và không lưu vết từng lượt.

## Quyết định

1. Thêm `services.requires_two_person_approval` (NOT NULL DEFAULT false) để bật luật theo dịch vụ.
2. Thêm bảng `diagnostic_result_approvals` (migration 059): mỗi lượt duyệt là một dòng
   `(diagnostic_result_id, role)` với `role ∈ {VERIFY, FINALIZE}`, unique theo cặp này.
3. Với dịch vụ bật 2 người:
   - `POST /api/v1/diagnostic/results/{idOrCode}/approve` role `VERIFY` → `PENDING_SECOND`,
     `FinalizedAt` giữ null.
   - role `FINALIZE` (người khác, sau VERIFY) → `FINALIZED`, set `FinalizedAt`, đóng order/queue và
     đẩy visit sang return gate như finalize hiện tại.
   - Không ai duyệt kết quả do chính mình nhập (so `EnteredByStaffId` của version mới nhất).
   - Duyệt trùng role → 409 `ALREADY_APPROVED`; một người duyệt cả hai role → 409 `SAME_APPROVER`;
     FINALIZE trước VERIFY → 409 `NOT_PENDING`.
   - Sửa kết quả sau khi đã duyệt → xóa approvals, đưa status về `DRAFT`, audit
     `RESULT_APPROVALS_RESET`.
4. Dịch vụ không bật 2 người giữ nguyên hành vi; flow verify hiện có ghi thêm một approval
   role `VERIFY` để có vết.

"Đủ kết quả" vẫn dựa trên `diagnostic_results.status`/`finalized_at`: luồng 2 người chỉ set
`FINALIZED` + `FinalizedAt` ở lượt FINALIZE, nên các gate hiện có (journey, return, queue) không
phải đổi và không thể coi `PENDING_SECOND` là đã chốt.

## Hệ quả

- Không phá contract cũ; API mới additive.
- `requires_two_person_approval` độc lập với `requires_result_verification`; bật 2 người sẽ chặn
  đường finalize/verify một bước để tránh bypass.
- Sửa kết quả 2 người sau khi đã duyệt (kể cả amend) sẽ hủy trạng thái đã chốt và bắt duyệt lại —
  đúng yêu cầu, nhưng UI cần hiển thị lại tiến độ duyệt.

## Phương án bị loại

- Dùng luôn `requires_result_verification` làm cờ 2 người: phá hành vi hiện có và không đếm được
  2 lượt duyệt khác người.
- Lưu approvals trong `audit_logs` rồi suy ra trạng thái: không có unique constraint, khó chống
  duyệt trùng/đồng thời.
