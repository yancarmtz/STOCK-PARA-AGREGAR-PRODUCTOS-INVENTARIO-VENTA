import { useId, useState } from 'react';
import { HelpCircle } from 'lucide-react';

interface HelpTooltipProps {
  title: string;
  description: string;
  example: string;
  align?: 'left' | 'right';
}

/**
 * Displays a circular "?" icon next to a view heading.
 * On mouse hover (or keyboard focus), reveals a detailed explanation and practical example.
 */
export function HelpTooltip({ title, description, example, align = 'left' }: HelpTooltipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  return (
    <span
      className="relative inline-flex items-center align-middle shrink-0"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`Ayuda sobre ${title}`}
        aria-describedby={open ? tooltipId : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        data-no-press-blue="true"
        className="w-5 h-5 rounded-full inline-flex items-center justify-center border border-slate-300 bg-slate-100 text-slate-700 hover:bg-[#0F6CBD] hover:border-[#0F6CBD] hover:text-white focus:outline-none focus:ring-2 focus:ring-[#0F6CBD] transition-colors cursor-help"
      >
        <HelpCircle className="w-3.5 h-3.5" strokeWidth={2.25} />
      </button>

      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`absolute top-full mt-2 z-50 w-72 sm:w-96 rounded-lg border border-slate-300 bg-white p-3.5 text-left shadow-xl pointer-events-none ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <span className="block text-xs font-bold text-[#0F6CBD] mb-1">
            ¿Para qué sirve {title}?
          </span>
          <span className="block text-xs font-normal text-slate-800 leading-relaxed mb-2">
            {description}
          </span>
          <span className="block rounded-md bg-slate-50 border border-slate-200 px-2.5 py-2 text-[11.5px] font-normal text-slate-800 leading-relaxed">
            <strong className="font-bold text-slate-900">Ejemplo: </strong>
            {example}
          </span>
        </span>
      )}
    </span>
  );
}
