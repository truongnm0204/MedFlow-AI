import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { fetchPendingVisitReview } from '../api/visit-review.api';
import type { PendingVisitReviewParams } from '../types/visit-review.types';

export const VISIT_REVIEW_QUERY_KEY = 'reception-visit-review';

export function usePendingVisitReview(params: PendingVisitReviewParams, enabled = true) {
  return useQuery({
    queryKey: [VISIT_REVIEW_QUERY_KEY, 'pending', params],
    queryFn: () => fetchPendingVisitReview(params),
    enabled,
    placeholderData: keepPreviousData,
  });
}
