import { CheckCircle2, Users, XCircle } from 'lucide-react';

import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';

import type { StaffPendingFamilyLink } from '../types/identity-claim.types';

const RELATIONSHIP_LABELS: Record<string, string> = {
  SPOUSE: 'Vợ / Chồng',
  CHILD: 'Con',
  PARENT: 'Cha / Mẹ',
  SIBLING: 'Anh / Chị / Em',
  OTHER: 'Người thân khác',
};

const GENDER_LABELS: Record<string, string> = {
  MALE: 'Nam',
  FEMALE: 'Nữ',
  OTHER: 'Khác',
};

function formatDateOnly(value: string | null): string {
  if (!value) return 'Chưa có ngày sinh';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatDateTime(value: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface FamilyLinkVerifyListProps {
  links: StaffPendingFamilyLink[];
  isPending: boolean;
  isApproving: boolean;
  onApprove: (link: StaffPendingFamilyLink) => void;
  onReject: (link: StaffPendingFamilyLink) => void;
}

export function FamilyLinkVerifyList({
  links,
  isPending,
  isApproving,
  onApprove,
  onReject,
}: FamilyLinkVerifyListProps) {
  if (isPending) {
    return <Card className="p-8 text-center text-sm text-sub">Đang tải hàng đợi…</Card>;
  }

  if (links.length === 0) {
    return (
      <Card className="flex flex-col items-center gap-2 p-10 text-center">
        <Users className="h-7 w-7 text-primary" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink">Không có liên kết nào chờ xác minh</p>
        <p className="text-xs text-sub">Hàng đợi liên kết người thân đang trống.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {links.map((link) => {
        const relationshipLabel = RELATIONSHIP_LABELS[link.relationship] ?? link.relationship;
        const genderLabel = link.memberGender
          ? (GENDER_LABELS[link.memberGender.toUpperCase()] ?? link.memberGender)
          : null;
        const requestedTime = formatDateTime(link.requestedAt);

        return (
          <Card key={link.linkId} className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-ink">{link.memberFullName}</span>
                  <span className="font-mono text-xs font-semibold text-primary">
                    {link.memberPatientCode}
                  </span>
                  <Badge tone="sky">{relationshipLabel}</Badge>
                </div>

                <p className="text-xs text-sub">
                  Chủ hộ: <span className="font-semibold text-ink">{link.ownerFullName}</span> (
                  <span className="font-mono text-ink">{link.ownerPatientCode}</span>)
                </p>

                <p className="text-xs text-sub">
                  Ngày sinh: {formatDateOnly(link.memberDateOfBirth)}
                  {genderLabel ? ` • ${genderLabel}` : ''} •{' '}
                  {link.memberCreatedByOwner
                    ? 'Hồ sơ mới do chủ hộ tạo'
                    : 'Liên kết hồ sơ bệnh nhân sẵn có'}
                  {requestedTime ? ` • gửi ${requestedTime}` : ''}
                </p>

                {link.requestedFullName && link.requestedFullName !== link.memberFullName ? (
                  <p className="text-xs text-sub">
                    Họ tên khai báo:{' '}
                    <span className="font-medium text-ink">{link.requestedFullName}</span>
                  </p>
                ) : null}

                {link.fullNameMatched !== null || link.birthDateMatched !== null ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {link.fullNameMatched !== null ? (
                      <Badge tone={link.fullNameMatched ? 'emerald' : 'amber'}>
                        {link.fullNameMatched ? 'Khớp họ tên' : 'Chưa khớp họ tên'}
                      </Badge>
                    ) : null}
                    {link.birthDateMatched !== null ? (
                      <Badge tone={link.birthDateMatched ? 'emerald' : 'amber'}>
                        {link.birthDateMatched ? 'Khớp ngày sinh' : 'Chưa khớp ngày sinh'}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <Badge tone="amber">Chờ xác minh</Badge>
            </div>

            <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="primary"
                size="md"
                loading={isApproving}
                onClick={() => onApprove(link)}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Phê duyệt
              </Button>
              <Button type="button" variant="secondary" size="md" onClick={() => onReject(link)}>
                <XCircle className="h-4 w-4" aria-hidden="true" />
                Từ chối
              </Button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
