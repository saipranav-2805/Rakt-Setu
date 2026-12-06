import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Compass,
  Droplets,
  Play,
  ShieldCheck,
  Waves,
  Zap
} from 'lucide-react';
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

const WAVE_META: Record<number, { label: string; color: string }> = {
  1: { label: 'Hyperlocal', color: 'bg-blue-50 border-blue-200 text-blue-950' },
  2: { label: 'District', color: 'bg-indigo-50 border-indigo-200 text-indigo-950' },
  3: { label: 'City-wide', color: 'bg-purple-50 border-purple-200 text-purple-950' },
  4: { label: 'Regional', color: 'bg-rose-50 border-[#E5DEDC] text-[#5E1230]' }
};

const FEATURES = [
  {
    icon: ShieldCheck,
    title: 'Privacy by Design',
    desc: 'DPDP Act 2023 compliant. Donor phone numbers remain masked until acceptance. No spam broadcasts.',
    color: 'bg-white border-[#E5DEDC]',
    iconBg: 'bg-emerald-100 text-emerald-800'
  },
  {
    icon: Zap,
    title: 'Escalating Wave Scheduler',
    desc: 'Automated wave scheduler expands search radius: 5 km → 15 km → 30 km → 50 km if unanswered.',
    color: 'bg-white border-[#E5DEDC]',
    iconBg: 'bg-blue-100 text-blue-800'
  },
  {
    icon: Droplets,
    title: 'Atomic Concurrency Control',
    desc: 'Atomic conditional updates prevent over-allocation. Excess donors are placed on ordered standby.',
    color: 'bg-white border-[#E5DEDC]',
    iconBg: 'bg-rose-100 text-[#8A1F3D]'
  }
];

export function formatDispatchLatency(ms: number): string {
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
}

interface HomePageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function HomePage({ publicConfig }: HomePageProps) {
  const navigate = useNavigate();
  const { active: tourActive, restart } = useSiteTour();

  const [selectedGroup, setSelectedGroup] = useState<string>('');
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
    navigate(`/request/new?bloodGroup=${encodeURIComponent(selectedGroup)}`);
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
    <div className="space-y-6 sm:space-y-8">
      {/* ── Hero (Emergency-First Two-Column Desktop, Picker Visible Above Fold on 360x640) ── */}
      <section
        data-tour="home-hero"
        className="bg-gradient-to-br from-[#8A1F3D] to-[#5E1230] rounded-2xl sm:rounded-[28px] p-4 sm:p-8 lg:p-10 text-white shadow-xl"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-10 items-center">
          {/* Left Copy */}
          <div className="lg:col-span-6 space-y-3 sm:space-y-5">
            <p className="text-[12px] sm:text-[14px] font-bold uppercase tracking-[0.14em] text-white/90">
              Emergency Blood Donor Matching
            </p>
            <h1 className="text-[28px] sm:text-[40px] lg:text-[56px] font-extrabold leading-[1.08] tracking-tight text-white">
              Find nearby blood donors, fast.
            </h1>
            <p className="hidden sm:block text-base lg:text-[20px] leading-relaxed text-white/95 max-w-xl">
              Pick the patient&apos;s blood group. We alert eligible, verified donors, starting close to the hospital and widening until the request is filled.
            </p>

            {/* 3-step numbered list: compact single line on very small phones, 3 rows on sm+ */}
            <p className="sm:hidden text-sm text-white/90 leading-snug">
              1. Pick group · 2. Add hospital &amp; units · 3. Donors alerted in waves
            </p>
            <ol className="hidden sm:block space-y-3 pt-1">
              {[
                'Choose the blood group',
                'Add hospital and units needed',
                'Donors are alerted in waves'
              ].map((stepLabel, idx) => (
                <li key={stepLabel} className="flex items-center gap-3 text-base font-medium text-white">
                  <span
                    aria-hidden="true"
                    className="w-7 h-7 rounded-full bg-white text-[#8A1F3D] font-extrabold text-sm flex items-center justify-center flex-shrink-0"
                  >
                    {idx + 1}
                  </span>
                  <span>{stepLabel}</span>
                </li>
              ))}
            </ol>
          </div>

          {/* Right White Action Card */}
          <div className="lg:col-span-6">
            <div className="bg-white text-[#1B1F2A] rounded-2xl sm:rounded-[24px] p-4 sm:p-8 shadow-2xl border border-[#E5DEDC]">
              <h2 className="text-xl sm:text-2xl font-extrabold text-[#1B1F2A] leading-tight">
                Who needs blood?
              </h2>
              <p className="text-sm sm:text-base text-[#4B5563] mt-1 mb-4">
                Choose the patient&apos;s blood group
              </p>

              {/* 4x2 Blood Group Grid */}
              <div
                ref={pickerRef}
                tabIndex={-1}
                data-tour="blood-group-picker"
                role="group"
                aria-label="Choose the patient's blood group"
                aria-describedby={selectionError ? 'blood-group-error' : 'blood-group-compatibility'}
                className="grid grid-cols-4 gap-2 sm:gap-2.5 focus:outline-none"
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
                      className={`h-14 sm:h-16 rounded-xl font-bold text-lg sm:text-[22px] border-2 flex items-center justify-center transition-colors ${
                        isSelected
                          ? 'bg-[#8A1F3D] text-white border-[#8A1F3D] shadow-md'
                          : 'bg-white text-[#1B1F2A] border-[#CFC4C1] hover:border-[#8A1F3D] hover:bg-[#F8F5F4]'
                      }`}
                    >
                      {group}
                    </button>
                  );
                })}
              </div>

              {/* Inline empty-selection alert */}
              {selectionError && (
                <div
                  id="blood-group-error"
                  role="alert"
                  className="mt-3 flex items-center gap-2 rounded-xl bg-rose-50 border border-[#A32640]/40 px-3.5 py-2.5 text-sm font-semibold text-[#8A1F3D]"
                >
                  <AlertCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <span>Choose a blood group first</span>
                </div>
              )}

              {/* Live Compatibility Line */}
              <p
                id="blood-group-compatibility"
                aria-live="polite"
                className="mt-3.5 text-sm sm:text-[15px] text-[#4B5563] leading-relaxed"
              >
                {selectedGroup ? (
                  <>
                    We will also search compatible donor groups:{' '}
                    <strong className="text-[#1B1F2A]">{compatibleGroups.join(', ')}</strong>
                  </>
                ) : (
                  'We will also search compatible donor groups once you choose a group.'
                )}
              </p>

              {/* Primary CTA (never disabled) */}
              <button
                type="button"
                data-tour="find-blood-cta"
                onClick={handleStartRequest}
                className="mt-4 w-full h-[56px] sm:h-[60px] rounded-xl bg-[#A32640] hover:bg-[#8A1F3D] text-white font-bold text-base sm:text-lg flex items-center justify-center gap-2 shadow-md transition-colors"
              >
                <span>Start emergency request</span>
                <ArrowRight className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
              </button>

              <div className="mt-2.5 text-center">
                <Link
                  to="/register-donor"
                  className="inline-flex items-center justify-center min-h-[44px] px-2 text-sm sm:text-base font-semibold text-[#8A1F3D] hover:text-[#5E1230] underline underline-offset-2"
                >
                  Want to help instead? Register as a donor
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── "New here?" Strip ── */}
      <section
        aria-label="New visitor walkthrough and demo options"
        className="bg-white rounded-[20px] border border-[#E5DEDC] p-5 sm:p-7 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4"
      >
        <div className="space-y-1">
          <h2 className="text-xl font-extrabold text-[#1B1F2A]">New here?</h2>
          <p className="text-base text-[#4B5563]">
            See how it works in about a minute. The donors are simulated; nothing is sent to real people.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto flex-shrink-0">
          <button
            type="button"
            onClick={(e) => restart(e.currentTarget)}
            className="w-full sm:w-auto h-[52px] px-5 rounded-xl border-2 border-[#8A1F3D] bg-white hover:bg-[#F8F5F4] text-[#8A1F3D] font-bold text-base inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Compass className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
            <span>Take the guided tour</span>
          </button>

          {showDemoButton && (
            <button
              type="button"
              onClick={handleTryDemo}
              disabled={launchingDemo}
              className="w-full sm:w-auto h-[52px] px-5 rounded-xl bg-[#F2B53C] hover:bg-[#e5a82e] disabled:bg-[#E5DEDC] disabled:text-[#4B5563] text-[#2B1A00] font-bold text-base inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              {launchingDemo ? (
                <span
                  aria-hidden="true"
                  className="w-4 h-4 border-2 border-[#2B1A00] border-t-transparent rounded-full animate-spin"
                />
              ) : (
                <Play className="w-4 h-4 fill-[#2B1A00] flex-shrink-0" aria-hidden="true" />
              )}
              <span>{launchingDemo ? 'Starting demo…' : 'Try the live demo, no login'}</span>
            </button>
          )}
        </div>
      </section>

      {showDemoButton && (
        <fieldset className="bg-white rounded-[20px] border border-[#E5DEDC] p-5 sm:p-6 shadow-sm">
          <legend className="px-2 text-sm font-bold text-[#1B1F2A]">Pick a scenario for the live demo</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {DEMO_SCENARIO_OPTIONS.map((option) => (
              <label
                key={option.key}
                className={`cursor-pointer rounded-xl border-2 p-4 text-left transition-colors ${
                  demoScenario === option.key
                    ? 'border-[#8A1F3D] bg-rose-50'
                    : 'border-[#E5DEDC] hover:border-[#8A1F3D]/50'
                }`}
              >
                <input
                  type="radio"
                  name="demo-scenario"
                  value={option.key}
                  checked={demoScenario === option.key}
                  onChange={() => setDemoScenario(option.key)}
                  className="sr-only"
                />
                <span className="block text-base font-extrabold text-[#1B1F2A]">{option.title}</span>
                <span className="block mt-1 text-sm text-[#4B5563]">{option.summary}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {demoError && (
        <div
          role="alert"
          className="rounded-xl bg-rose-50 border border-[#A32640]/40 px-4 py-3 text-sm font-semibold text-[#8A1F3D] flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
            {demoError}
          </span>
          <button
            type="button"
            onClick={handleTryDemo}
            disabled={launchingDemo}
            className="min-h-[44px] px-3 rounded-lg bg-[#A32640] text-white text-sm font-bold"
          >
            Retry
          </button>
        </div>
      )}

      {/* ── "What the platform does today" Section ── */}
      <section id="how-it-works" data-tour="home-stats" className="space-y-4">
        <h2 className="text-2xl sm:text-3xl font-extrabold text-[#1B1F2A]">
          What the platform does today
        </h2>

        {statsLoading ? (
          <div
            role="status"
            aria-label="Loading platform statistics"
            className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
          >
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="bg-white rounded-2xl border border-[#E5DEDC] p-4 sm:p-6 space-y-2.5 animate-pulse min-h-[144px]"
              >
                <div className="h-9 w-24 rounded-lg bg-[#E5DEDC]" />
                <div className="h-5 w-32 rounded bg-[#F8F5F4]" />
                <div className="h-4 w-40 max-w-full rounded bg-[#F8F5F4]" />
              </div>
            ))}
          </div>
        ) : statsError || !stats ? (
          <div
            role="status"
            className="bg-white rounded-2xl border border-[#E5DEDC] p-6 text-center text-base font-semibold text-[#4B5563]"
          >
            Stats unavailable right now
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {/* 1: Seeded donors */}
            <div className="bg-white rounded-2xl border border-[#E5DEDC] p-4 sm:p-6 shadow-sm flex flex-col justify-between">
              <div className="text-[28px] sm:text-[38px] font-extrabold text-[#8A1F3D] leading-none">
                {stats.donors.seeded.toLocaleString()}
              </div>
              <div className="mt-3 space-y-1">
                <div className="text-base sm:text-[17px] font-bold text-[#1B1F2A]">
                  Demo donors
                </div>
                <p className="text-sm sm:text-[15px] text-[#4B5563] leading-snug">
                  Synthetic data for demonstration
                </p>
              </div>
            </div>

            {/* 2: Registered real donors */}
            <div className="bg-white rounded-2xl border border-[#E5DEDC] p-4 sm:p-6 shadow-sm flex flex-col justify-between">
              <div className="text-[28px] sm:text-[38px] font-extrabold text-[#8A1F3D] leading-none">
                {stats.donors.real.toLocaleString()}
              </div>
              <div className="mt-3 space-y-1">
                <div className="text-base sm:text-[17px] font-bold text-[#1B1F2A]">
                  Registered real donors
                </div>
                <p className="text-sm sm:text-[15px] text-[#4B5563] leading-snug">
                  Verified with a one-time code
                </p>
              </div>
            </div>

            {/* 3: Waves */}
            <div className="bg-white rounded-2xl border border-[#E5DEDC] p-4 sm:p-6 shadow-sm flex flex-col justify-between">
              <div className="text-[28px] sm:text-[38px] font-extrabold text-[#8A1F3D] leading-none">
                {waveCount} waves
              </div>
              <div className="mt-3 space-y-1">
                <div className="text-base sm:text-[17px] font-bold text-[#1B1F2A]">
                  {firstWaveRadiusKm} km growing to {maxRadiusKm} km
                </div>
                <p className="text-sm sm:text-[15px] text-[#4B5563] leading-snug">
                  Widens automatically if nobody accepts
                </p>
              </div>
            </div>

            {/* 4: Dispatch timing */}
            <div className="bg-white rounded-2xl border border-[#E5DEDC] p-4 sm:p-6 shadow-sm flex flex-col justify-between">
              <div
                className={`${
                  measuredMs !== null ? 'text-[28px] sm:text-[38px]' : 'text-xl sm:text-2xl'
                } font-extrabold text-[#8A1F3D] leading-tight`}
              >
                {dispatchValue}
              </div>
              <div className="mt-3 space-y-1">
                <div className="text-base sm:text-[17px] font-bold text-[#1B1F2A]">
                  First wave dispatched
                </div>
                <p className="text-sm sm:text-[15px] text-[#4B5563] leading-snug">
                  {dispatchNote}
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ── How the 4-Wave Escalation Works ── */}
      <section className="bg-white rounded-2xl shadow-sm border border-[#E5DEDC] p-5 sm:p-8">
        <h2 className="text-xl font-extrabold text-[#1B1F2A] mb-5 flex items-center gap-2">
          <Waves className="w-5 h-5 text-[#8A1F3D]" aria-hidden="true" />
          <span>How the {waveCount}-Wave Escalation Works</span>
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          {waves.map(({ waveNumber, radiusKm, delayMinutes }) => {
            const meta = WAVE_META[waveNumber] ?? {
              label: `Wave ${waveNumber}`,
              color: 'bg-slate-50 border-[#E5DEDC] text-[#1B1F2A]'
            };
            const delayLabel = delayMinutes === 0 ? '0 min (Critical)' : `+${delayMinutes} min (Critical)`;
            return (
              <div key={waveNumber} className={`rounded-xl border p-4 text-center ${meta.color}`}>
                <div className="text-2xl font-extrabold mb-1">W{waveNumber}</div>
                <div className="text-base font-bold">{radiusKm} km</div>
                <div className="text-xs font-bold uppercase tracking-wider mt-1">{meta.label}</div>
                <div className="text-xs font-medium mt-0.5">{delayLabel}</div>
              </div>
            );
          })}
        </div>
        <p className="text-sm sm:text-[15px] text-[#4B5563] mt-4 text-center leading-relaxed">
          If unfulfilled after Wave 1, the wave scheduler automatically expands up to {maxRadiusKm} km across {waveCount} waves
          (0 → +10 → +20 → +35 min for critical requests; 0 → +20 → +40 → +70 min for urgent requests).
        </p>
      </section>

      {/* ── Feature Cards ── */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {FEATURES.map(({ icon: Icon, title, desc, color, iconBg }) => (
          <div key={title} className={`p-6 rounded-2xl border shadow-sm card-lift ${color}`}>
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-4 ${iconBg}`}>
              <Icon className="w-5 h-5" aria-hidden="true" />
            </div>
            <h3 className="font-bold text-[#1B1F2A] text-base mb-2">{title}</h3>
            <p className="text-[15px] text-[#4B5563] leading-relaxed">{desc}</p>
          </div>
        ))}
      </section>

      {/* ── Mobile Sticky Bottom Action Bar (<768px, hidden during tour/wake overlay) ── */}
      {!tourActive && !waking && (
        <div className="md:hidden fixed bottom-0 inset-x-0 z-[60] bg-white/95 backdrop-blur border-t border-[#E5DEDC] px-4 pt-3 pb-[calc(10px+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(27,31,42,0.08)]">
          <button
            type="button"
            onClick={handleStartRequest}
            className="w-full h-[56px] rounded-xl bg-[#A32640] hover:bg-[#8A1F3D] text-white font-bold text-base flex items-center justify-center gap-2 shadow-md transition-colors"
          >
            <span>Start emergency request</span>
            <ArrowRight className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
          </button>
          <div className="mt-1 text-center">
            <Link
              to="/register-donor"
              className="inline-flex items-center justify-center min-h-[44px] px-2 text-sm font-semibold text-[#8A1F3D] underline underline-offset-2"
            >
              Want to help? Register as a donor
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
