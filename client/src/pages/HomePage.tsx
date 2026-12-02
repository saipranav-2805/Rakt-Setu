import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight, Heart, Users, ShieldCheck, Zap, Droplets,
  MapPin, Clock, Waves, ChevronRight, Ambulance, Play, AlertCircle
} from 'lucide-react';
import {
  ApiError,
  PublicOtpConfig,
  PublicStatsResponse,
  PublicStatsWave,
  SERVER_AWAKE_EVENT,
  demoAPI,
  isServerWaking,
  setDemoSession,
  statsAPI
} from '../services/api';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;

const BLOOD_COLORS: Record<string, string> = {
  'A+': 'from-rose-500 to-blood-700',
  'A-': 'from-rose-600 to-blood-800',
  'B+': 'from-orange-500 to-rose-600',
  'B-': 'from-orange-600 to-rose-700',
  'AB+': 'from-purple-500 to-blood-700',
  'AB-': 'from-purple-600 to-blood-800',
  'O+': 'from-blood-500 to-blood-800',
  'O-': 'from-blood-600 to-blood-950',
};

const DEFAULT_WAVES: PublicStatsWave[] = [
  { waveNumber: 1, radiusKm: 5, delayMinutes: 0 },
  { waveNumber: 2, radiusKm: 15, delayMinutes: 10 },
  { waveNumber: 3, radiusKm: 30, delayMinutes: 20 },
  { waveNumber: 4, radiusKm: 50, delayMinutes: 35 },
];

const WAVE_META: Record<number, { label: string; color: string }> = {
  1: { label: 'Hyperlocal', color: 'bg-blue-50 border-blue-200 text-blue-900' },
  2: { label: 'District', color: 'bg-indigo-50 border-indigo-200 text-indigo-900' },
  3: { label: 'City-wide', color: 'bg-purple-50 border-purple-200 text-purple-900' },
  4: { label: 'Regional', color: 'bg-blood-50 border-blood-200 text-blood-900' },
};

const FEATURES = [
  {
    icon: ShieldCheck,
    title: 'Privacy by Design',
    desc: 'DPDP Act 2023 compliant. Donor phone numbers are masked until acceptance. No spam broadcasts.',
    color: 'bg-emerald-50 border-emerald-200',
    iconBg: 'bg-emerald-100 text-emerald-700',
  },
  {
    icon: Zap,
    title: 'Escalating Wave Scheduler',
    desc: 'Automated wave scheduler expands search radius: 5 km → 15 km → 30 km → 50 km if unanswered.',
    color: 'bg-blue-50 border-blue-200',
    iconBg: 'bg-blue-100 text-blue-700',
  },
  {
    icon: Droplets,
    title: 'Atomic Concurrency Control',
    desc: 'Atomic conditional updates prevent over-allocation. Excess donors placed on ordered standby.',
    color: 'bg-blood-50 border-blood-200',
    iconBg: 'bg-blood-100 text-blood-700',
  },
];

function formatDispatchLatency(ms: number): string {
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
  const [selectedGroup, setSelectedGroup] = useState<string>('');
  const [launchingDemo, setLaunchingDemo] = useState(false);
  const [demoError, setDemoError] = useState('');
  const [stats, setStats] = useState<PublicStatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState(false);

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
    const handleAwake = () => {
      void fetchStats();
    };
    window.addEventListener(SERVER_AWAKE_EVENT, handleAwake);
    return () => {
      window.removeEventListener(SERVER_AWAKE_EVENT, handleAwake);
    };
  }, [fetchStats]);

  const handleStartRequest = () => {
    navigate(selectedGroup ? `/request/new?bloodGroup=${encodeURIComponent(selectedGroup)}` : '/request/new');
  };

  const handleTryDemo = async () => {
    setLaunchingDemo(true);
    setDemoError('');
    try {
      const res = await demoAPI.createSession();
      if (res.data?.success && res.data.scenarioId && res.data.accessToken) {
        setDemoSession(res.data.scenarioId, res.data.accessToken);
        navigate(`/demo/${res.data.scenarioId}`);
      }
    } catch (err) {
      const apiErr = err as ApiError;
      setDemoError(apiErr.message || 'Interactive demo is currently unavailable.');
    } finally {
      setLaunchingDemo(false);
    }
  };

  const waveCount = stats?.waveEngine?.waveCount ?? DEFAULT_WAVES.length;
  const maxRadiusKm = stats?.waveEngine?.maxRadiusKm ?? 50;
  const waves = stats?.waveEngine?.waves?.length ? stats.waveEngine.waves : DEFAULT_WAVES;

  const realRuns = stats?.dispatch?.realRuns;
  const demoRuns = stats?.dispatch?.demoRuns;
  const hasRealLatency = Boolean(
    realRuns && realRuns.sampleCount > 0 && realRuns.medianDispatchMs !== null
  );
  const hasDemoLatency = Boolean(
    demoRuns && demoRuns.sampleCount > 0 && demoRuns.medianDispatchMs !== null
  );

  let dispatchValue = 'No timed runs yet';
  let dispatchLabel = 'Try Demo to measure';
  if (hasRealLatency && realRuns?.medianDispatchMs !== null && realRuns?.medianDispatchMs !== undefined) {
    dispatchValue = formatDispatchLatency(realRuns.medianDispatchMs);
    dispatchLabel = 'Avg wave-1 dispatch';
  } else if (hasDemoLatency && demoRuns?.medianDispatchMs !== null && demoRuns?.medianDispatchMs !== undefined) {
    dispatchValue = formatDispatchLatency(demoRuns.medianDispatchMs);
    dispatchLabel = 'Median wave-1 dispatch (in demo runs)';
  }

  const serverSleeping = statsError && isServerWaking();

  return (
    <div className="space-y-8">

      {/* ── Hero ── */}
      <div
        data-tour="home-hero"
        className="relative overflow-hidden bg-gradient-to-br from-blood-800 via-blood-900 to-slate-900 rounded-3xl shadow-2xl"
      >
        {/* Decorative circles */}
        <div className="absolute top-0 right-0 w-72 h-72 bg-blood-700/20 rounded-full -translate-y-1/3 translate-x-1/3 blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-56 h-56 bg-blood-500/10 rounded-full translate-y-1/2 -translate-x-1/4 blur-2xl pointer-events-none" />

        <div className="relative px-5 py-9 sm:px-10 sm:py-12 lg:px-12 lg:py-14 text-center sm:text-left flex flex-col lg:flex-row items-center gap-8">
          <div className="flex-1 min-w-0 space-y-5">
            {/* Badge */}
            <div className="inline-flex items-center space-x-2 bg-blood-700/40 backdrop-blur border border-blood-500/30 px-3 py-1.5 rounded-full text-xs font-bold text-blood-100 uppercase tracking-wider">
              <span className="w-2 h-2 rounded-full bg-emerald-400 live-dot" aria-hidden="true" />
              <span>Geo-Targeted Multi-Wave Dispatch</span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-black text-white leading-tight tracking-tight">
              Emergency Blood<br />
              <span className="text-blood-200">Donor Matching</span>
            </h1>
            <p className="text-blood-100 text-sm sm:text-base leading-relaxed max-w-lg mx-auto sm:mx-0">
              Find eligible, verified voluntary donors nearby via automated WhatsApp wave dispatch.
              Never wait on chaotic social media groups again.
            </p>

            <div className="flex flex-col sm:flex-row flex-wrap gap-3 pt-2">
              <button
                type="button"
                onClick={handleStartRequest}
                className="flex items-center justify-center space-x-2 bg-white text-blood-800 font-black px-6 py-3.5 rounded-xl shadow-lg hover:bg-blood-50 text-sm focus-visible:outline-white"
              >
                <Ambulance className="w-5 h-5" aria-hidden="true" />
                <span>Request Blood Now</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => navigate('/register-donor')}
                className="flex items-center justify-center space-x-2 bg-white/10 hover:bg-white/20 border border-white/20 text-white font-semibold px-6 py-3.5 rounded-xl text-sm focus-visible:outline-white"
              >
                <Heart className="w-4 h-4 text-blood-200" aria-hidden="true" />
                <span>Become a Donor</span>
              </button>
              {showDemoButton && (
                <button
                  type="button"
                  onClick={handleTryDemo}
                  disabled={launchingDemo}
                  className="flex items-center justify-center space-x-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black px-5 py-3.5 rounded-xl shadow-lg text-sm disabled:opacity-60 focus-visible:outline-white"
                >
                  {launchingDemo ? (
                    <span className="w-4 h-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-slate-950" aria-hidden="true" />
                  )}
                  <span>{launchingDemo ? 'Starting Demo...' : 'Try Demo (no login)'}</span>
                </button>
              )}
            </div>
            {demoError && (
              <div
                role="alert"
                className="inline-flex flex-wrap items-center gap-2 bg-rose-950/85 border border-rose-400/50 text-rose-100 text-xs px-3.5 py-2.5 rounded-xl"
              >
                <AlertCircle className="w-4 h-4 text-rose-300 flex-shrink-0" aria-hidden="true" />
                <span>{demoError}</span>
                <button
                  type="button"
                  onClick={handleTryDemo}
                  disabled={launchingDemo}
                  className="font-bold underline underline-offset-2 text-amber-300 hover:text-amber-200 ml-1 focus-visible:outline-white"
                >
                  Retry
                </button>
              </div>
            )}
          </div>

          {/* Live Honest Stats Grid */}
          <div
            data-tour="home-stats"
            aria-label="Live platform statistics"
            className="w-full lg:w-[340px] flex-shrink-0 grid grid-cols-2 gap-2.5 sm:gap-3"
          >
            {/* Card 1: Donors Breakdown */}
            <div className="bg-white/10 backdrop-blur border border-white/15 rounded-2xl p-3 sm:p-4 text-center min-w-0 flex flex-col justify-center">
              <Users className="w-5 h-5 mx-auto mb-1 text-emerald-400" aria-hidden="true" />
              {statsLoading ? (
                <div className="space-y-1.5" aria-live="polite">
                  <div className="h-6 w-14 mx-auto rounded bg-white/20 animate-pulse" />
                  <div className="text-[11px] text-blood-100 font-semibold">Live count loading</div>
                </div>
              ) : statsError || !stats ? (
                <div>
                  <div className="text-xl font-black text-white">—</div>
                  <div className="text-[11px] text-blood-100 font-semibold mt-0.5">
                    {serverSleeping ? 'Live count loading' : 'Live stats unavailable'}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="text-xl font-black text-white leading-tight">
                    {stats.donors.total.toLocaleString()}
                  </div>
                  <div className="mt-1 space-y-0.5 text-[11px] text-blood-100 font-medium leading-snug">
                    <div>
                      Registered real donors:{' '}
                      <strong className="text-white">{stats.donors.real.toLocaleString()}</strong>
                    </div>
                    <div>
                      Seeded demo donors:{' '}
                      <strong className="text-white">{stats.donors.seeded.toLocaleString()}</strong>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Card 2: Measured Dispatch Speed */}
            <div className="bg-white/10 backdrop-blur border border-white/15 rounded-2xl p-3 sm:p-4 text-center min-w-0 flex flex-col justify-center">
              <Clock className="w-5 h-5 mx-auto mb-1 text-amber-400" aria-hidden="true" />
              {statsLoading ? (
                <div className="space-y-1.5" aria-live="polite">
                  <div className="h-6 w-16 mx-auto rounded bg-white/20 animate-pulse" />
                  <div className="text-[11px] text-blood-100 font-semibold">Live count loading</div>
                </div>
              ) : statsError || !stats ? (
                <div>
                  <div className="text-xl font-black text-white">—</div>
                  <div className="text-[11px] text-blood-100 font-semibold mt-0.5">
                    {serverSleeping ? 'Live count loading' : 'Live stats unavailable'}
                  </div>
                </div>
              ) : (
                <div>
                  <div
                    className={`${
                      hasRealLatency || hasDemoLatency ? 'text-xl' : 'text-sm sm:text-base'
                    } font-black text-white leading-tight`}
                  >
                    {dispatchValue}
                  </div>
                  <div className="text-[11px] text-blood-100 font-semibold mt-1 leading-snug">
                    {dispatchLabel}
                  </div>
                </div>
              )}
            </div>

            {/* Card 3: Search Radius */}
            <div className="bg-white/10 backdrop-blur border border-white/15 rounded-2xl p-3 sm:p-4 text-center min-w-0 flex flex-col justify-center">
              <MapPin className="w-5 h-5 mx-auto mb-1 text-sky-300" aria-hidden="true" />
              {statsLoading ? (
                <div className="space-y-1.5">
                  <div className="h-6 w-14 mx-auto rounded bg-white/20 animate-pulse" />
                  <div className="text-[11px] text-blood-100 font-semibold">Search Radius</div>
                </div>
              ) : (
                <div>
                  <div className="text-xl font-black text-white">
                    {stats ? `${maxRadiusKm} km` : '—'}
                  </div>
                  <div className="text-[11px] text-blood-100 font-semibold mt-0.5">Search Radius</div>
                </div>
              )}
            </div>

            {/* Card 4: Wave Layers */}
            <div className="bg-white/10 backdrop-blur border border-white/15 rounded-2xl p-3 sm:p-4 text-center min-w-0 flex flex-col justify-center">
              <Waves className="w-5 h-5 mx-auto mb-1 text-purple-300" aria-hidden="true" />
              {statsLoading ? (
                <div className="space-y-1.5">
                  <div className="h-6 w-16 mx-auto rounded bg-white/20 animate-pulse" />
                  <div className="text-[11px] text-blood-100 font-semibold">Wave Layers</div>
                </div>
              ) : (
                <div>
                  <div className="text-xl font-black text-white">
                    {stats ? `${waveCount} Waves` : '—'}
                  </div>
                  <div className="text-[11px] text-blood-100 font-semibold mt-0.5">Wave Layers</div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Blood Group Selector ── */}
      <div
        data-tour="blood-group-picker"
        className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
          <div>
            <h2 className="text-lg font-black text-slate-800 flex items-center space-x-2">
              <Droplets className="w-5 h-5 text-blood-600" aria-hidden="true" />
              <span>Select Patient's Blood Group</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">Tap to pre-fill the emergency request</p>
          </div>
          {selectedGroup && (
            <div className="flex items-center space-x-2">
              <span className="text-xs text-slate-600">Selected:</span>
              <span className={`bg-gradient-to-br ${BLOOD_COLORS[selectedGroup]} text-white font-black text-sm px-3 py-1 rounded-lg shadow-sm`}>
                {selectedGroup}
              </span>
            </div>
          )}
        </div>

        <div
          role="group"
          aria-label="Select patient blood group"
          className="grid grid-cols-4 sm:grid-cols-8 gap-2 sm:gap-3 mb-6"
        >
          {BLOOD_GROUPS.map((group) => {
            const isSelected = selectedGroup === group;
            return (
              <button
                key={group}
                type="button"
                aria-pressed={isSelected}
                aria-label={`Blood group ${group}`}
                onClick={() => setSelectedGroup(isSelected ? '' : group)}
                className={`relative py-4 sm:py-6 rounded-2xl font-black text-base sm:text-lg flex flex-col items-center justify-center border-2 card-lift ${
                  isSelected
                    ? `blood-btn-selected bg-gradient-to-br ${BLOOD_COLORS[group]} text-white border-transparent`
                    : 'bg-slate-50 hover:bg-blood-50 hover:border-blood-300 text-slate-700 border-slate-200'
                }`}
              >
                {isSelected && (
                  <div className="absolute top-1.5 right-1.5 w-2.5 h-2.5 bg-white rounded-full opacity-90" />
                )}
                <span className="leading-none">{group}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            data-tour="find-blood-cta"
            onClick={handleStartRequest}
            className="flex-1 bg-blood-700 hover:bg-blood-800 text-white font-black py-4 px-5 sm:px-8 rounded-xl shadow-lg flex items-center justify-center space-x-2 text-sm"
          >
            <Ambulance className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
            <span>Find Blood — Start Emergency Request</span>
            <ChevronRight className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => navigate('/register-donor')}
            className="bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold py-4 px-5 sm:px-6 rounded-xl flex items-center justify-center space-x-2 text-sm border border-slate-200"
          >
            <Users className="w-4 h-4 text-slate-600 flex-shrink-0" aria-hidden="true" />
            <span>Register as Voluntary Donor</span>
          </button>
        </div>
      </div>

      {/* ── Wave Process Steps ── */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-8">
        <h2 className="text-base font-black text-slate-800 mb-5 flex items-center space-x-2">
          <Waves className="w-4 h-4 text-blue-600" aria-hidden="true" />
          <span>How the {waveCount}-Wave Escalation Works</span>
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          {waves.map(({ waveNumber, radiusKm, delayMinutes }) => {
            const meta = WAVE_META[waveNumber] ?? {
              label: `Wave ${waveNumber}`,
              color: 'bg-slate-50 border-slate-200 text-slate-900',
            };
            const delayLabel = delayMinutes === 0 ? '0 min (Critical)' : `+${delayMinutes} min (Critical)`;
            return (
              <div key={waveNumber} className={`rounded-xl border p-4 text-center ${meta.color}`}>
                <div className="text-2xl font-black mb-1">W{waveNumber}</div>
                <div className="text-sm font-bold">{radiusKm} km</div>
                <div className="text-[11px] font-semibold uppercase tracking-wider mt-1">{meta.label}</div>
                <div className="text-[11px] font-medium mt-0.5">{delayLabel}</div>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-slate-600 mt-4 text-center">
          If unfulfilled after Wave 1, the wave scheduler automatically expands up to {maxRadiusKm} km across {waveCount} waves
          (0 → +10 → +20 → +35 min for critical requests; 0 → +20 → +40 → +70 min for urgent requests).
        </p>
      </div>

      {/* ── Feature Cards ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {FEATURES.map(({ icon: Icon, title, desc, color, iconBg }) => (
          <div key={title} className={`bg-white p-6 rounded-2xl border shadow-sm card-lift ${color}`}>
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-4 ${iconBg}`}>
              <Icon className="w-5 h-5" aria-hidden="true" />
            </div>
            <h3 className="font-bold text-slate-800 text-sm mb-2">{title}</h3>
            <p className="text-xs text-slate-600 leading-relaxed">{desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
