import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Compass, Database, Play } from 'lucide-react';
import {
  ApiError,
  PublicOtpConfig,
  PublicStatsResponse,
  PublicStatsWave,
  SERVER_AWAKE_EVENT,
  demoAPI,
  DEMO_SCENARIO_OPTIONS,
  DemoScenarioKey,
  isServerWaking,
  setDemoSession,
  statsAPI,
  subscribeWakeState
} from '../services/api';
import BloodDrop from '../components/BloodDrop';
import { BloodText, ExactMatchToggle } from '../components/ui';
import { useSiteTour } from '../tour/TourContext';
import {
  ALL_BLOOD_GROUPS,
  getCompatibleBloodGroups
} from '../utils/bloodCompatibility';

const DEFAULT_WAVES: PublicStatsWave[] = [
  { waveNumber: 1, radiusKm: 5, delayMinutes: 0 },
  { waveNumber: 2, radiusKm: 15, delayMinutes: 10 },
  { waveNumber: 3, radiusKm: 30, delayMinutes: 20 },
  { waveNumber: 4, radiusKm: 50, delayMinutes: 35 }
];

export function formatDispatchLatency(ms: number): string {
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
}

const RING_RADII = [62, 122, 182, 242];

// [ring index, angle in degrees, distance from centre, accepts?]
const RADAR_DONORS: Array<[number, number, number, boolean]> = [
  [1, 20, 34, false], [1, 140, 40, false], [1, 250, 28, false],
  [2, 35, 92, true], [2, 110, 100, false], [2, 190, 88, true], [2, 300, 96, false],
  [3, 12, 150, false], [3, 75, 158, false], [3, 150, 146, false], [3, 235, 160, false], [3, 320, 152, false],
  [4, 50, 212, false], [4, 100, 220, false], [4, 170, 206, false], [4, 225, 218, false], [4, 285, 210, false]
];

function WaveRadar() {
  const c = 260;
  return (
    <svg
      viewBox="0 0 520 520"
      role="img"
      aria-label="Rings growing outward from a hospital at 5, 15, 30 and 50 kilometres. Simulated donors turn amber when alerted and red when they accept."
      className="w-full h-auto max-w-[520px] mx-auto"
    >
      {RING_RADII.map((r, i) => (
        <g key={r} className={`radar-ring radar-ring-${i + 1}`}>
          <circle cx={c} cy={c} r={r} fill="rgba(224,36,60,0.05)" stroke="#E0243C" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray={i === 0 ? undefined : '3 6'} />
          <text x={c} y={c - r - 7} textAnchor="middle" fill="#D7B3AC" fontSize="14" fontWeight="600">
            {[5, 15, 30, 50][i]} km
          </text>
        </g>
      ))}
      {RADAR_DONORS.map(([ring, deg, dist, accepts], idx) => {
        const rad = (deg * Math.PI) / 180;
        return (
          <circle
            key={idx}
            cx={c + Math.cos(rad) * dist}
            cy={c + Math.sin(rad) * dist}
            r={6}
            className={`radar-dot ${accepts ? 'radar-dot-yes' : `radar-dot-${ring}`}`}
          />
        );
      })}
      <circle cx={c} cy={c} r={13} fill="#F4F7F9" />
      <path d={`M${c - 6} ${c}h12M${c} ${c - 6}v12`} stroke="#E0243C" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}


interface HomePageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function HomePage({ publicConfig }: HomePageProps) {
  const navigate = useNavigate();
  const { active: tourActive, restart } = useSiteTour();

  const [selectedGroup, setSelectedGroup] = useState<string>('');
  const [exactOnly, setExactOnly] = useState(false);
  const [selectionError, setSelectionError] = useState<boolean>(false);
  const [launchingDemo, setLaunchingDemo] = useState(false);
  const [demoError, setDemoError] = useState('');
  const [demoScenario, setDemoScenario] = useState<DemoScenarioKey>('standard');
  const [stats, setStats] = useState<PublicStatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState(false);
  const [waking, setWaking] = useState<boolean>(() => isServerWaking());

  const pickerRef = useRef<HTMLDivElement | null>(null);
  const firstGroupBtnRef = useRef<HTMLButtonElement | null>(null);

  const showDemoButton = publicConfig?.demoEnabled !== false;

  const fetchStats = useCallback(async () => {
    setStatsLoading(true);
    setStatsError(false);
    try {
      const res = await statsAPI.getPublicStats();
      if (res.data?.success) {
        setStats(res.data);
      } else {
        setStatsError(true);
      }
    } catch {
      setStatsError(true);
    } finally {
      setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStats();
    const unsubWake = subscribeWakeState((isWakingNow) => {
      setWaking(isWakingNow);
    });
    const handleAwake = () => {
      setWaking(false);
      void fetchStats();
    };
    window.addEventListener(SERVER_AWAKE_EVENT, handleAwake);
    return () => {
      unsubWake();
      window.removeEventListener(SERVER_AWAKE_EVENT, handleAwake);
    };
  }, [fetchStats]);

  const compatibleGroups = selectedGroup ? getCompatibleBloodGroups(selectedGroup) : [];

  const handleSelectGroup = (group: string) => {
    const next = selectedGroup === group ? '' : group;
    setSelectedGroup(next);
    if (next) {
      setSelectionError(false);
    }
  };

  const handleStartRequest = () => {
    if (!selectedGroup) {
      setSelectionError(true);
      pickerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (firstGroupBtnRef.current ?? pickerRef.current)?.focus();
      return;
    }
    navigate(`/request/new?bloodGroup=${encodeURIComponent(selectedGroup)}${exactOnly ? '&exact=1' : ''}`);
  };

  const handleTryDemo = async () => {
    setLaunchingDemo(true);
    setDemoError('');
    try {
      const res = await demoAPI.createSession();
      if (res.data?.success && res.data.scenarioId && res.data.accessToken) {
        setDemoSession(res.data.scenarioId, res.data.accessToken);
        navigate(`/demo/${res.data.scenarioId}?scenario=${demoScenario}`);
      }
    } catch (err) {
      const apiErr = err as ApiError;
      setDemoError(apiErr.message || 'Interactive demo is currently unavailable.');
    } finally {
      setLaunchingDemo(false);
    }
  };

  const waves = stats?.waveEngine?.waves?.length ? stats.waveEngine.waves : DEFAULT_WAVES;
  const waveCount = stats?.waveEngine?.waveCount ?? waves.length;
  const firstWaveRadiusKm = waves[0]?.radiusKm ?? 5;
  const maxRadiusKm = stats?.waveEngine?.maxRadiusKm ?? waves[waves.length - 1]?.radiusKm ?? 50;

  const realRuns = stats?.dispatch?.realRuns;
  const demoRuns = stats?.dispatch?.demoRuns;
  const measuredMs =
    realRuns && realRuns.sampleCount > 0 && realRuns.medianDispatchMs !== null
      ? realRuns.medianDispatchMs
      : demoRuns && demoRuns.sampleCount > 0 && demoRuns.medianDispatchMs !== null
      ? demoRuns.medianDispatchMs
      : null;
  const dispatchValue = measuredMs !== null ? formatDispatchLatency(measuredMs) : 'No timed runs yet';
  const dispatchNote =
    realRuns && realRuns.sampleCount > 0 && realRuns.medianDispatchMs !== null
      ? 'Measured in verified requests'
      : 'Measured in demo runs';


  return (
    <div className="relative left-1/2 w-screen -translate-x-1/2 -mt-4 sm:-mt-8 -mb-12 sm:-mb-16 bg-night text-blush">
      <div className="max-w-[1160px] mx-auto px-4 sm:px-6">
      {/* Hero: one full screen. The drop's canvas spans the whole hero behind the text, so
          splashes have room; particles fade out before they reach any text. */}
      <section data-tour="home-hero" className="relative text-blush min-h-[calc(100svh-var(--header-h,73px))] flex items-center">
        <div
          aria-hidden="true"
          className="hidden lg:block absolute inset-y-0 left-[calc((100%-100vw)/2)] right-[calc((100%-100vw)/2)]"
        >
          <BloodDrop className="h-full cursor-crosshair" anchorSelector="[data-drop-anchor]" avoidSelector="[data-drop-avoid]" />
        </div>
        <div className="relative w-full py-8 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-center lg:pointer-events-none">
          <div className="lg:col-span-7 lg:pointer-events-auto">
            <h1 data-drop-avoid className="font-display font-semibold text-[44px] sm:text-[60px] lg:text-[72px] leading-[0.95] tracking-[-0.02em] max-w-[13ch]">
              A bridge of blood, built in minutes
            </h1>
            <p data-drop-avoid className="mt-4 text-[17px] text-blush-muted max-w-[52ch] leading-relaxed">
              Pick the patient&apos;s blood group. Eligible donors within {firstWaveRadiusKm} km of the hospital are alerted first. If
              nobody accepts, the circle grows to {waves[1]?.radiusKm ?? 15}, {waves[2]?.radiusKm ?? 30} and then {maxRadiusKm} km.
            </p>

            <div data-drop-avoid className="mt-6 max-w-[520px]">
              <p id="picker-label" className="text-sm font-semibold text-blush-muted mb-2">
                Patient&apos;s blood group
              </p>
              <div
                ref={pickerRef}
                tabIndex={-1}
                data-tour="blood-group-picker"
                role="group"
                aria-labelledby="picker-label"
                aria-describedby={selectionError ? 'blood-group-error' : 'blood-group-compatibility'}
                className="grid grid-cols-4 gap-2 focus:outline-none"
              >
                {ALL_BLOOD_GROUPS.map((group, idx) => {
                  const isSelected = selectedGroup === group;
                  return (
                    <button
                      key={group}
                      ref={idx === 0 ? firstGroupBtnRef : undefined}
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={`Blood group ${group}`}
                      onClick={() => handleSelectGroup(group)}
                      className={`chip-night h-12 rounded-lg font-bold text-xl border-2 transition-all duration-200 ${
                        isSelected
                          ? 'bg-haem border-haem text-night'
                          : 'bg-night-2 border-night-line text-blush hover:border-blush-muted'
                      }`}
                    >
                      {group}
                    </button>
                  );
                })}
              </div>

              {selectionError && (
                <div
                  id="blood-group-error"
                  role="alert"
                  className="mt-3 flex items-center gap-2 rounded-lg bg-haem/15 border border-haem/60 px-3.5 py-2.5 text-sm font-semibold text-blush"
                >
                  <AlertCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <span>Choose a blood group first</span>
                </div>
              )}

              <p id="blood-group-compatibility" aria-live="polite" className="mt-2.5 text-sm text-blush-muted min-h-[20px]">
                {!selectedGroup
                  ? 'Donors from compatible groups are asked too, unless you turn that off.'
                  : exactOnly
                  ? `Only ${selectedGroup} donors will be asked.`
                  : `Donors with ${compatibleGroups.join(', ')} can give to this patient.`}
              </p>
              <div className="mt-2.5">
                <ExactMatchToggle tone="night" compact group={selectedGroup} checked={exactOnly} onChange={setExactOnly} />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                <button
                  type="button"
                  data-tour="find-blood-cta"
                  onClick={handleStartRequest}
                  className="h-[52px] px-7 rounded-lg bg-haem hover:bg-haem-deep text-night font-bold text-base"
                >
                  Start emergency request
                </button>
                <Link
                  to="/register-donor"
                  className="min-h-[44px] inline-flex items-center text-base font-semibold text-blush underline underline-offset-4 decoration-blush-muted hover:decoration-blush"
                >
                  Register as a donor
                </Link>
              </div>
            </div>
          </div>

          {/* Desktop: the drop is centred in this empty column. */}
          <div data-drop-anchor aria-hidden="true" className="hidden lg:block lg:col-span-5 h-[min(560px,calc(100svh-var(--header-h,73px)-80px))]" />

          {/* Mobile and tablet: the drop sits below the form. */}
          <div className="lg:hidden">
            <BloodDrop className="h-[320px] sm:h-[420px] cursor-crosshair" />
          </div>
        </div>
      </section>

      {/* How it works: one screen. Waves read in order, down the left column then the right. */}
      <section id="how-it-works" className="min-h-[calc(100svh-var(--header-h,73px))] py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center content-center">
        <div className="lg:col-span-7">
          <h2 className="font-display font-semibold text-3xl sm:text-5xl leading-tight tracking-[-0.015em] max-w-[20ch]">
            If nobody answers, the circle widens on a timer
          </h2>
          <div className="mt-10 grid grid-cols-2 gap-x-6">
            {[waves.slice(0, Math.ceil(waves.length / 2)), waves.slice(Math.ceil(waves.length / 2))].map((column, col) => (
              <ol key={col} start={col * Math.ceil(waves.length / 2) + 1} className="relative space-y-8">
                <span aria-hidden="true" className="absolute left-[5px] top-4 bottom-12 w-[2px] rounded-full bg-night-line" />
                {column.map(({ waveNumber, radiusKm, delayMinutes }) => (
                  <li key={waveNumber} className="relative pl-7">
                    <span aria-hidden="true" className="absolute left-0 top-3.5 w-3 h-3 rounded-full bg-haem ring-4 ring-night" />
                    <p className="font-display font-semibold text-4xl sm:text-5xl text-blush tabular-nums">{radiusKm} km</p>
                    <p className="mt-1 text-base text-blush-muted">
                      {delayMinutes === 0 ? 'Alerted immediately' : `Alerted after ${delayMinutes} minutes`}
                    </p>
                  </li>
                ))}
              </ol>
            ))}
          </div>
          <p className="mt-8 text-base text-blush-muted max-w-[60ch] leading-relaxed">
            These timings are for critical requests. Urgent requests wait longer between waves: 0, 20, 40 and 70 minutes.
            Each wave alerts only donors who are eligible and haven’t been alerted for this request already.
          </p>
        </div>
        <div className="lg:col-span-5">
          <WaveRadar />
          <p className="mt-3 text-center text-sm text-blush-muted">Simulated donors. Ring sizes are not drawn to scale.</p>
          <ul className="mt-2 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm text-blush-muted">
            <li className="flex items-center gap-2"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-[#6A3040]" />Not alerted yet</li>
            <li className="flex items-center gap-2"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-plasma" />Alerted</li>
            <li className="flex items-center gap-2"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-haem" />Accepted</li>
          </ul>
        </div>
      </section>

      {/* Demo */}
      {showDemoButton && (
        <section className="min-h-[calc(100svh-var(--header-h,73px))] py-16 flex items-center">
          <div className="w-full max-w-[760px] mx-auto rounded-[26px] bg-night-2 border border-night-line shadow-[0_40px_80px_-40px_rgba(0,0,0,0.9)] text-blush px-6 py-10 sm:px-12 sm:py-14 text-center">
            <span className="inline-block rounded bg-plasma px-1.5 py-0.5 text-[11px] font-bold tracking-wide text-night">IT IS SIMULATED</span>
            <h2 className="mt-4 font-display font-semibold text-3xl sm:text-[44px] leading-tight tracking-[-0.015em]">Run a request without an account</h2>
            <p className="mt-4 text-[17px] text-blush-muted leading-relaxed max-w-[48ch] mx-auto">
              Watch a request for 2 units of B+ go through the real server, one step at a time: matching, waves, donors
              replying at the same moment, and the audit log. The donors are generated and nobody is contacted.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={handleTryDemo}
                disabled={launchingDemo}
                className="h-[52px] px-6 rounded-lg bg-plasma hover:brightness-95 disabled:opacity-60 text-night font-bold text-base inline-flex items-center gap-2"
              >
                {launchingDemo ? (
                  <span aria-hidden="true" className="w-4 h-4 border-2 border-night border-t-transparent rounded-full animate-spin" />
                ) : (
                  <Play className="w-4 h-4 fill-night" aria-hidden="true" />
                )}
                <span>{launchingDemo ? 'Starting demo…' : 'Run the demo'}</span>
              </button>
              <button
                type="button"
                onClick={(e) => restart(e.currentTarget)}
                className="h-[52px] px-5 rounded-lg border-2 border-night-line hover:border-blush-muted text-blush font-semibold text-base inline-flex items-center gap-2"
              >
                <Compass className="w-4 h-4" aria-hidden="true" />
                <span>Take the site tour</span>
              </button>
            </div>
            {demoError && (
              <div role="alert" className="mt-4 rounded-lg bg-haem/15 border border-haem/60 px-4 py-3 text-sm text-blush flex flex-wrap items-center justify-between gap-2">
                <span>{demoError}</span>
                <button type="button" onClick={handleTryDemo} disabled={launchingDemo} className="min-h-[40px] px-3 rounded-md bg-haem text-night text-sm font-bold">
                  Try again
                </button>
              </div>
            )}
          </div>

        </section>
      )}

      {/* Numbers */}
      <div className="min-h-[calc(100svh-var(--header-h,73px))] py-16 flex flex-col justify-center gap-20">
      <section data-tour="home-stats">
        <h2 className="font-display font-semibold text-3xl sm:text-4xl">Where the system stands</h2>
        {statsLoading ? (
          <p role="status" className="mt-6 text-blush-muted">Loading numbers…</p>
        ) : statsError || !stats ? (
          <p role="status" className="mt-6 text-blush-muted">Numbers are unavailable right now. Try again in a moment.</p>
        ) : (
          <dl className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-8 border-t-2 border-night-line pt-6">
            <div>
              <dt className="text-sm text-blush-muted">Simulated donors</dt>
              <dd className="mt-1 font-display font-semibold text-4xl">{stats.donors.seeded.toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-sm text-blush-muted">Registered real donors</dt>
              <dd className="mt-1 font-display font-semibold text-4xl">{stats.donors.real.toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-sm text-blush-muted">Waves, {firstWaveRadiusKm} km out to {maxRadiusKm} km</dt>
              <dd className="mt-1 font-display font-semibold text-4xl">{waveCount}</dd>
            </div>
            <div>
              <dt className="text-sm text-blush-muted">First wave dispatched ({dispatchNote.toLowerCase()})</dt>
              <dd className="mt-1 font-display font-semibold text-4xl">{dispatchValue}</dd>
            </div>
          </dl>
        )}
        <p className="mt-6 text-base text-blush-muted">
          Want proof the numbers are real?
        </p>
        <Link
          to="/live-data"
          className="mt-3 inline-flex items-center gap-2 rounded-lg border-[1.5px] border-night-line px-4 min-h-[48px] font-semibold text-blush hover:border-plasma hover:text-plasma transition-colors"
        >
          <Database className="w-4 h-4" aria-hidden="true" />
          <span>Live data: watch the database update</span>
        </Link>
      </section>

      {/* Guarantees */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-0 md:divide-x divide-night-line">
        {[
          ['Contact details stay hidden', 'A donor’s phone number is masked until they accept. Nobody gets a broadcast message.'],
          ['One slot, one donor', 'When fifty donors reply at once for two units, exactly two are confirmed and the rest wait in order.'],
          ['History can’t be quietly edited', 'Every state change is hash-chained to the one before it, so a changed record breaks the chain.']
        ].map(([title, text]) => (
          <div key={title} className="md:px-8 first:md:pl-0 last:md:pr-0">
            <h3 className="text-[19px] font-semibold text-blush leading-snug">{title}</h3>
            <p className="mt-2 text-base text-blush-muted leading-relaxed max-w-[40ch]">{text}</p>
          </div>
        ))}
      </section>
      </div>

      </div>
      {!tourActive && !waking && (
        <div className="md:hidden fixed bottom-0 inset-x-0 z-[60] bg-night border-t border-night-line px-4 pt-3 pb-[calc(10px+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={handleStartRequest}
            className="w-full h-[52px] rounded-lg bg-haem text-night font-bold text-base"
          >
            Start emergency request
          </button>
        </div>
      )}
    </div>
  );
}
