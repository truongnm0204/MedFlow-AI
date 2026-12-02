import { useState } from 'react';

import type { PharmacistHandoverCheck } from '../types/dispense-confirm.types';
import type { DispensingResultDetail } from '../types/dispensing-result.types';

function defaultCounselChecks(): PharmacistHandoverCheck[] {
  return [
    { id: 'scan-order', label: 'Đã quét và đối chiếu đúng mã đơn', checked: false },
    { id: 'counsel-usage', label: 'Đã hướng dẫn cách dùng, liều và bảo quản', checked: false },
  ];
}

/** State cục bộ của stepper/đối chiếu/tư vấn/in phiếu. */
export function useDispenseStepState(initialStep: number) {
  const [activeStep, setActiveStep] = useState(initialStep);
  const [scanValue, setScanValue] = useState('');
  const [scanConfirmed, setScanConfirmed] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [counselChecks, setCounselChecks] = useState(defaultCounselChecks);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [receipt, setReceipt] = useState<DispensingResultDetail | null>(null);

  const resetStepState = () => {
    setActiveStep(1);
    setScanValue('');
    setScanConfirmed(false);
    setScanError(null);
    setCounselChecks(defaultCounselChecks());
  };

  const confirmScan = (expectedCode: string) => {
    const expected = expectedCode.trim().toUpperCase();
    const scanned = scanValue.trim().toUpperCase();
    if (!scanned) {
      setScanError('Chưa nhập hoặc quét mã đơn.');
      setScanConfirmed(false);
      return;
    }
    if (scanned !== expected) {
      setScanError('Mã đơn quét được không khớp với đơn đang xử lý.');
      setScanConfirmed(false);
      return;
    }
    setScanError(null);
    setScanConfirmed(true);
  };

  return {
    activeStep,
    setActiveStep,
    scanValue,
    setScanValue,
    scanConfirmed,
    scanError,
    counselChecks,
    drawerOpen,
    setDrawerOpen,
    receipt,
    setReceipt,
    resetStepState,
    confirmScan,
    handleToggleCounselCheck: (checkId: string) => {
      setCounselChecks((prev) =>
        prev.map((check) => (check.id === checkId ? { ...check, checked: !check.checked } : check)),
      );
    },
  };
}
