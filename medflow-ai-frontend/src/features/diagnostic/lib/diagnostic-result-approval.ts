import axios from 'axios';
import { z } from 'zod';

import type {
  DiagnosticResultApprovalItemDto,
  DiagnosticResultApprovalProgressDto,
  DiagnosticResultApprovalRole,
  DiagnosticResultApprovalStatusDto,
  DiagnosticResultEntryItemDto,
} from '../types/diagnostic-result-entry.types';

const approvalItemSchema = z.object({
  approvalId: z.coerce.number().default(0),
  role: z
    .string()
    .default('VERIFY')
    .transform((value) => value.trim().toUpperCase() || 'VERIFY'),
  approverUserId: z.coerce.number().default(0),
  approverStaffId: z.coerce
    .number()
    .nullish()
    .transform((value) => value ?? null),
  approverStaffCode: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  approverStaffName: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
  approvedAt: z.string().default(''),
  note: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
});

const approvalProgressSchema = z.object({
  required: z.coerce.number().default(0),
  done: z.coerce.number().default(0),
  canApprove: z
    .boolean()
    .optional()
    .transform((value) => value === true),
});

const approvalStatusSchema = z.object({
  resultId: z.coerce.number().default(0),
  orderId: z.coerce.number().default(0),
  orderCode: z.string().default(''),
  status: z
    .string()
    .default('')
    .transform((value) => value.trim().toUpperCase()),
  requiresTwoPersonApproval: z
    .boolean()
    .optional()
    .transform((value) => value === true),
  isFinalized: z
    .boolean()
    .optional()
    .transform((value) => value === true),
  canFinalize: z
    .boolean()
    .optional()
    .transform((value) => value === true),
  requiredApprovals: z.coerce.number().optional(),
  doneApprovals: z.coerce.number().optional(),
  canApprove: z.boolean().optional(),
  approvals: z.array(approvalItemSchema).default([]),
  approvalProgress: approvalProgressSchema.nullish(),
});

/** Normalize danh sách người duyệt; phần tử hỏng bị bỏ, không làm vỡ panel. */
export function normalizeDiagnosticResultApprovals(
  raw: unknown,
): DiagnosticResultApprovalItemDto[] {
  const parsed = z.array(approvalItemSchema).safeParse(raw);
  return parsed.success ? parsed.data : [];
}

/** Vắng/sai kiểu → null để caller giữ UI cũ (dịch vụ 1 người). */
export function normalizeDiagnosticResultApprovalProgress(
  raw: unknown,
): DiagnosticResultApprovalProgressDto | null {
  const parsed = approvalProgressSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { required, done, canApprove } = parsed.data;
  if (required <= 0 && done <= 0 && !canApprove) return null;
  return { required, done, canApprove };
}

export function normalizeDiagnosticResultApprovalStatus(
  raw: unknown,
): DiagnosticResultApprovalStatusDto | null {
  const parsed = approvalStatusSchema.safeParse(raw);
  if (!parsed.success) return null;
  const value = parsed.data;

  const progress =
    normalizeDiagnosticResultApprovalProgress(value.approvalProgress) ??
    normalizeDiagnosticResultApprovalProgress({
      required: value.requiredApprovals ?? value.approvals.length,
      done: value.doneApprovals ?? value.approvals.length,
      canApprove: value.canApprove ?? false,
    });
  if (!progress) return null;

  return {
    resultId: value.resultId,
    orderId: value.orderId,
    orderCode: value.orderCode,
    status: value.status,
    requiresTwoPersonApproval: value.requiresTwoPersonApproval,
    isFinalized: value.isFinalized,
    canFinalize: value.canFinalize,
    requiredApprovals: value.requiredApprovals ?? progress.required,
    doneApprovals: value.doneApprovals ?? value.approvals.length,
    approvals: value.approvals,
    approvalProgress: progress,
  };
}

/** Chuẩn hóa field additive trên item result-entry (list + detail). */
export function normalizeResultEntryItemApproval(
  item: DiagnosticResultEntryItemDto,
): DiagnosticResultEntryItemDto {
  if (!item || typeof item !== 'object') return item;
  const progress = normalizeDiagnosticResultApprovalProgress(item.approvalProgress);
  return {
    ...item,
    ...(item.approvalProgress !== undefined ? { approvalProgress: progress } : {}),
    ...(item.requiresTwoPersonApproval !== undefined
      ? { requiresTwoPersonApproval: item.requiresTwoPersonApproval === true }
      : {}),
  };
}

/** Kết quả tồn từ luật cũ (chờ kiểm tra/chờ người thứ 2) — một người chốt được. */
export function isLegacyPendingApprovalStatus(status?: string | null): boolean {
  const normalized = (status ?? '').trim().toUpperCase();
  return normalized === 'PENDING_VERIFY' || normalized === 'PENDING_SECOND';
}

export interface ApprovalActor {
  userId?: number | null;
  staffId?: number | null;
  staffCode?: string | null;
}

export interface ApprovalActorFlags {
  enteredByActor: boolean;
  actorApproved: boolean;
  hasVerify: boolean;
  hasFinalize: boolean;
}

export function resolveApprovalActorFlags(
  order: Pick<DiagnosticResultEntryItemDto, 'enteredByStaffId' | 'enteredByStaffCode'>,
  approvals: DiagnosticResultApprovalItemDto[],
  actor: ApprovalActor,
): ApprovalActorFlags {
  const actorCode = actor.staffCode?.trim().toUpperCase() ?? '';
  const enteredByActor = Boolean(
    (order.enteredByStaffId != null &&
      actor.staffId != null &&
      order.enteredByStaffId === actor.staffId) ||
    (order.enteredByStaffCode &&
      actorCode &&
      order.enteredByStaffCode.trim().toUpperCase() === actorCode),
  );
  const actorApproved = approvals.some(
    (approval) =>
      (approval.approverUserId > 0 &&
        actor.userId != null &&
        approval.approverUserId === actor.userId) ||
      (approval.approverStaffId != null &&
        actor.staffId != null &&
        approval.approverStaffId === actor.staffId) ||
      (approval.approverStaffCode &&
        actorCode &&
        approval.approverStaffCode.trim().toUpperCase() === actorCode),
  );
  return {
    enteredByActor,
    actorApproved,
    hasVerify: approvals.some((approval) => approval.role.toUpperCase() === 'VERIFY'),
    hasFinalize: approvals.some((approval) => approval.role.toUpperCase() === 'FINALIZE'),
  };
}

export function approvalRoleLabel(role?: string | null): string {
  switch ((role ?? '').trim().toUpperCase()) {
    case 'VERIFY':
      return 'Kiểm tra';
    case 'FINALIZE':
      return 'Chốt';
    default:
      return role?.trim() || '—';
  }
}

export function approvalStatusBadge(
  status?: string | null,
  isFinalized?: boolean,
): { label: string; tone: 'amber' | 'emerald' } {
  const normalized = (status ?? '').trim().toUpperCase();
  if (isFinalized || normalized === 'FINALIZED') {
    return { label: 'Đã chốt', tone: 'emerald' };
  }
  return { label: 'Chờ duyệt', tone: 'amber' };
}

const APPROVAL_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  ALREADY_APPROVED: 'Kết quả đã được duyệt ở bước này',
  NOT_PENDING: 'Kết quả chưa sẵn sàng để duyệt hoặc đã được chốt trước đó.',
};

const FORBIDDEN_MESSAGE = 'Bạn không có quyền duyệt kết quả này';

/** Đọc ProblemDetails.code (BE ExceptionMiddleware tách từ tiền tố "[CODE] ..."). */
export function getDiagnosticApprovalErrorCode(error: unknown): string | null {
  if (!axios.isAxiosError(error)) return null;
  const data = error.response?.data;
  if (!data || typeof data !== 'object' || !('code' in data)) return null;
  const value = data.code;
  return typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : null;
}

/**
 * Map mã lỗi duyệt sang thông báo tiếng Việt rõ nghĩa.
 * Trả null khi không phải lỗi duyệt đã biết — caller fallback getErrorMessage().
 */
export function resolveDiagnosticApprovalErrorMessage(error: unknown): string | null {
  const response = axios.isAxiosError(error) ? error.response : undefined;
  const code = getDiagnosticApprovalErrorCode(error);
  if (code && APPROVAL_ERROR_MESSAGES[code]) {
    return APPROVAL_ERROR_MESSAGES[code];
  }
  if (response?.status === 403) {
    return FORBIDDEN_MESSAGE;
  }
  if (code) {
    const data = response?.data;
    if (data && typeof data === 'object' && 'detail' in data) {
      const detail = data.detail;
      if (typeof detail === 'string' && detail) {
        const prefix = `[${code}]`;
        return detail.startsWith(prefix) ? detail.slice(prefix.length).trim() : detail;
      }
    }
  }
  return null;
}

/** Một chữ ký duy nhất: mọi lượt duyệt đều là chốt. */
export function resolveApprovalRoleForAction(): DiagnosticResultApprovalRole {
  return 'FINALIZE';
}
