import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Layers,
  Lock,
  Play,
  RotateCcw,
  ShieldCheck,
  SkipForward,
  Unlock,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  DemoAcceptanceRecord,
  DemoAuditEventRecord,
  DemoAuditVerifyResponse,
  DemoNotificationRecord,
  DemoRankedCandidate,
  DemoScenarioRequest,
} from '../services/api';

const GITHUB_REPO_URL = 'https://github.com/saipranav-2805/Rakt-Setu';
const README_URL = 'https://github.com/saipranav-2805/Rakt-Setu/blob/main/README.md';

export interface TourStepMeta {
  step: number;
  title: string;
  subtitle: string;
}

export const DEMO_TOUR_STEPS: TourStepMeta[] = [
  {
    step: 1,
    title: 'A patient needs B+ blood',
    subtitle: 'Emergency request created with automatic ABO/Rh compatibility expansion.',
  },
  {
    step: 2,
    title: 'Matching engine ranks nearby eligible donors',
    subtitle: 'MongoDB $geoNear + 5-factor weighted score prioritizes responsive nearby donors.',
  },
  {
    step: 3,
    title: 'Wave 1 dispatched',
    subtitle: 'Hyperlocal 5 km wave dispatches notifications to top-ranked seeded donors.',
  },
  {
    step: 4,
    title: 'No one accepted, escalating to wave 2',
    subtitle: 'Zero units confirmed in Wave 1 triggers automatic escalation to a 15 km radius.',
  },
  {
    step: 5,
    title: 'Donors accept simultaneously, only 2 units needed',
    subtitle: 'Atomic conditional updates confirm exactly 2 donors and waitlist extras.',
  },
  {
    step: 6,
    title: 'Contact unlocked only after acceptance',
    subtitle: 'DPDP privacy-by-design keeps donor phone masked until confirmed acceptance.',
  },
  {
    step: 7,
    title: 'Audit trail is hash-chained',
    subtitle: 'Every state transition is SHA-256 chained in an isolated demo scope.',
  },
  {
    step: 8,
    title: '50-way concurrency verified & architecture',
    subtitle: 'Explore the concurrency proof, README, and system architecture.',
  },
];

export interface DemoTourOverlayProps {
  scenarioId: string;
  activeStep: number;
  maxUnlockedStep: number;
  skipped: boolean;
  onSelectStep: (step: number) => void;
  onSkip: () => void;
  onResume: () => void;
  onRestart: () => void;
  restarting: boolean;
  request: DemoScenarioRequest | null;
  rankedCandidates: DemoRankedCandidate[];
  notifications: DemoNotificationRecord[];
  acceptances: DemoAcceptanceRecord[];
  auditEvents: DemoAuditEventRecord[];
  auditVerifyResult: DemoAuditVerifyResponse | null;
  verifyingAudit: boolean;
  auditVerifyError: string;
  onVerifyAudit: () => void;
  onOpenArchitecture: () => void;
  contactRevealOverride: 'auto' | 'masked' | 'revealed';
  onChangeContactRevealOverride: (mode: 'auto' | 'masked' | 'revealed') => void;
}

function shortHash(hash?: string): string {
  if (!hash) return '—';
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

export default function DemoTourOverlay({
  scenarioId,
  activeStep,
  maxUnlockedStep,
  skipped,
  onSelectStep,
  onSkip,
  onResume,
  onRestart,
  restarting,
  request,
  rankedCandidates,
  notifications,
  acceptances,
  auditEvents,
  auditVerifyResult,
  verifyingAudit,
  auditVerifyError,
  onVerifyAudit,
  onOpenArchitecture,
  contactRevealOverride,
  onChangeContactRevealOverride,
}: DemoTourOverlayProps) {
  const stepMeta = DEMO_TOUR_STEPS[activeStep - 1] || DEMO_TOUR_STEPS[0];
  const progressPercent = Math.round((activeStep / DEMO_TOUR_STEPS.length) * 100);

  const compatibleGroups =
    request?.compatibleGroups && request.compatibleGroups.length > 0
      ? request.compatibleGroups
      : ['O-', 'O+', 'B-', 'B+'];

  const wave1Notifs = notifications.filter((n) => n.wave === 1);
  const wave2Notifs = notifications.filter((n) => n.wave === 2);
  const acceptedList = acceptances.filter((a) => a.status === 'ACCEPTED');
  const waitlistedList = acceptances.filter((a) => a.status === 'WAITLISTED');
  const topCandidate = rankedCandidates[0];
  const recentAudit = auditEvents.slice(-4).reverse();

  if (skipped) {
    return (
      <div className="bg-slate-900 text-white rounded-2xl p-4 shadow-lg border border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center space-x-2.5 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-400 flex-shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-black">Guided Tour Paused</p>
            <p className="text-[11px] text-slate-300">
              Live data continues updating · Step {activeStep} of {DEMO_TOUR_STEPS.length}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onResume}
            className="inline-flex items-center space-x-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black px-3 py-1.5 rounded-xl text-xs focus-visible:outline-white"
          >
            <Play className="w-3.5 h-3.5 fill-slate-950" aria-hidden="true" />
            <span>Resume Tour</span>
          </button>
          <button
            type="button"
            onClick={onRestart}
            disabled={restarting}
            className="inline-flex items-center space-x-1 bg-white/10 hover:bg-white/20 text-white font-semibold px-3 py-1.5 rounded-xl text-xs border border-white/15 disabled:opacity-50 focus-visible:outline-white"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${restarting ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Restart</span>
          </button>
        </div>
      </div>
    );
  }

  const canGoNext = activeStep < maxUnlockedStep && activeStep < DEMO_TOUR_STEPS.length;
  const waitingForNextServerStep =
    activeStep >= maxUnlockedStep && activeStep < DEMO_TOUR_STEPS.length && request?.state !== 'FULFILLED';

  return (
    <aside
      aria-label="Interactive Guided Demo Tour"
      className="bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden flex flex-col"
    >
      {/* Top Bar */}
      <div className="bg-gradient-to-r from-slate-900 via-blood-950 to-slate-900 text-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center space-x-1.5 bg-amber-400/15 border border-amber-400/30 text-amber-300 px-2.5 py-1 rounded-full text-[11px] font-black uppercase tracking-wider">
            <Zap className="w-3 h-3" aria-hidden="true" />
            <span>Step {activeStep} / {DEMO_TOUR_STEPS.length}</span>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRestart}
              disabled={restarting}
              title="Restart Demo Scenario"
              className="inline-flex items-center space-x-1 bg-white/10 hover:bg-white/20 text-slate-100 hover:text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-white/15 disabled:opacity-50 focus-visible:outline-white"
            >
              <RotateCcw className={`w-3 h-3 ${restarting ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Restart</span>
            </button>
            <button
              type="button"
              onClick={onSkip}
              title="Skip Guided Overlay"
              className="inline-flex items-center space-x-1 bg-white/10 hover:bg-white/20 text-slate-100 hover:text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-white/15 focus-visible:outline-white"
            >
              <SkipForward className="w-3 h-3" aria-hidden="true" />
              <span>Skip</span>
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="w-full bg-white/10 rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-gradient-to-r from-amber-400 to-emerald-400 h-full rounded-full transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="grid grid-cols-8 gap-1">
            {DEMO_TOUR_STEPS.map((s) => {
              const unlocked = s.step <= maxUnlockedStep;
              const current = s.step === activeStep;
              return (
                <button
                  key={s.step}
                  type="button"
                  disabled={!unlocked}
                  aria-current={current ? 'step' : undefined}
                  aria-label={`Step ${s.step}: ${s.title}`}
                  onClick={() => unlocked && onSelectStep(s.step)}
                  title={`Step ${s.step}: ${s.title}`}
                  className={`h-6 rounded-md text-[10px] font-black transition-all focus-visible:outline-white ${
                    current
                      ? 'bg-amber-400 text-slate-950 shadow-sm'
                      : unlocked
                      ? 'bg-white/20 text-white hover:bg-white/30'
                      : 'bg-white/5 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  {s.step}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Step Body */}
      <div className="p-4 sm:p-5 space-y-4 flex-1" aria-live="polite">
        <div>
          <h2 className="text-base font-black text-slate-900 leading-snug">{stepMeta.title}</h2>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">{stepMeta.subtitle}</p>
        </div>

        {/* Step-specific live data card */}
        {activeStep === 1 && (
          <div className="bg-blood-50 border border-blood-200 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700">Patient Blood Group</span>
              <span className="bg-blood-700 text-white font-black px-2 py-0.5 rounded">
                {request?.patient?.bloodGroup || 'B+'} · {request?.unitsNeeded ?? 2} units
              </span>
            </div>
            <p className="text-[11px] text-slate-600">
              Hospital: <strong>{request?.hospital?.name || 'Apollo Hospital, Jubilee Hills'}</strong>
            </p>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Compatible Donor Groups
              </p>
              <div className="flex flex-wrap gap-1.5">
                {compatibleGroups.map((bg) => (
                  <span
                    key={bg}
                    className={`px-2 py-0.5 rounded-md text-xs font-black border ${
                      bg === (request?.patient?.bloodGroup || 'B+')
                        ? 'bg-blood-700 text-white border-blood-700'
                        : 'bg-white text-blood-800 border-blood-200'
                    }`}
                  >
                    {bg}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeStep === 2 && (
          <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-indigo-900">Ranked Seeded Candidates</span>
              <span className="font-black text-indigo-700">
                {rankedCandidates.length} found · {request?.radiusKm || 5} km
              </span>
            </div>
            {topCandidate ? (
              <div className="bg-white rounded-lg p-2.5 border border-indigo-100 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between font-bold text-slate-800">
                  <span>
                    Top: {topCandidate.firstName || topCandidate.donorFirstName || 'Donor'} ({topCandidate.bloodGroup})
                  </span>
                  <span className="text-indigo-700">Score {(topCandidate.score * 100).toFixed(0)}%</span>
                </div>
                <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-600">
                  <span>Proximity (40%): {topCandidate.breakdown?.proximityScore?.toFixed(2)}</span>
                  <span>Response (25%): {topCandidate.breakdown?.responseScore?.toFixed(2)}</span>
                  <span>Exact Match (15%): {topCandidate.breakdown?.exactMatchBonus?.toFixed(2)}</span>
                  <span>Recency (10%): {topCandidate.breakdown?.recencyOfActivity?.toFixed(2)}</span>
                  <span>Fatigue Inv (10%): {topCandidate.breakdown?.fatigueInverse?.toFixed(2)}</span>
                  <span>Distance: {topCandidate.distanceKm?.toFixed(1)} km</span>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-indigo-700">Scoring candidates via $geoNear...</p>
            )}
          </div>
        )}

        {activeStep === 3 && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-blue-900">Wave 1 Radius</span>
              <span className="font-black text-blue-700">5 km hyperlocal</span>
            </div>
            <p className="text-[11px] text-blue-800">
              Dispatched <strong>{wave1Notifs.length || notifications.length}</strong> simulated WhatsApp notifications via{' '}
              <code className="bg-white/70 px-1 rounded">MockProvider</code> (zero real messages sent).
            </p>
          </div>
        )}

        {activeStep === 4 && (
          <div className="bg-purple-50 border border-purple-200 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-purple-900">Escalated to Wave {request?.currentWave || 2}</span>
              <span className="font-black text-purple-700">{request?.radiusKm || 15} km radius</span>
            </div>
            <p className="text-[11px] text-purple-800">
              Wave 1 recorded {wave1Notifs.filter((n) => n.response === 'DECLINED').length} declines and 0 confirmations.
              The wave scheduler automatically expanded the search circle to{' '}
              <strong>{request?.radiusKm || 15} km</strong> and notified{' '}
              <strong>{wave2Notifs.length}</strong> additional Wave 2 donors.
            </p>
          </div>
        )}

        {activeStep === 5 && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-emerald-900">Simultaneous Accept Contention</span>
              <span className="font-black text-emerald-700">
                {request?.unitsConfirmed ?? acceptedList.length} / {request?.unitsNeeded ?? 2} units
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="bg-white rounded-lg p-2 border border-emerald-200">
                <div className="text-lg font-black text-emerald-600">{acceptedList.length}</div>
                <div className="text-[10px] font-bold uppercase text-emerald-800">Accepted</div>
              </div>
              <div className="bg-white rounded-lg p-2 border border-amber-200">
                <div className="text-lg font-black text-amber-600">{waitlistedList.length}</div>
                <div className="text-[10px] font-bold uppercase text-amber-800">Waitlisted</div>
              </div>
            </div>
            <p className="text-[11px] text-emerald-800">
              Over-allocation is impossible: atomic MongoDB <code className="bg-white/80 px-1 rounded">unitsConfirmed &lt; unitsNeeded</code> guard gates every accept.
            </p>
          </div>
        )}

        {activeStep === 6 && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">Contact Reveal Preview</span>
              <div className="inline-flex bg-slate-200 p-0.5 rounded-lg text-[10px] font-bold">
                {(['masked', 'revealed'] as const).map((mode) => {
                  const active =
                    contactRevealOverride === mode ||
                    (contactRevealOverride === 'auto' && mode === 'revealed');
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeContactRevealOverride(mode)}
                      className={`px-2 py-0.5 rounded-md ${
                        active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-700'
                      }`}
                    >
                      {mode === 'masked' ? 'Before Accept' : 'After Accept'}
                    </button>
                  );
                })}
              </div>
            </div>
            {acceptedList.slice(0, 2).map((acc, idx) => {
              const showUnlocked = contactRevealOverride !== 'masked';
              const masked = acc.donorPhoneMasked || acc.phoneMasked || '+91 •••••• 0000';
              const revealed = acc.donorPhoneRevealed || acc.phone || '+910000000000';
              return (
                <div
                  key={acc.id || acc._id || idx}
                  className="bg-white rounded-lg p-2.5 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center space-x-2 min-w-0">
                    {showUnlocked ? (
                      <Unlock className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" aria-hidden="true" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" aria-hidden="true" />
                    )}
                    <span className="font-bold text-slate-800 truncate">
                      {acc.donorFirstName || acc.firstName || 'Donor'}
                    </span>
                  </div>
                  <span
                    className={`font-mono text-[11px] font-bold ${
                      showUnlocked ? 'text-emerald-700' : 'text-slate-600'
                    }`}
                  >
                    {showUnlocked ? revealed : masked}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {activeStep === 7 && (
          <div className="bg-slate-900 text-white rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">
                Scope: <code className="text-amber-300">demo:{scenarioId.slice(0, 10)}…</code>
              </span>
              <button
                type="button"
                onClick={onVerifyAudit}
                disabled={verifyingAudit}
                className="inline-flex items-center space-x-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-3 py-1.5 rounded-lg text-xs disabled:opacity-60 focus-visible:outline-white"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{verifyingAudit ? 'Verifying...' : 'Verify chain'}</span>
              </button>
            </div>

            {auditVerifyResult && (
              <div
                role="status"
                className={`rounded-lg p-2.5 text-xs flex items-center space-x-2 border ${
                  auditVerifyResult.valid
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                    : 'bg-rose-500/15 border-rose-400/40 text-rose-200'
                }`}
              >
                {auditVerifyResult.valid ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" aria-hidden="true" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-400 flex-shrink-0" aria-hidden="true" />
                )}
                <span>
                  {auditVerifyResult.valid
                    ? `Cryptographically valid · ${auditVerifyResult.count} chained events verified`
                    : `Chain mismatch at ${auditVerifyResult.brokenAtId || 'event'}`}
                </span>
              </div>
            )}

            {auditVerifyError && (
              <p role="alert" className="text-[11px] text-rose-300">{auditVerifyError}</p>
            )}

            <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
              {recentAudit.map((evt, idx) => (
                <div
                  key={evt.id || evt._id || idx}
                  className="bg-white/5 border border-white/10 rounded-lg p-2 text-[10px] font-mono space-y-0.5 min-w-0"
                >
                  <div className="flex items-center justify-between text-amber-300 font-bold gap-2">
                    <span className="truncate">{evt.type}</span>
                    <span className="text-slate-300 flex-shrink-0">#{recentAudit.length - idx}</span>
                  </div>
                  <div className="text-slate-300 truncate">prev: {shortHash(evt.prevHash)}</div>
                  <div className="text-emerald-300 truncate">hash: {shortHash(evt.hash)}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeStep === 8 && (
          <div className="space-y-3">
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 space-y-1.5">
              <div className="flex items-center space-x-1.5 text-xs font-black text-emerald-900">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Verified 50-Way Concurrency Test</span>
              </div>
              <p className="text-xs text-emerald-800 font-semibold">
                50 simultaneous accepts → 2 confirmed, 48 waitlisted, 0 over-allocation
              </p>
              <p className="text-[11px] text-emerald-700">
                Proven in <code className="bg-white/80 px-1 rounded">acceptContention.test.ts</code> against MongoDB atomic conditional updates.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={onOpenArchitecture}
                className="w-full flex items-center justify-center space-x-2 bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 px-3 rounded-xl text-xs"
              >
                <Layers className="w-4 h-4 text-amber-300" />
                <span>View System Architecture Card</span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center space-x-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold py-2 px-3 rounded-xl text-xs border border-slate-200"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>GitHub Repo</span>
                </a>
                <a
                  href={README_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center space-x-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold py-2 px-3 rounded-xl text-xs border border-slate-200"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>README.md</span>
                </a>
              </div>
            </div>
          </div>
        )}

        {waitingForNextServerStep && (
          <div className="flex items-center space-x-2 text-[11px] text-slate-600 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200">
            <span className="w-2 h-2 rounded-full bg-emerald-500 live-dot flex-shrink-0" />
            <span>Advancing automatically as live SSE events arrive from the server…</span>
          </div>
        )}
      </div>

      {/* Footer Nav */}
      <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={activeStep <= 1}
          onClick={() => onSelectStep(Math.max(1, activeStep - 1))}
          className="inline-flex items-center space-x-1 px-3 py-2 rounded-xl text-xs font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          <span>Prev</span>
        </button>

        <span className="text-[11px] font-semibold text-slate-600">
          Unlocked {maxUnlockedStep}/{DEMO_TOUR_STEPS.length}
        </span>

        <button
          type="button"
          disabled={!canGoNext}
          onClick={() => onSelectStep(Math.min(DEMO_TOUR_STEPS.length, activeStep + 1))}
          className="inline-flex items-center space-x-1 px-3.5 py-2 rounded-xl text-xs font-black bg-blood-700 hover:bg-blood-800 text-white disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <span>Next</span>
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
