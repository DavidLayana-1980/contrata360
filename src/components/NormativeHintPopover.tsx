import { useState } from 'react';
import { BookOpen, X } from 'lucide-react';

interface NormativeHintPopoverProps {
  title: string;
  citation: string;
  summary: string;
  cgeRiskTip?: string;
}

export function NormativeHintPopover({
  title,
  citation,
  summary,
  cgeRiskTip,
}: NormativeHintPopoverProps) {
  const [open, setOpen] = useState(false);

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={`Referencia normativa: ${citation}`}
        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-ec-blue-800 hover:bg-ec-blue-50 focus-visible:outline-2 focus-visible:outline-ec-blue-700"
      >
        <BookOpen className="h-3 w-3 shrink-0" />
        <span>Guía normativa</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={title}
          className="absolute left-0 top-full z-40 mt-1.5 w-80 max-w-[85vw] rounded-lg border border-ec-border bg-white p-3.5 text-left shadow-lg"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-ec-blue-950">{title}</p>
              <p className="text-[11px] font-medium text-ec-blue-700">{citation}</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Cerrar guía normativa"
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-700">{summary}</p>
          {cgeRiskTip && (
            <p className="mt-2 rounded bg-amber-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-900">
              <strong>Prevención CGE:</strong> {cgeRiskTip}
            </p>
          )}
        </div>
      )}
    </span>
  );
}