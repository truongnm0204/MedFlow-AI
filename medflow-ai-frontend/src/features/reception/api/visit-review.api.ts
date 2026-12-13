import { apiClient } from '@/shared/lib/axios';

import { parsePendingVisitReviewResponse } from '../schemas/visit-review.schema';
import type {
  PendingVisitReviewParams,
  PendingVisitReviewResponseDto,
} from '../types/visit-review.types';

const MAX_PAGE_SIZE = 100;

/**
 * GET /visits/review/pending — danh sách rà soát lượt khám chưa hoàn tất (#1006, read-only).
 * Response parse defensive: endpoint chưa merge, field thiếu → null thay vì crash.
 */
export async function fetchPendingVisitReview(
  params: PendingVisitReviewParams,
): Promise<PendingVisitReviewResponseDto> {
  const query: Record<string, string | number> = {
    page: params.page,
    pageSize: Math.min(MAX_PAGE_SIZE, params.pageSize),
  };
  if (params.status && params.status.trim()) query.status = params.status.trim();

  const { data } = await apiClient.get<unknown>('/visits/review/pending', { params: query });
  return parsePendingVisitReviewResponse(data);
}
