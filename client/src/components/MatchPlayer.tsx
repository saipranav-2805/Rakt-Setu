import { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';

/**
 * One made-up request played from start to finish. Everything runs in the browser, so it works at
 * once even while the server is asleep. The steps can also be clicked.
 */

export const MATCH_STEPS = [
  { title: 'A patient needs 2 units of B+', text: 'The family gives the blood group and the hospital. That is all it takes to start.' },
  { title: 'Donors within 5 km get an email', text: 'Only people who can safely give B+ and are eligible today. This time, nobody nearby can come.' },
  { title: '10 minutes later, the circle grows', text: 'The next donors, up to 15 km away, are asked. It would keep growing to 30 and then 50 km.' },
  { title: 'Three say yes, two are confirmed', text: 'The patient needs two, so two are confirmed. The third is kept on standby.' },
  { title: 'Now the family gets their numbers', text: 'A donor’s phone number stays hidden until that donor is confirmed.' }
] as const;

const STEP_MS = 3400;
const RINGS = [
  { km: 5, r: 78 },
  { km: 15, r: 146 },
  { km: 30, r: 200 },
  { km: 50, r: 246 }
];

type Role = 'near' | 'asked' | 'confirmed' | 'standby' | 'far';
// [angle in degrees, distance from the hospital, what happens to them]
const DONORS: Array<[number, number, Role]> = [
  [35, 50, 'near'], [160, 56, 'near'], [275, 44, 'near'],
  [205, 112, 'confirmed'], [330, 118, 'confirmed'], [80, 116, 'standby'], [128, 108, 'asked'], [255, 122, 'asked'],
  [10, 176, 'far'], [58, 182, 'far'], [148, 174, 'far'], [232, 178, 'far'], [298, 172, 'far'],
  [100, 226, 'far'], [182, 222, 'far'], [345, 228, 'far']
];

const IDLE = '#6A3040';
const ASKED = '#F4C15D';
const YES = '#FF3B4E';

function donorColour(role: Role, step: number): string {
  if (role === 'near') return step === 1 ? ASKED : IDLE;
  if (role === 'far' || step < 2) return IDLE;
  if (step === 2) return ASKED;
  if (role === 'confirmed') return YES;
  return role === 'standby' ? ASKED : IDLE;
}

function MatchMap({ step }: { step: number }) {
  const c = 260;
  const reach = step === 0 ? 0 : step === 1 ? 1 : 2;
  return (
    <svg viewBox="0 -14 520 534" aria-hidden="true" className="block w-full h-auto max-w-[460px] mx-auto">
      {RINGS.map(({ km, r }, i) => {
        const on = i < reach;
        return (
          <g key={km} className="match-fade" style={{ opacity: on ? 1 : 0.35 }}>
            <circle cx={c} cy={c} r={r} fill={on ? 'rgba(255,59,78,0.07)' : 'none'} stroke={on ? YES : IDLE} strokeWidth="1.5" strokeDasharray={on ? undefined : '3 7'} />
            <text x={c} y={c - r - 6} textAnchor="middle" fill="#D7B3AC" fontSize="14" fontWeight="600">{km} km</text>
          </g>
        );
      })}
      {step === 1 && <circle key="p1" className="match-pulse" cx={c} cy={c} r={RINGS[0].r} fill="none" stroke={ASKED} strokeWidth="2" />}
      {step === 2 && <circle key="p2" className="match-pulse" cx={c} cy={c} r={RINGS[1].r} fill="none" stroke={ASKED} strokeWidth="2" />}
      {DONORS.map(([deg, dist, role], i) => {
        const x = c + Math.cos((deg * Math.PI) / 180) * dist;
        const y = c + Math.sin((deg * Math.PI) / 180) * dist;
        const confirmed = role === 'confirmed' && step >= 3;
        const standby = role === 'standby' && step >= 3;
        return (
          <g key={i}>
            {role === 'confirmed' && (
              <line x1={x} y1={y} x2={c} y2={c} stroke={YES} strokeWidth="2.5" className="match-fade" style={{ opacity: step >= 4 ? 0.9 : 0 }} />
            )}
            <circle cx={x} cy={y} r={confirmed ? 11 : 7} fill={donorColour(role, step)} className="match-dot" />
            {(confirmed || standby) && (
              <text x={x} y={y + 28} textAnchor="middle" fill="#F6E7E2" fontSize="14" fontWeight="600" className="step-enter">
                {standby ? 'Standby' : step >= 4 ? 'Number shared' : 'Confirmed'}
              </text>
            )}
          </g>
        );
      })}
      <circle cx={c} cy={c} r={16} fill="#F6E7E2" />
      <path d={`M${c - 7} ${c}h14M${c} ${c - 7}v14`} stroke="#E8283C" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export default function MatchPlayer({ paused = false }: { paused?: boolean }) {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const last = MATCH_STEPS.length - 1;

  // Starts by itself the first time it is properly in view.
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        setPlaying(true);
      },
      { threshold: 0.45 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || paused) return;
    if (step >= last) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => setStep(step + 1), STEP_MS);
    return () => window.clearTimeout(t);
  }, [playing, paused, step, last]);

  const finished = step === last && !playing;
  const toggle = () => {
    if (finished) setStep(0);
    setPlaying(!playing);
  };
  const Icon = playing ? Pause : finished ? RotateCcw : Play;

  return (
    <div ref={rootRef} className="rounded-[22px] border border-night-line bg-night-2/50 p-4 sm:p-7 grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-10 items-center">
      <div className="order-2 lg:order-1">
        <ol className="space-y-1 min-h-[338px] sm:min-h-[312px]">
          {MATCH_STEPS.map((s, i) => {
            const active = i === step;
            return (
              <li key={s.title}>
                <button
                  type="button"
                  aria-current={active ? 'step' : undefined}
                  onClick={() => {
                    setPlaying(false);
                    setStep(i);
                  }}
                  className={`w-full text-left flex gap-3.5 rounded-xl px-3 py-2.5 focus-visible:outline-white ${active ? 'bg-night-2' : 'hover:bg-night-2/70'}`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 w-6 h-6 flex-shrink-0 rounded-full flex items-center justify-center text-[13px] font-bold ${
                      active ? 'bg-plasma text-night' : i < step ? 'bg-haem text-night' : 'border-[1.5px] border-night-line text-blush-muted'
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span>
                    <span className={`block text-[17px] font-semibold leading-snug ${active ? 'text-blush' : 'text-blush-muted'}`}>{s.title}</span>
                    {active && <span className="step-enter block mt-1 text-[15px] leading-relaxed text-blush-muted">{s.text}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 px-3">
          <button
            type="button"
            onClick={toggle}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border-[1.5px] border-night-line px-4 font-semibold text-blush hover:border-plasma focus-visible:outline-white"
          >
            <Icon className="w-4 h-4 text-plasma" aria-hidden="true" />
            {playing ? 'Pause' : finished ? 'Play again' : 'Play'}
          </button>
          <span className="text-sm text-blush-muted">Made-up donors. Gold means asked, red means confirmed.</span>
        </div>
      </div>
      <div data-tour="match-player" className="order-1 lg:order-2 rounded-2xl">
        <MatchMap step={step} />
      </div>
    </div>
  );
}
