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

/**
 * Fraunces draws "+" and "-" small and high, so "B+" reads as "B⁺" in headings.
 * This renders blood groups inside display text with the sign in the body font.
 */
export function BloodText({ children }: { children: string }) {
  const parts = children.split(/(\b(?:AB|A|B|O)[+-])/g);
  return (
    <>
      {parts.map((part, i) =>
        /^(?:AB|A|B|O)[+-]$/.test(part) ? (
          <span key={i} className="whitespace-nowrap">
            {part.slice(0, -1)}
            <span className="font-sans font-semibold">{part.slice(-1) === '-' ? '−' : '+'}</span>
          </span>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

/**
 * "Only this blood group" tick box. Compatible groups are the default because they widen the donor
 * pool, but doctors prefer identical blood where possible and some patients need it (for example
 * RhD-negative women who may become pregnant), so the requester can narrow the search.
 */
export function ExactMatchToggle({
  group,
  checked,
  onChange,
  tone = 'paper',
  compact = false
}: {
  group: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  tone?: 'paper' | 'night';
  compact?: boolean;
}) {
  const night = tone === 'night';
  const id = `exact-${tone}`;
  return (
    <label
      htmlFor={id}
      className={`flex items-start gap-3 cursor-pointer select-none rounded-xl px-1 py-1.5 ${night ? 'text-blush' : 'text-[#2A0A12]'}`}
    >
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center rounded-md border-2 transition-all duration-200 peer-focus-visible:ring-4 ${
          night ? 'peer-focus-visible:ring-plasma/30' : 'peer-focus-visible:ring-[#FF3B4E]/25'
        } ${
          checked
            ? night
              ? 'border-plasma bg-plasma'
              : 'border-[#FF3B4E] bg-[#FF3B4E]'
            : night
            ? 'border-blush-muted/70 bg-transparent hover:border-blush'
            : 'border-[#CDB3AD] bg-white hover:border-[#A68A8F]'
        }`}
      >
        <Check
          className={`h-3.5 w-3.5 text-night transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${checked ? 'scale-100' : 'scale-0'}`}
          strokeWidth={3.5}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold leading-snug">Only {group || 'the same group'} donors</span>
        <span className={`block text-[13px] leading-snug mt-0.5 ${night ? 'text-blush-muted' : 'text-[#7A5A60]'}`}>
          {compact
            ? 'Tick if the doctor asked for the same group.'
            : 'Tick if the doctor asked for the same group. Identical blood is preferred, and some patients need it.'}
        </span>
      </span>
    </label>
  );
}

/**
 * Side panel for a two-column form page: the page title, a short promise, and the steps listed
 * vertically with the current one highlighted. On small screens only the title block shows.
 */
export function FormIntro({
  title,
  subtitle,
  steps,
  current,
  footnote
}: {
  title: string;
  subtitle: ReactNode;
  steps: Array<{ label: string; hint: string }>;
  current: number;
  footnote?: ReactNode;
}) {
  return (
    <div className="step-enter">
      <h1 className="font-display font-semibold text-[34px] sm:text-[44px] xl:text-[52px] leading-[1.02] text-blush">{title}</h1>
      <p className="mt-3 text-base sm:text-[17px] text-blush-muted max-w-[42ch] leading-relaxed">{subtitle}</p>
      <ol className="hidden lg:block mt-8 space-y-1" aria-label="Progress">
        {steps.map((s, i) => {
          const n = i + 1;
          const active = n === current;
          const done = n < current;
          return (
            <li key={s.label} aria-current={active ? 'step' : undefined} className="relative flex gap-4 pb-5 last:pb-0">
              {i < steps.length - 1 && (
                <span aria-hidden="true" className="absolute left-[15px] top-9 bottom-1 w-[2px] rounded-full bg-night-line overflow-hidden">
                  <span className="block w-full bg-haem transition-[height] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]" style={{ height: done ? '100%' : '0%' }} />
                </span>
              )}
              <span
                className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0 transition-all duration-500 ${
                  done ? 'bg-haem text-night' : active ? 'bg-plasma text-night shadow-[0_0_0_6px_rgba(244,193,93,0.15)]' : 'border-[1.5px] border-night-line text-blush-muted'
                }`}
              >
                {done ? <Check className="w-4 h-4" aria-hidden="true" /> : n}
              </span>
              <span className="pt-1">
                <span className={`block font-semibold transition-colors duration-300 ${active ? 'text-blush' : 'text-blush-muted'}`}>{s.label}</span>
                <span className="block text-[14px] text-blush-muted/80 mt-0.5">{s.hint}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {footnote && <div className="hidden lg:block mt-8 text-[13.5px] text-blush-muted max-w-[40ch]">{footnote}</div>}
    </div>
  );
}
