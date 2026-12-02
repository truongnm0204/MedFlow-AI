import { useEffect, useMemo, useState } from 'react';

import { defaultGppChecks } from '../dispense-workbench.logic';
import type { GppCheckItem, PrepareMedicineItem } from '../types/prepare-medicine.types';

interface Draft {
  code: string;
  signature: string;
  items: PrepareMedicineItem[];
  checks: GppCheckItem[];
}

function buildSignature(items: PrepareMedicineItem[]): string {
  return JSON.stringify(
    items.map((item) => [
      item.id,
      item.prescriptionItemId ?? null,
      item.prescribedQty,
      item.pickedQty,
      item.selectedBatchId ?? null,
      item.selectedBatchCode,
      item.usageInstruction,
      item.isPrepared,
    ]),
  );
}

/**
 * Bản nháp soạn thuốc khởi tạo từ context. Khi prepare-context tải xong (dữ liệu thật
 * gồm usageInstruction/isPrepared/lô đã chọn) thì reseed items theo signature; checklist
 * GPP giữ nguyên trong suốt đơn để không mất tick sau khi refetch/submit.
 */
export function usePrepareDraft(selectedCode: string, seedItems: PrepareMedicineItem[]) {
  const signature = useMemo(() => buildSignature(seedItems), [seedItems]);
  const [draft, setDraft] = useState<Draft | null>(null);

  const createDraft = (): Draft => ({
    code: selectedCode,
    signature,
    items: seedItems,
    checks: defaultGppChecks(),
  });

  useEffect(() => {
    if (!selectedCode || seedItems.length === 0) return;
    setDraft((prev) => {
      if (!prev || prev.code !== selectedCode) return createDraft();
      if (prev.signature === signature) return prev;
      return { ...prev, signature, items: seedItems };
    });
    // createDraft chỉ dùng giá trị seed hiện tại; dependency đã bao phủ.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedItems, selectedCode, signature]);

  const updateItem = (
    itemId: string,
    updater: (item: PrepareMedicineItem) => PrepareMedicineItem,
  ) => {
    setDraft((prev) => {
      const base = prev ?? createDraft();
      return {
        ...base,
        items: base.items.map((item) => (item.id === itemId ? updater(item) : item)),
      };
    });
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
          overrideReason: batch?.isFefoRecommended === true ? '' : item.overrideReason,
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
      setDraft((prev) => {
        const base = prev ?? createDraft();
        return {
          ...base,
          checks: base.checks.map((check) =>
            check.id === checkId ? { ...check, checked: !check.checked } : check,
          ),
        };
      });
    },
  };
}
