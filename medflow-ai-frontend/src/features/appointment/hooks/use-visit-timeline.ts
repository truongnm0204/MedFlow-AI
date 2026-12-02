import { useQuery } from '@tanstack/react-query';

import { fetchVisitTimelineApi } from '../api/visit-timeline.api';

/** Poll 18s khi lượt khám chưa kết thúc; dừng hẳn khi mọi giai đoạn đã DONE/SKIPPED. */
export const VISIT_TIMELINE_POLL_MS = 18_000;

export function useVisitTimelineQuery(visitIdOrCode?: string | null) {
  const trimmed = visitIdOrCode?.trim() ?? '';

  return useQuery({
    queryKey: ['visits', 'timeline', trimmed],
    queryFn: () => fetchVisitTimelineApi(trimmed),
    enabled: Boolean(trimmed),
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data || data.isTerminal) return false;
      return VISIT_TIMELINE_POLL_MS;
    },
    refetchIntervalInBackground: false,
  });
}
