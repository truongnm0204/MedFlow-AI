import { useEffect, useState } from 'react';

import { defaultGppChecks } from '../dispense-workbench.logic';
import type { GppCheckItem, PrepareMedicineItem } from '../types/prepare-medicine.types';

interface Draft {
  code: string;
  items: PrepareMedicineItem[];
  checks: GppCheckItem[];
}

/** Bản nháp soạn thuốc khởi tạo từ context; user đổi lô/số lượng trước khi xác nhận phát. */
export function usePrepareDraft(selectedCode: string, seedItems: PrepareMedicineItem[]) {
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    if (!selectedCode || seedItems.length === 0) return;
    setDraft((prev) => {
      if (prev?.code === selectedCode) return prev;
      return { code: selectedCode, items: seedItems, checks: defaultGppChecks() };
    });
  }, [seedItems, selectedCode]);

  const updateItem = (
    itemId: string,
    updater: (item: PrepareMedicineItem) => PrepareMedicineItem,
  ) => {
    setDraft((prev) =>
      prev
        ? { ...prev, items: prev.items.map((item) => (item.id === itemId ? updater(item) : item)) }
        : prev,
    );
  };

  return {
    draft,
    items: draft?.items ?? seedItems,
    gppChecks: draft?.checks ?? defaultGppChecks(),
    resetDraft: () => setDraft(null),
    handlePickedQtyChange: (itemId: string, qty: number) => {
      updateItem(itemId, (item) => ({ ...item, pickedQty: qty }));
    },
    handleBatchChange: (itemId: string, batchCode: string) => {
      updateItem(itemId, (item) => {
        const batch = item.availableBatches.find((option) => option.batchCode === batchCode);
        return {
          ...item,
          selectedBatchCode: batchCode,
          selectedBatchId: batch?.batchId ?? null,
        };
      });
    },
    handleOverrideReasonChange: (itemId: string, reason: string) => {
      updateItem(itemId, (item) => ({ ...item, overrideReason: reason }));
    },
    handleTogglePrepared: (itemId: string) => {
      updateItem(itemId, (item) => ({ ...item, isPrepared: !item.isPrepared }));
    },
    handleToggleGppCheck: (checkId: string) => {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              checks: prev.checks.map((check) =>
                check.id === checkId ? { ...check, checked: !check.checked } : check,
              ),
            }
          : prev,
      );
    },
  };
}
