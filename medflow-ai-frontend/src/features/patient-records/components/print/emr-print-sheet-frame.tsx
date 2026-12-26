import { BadgeCheck, Hospital } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { ReactNode } from 'react';

export type EmrPaperSize = 'a4' | 'a5';

interface CodeLine {
  label: string;
  value: string;
}

interface EmrPrintSheetFrameProps {
  paper: EmrPaperSize;
  zoom: number;
  hospitalName: string;
  hospitalSubline: string | null;
  codeLines: CodeLine[];
  codeCaption: string;
  qrValue: string;
  title: string;
  subtitle: string;
  footerNote: string;
  pageLabel: string;
  signDate: string;
  signRole: string;
  signName: string;
  verifiedLabel: string | null;
  children: ReactNode;
}

const PAPER_STYLE: Record<EmrPaperSize, { width: string; minHeight: string; padding: string }> = {
  a4: { width: '210mm', minHeight: '297mm', padding: '16mm 18mm' },
  a5: { width: '148mm', minHeight: '210mm', padding: '12mm 14mm' },
};

/** Khung một tờ in (header bệnh viện + QR, tiêu đề, chữ ký) theo mẫu SCR-PRT-01. */
export function EmrPrintSheetFrame(props: EmrPrintSheetFrameProps) {
  const scale = props.zoom / 100;
  return (
    <article
      className="emr-print-sheet flex flex-col justify-between border border-slate-200 bg-white text-slate-900 shadow-md"
      style={{
        ...PAPER_STYLE[props.paper],
        transform: `scale(${scale})`,
        transformOrigin: 'top center',
        marginBottom: scale > 1 ? `${(scale - 1) * 300}mm` : undefined,
      }}
    >
      <div>
        <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary text-white">
              <Hospital className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold uppercase tracking-tight text-slate-900">
                {props.hospitalName}
              </p>
              {props.hospitalSubline && (
                <p className="mt-0.5 text-xs text-slate-700">{props.hospitalSubline}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3 text-right">
            <div className="space-y-0.5 text-xs">
              {props.codeLines.map((line) => (
                <p key={line.label} className="text-slate-600">
                  {line.label}:{' '}
                  <span className="font-mono font-semibold text-slate-900">{line.value}</span>
                </p>
              ))}
              <p className="text-[11px] text-slate-500">{props.codeCaption}</p>
            </div>
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded border border-slate-300 bg-white p-1">
              <QRCodeSVG value={props.qrValue} size={48} level="M" />
            </div>
          </div>
        </div>

        <div className="my-5 text-center">
          <h2 className="text-xl font-extrabold tracking-tight text-slate-900">{props.title}</h2>
          <p className="mt-1 text-xs font-medium text-slate-600">{props.subtitle}</p>
        </div>

        {props.children}
      </div>

      <div className="mt-6 flex items-end justify-between gap-4 border-t border-slate-200 pt-4 text-xs text-slate-600">
        <div>
          <p>{props.footerNote}</p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-500">{props.pageLabel}</p>
        </div>
        <div className="flex items-start gap-6">
          <div className="min-w-[160px] text-center">
            <p className="font-bold text-slate-900">Xác nhận cơ sở KCB</p>
            <p className="mt-0.5 text-[11px] text-slate-500">(Ký, đóng dấu nếu nộp bảo hiểm)</p>
            <div className="mx-auto mt-2 flex h-12 w-32 items-center justify-center rounded border border-dashed border-slate-300 text-[10px] text-slate-400">
              Dấu cơ sở y tế
            </div>
          </div>
          <div className="min-w-[190px] text-center">
            <p className="font-medium text-slate-700">{props.signDate}</p>
            <p className="mt-0.5 font-bold text-slate-900">{props.signRole}</p>
            {props.verifiedLabel ? (
              <div className="my-2 inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-primary">
                <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{props.verifiedLabel}</span>
              </div>
            ) : (
              <div className="h-10" />
            )}
            <p className="text-sm font-bold text-slate-900">{props.signName}</p>
          </div>
        </div>
      </div>
    </article>
  );
}

/** Tiêu đề mục (I., II., …) của tờ in. */
export function EmrPrintSectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-2.5 rounded border-l-4 border-primary bg-slate-100 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-slate-900">
      {children}
    </h3>
  );
}
