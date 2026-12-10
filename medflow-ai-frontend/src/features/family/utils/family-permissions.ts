import type { FamilyMember } from '../types/family.types';

/**
 * Kiểm tra liên kết người thân đang ở trạng thái chờ xác minh (`PENDING` / `NEEDS_REVIEW`).
 */
export function isPendingFamilyLink(member: FamilyMember): boolean {
  const status = member.permissions?.relationshipStatus ?? 'ACTIVE';
  return status === 'PENDING' || status === 'NEEDS_REVIEW';
}

/**
 * Cho phép gỡ liên kết với hồ sơ đang quản lý hoặc hủy yêu cầu với liên kết đang chờ xác minh.
 */
export function canRemoveFamilyMember(member: FamilyMember): boolean {
  if (member.isPrimaryAccount) return false;
  const status = member.permissions?.relationshipStatus ?? 'ACTIVE';
  const isActive = status === 'ACTIVE' || status === 'VERIFIED';
  const canManage = (member.permissions?.canManage ?? true) && isActive;
  return canManage || isPendingFamilyLink(member);
}
