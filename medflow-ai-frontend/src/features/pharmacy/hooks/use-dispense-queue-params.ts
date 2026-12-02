import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { useDispenseQueue } from './use-dispense-workbench';
import {
  DISPENSE_PAYMENT_LABELS,
  DISPENSE_QUEUE_TAB_LABELS,
  type DispensePaymentFilter,
  type DispenseQueueTab,
} from '../types/dispense-workbench.types';

const TAB_VALUES = Object.keys(DISPENSE_QUEUE_TAB_LABELS) as DispenseQueueTab[];
const PAYMENT_VALUES = Object.keys(DISPENSE_PAYMENT_LABELS) as DispensePaymentFilter[];

/**
 * Tab/tìm kiếm/trang/đơn đang chọn — trạng thái chính đồng bộ với URL để deep-link được.
 * `todayIso` phải là `YYYY-MM-DD` theo giờ bệnh viện; BE bind `DateOnly` nên không nhận nhãn vi-VN.
 */
export function useDispenseQueueParams(todayIso: string) {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab') as DispenseQueueTab | null;
  const paymentParam = searchParams.get('paymentStatus') as DispensePaymentFilter | null;
  const stepParam = Number(searchParams.get('step') ?? '1');
  const orderParam = searchParams.get('order')?.trim() ?? '';

  const tab = tabParam && TAB_VALUES.includes(tabParam) ? tabParam : 'CHO_SOAN';
  const paymentStatus =
    paymentParam && PAYMENT_VALUES.includes(paymentParam) ? paymentParam : 'ALL';
  const selectedCode = orderParam;
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setKeyword(keywordInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [keywordInput]);

  const queueQuery = useDispenseQueue({
    tab,
    date: todayIso,
    keyword,
    page,
    pageSize: 10,
    paymentStatus,
    sort: 'ticket',
  });

  const updateUrl = (patch: Record<string, string | null>) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  };

  return {
    tab,
    paymentStatus,
    keywordInput,
    page,
    selectedCode,
    initialStep: Number.isFinite(stepParam) ? Math.min(4, Math.max(1, stepParam)) : 1,
    queueQuery,
    updateUrl,
    setSelectedOrder: (code: string) => updateUrl({ order: code || null, step: null }),
    setKeywordInput,
    changeTab: (nextTab: DispenseQueueTab) => {
      setPage(1);
      updateUrl({ tab: nextTab });
    },
    changePaymentStatus: (nextStatus: DispensePaymentFilter) => {
      setPage(1);
      updateUrl({ paymentStatus: nextStatus });
    },
    changePage: (nextPage: number) => {
      setPage(nextPage);
      updateUrl({ page: String(nextPage) });
    },
  };
}
