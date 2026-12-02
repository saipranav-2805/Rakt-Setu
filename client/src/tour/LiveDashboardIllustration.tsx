import { Bell, CheckCircle2, Clock, Phone, Radio } from 'lucide-react';

export default function LiveDashboardIllustration() {
  return (
    <div
      className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-2.5"
      aria-label="Static illustration of the live request dashboard"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-700">
          Illustration
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blood-700">
          <Radio className="w-3.5 h-3.5" aria-hidden="true" />
          Wave 2 · 15 km
        </span>
      </div>

      {/* Wave & notified summary */}
      <div className="grid grid-cols-3 gap-1.5 text-center">
        <div className="rounded-lg bg-white border border-slate-200 px-2 py-1.5">
          <div className="text-[10px] text-slate-500">Wave</div>
          <div className="font-bold text-slate-900">2 of 4</div>
        </div>
        <div className="rounded-lg bg-white border border-slate-200 px-2 py-1.5">
          <div className="text-[10px] text-slate-500 inline-flex items-center gap-0.5">
            <Bell className="w-2.5 h-2.5" aria-hidden="true" />
            Notified
          </div>
          <div className="font-bold text-slate-900">12 donors</div>
        </div>
        <div className="rounded-lg bg-white border border-slate-200 px-2 py-1.5">
          <div className="text-[10px] text-slate-500">Units</div>
          <div className="font-bold text-blood-700">1 / 1 met</div>
        </div>
      </div>

      {/* Acceptance + waitlist cards */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 rounded-lg bg-white border border-emerald-200 px-2.5 py-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>Aarav S. (O-)</span>
            </div>
            <div className="text-[11px] text-slate-500 inline-flex items-center gap-1 mt-0.5">
              <Phone className="w-3 h-3 text-slate-400" aria-hidden="true" />
              <span>+91 ••••••4210 (masked until accepted)</span>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
            Accepted
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg bg-white border border-amber-200 px-2.5 py-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
              <span>Meera K. (O+)</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Backup donor if primary cancels
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
            Waitlisted
          </span>
        </div>
      </div>
    </div>
  );
}
