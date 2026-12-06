import { Bell, CheckCircle2, Clock, Lock, Radio } from 'lucide-react';

/** A small, static picture of the live request page, drawn in the site's own colours. */
export default function LiveDashboardIllustration() {
  return (
    <div
      className="mt-4 rounded-2xl border border-night-line bg-night p-3.5 text-[13px] text-blush space-y-3"
      aria-label="Example of the live request page"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] text-blush-muted">Example</span>
        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-plasma">
          <Radio className="w-3.5 h-3.5" aria-hidden="true" />
          Wave 2 · 15 km
        </span>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-night-2 border border-night-line px-2 py-2">
          <dt className="text-[11px] text-blush-muted">Wave</dt>
          <dd className="font-display font-semibold text-lg">2 of 4</dd>
        </div>
        <div className="rounded-xl bg-night-2 border border-night-line px-2 py-2">
          <dt className="text-[11px] text-blush-muted inline-flex items-center gap-1">
            <Bell className="w-3 h-3" aria-hidden="true" />
            Alerted
          </dt>
          <dd className="font-display font-semibold text-lg">12</dd>
        </div>
        <div className="rounded-xl bg-night-2 border border-night-line px-2 py-2">
          <dt className="text-[11px] text-blush-muted">Units</dt>
          <dd className="font-display font-semibold text-lg text-haem">1 of 1</dd>
        </div>
      </dl>

      <ul className="space-y-2">
        <li className="flex items-center justify-between gap-2 rounded-xl bg-night-2 border-l-4 border-haem px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-haem shrink-0" aria-hidden="true" />
              Aarav S. · O<span className="font-sans">−</span>
            </div>
            <div className="mt-0.5 text-[12px] text-blush-muted inline-flex items-center gap-1">
              <Lock className="w-3 h-3" aria-hidden="true" />
              Number unlocks once he accepts
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-haem/15 px-2.5 py-0.5 text-[11px] font-semibold text-haem">Confirmed</span>
        </li>
        <li className="flex items-center justify-between gap-2 rounded-xl bg-night-2 border-l-4 border-plasma px-3 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold">
              <Clock className="w-4 h-4 text-plasma shrink-0" aria-hidden="true" />
              Meera K. · O+
            </div>
            <div className="mt-0.5 text-[12px] text-blush-muted">Steps in if a confirmed donor can’t come</div>
          </div>
          <span className="shrink-0 rounded-full bg-plasma/15 px-2.5 py-0.5 text-[11px] font-semibold text-plasma">Standby</span>
        </li>
      </ul>
    </div>
  );
}
