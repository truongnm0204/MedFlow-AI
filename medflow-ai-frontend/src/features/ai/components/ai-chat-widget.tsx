import { useState } from 'react';

import { useAuthStore } from '@/features/auth/store/auth.store';
import { isStaffRole } from '@/features/auth/utils/role-landing';
import { hasRole } from '@/features/auth/utils/rbac';

import { AiChatFab } from './ai-chat-fab';
import { AiChatPanel } from './ai-chat-panel';

/**
 * Nút nổi + khung chat trợ lý AI. Chỉ hiển thị với tài khoản bệnh nhân thuần
 * (đăng nhập, có role PATIENT, không thuộc nhóm staff/admin) — khách chưa login
 * và nhân viên xem cổng bệnh nhân đều không thấy.
 */
export function AiChatWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const roles = useAuthStore((s) => s.user?.roles);

  const isPatientOnly = isAuthenticated && hasRole(roles ?? null, 'PATIENT') && !isStaffRole(roles);

  if (!isPatientOnly) return null;

  return (
    <>
      <AiChatFab isOpen={isOpen} onToggle={() => setIsOpen((open) => !open)} />
      {isOpen && <AiChatPanel onClose={() => setIsOpen(false)} />}
    </>
  );
}
