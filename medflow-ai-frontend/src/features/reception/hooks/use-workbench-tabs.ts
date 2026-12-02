import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import type { WorkbenchTabId } from '../types/workbench.types';
import { WORKBENCH_TABS } from '../types/workbench.types';

export function useWorkbenchTabs(onLeaveTab: () => void) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchOpen, setSearchOpen] = useState(searchParams.get('search') === '1');
  const rawTab = searchParams.get('tab');
  const activeTab: WorkbenchTabId =
    WORKBENCH_TABS.find((tab) => tab.id === rawTab)?.id ?? 'checkin';

  const updateParams = (mutate: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(searchParams);
    mutate(next);
    setSearchParams(next, { replace: true });
  };

  const changeTab = (id: string) => {
    onLeaveTab();
    updateParams((next) => next.set('tab', id));
  };

  const openSearch = () => {
    setSearchOpen(true);
    updateParams((next) => next.set('search', '1'));
  };

  const closeSearch = () => {
    setSearchOpen(false);
    updateParams((next) => next.delete('search'));
  };

  return { activeTab, changeTab, openSearch, closeSearch, searchOpen };
}
