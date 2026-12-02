import { BadgeDollarSign, Stethoscope } from 'lucide-react';
import { NavLink } from 'react-router-dom';

/** Tab nội bộ khu vực Bác sĩ: hồ sơ và giá khám riêng. */
export function DoctorCatalogTabs() {
  return (
    <nav
      aria-label="Danh mục bác sĩ"
      className="flex gap-4 border-b border-border bg-white px-6 pt-4"
    >
      <NavLink
        to="/admin/doctors"
        end
        className={({ isActive }) =>
          `inline-flex items-center gap-2 pb-3 text-xs font-semibold transition-colors ${
            isActive ? 'border-b-2 border-primary text-primary' : 'text-sub hover:text-ink'
          }`
        }
      >
        <Stethoscope aria-hidden="true" className="h-4 w-4" />
        <span>Hồ sơ Bác sĩ</span>
      </NavLink>

      <NavLink
        to="/admin/doctors/prices"
        className={({ isActive }) =>
          `inline-flex items-center gap-2 pb-3 text-xs font-semibold transition-colors ${
            isActive ? 'border-b-2 border-primary text-primary' : 'text-sub hover:text-ink'
          }`
        }
      >
        <BadgeDollarSign aria-hidden="true" className="h-4 w-4" />
        <span>Giá khám</span>
      </NavLink>
    </nav>
  );
}
