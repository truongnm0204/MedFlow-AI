import { useSearchParams } from 'react-router-dom';

import type { SearchFilterTab } from '../types/patient-search.types';
import type { WorkbenchTabId } from '../types/workbench.types';
import { WORKBENCH_TABS } from '../types/workbench.types';

const VALID_SEARCH_TABS: readonly SearchFilterTab[] = [
  'ALL',
  'HAS_APPOINTMENT',
  'CHECKED_IN',
  'NO_APPOINTMENT',
];

export function useWorkbenchTabs(onLeaveTab: () => void) {
  const [searchParams, setSearchParams] = useSearchParams();
  const searchOpen = searchParams.get('search') === '1';
  const rawSearchTab = searchParams.get('searchTab');
  const searchTab: SearchFilterTab = VALID_SEARCH_TABS.find((tab) => tab === rawSearchTab) ?? 'ALL';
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

  const openSearch = (tab: SearchFilterTab = 'ALL') => {
    updateParams((next) => {
      next.set('search', '1');
      if (tab === 'ALL') {
        next.delete('searchTab');
      } else {
        next.set('searchTab', tab);
      }
    });
  };

  const closeSearch = () => {
    updateParams((next) => {
      next.delete('search');
      next.delete('searchTab');
    });
  };

  return {
    activeTab,
    hasExplicitTab: rawTab !== null,
    changeTab,
    openSearch,
    closeSearch,
    searchOpen,
    searchTab,
  };
}
