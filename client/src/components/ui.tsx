import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

/** Page title block that sits on the oxblood background, above a paper card. */
export function PageHeader({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <header className="text-center mb-8 sm:mb-10 step-enter">
      <h1 className="font-display font-semibold text-[34px] sm:text-[48px] leading-[1.05] text-blush">{title}</h1>
      {subtitle && <p className="mt-3 text-base sm:text-lg text-blush-muted max-w-[52ch] mx-auto">{subtitle}</p>}
    </header>
  );
}

/**
 * Progress for multi-step forms. The filled bar grows smoothly between steps instead of
 * swapping colours, so moving forward reads as one continuous motion.
 */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  const progress = steps.length > 1 ? (current - 1) / (steps.length - 1) : 1;
  return (
    <ol className="relative flex justify-between mb-8" aria-label="Progress">
      <span aria-hidden="true" className="absolute left-4 right-4 top-4 h-[3px] rounded-full bg-[#EBDDD9]" />
      <span
        aria-hidden="true"
        className="absolute left-4 top-4 h-[3px] rounded-full bg-[#FF3B4E] transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ width: `calc((100% - 2rem) * ${progress})` }}
      />
      {steps.map((label, i) => {
        const n = i + 1;
        const done = n < current;
        const active = n === current;
        return (
          <li key={label} className="relative z-10 flex flex-col items-center gap-2 w-24" aria-current={active ? 'step' : undefined}>
            <span
              className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-all duration-500 ${
                done
                  ? 'bg-[#FF3B4E] text-[#2A0A12]'
                  : active
                  ? 'bg-[#2A0A12] text-[#F6E7E2] scale-110 shadow-[0_0_0_5px_rgba(255,59,78,0.18)]'
                  : 'bg-white text-[#7A5A60] border-[1.5px] border-[#E7D6D1]'
              }`}
            >
              {done ? <Check className="w-4 h-4" aria-hidden="true" /> : n}
            </span>
            <span className={`text-[13px] text-center ${active ? 'font-semibold text-[#2A0A12]' : 'text-[#7A5A60]'}`}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function SectionTitle({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-2.5 font-display font-semibold text-[22px] text-[#2A0A12]">
      {icon && <span className="text-[#E8283C]">{icon}</span>}
      <span>{children}</span>
    </h2>
  );
}
