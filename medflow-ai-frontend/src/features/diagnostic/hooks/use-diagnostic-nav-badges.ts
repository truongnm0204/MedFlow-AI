import { useAuthStore } from '@/features/auth/store/auth.store';

import { resolveDefaultDiagnosticAssignment } from '../lib/diagnostic-assignment';
import { useDiagnosticOrdersForResultEntry } from './use-diagnostic-result-entry';
import { useDiagnosticOrdersForReview } from './use-diagnostic-order-review';
import { useDiagnosticQueueBoard } from './use-diagnostic-queue';
import { useMyDiagnosticAssignment } from './use-my-diagnostic-assignment';

export interface DiagnosticNavBadgeCounts {
  /** Lượt READY/CALLED/IN_PROGRESS tại điểm phục vụ được phân công. */
  myRoomQueue?: number;
  /** Phiếu chỉ định đang chờ xác nhận. */
  orderReview?: number;
  /** Phiếu đã sẵn sàng nhập kết quả. */
  resultEntry?: number;
}

const MY_ROOM_ACTIVE_STATUSES: Record<string, true> = {
  READY: true,
  CALLED: true,
  IN_PROGRESS: true,
};

/**
 * Đếm badge sidebar CLS từ chính các query nghiệp vụ hiện có.
 *
 * Mỗi loại đúng một query (không N+1). Lỗi/không có dữ liệu trả `undefined` để sidebar
 * ẩn badge thay vì hiển thị số bịa; số 0 cũng bị ẩn ở lớp render.
 */
export function useDiagnosticNavBadges(): DiagnosticNavBadgeCounts {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const assignmentQuery = useMyDiagnosticAssignment();
  // Badge "phòng tôi" đếm tại điểm mặc định của BE để khớp trang Hàng đợi phòng tôi.
  const defaultAssignment = resolveDefaultDiagnosticAssignment(assignmentQuery.data);
  const servicePointId = defaultAssignment ? String(defaultAssignment.servicePointId) : null;

  const queueQuery = useDiagnosticQueueBoard(
    servicePointId ? { servicePointId, limit: 100 } : undefined,
    Boolean(isAuthenticated && servicePointId),
  );
  const ordersQuery = useDiagnosticOrdersForReview(
    { pendingOnly: true, limit: 1 },
    isAuthenticated,
  );
  const resultsQuery = useDiagnosticOrdersForResultEntry(
    { readyForResultEntryOnly: true, limit: 1 },
    isAuthenticated,
  );

  const myRoomQueue = (() => {
    if (!servicePointId || queueQuery.isError) return undefined;
    const entries = queueQuery.data?.entries ?? queueQuery.data?.items;
    if (!entries) return undefined;
    return entries.filter((entry) => MY_ROOM_ACTIVE_STATUSES[entry.status]).length;
  })();

  const orderReview =
    ordersQuery.isError || !ordersQuery.data
      ? undefined
      : ordersQuery.data.summary?.pendingConfirmationCount;

  const resultEntry =
    resultsQuery.isError || !resultsQuery.data
      ? undefined
      : resultsQuery.data.summary?.readyForResultEntryCount;

  return { myRoomQueue, orderReview, resultEntry };
}
