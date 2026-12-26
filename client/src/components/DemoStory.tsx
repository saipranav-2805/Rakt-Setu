import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, Check, ChevronLeft, ChevronRight, Lock, Phone, RotateCcw } from 'lucide-react';
import { BloodText } from './ui';
import type {
  DemoAcceptanceRecord,
  DemoAuditEventRecord,
  DemoNotificationRecord,
  DemoScenarioRequest
} from '../services/api';

/**
 * The guided demo as a story: one step at a time, the visitor presses Next.
 *
 * A single stage stays mounted for all eight steps (rings, donor dots and two phones), and every
 * change between steps is a CSS transition on that same stage, so the picture flows from one step
 * into the next instead of being swapped out. The numbers in the captions come from the real run.
 */

export const STORY_STEPS = 8;

interface DemoStoryProps {
  step: number;
  maxUnlocked: number;
  request: DemoScenarioRequest | null;
  notifications: DemoNotificationRecord[];
  acceptances: DemoAcceptanceRecord[];
  auditEvents: DemoAuditEventRecord[];
  onStep: (step: number) => void;
  onRestart: () => void;
  restarting: boolean;
  onShowDetails: () => void;
}

const WAVE_KM = [5, 15, 30, 50];

/** Golden-angle spacing: evenly spread, stable positions for however many donors there are. */
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Reveals a line of text a few characters at a time, like a status message being written. */
function TypingLine({ text, busy }: { text: string; busy: boolean }) {
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [shown, setShown] = useState(reduce ? text : '');
  useEffect(() => {
    if (reduce) {
      setShown(text);
      return;
    }
    setShown('');
    let i = 0;
    const timer = window.setInterval(() => {
      i += 2;
      setShown(text.slice(0, i));
      if (i >= text.length) window.clearInterval(timer);
    }, 22);
    return () => window.clearInterval(timer);
  }, [text, reduce]);
  return (
    <p className="flex items-center gap-2.5 text-[15px] text-blush-muted min-h-[24px]" aria-live="polite">
      {busy ? (
        <span aria-hidden="true" className="w-3.5 h-3.5 rounded-full border-2 border-plasma border-t-transparent animate-spin flex-shrink-0" />
      ) : (
        <Check className="w-4 h-4 text-plasma flex-shrink-0" aria-hidden="true" />
      )}
      <span>
        {shown}
        <span aria-hidden="true" className={`inline-block w-[2px] h-4 ml-0.5 align-[-2px] bg-plasma ${shown.length < text.length ? 'opacity-100' : 'opacity-0'}`} />
      </span>
    </p>
  );
}

export default function DemoStory({
  step,
  maxUnlocked,
  request,
  notifications,
  acceptances,
  auditEvents,
  onStep,
  onRestart,
  restarting,
  onShowDetails
}: DemoStoryProps) {
  const units = request?.unitsNeeded ?? 2;
  const bloodGroup = request?.patient?.bloodGroup ?? 'B+';
  const hospital = request?.hospital?.name?.split(',')[0] ?? 'the hospital';

  const facts = useMemo(() => {
    const maxWave = notifications.reduce((m, n) => Math.max(m, n.wave || 1), 1);
    const wave1 = notifications.filter((n) => (n.wave || 1) === 1);
    const later = notifications.filter((n) => (n.wave || 1) > 1);
    const accepted = acceptances.filter((a) => a.status === 'ACCEPTED');
    const waitlisted = acceptances.filter((a) => a.status === 'WAITLISTED');
    const times = auditEvents.map((e) => (e.createdAt ? Date.parse(e.createdAt) : NaN)).filter((t) => !Number.isNaN(t));
    const seconds = times.length > 1 ? (Math.max(...times) - Math.min(...times)) / 1000 : null;
    const statusById = new Map<string, string>();
    for (const n of notifications) if (n.response) statusById.set(n.donorId, n.response);
    for (const a of acceptances) if (a.donorId) statusById.set(a.donorId, a.status);
    // Only the first circle's replies explain why the search widened.
    const saidNo = wave1.filter((n) => statusById.get(n.donorId) === 'DECLINED').length;
    const saidYes = wave1.filter((n) => ['ACCEPTED', 'WAITLISTED'].includes(statusById.get(n.donorId) ?? '')).length;
    const silent = wave1.length - saidNo - saidYes;
    return { maxWave, wave1, later, saidNo, silent, accepted, waitlisted, seconds, statusById };
  }, [notifications, acceptances, auditEvents]);

  const r1 = WAVE_KM[0];
  const rLast = WAVE_KM[Math.min(facts.maxWave, WAVE_KM.length) - 1];
  const replied = facts.accepted.length + facts.waitlisted.length;
  const alerted = notifications.length;

  const script: Array<{ title: string; busy: string; done: string }> = [
    {
      title: `A patient at ${hospital} needs ${units} unit${units > 1 ? 's' : ''} of ${bloodGroup} blood.`,
      busy: 'Creating the request…',
      done: 'Request created. The search starts right away.'
    },
    {
      title: `First, we look for donors within ${r1} km who can give ${bloodGroup}.`,
      busy: 'Checking blood group, distance and when each donor last gave blood…',
      done: `${facts.wave1.length || 'A few'} donors nearby are a match.`
    },
    {
      title: `${facts.wave1.length || 'Nearby'} donors get an email alert.`,
      busy: 'Sending alerts…',
      done: 'Simulated here. Real donors get a real email with Accept and Decline.'
    },
    facts.maxWave > 1
      ? {
          title: `${facts.saidNo ? `${facts.saidNo} said no${facts.silent ? ` and ${facts.silent} didn’t reply` : ''}, so the` : 'Not enough replies, so the'} search widens to ${rLast} km.`,
          busy: 'Widening the search…',
          done: `${facts.later.length} more donors alerted.`
        }
      : {
          title: 'The nearest donors are enough, so the search stays small.',
          busy: 'Waiting for replies…',
          done: 'No need to alert anyone further away.'
        },
    {
      title: `${replied || 'Several'} donors tap Accept at almost the same moment.`,
      busy: 'Donors are replying…',
      done: 'Every reply is recorded in the order it arrived.'
    },
    {
      title: `${units} ${units > 1 ? 'are' : 'is'} confirmed, one per unit needed.${facts.waitlisted.length ? ` The other ${facts.waitlisted.length} wait on standby.` : ''}`,
      busy: 'Deciding who came first…',
      done: 'Nobody is double-booked, however many reply at once.'
    },
    {
      title: 'The family can now call the confirmed donors. Everyone else’s number stays hidden.',
      busy: 'Sharing contact details…',
      done: 'Numbers are shared only after a donor says yes.'
    },
    {
      title:
        facts.seconds !== null
          ? `Done in ${facts.seconds < 10 ? facts.seconds.toFixed(1) : Math.round(facts.seconds)} seconds.`
          : 'Done.',
      busy: 'Wrapping up…',
      done: alerted ? `Calling ${alerted} donors one by one would take about ${alerted * 3} minutes.` : 'The request is fulfilled.'
    }
  ];

  const current = script[step - 1];
  const nextReady = step < STORY_STEPS ? step + 1 <= maxUnlocked : true;
  const thisReady = step <= maxUnlocked;
  const statusText = thisReady ? current.done : current.busy;

  // ── Stage geometry ──
  const showPhones = step >= 5 && step <= 7;
  const maxKm = WAVE_KM[Math.min(Math.max(facts.maxWave, 2), WAVE_KM.length) - 1];
  const kmToPx = (km: number) => 150 * Math.sqrt(Math.min(km, maxKm) / maxKm);
  const rings = WAVE_KM.slice(0, Math.max(facts.maxWave, 2));

  const dots = notifications.map((n, index) => {
    const km = n.distanceKm ?? (n.wave > 1 ? 9 : 3);
    const r = Math.max(18, kmToPx(km));
    const a = index * GOLDEN - Math.PI / 2;
    const status = facts.statusById.get(n.donorId);
    let state: 'hidden' | 'idle' | 'alerted' | 'declined' | 'accepted' | 'standby' = 'hidden';
    if (step >= 2) state = 'idle';
    if (step >= 3 && (n.wave || 1) === 1) state = 'alerted';
    if (step >= 4 && (n.wave || 1) > 1) state = 'alerted';
    if (step >= ((n.wave || 1) === 1 ? 4 : 5) && status === 'DECLINED') state = 'declined';
    if (step >= 6 && status === 'ACCEPTED') state = 'accepted';
    if (step >= 6 && status === 'WAITLISTED') state = 'standby';
    const justAlerted = (step === 3 && (n.wave || 1) === 1) || (step === 4 && (n.wave || 1) > 1);
    return { id: n.donorId, x: 200 + Math.cos(a) * r, y: 190 + Math.sin(a) * r, state, wave: n.wave || 1, justAlerted };
  });

  const firstAccepted = facts.accepted[0];
  const donorName = (firstAccepted?.donorFirstName || firstAccepted?.firstName || 'Divya').replace(/\s*\(Synthetic\)/i, '');
  const distanceToDonor = notifications.find((n) => n.donorId === firstAccepted?.donorId)?.distanceKm;

  return (
    <section
      aria-label="Guided demo"
      className="rounded-[26px] bg-night-2 border border-night-line shadow-[0_40px_80px_-40px_rgba(0,0,0,0.9)] p-4 sm:p-7 grid grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-3 sm:gap-6 lg:gap-8 items-center"
    >
      <div className="min-w-0">
      {/* The stage never changes layout. Moving between the map-only and map-plus-phones views is
          done with transform and opacity only, which the browser animates on the GPU. */}
      <div className="story-stage relative" data-phones={showPhones ? 'on' : 'off'}>
        <div className="story-map">
        <svg viewBox="0 0 400 380" className="w-full h-auto max-h-[max(300px,min(440px,calc(100svh-500px)))] lg:max-h-[min(440px,calc(100vh-260px))]" role="img" aria-label={current.title}>
          {/* Rings: each draws itself the first time its wave is reached */}
          {rings.map((km, i) => {
            const visible = (i === 0 && step >= 2) || (i > 0 && step >= 4);
            return (
              <g key={km} className="story-fade" style={{ opacity: visible ? 1 : 0 }}>
                <circle
                  cx={200}
                  cy={190}
                  r={kmToPx(km)}
                  fill={i === 0 ? 'rgba(255,59,78,0.06)' : 'rgba(255,59,78,0.03)'}
                  stroke="#FF3B4E"
                  strokeOpacity={0.55}
                  strokeWidth={1.5}
                  pathLength={1}
                  strokeDasharray={1}
                  strokeDashoffset={visible ? 0 : 1}
                  className="story-ring"
                />
                <text x={200} y={190 - kmToPx(km) - 8} textAnchor="middle" fill="#D7B3AC" fontSize={13} fontWeight={600}>
                  {km} km
                </text>
              </g>
            );
          })}

          {/* Donors */}
          {dots.map((d) => (
            <g key={d.id} className="story-fade" style={{ opacity: d.state === 'hidden' ? 0 : 1 }}>
              {d.justAlerted && <circle cx={d.x} cy={d.y} r={7} fill="none" stroke="#F4C15D" className="story-ping" />}
              <circle
                cx={d.x}
                cy={d.y}
                r={d.state === 'accepted' ? 8.5 : 6}
                className="story-dot"
                fill={
                  d.state === 'accepted'
                    ? '#FF3B4E'
                    : d.state === 'alerted'
                    ? '#F4C15D'
                    : d.state === 'declined'
                    ? '#4A2530'
                    : d.state === 'standby'
                    ? 'transparent'
                    : '#7A4A55'
                }
                stroke={d.state === 'standby' ? '#F4C15D' : d.state === 'accepted' ? 'rgba(255,59,78,0.35)' : 'none'}
                strokeWidth={d.state === 'standby' ? 2 : d.state === 'accepted' ? 6 : 0}
              />
              {d.state === 'declined' && (
                <path d={`M${d.x - 3} ${d.y - 3}l6 6m0-6l-6 6`} stroke="#B98A92" strokeWidth={1.5} strokeLinecap="round" />
              )}
            </g>
          ))}

          {/* Hospital */}
          <circle cx={200} cy={190} r={22} fill="rgba(255,59,78,0.18)" className={step === 1 ? 'story-pulse' : ''} />
          <circle cx={200} cy={190} r={13} fill="#F6E7E2" />
          <path d="M194 190h12M200 184v12" stroke="#E8283C" strokeWidth={3.5} strokeLinecap="round" />
        </svg>
        </div>

        {/* Phones */}
        <div className="story-phones grid grid-cols-2 gap-3 items-start" aria-hidden={!showPhones}>
          {/* Donor's phone */}
          <div className="story-phone">
            <p className="story-phone-label">{donorName}’s inbox · simulated</p>
            <div className="rounded-2xl bg-white/95 text-night p-3 shadow-lg story-notif" style={{ transform: showPhones ? 'none' : 'translateY(-14px)' }}>
              <p className="text-[11px] font-semibold text-[#7A5A60]">Email from RaktSetu · now</p>
              <p className="mt-1 text-[13px] font-semibold leading-snug">
                {bloodGroup} needed at {hospital}
                {distanceToDonor ? `, ${distanceToDonor} km away` : ''}
              </p>
              <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                <span className="rounded-lg bg-[#F3E7E3] text-center text-[12px] py-1.5">Decline</span>
                <span className={`relative overflow-hidden rounded-lg text-center text-[11px] sm:text-[12px] py-1.5 px-1 whitespace-nowrap font-semibold transition-colors duration-500 ${step >= 6 ? 'bg-[#15803D] text-white' : 'bg-haem text-night'}`}>
                  {step >= 6 ? 'Going ✓' : 'Accept'}
                  {step === 5 && <span aria-hidden="true" className="story-tap" />}
                </span>
              </div>
            </div>
            <p className={`mt-2 text-[12px] text-blush-muted transition-opacity duration-500 ${step >= 6 ? 'opacity-100' : 'opacity-0'}`}>
              The family will call you.
            </p>
          </div>

          {/* Family's phone */}
          <div className="story-phone">
            <p className="story-phone-label">The family’s phone · simulated</p>
            <div className="rounded-2xl bg-white/95 text-night p-3 shadow-lg">
              <p className="text-[12px] font-semibold">
                {step >= 6 ? `${units} of ${units} donors confirmed` : `0 of ${units} confirmed`}
              </p>
              <div className="mt-1.5 h-1.5 rounded-full bg-[#F3E7E3] overflow-hidden">
                <span className="block h-full bg-haem transition-[width] duration-700" style={{ width: step >= 6 ? '100%' : step === 5 ? '35%' : '0%' }} />
              </div>
              <ul className="mt-2.5 space-y-1.5">
                {(facts.accepted.length ? facts.accepted : [{} as DemoAcceptanceRecord, {} as DemoAcceptanceRecord]).slice(0, Math.min(units, 3)).map((a, i) => {
                  const name = (a.donorFirstName || a.firstName || ['Divya', 'Arjun', 'Sneha'][i]).replace(/\s*\(Synthetic\)/i, '');
                  const phone = a.donorPhoneRevealed || a.phone || '+91 00008 8020' + (i + 1);
                  const masked = a.donorPhoneMasked || a.phoneMasked || '+91 ••••• •••' + String(i + 1);
                  return (
                    <li
                      key={i}
                      className="rounded-lg bg-[#FBF5F2] px-2 py-1.5 transition-all duration-500"
                      style={{ opacity: step >= 6 ? 1 : 0, transform: step >= 6 ? 'none' : 'translateY(6px)', transitionDelay: `${i * 120}ms` }}
                    >
                      {/* Name and call button on one line, the number on its own line so it is never covered. */}
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold truncate">{name}</span>
                        <span
                          className="w-6 h-6 rounded-full bg-[#15803D] text-white flex items-center justify-center flex-shrink-0 transition-transform duration-500"
                          style={{ transform: step >= 7 ? 'scale(1)' : 'scale(0)' }}
                        >
                          <Phone className="w-3 h-3" aria-hidden="true" />
                        </span>
                      </span>
                      <span className="grid mt-0.5 text-[10px] sm:text-[10.5px] font-mono whitespace-nowrap">
                        <span className="[grid-area:1/1] transition-opacity duration-500" style={{ opacity: step >= 7 ? 0 : 1 }}>
                          <Lock className="inline w-3 h-3 -mt-0.5 mr-0.5" aria-hidden="true" />
                          {masked}
                        </span>
                        <span className="[grid-area:1/1] transition-opacity duration-500 text-[#15803D] font-semibold" style={{ opacity: step >= 7 ? 1 : 0 }}>
                          {phone}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {facts.waitlisted.length > 0 && (
                <p className="mt-2 text-[11px] text-[#7A5A60] transition-opacity duration-500" style={{ opacity: step >= 6 ? 1 : 0 }}>
                  {facts.waitlisted.length} more on standby
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      </div>

      <div className="min-w-0 flex flex-col">
        <div className="flex items-center justify-between text-[13px] text-blush-muted">
          <span>
            Step {step} of {STORY_STEPS}
          </span>
          <span className="rounded-full bg-plasma text-night font-bold tracking-wide px-2.5 py-0.5">SIMULATED</span>
        </div>
        <div className="mt-3 grid grid-cols-8 gap-1.5" aria-hidden="true">
          {Array.from({ length: STORY_STEPS }, (_, i) => (
            <span key={i} className="h-1.5 rounded-full bg-night-line overflow-hidden">
              <span
                className="block h-full rounded-full bg-haem transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ width: i + 1 <= step ? '100%' : '0%' }}
              />
            </span>
          ))}
        </div>
      <div className="mt-4 sm:mt-6">
        <h2 key={step} className="font-display font-semibold text-[26px] sm:text-[32px] leading-[1.12] text-blush step-enter">
          <BloodText>{current.title}</BloodText>
        </h2>
        <div className="mt-3">
          <TypingLine key={`${step}-${thisReady}`} text={statusText} busy={!thisReady} />
        </div>
        {step < STORY_STEPS && !nextReady && thisReady && (
          <p className="mt-1 text-[13px] text-blush-muted">The server is still working on the next part…</p>
        )}

        <div className="mt-4 sm:mt-6 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => onStep(step - 1)} disabled={step === 1} className="btn border-[1.5px] border-night-line text-blush hover:border-blush-muted">
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>
          {step < STORY_STEPS ? (
            <button type="button" onClick={() => onStep(step + 1)} disabled={!nextReady} className="btn btn-primary min-w-[150px]">
              <span>Next</span>
              <ChevronRight className="w-5 h-5" aria-hidden="true" />
            </button>
          ) : (
            <>
              <button type="button" onClick={onShowDetails} className="btn btn-primary">
                <ArrowDown className="w-4 h-4" aria-hidden="true" />
                <span>See how it works underneath</span>
              </button>
              <button type="button" onClick={onRestart} disabled={restarting} className="btn border-[1.5px] border-night-line text-blush hover:border-blush-muted">
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>{restarting ? 'Starting…' : 'Run it again'}</span>
              </button>
            </>
          )}
          {step < STORY_STEPS && (
            <button type="button" onClick={onShowDetails} className="ml-auto text-[14px] text-blush-muted underline underline-offset-4 hover:text-blush">
              Skip to the details
            </button>
          )}
        </div>
      </div>
      <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-blush-muted" aria-hidden="true">
        <li className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#7A4A55]" />Not alerted</li>
        <li className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-plasma" />Alerted</li>
        <li className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-haem" />Confirmed</li>
        <li className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full border-2 border-plasma" />Standby</li>
        <li className="flex items-center gap-1.5"><span className="w-2.5 text-center leading-none text-[#B98A92]">×</span>Said no</li>
      </ul>

      </div>
    </section>
  );
}
