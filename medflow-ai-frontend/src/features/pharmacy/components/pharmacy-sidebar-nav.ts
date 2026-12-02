import {
  ClipboardCheck,
  Clock,
  History,
  LayoutDashboard,
  PackageCheck,
  Search,
  type LucideIcon,
} from 'lucide-react';

export interface PharmacyNavItem {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  query?: string;
}

export interface PharmacyNavGroup {
  id: string;
  title: string;
  items: PharmacyNavItem[];
}

export const PHARMACY_NAV_GROUPS: PharmacyNavGroup[] = [
  {
    id: 'my-work',
    title: 'Việc của tôi',
    items: [
      {
        id: 'dispense',
        label: 'Cấp phát thuốc',
        href: '/pharmacy/dispense-workbench',
        icon: ClipboardCheck,
      },
    ],
  },
  {
    id: 'lookup',
    title: 'Tra cứu',
    items: [
      { id: 'search', label: 'Tra cứu đơn thuốc', href: '/pharmacy/prescriptions', icon: Search },
      {
        id: 'history',
        label: 'Lịch sử cấp phát',
        href: '/pharmacy/dispense-workbench',
        query: '?tab=DA_PHAT',
        icon: History,
      },
    ],
  },
  {
    id: 'inventory',
    title: 'Kho',
    items: [
      {
        id: 'fefo-batches',
        label: 'Lô thuốc & hạn dùng',
        href: '/pharmacy/inventory',
        query: '?view=batches',
        icon: PackageCheck,
      },
      {
        id: 'reservations',
        label: 'Tồn kho giữ chỗ',
        href: '/pharmacy/inventory',
        query: '?view=reservations',
        icon: Clock,
      },
    ],
  },
  {
    id: 'overview',
    title: 'Tổng quan',
    items: [
      {
        id: 'overview-dashboard',
        label: 'Tổng quan nhà thuốc',
        href: '/pharmacy/overview',
        icon: LayoutDashboard,
      },
    ],
  },
];

export const PHARMACY_NAV_ITEMS = PHARMACY_NAV_GROUPS.flatMap((group) => group.items);
