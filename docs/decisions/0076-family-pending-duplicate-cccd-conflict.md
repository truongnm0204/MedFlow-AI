# 0076 - Duplicate Pending Family CCCD Conflict & Owner-Created Preservation

- Ngay: 2026-12-02
- Trang thai: accepted
- Lane: high-risk (Security / PHI / Patient Identity)
- Lien quan: `0045-family-link-verification.md`, Issue `#948`

## 1. Boi canh

Trong `FamilyProfileService.CreateFamilyMemberAsync`, khi chu ho so (`self`) gui CCCD da co `Patient` trong DB va da co lien ket `patient_family_links` voi chinh `self.Id`:
- Trang thai `VERIFIED` tra `409 Conflict`.
- Nhung trang thai `PENDING` (`RevokedAt == null` va chua het han) bi bo qua do dieu kien `!string.Equals(existingLink.VerificationStatus, "PENDING", ...)`, roi vao nhanh cap nhat lai link va ghi de `MemberCreatedByOwner = false`.
- Ket qua la ho so nguoi than do chinh chu tao bi mat ten, ngay sinh, ma benh nhan tren `GET /patients/me/family-members` (hien `"Hồ sơ chờ xác minh"`).

## 2. Quyet dinh

- Bat ky `existingLink` nao cua chinh chu (`OwnerPatientId == self.Id`) chua bi thu hoi (`RevokedAt == null`), chua het han (`!ValidUntil.HasValue || ValidUntil.Value > nowLocal`), va khong o trang thai `REVOKED` / `REJECTED` — bao gom ca `PENDING` — deu nem `ConflictException` (`409 Conflict`) ngay lap tuc va khong sua `existingLink`.
- Khong anh huong chong do tim ho so giua cac tai khoan khac nhau: neu mot nguoi dung khac (`existingLink == null`) gui CCCD da ton tai, API van tra `201 Created` trang thai `PENDING` an danh tinh nhu ADR `0045`.
- Lien ket da thu hoi (`RevokedAt != null` hoac `REVOKED`) hoac het han (`ValidUntil <= nowLocal`) van duoc phep gui lai de khoi phuc trang thai `PENDING`.

## 3. He qua

- Chu ho so gui trung CCCD dang cho xac minh nhan dung `409 Conflict` tren API/UI va khong bi ghi de `MemberCreatedByOwner`.
- Khong thay doi DB schema.
