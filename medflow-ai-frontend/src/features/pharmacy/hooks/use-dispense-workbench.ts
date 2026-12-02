import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { fetchDispenseContext, fetchDispenseQueue } from '../api/dispense-workbench.api';
import type {
  DispenseQueueCounts,
  DispenseQueueQueryParams,
  DispenseQueueResult,
} from '../types/dispense-workbench.types';

/** Key theo contract: tab + date + keyword + page + paymentStatus. */
export function dispenseQueueQueryKey(params: DispenseQueueQueryParams) {
  return [
    'pharmacy',
    'dispense-queue',
    {
      tab: params.tab,
      date: params.date ?? '',
      keyword: params.keyword ?? '',
      page: params.page ?? 1,
      pageSize: params.pageSize ?? 10,
      paymentStatus: params.paymentStatus ?? 'ALL',
      sort: params.sort ?? 'ticket',
    },
  ] as const;
}

export function useDispenseQueue(params: DispenseQueueQueryParams) {
  return useQuery({
    queryKey: dispenseQueueQueryKey(params),
    queryFn: () => fetchDispenseQueue(params),
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 15_000,
    // Poll 30s chỉ khi còn đơn chưa phát trong ngày; tab Đã phát không cần đồng bộ.
    refetchInterval: (query) => {
      const data = query.state.data as DispenseQueueResult | undefined;
      if (!data) return false;
      return totalPendingDispenseOrders(data.counts) > 0 ? 30_000 : false;
    },
  });
}

/** Ngữ cảnh 4 bước — canEnter/canProceed/disabledReason là nguồn khoá duy nhất. */
export function useDispenseContext(idOrCode: string | undefined) {
  const code = idOrCode?.trim() || '';
  return useQuery({
    queryKey: ['pharmacy', 'dispense-context', code] as const,
    queryFn: () => fetchDispenseContext(code),
    enabled: code.length > 0,
    retry: false,
    staleTime: 10_000,
  });
}

export function totalPendingDispenseOrders(counts: DispenseQueueCounts | undefined) {
  if (!counts) return 0;
  const { byTab } = counts;
  return byTab.CHO_THANH_TOAN + byTab.CHO_SOAN + byTab.DANG_SOAN + byTab.SAN_SANG_PHAT;
}
