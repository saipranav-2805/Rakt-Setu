import { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useEventSource } from '../hooks/useEventSource';
import { API_ORIGIN, ApiError, SERVER_AWAKE_EVENT, requestsAPI } from '../services/api';
import {
  Radio, Phone, MessageSquare, Clock, ShieldCheck,
  Copy, Check, ChevronLeft, Droplets, Users, Ambulance,
  Waves, MapPin, Zap, AlertTriangle, RefreshCw
} from 'lucide-react';

const WAVE_CONFIG = [
  { wave: 1, radius: '5 km',  label: 'Hyperlocal', color: 'bg-blue-500' },
  { wave: 2, radius: '15 km', label: 'District',   color: 'bg-indigo-500' },
  { wave: 3, radius: '30 km', label: 'City-wide',  color: 'bg-purple-500' },
  { wave: 4, radius: '50 km', label: 'Regional',   color: 'bg-blood-600' },
];

function LivePulse({ connected }: { connected: boolean }) {
  return (
    <div className={`flex items-center space-x-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border ${
      connected
        ? 'bg-emerald-400/10 text-emerald-300 border-emerald-400/40'
        : 'bg-night text-blush-muted border-night-line'
    }`}>
      <span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500 live-dot' : 'bg-slate-400'}`} />
      <Radio className="w-3.5 h-3.5" />
      <span>{connected ? 'Live Stream' : 'Syncing'}</span>
    </div>
  );
}

function WaveProgressBar({ currentWave, radiusKm }: { currentWave: number; radiusKm: number }) {
  const percent = Math.min(100, (currentWave / 4) * 100);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-sm">
        <div className="flex items-center space-x-2 font-bold text-blush-muted">
          <Waves className="w-4 h-4 text-blue-500" />
          <span>Wave {currentWave || 1} of 4 Active</span>
        </div>
        <div className="flex items-center space-x-1.5 text-haem font-bold">
          <MapPin className="w-3.5 h-3.5" />
          <span>~{radiusKm || 5} km radius</span>
        </div>
      </div>

      {/* Segmented bar */}
      <div className="flex gap-1.5">
        {WAVE_CONFIG.map(({ wave, radius, label, color }) => (
          <div key={wave} className="flex-1">
            <div className={`h-2.5 rounded-full transition-all duration-500 ${
              wave <= (currentWave || 1) ? color : 'bg-night-line'
            }`} />
            <div className="text-[10px] text-blush-muted font-semibold mt-1 text-center hidden sm:block">
              W{wave} · {radius}
            </div>
          </div>
        ))}
      </div>

      <div className="flex justify-between text-[10px] text-blush-muted font-medium sm:hidden">
        <span>W1 (5km)</span>
        <span>W2 (15km)</span>
        <span>W3 (30km)</span>
        <span>W4 (50km)</span>
      </div>

      <div className="w-full bg-night rounded-full h-1.5 overflow-hidden">
        <div
          className="bg-gradient-to-r from-blue-400 to-blood-600 h-full rounded-full transition-all duration-500 ease-out"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function DonorCard({ acc }: { acc: any }) {
  const isAccepted = acc.status === 'ACCEPTED';
  return (
    <div className={`rounded-2xl border p-4 space-y-3 card-lift ${
      isAccepted
        ? 'bg-emerald-400/10 border-emerald-400/40'
        : 'bg-plasma/10 border-plasma/40'
    }`}>
      <div className="flex items-start justify-between">
        <div className="flex items-center space-x-3 min-w-0">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-black text-sm flex-shrink-0 ${
            isAccepted ? 'bg-emerald-500 text-white' : 'bg-amber-400 text-white'
          }`}>
            {(acc.donorFirstName || 'D')[0]}
          </div>
          <div className="min-w-0">
            <h3 className="font-bold text-blush text-sm truncate">{acc.donorFirstName || 'Anonymous'} (Verified)</h3>
            <div className="flex items-center space-x-2 mt-0.5">
              <span className="text-xs text-blush-muted">Blood:</span>
              <span className="text-xs font-black text-haem bg-haem/15 px-1.5 py-0.5 rounded">
                {acc.bloodGroup}
              </span>
            </div>
          </div>
        </div>
        <span className={`text-[10px] font-black px-2.5 py-1 rounded-full uppercase tracking-wide flex-shrink-0 ${
          isAccepted ? 'bg-emerald-400/15 text-emerald-300' : 'bg-plasma/15 text-plasma'
        }`}>
          {acc.status}
        </span>
      </div>

      {acc.contactUnlocked && acc.phone ? (
        <div className="flex flex-wrap gap-2 pt-1">
          <a
            href={`tel:${acc.phone}`}
            className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 px-3 rounded-xl text-xs flex items-center justify-center space-x-1.5 transition-colors whitespace-nowrap"
          >
            <Phone className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Call donor</span>
          </a>

        </div>
      ) : (
        <p className="text-[11px] text-blush-muted italic bg-night-2/80 px-3 py-2 rounded-lg border border-night-line">
          🔒 Contact masked for privacy. Unlocked upon verified acceptance.
        </p>
      )}
    </div>
  );
}

export default function LiveDashboardPage() {
  const { code } = useParams<{ code: string }>();
  const [request, setRequest] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [simError, setSimError] = useState('');
  const [copied, setCopied] = useState(false);
  const [simulating, setSimulating] = useState(false);

  const fetchRequest = useCallback(async () => {
    try {
      const res = await requestsAPI.getByCode(code!);
      if (res.data.success) {
        setRequest(res.data.request);
        setError('');
        setNotFound(false);
      }
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 404) {
        setNotFound(true);
        setError('');
      } else {
        setError(apiErr.message || 'Unable to load request status. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }, [code]);

  // Initial fetch
  useEffect(() => {
    fetchRequest();
  }, [fetchRequest]);

  // Reload latest request state if backend wakes from cold-start sleep
  useEffect(() => {
    if (!error) return;
    const handleServerAwake = () => {
      fetchRequest();
    };
    window.addEventListener(SERVER_AWAKE_EVENT, handleServerAwake);
    return () => {
      window.removeEventListener(SERVER_AWAKE_EVENT, handleServerAwake);
    };
  }, [error, fetchRequest]);

  // SSE Stream (connect directly to API_ORIGIN on cross-site deployments like Vercel -> Render)
  const sseUrl = request?.id ? `${API_ORIGIN}/api/v1/requests/${request.id}/stream` : null;
  const { data: sseEvent, connected } = useEventSource(sseUrl, {
    onReconnect: fetchRequest
  });

  // Poll every 2s only while the live stream is down; the stream itself pushes updates otherwise.
  useEffect(() => {
    if (!request) return;
    const isTerminal = request.state === 'FULFILLED' || request.state === 'CANCELLED' || request.state === 'EXPIRED';
    if (isTerminal || connected) return;

    let busy = false; // never queue a second poll behind one that is still waiting
    const interval = setInterval(() => {
      if (busy) return;
      busy = true;
      void fetchRequest().finally(() => {
        busy = false;
      });
    }, 2000);

    return () => clearInterval(interval);
  }, [request?.state, connected, fetchRequest]);

  useEffect(() => {
    if (!sseEvent) return;
    if (sseEvent.type === 'wave.started' || sseEvent.type === 'WAVE_ADVANCED') {
      const wave = sseEvent.payload?.wave;
      const radiusKm = sseEvent.payload?.radiusKm;
      setRequest((prev: any) =>
        prev
          ? {
              ...prev,
              currentWave: wave ?? prev.currentWave,
              radiusKm: radiusKm ?? prev.radiusKm,
            }
          : prev
      );
    } else if (
      sseEvent.type === 'acceptance.confirmed' ||
      sseEvent.type === 'acceptance.waitlisted' ||
      sseEvent.type === 'request.fulfilled' ||
      sseEvent.type === 'DONOR_ACCEPTED' ||
      sseEvent.type === 'DONOR_WAITLISTED' ||
      sseEvent.type === 'REQUEST_CLOSED' ||
      sseEvent.type === 'REQUEST_EXPIRED'
    ) {
      fetchRequest();
    }
  }, [sseEvent, fetchRequest]);

  const copyShareLink = () => {
    const done = () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    };
    // The clipboard can be blocked (plain http, denied permission); fall back to a manual copy.
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(window.location.href).then(done, () => window.prompt('Copy this link', window.location.href));
    } else {
      window.prompt('Copy this link', window.location.href);
    }
  };

  const handleSimulateDonorResponse = async () => {
    setSimulating(true);
    setSimError('');
    try {
      const res = await requestsAPI.simulateAccept(code!);
      if (res.data.success) {
        await fetchRequest();
      }
    } catch (e) {
      const apiErr = e as ApiError;
      setSimError(apiErr.message || 'Could not simulate donor acceptance right now.');
    } finally {
      setSimulating(false);
    }
  };

  if (loading) {
    return (
      <div
        role="status"
        aria-label="Loading live dashboard"
        className="max-w-3xl mx-auto space-y-5 pt-2 animate-pulse"
      >
        <div className="bg-night-2 rounded-2xl p-6 sm:p-8 border border-night-line space-y-5">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 rounded-2xl bg-night-line" />
            <div className="space-y-2 flex-1">
              <div className="h-6 bg-night-line rounded-xl w-1/3" />
              <div className="h-4 bg-night rounded-xl w-1/2" />
            </div>
          </div>
          <div className="h-16 bg-night rounded-xl" />
          <div className="h-3 bg-night-line rounded-full" />
        </div>
        <div className="bg-night-2 rounded-2xl p-6 border border-night-line space-y-4">
          <div className="h-5 bg-night-line rounded w-1/4" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="h-24 bg-night rounded-2xl" />
            <div className="h-24 bg-night rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }

  if (error && !request) {
    return (
      <div
        role="alert"
        className="max-w-xl mx-auto bg-night-2 rounded-2xl p-8 sm:p-10 border border-haem/40 text-center space-y-4"
      >
        <div className="w-16 h-16 bg-rose-100 rounded-full flex items-center justify-center mx-auto">
          <AlertTriangle className="w-8 h-8 text-rose-600" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-black text-blush">Unable to Load Dashboard</h1>
        <p className="text-sm text-blush-muted">{error}</p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void fetchRequest();
            }}
            className="inline-flex items-center space-x-2 bg-haem hover:bg-[#FF5464] text-night font-bold text-sm px-5 py-2.5 rounded-xl"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
          <Link
            to="/"
            className="inline-flex items-center space-x-1.5 bg-night hover:bg-night-line text-blush-muted font-bold text-sm px-4 py-2.5 rounded-xl"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Home</span>
          </Link>
        </div>
      </div>
    );
  }

  if (notFound || !request) {
    return (
      <div className="max-w-xl mx-auto bg-night-2 rounded-2xl p-8 sm:p-10 border border-night-line text-center space-y-4 pt-4">
        <div className="w-16 h-16 bg-night rounded-full flex items-center justify-center mx-auto">
          <Droplets className="w-8 h-8 text-blush-muted" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-black text-blush">Request Not Found</h1>
        <p className="text-sm text-blush-muted">
          The request code <strong>#{code}</strong> does not exist or has expired.
        </p>
        <Link to="/" className="inline-flex items-center space-x-2 text-haem font-bold text-sm hover:underline">
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Home</span>
        </Link>
      </div>
    );
  }

  const isFulfilled = request.state === 'FULFILLED';
  const confirmedCount = request.unitsConfirmed ?? 0;
  const neededCount = request.unitsNeeded ?? 0;
  const fillPercent = neededCount > 0 ? Math.min(100, (confirmedCount / neededCount) * 100) : 0;

  return (
    <div className="max-w-3xl mx-auto space-y-5 pt-2">
      {error && (
        <div
          role="alert"
          className="bg-plasma/10 border border-plasma/40 text-plasma text-xs font-medium px-4 py-3 rounded-xl flex items-center justify-between gap-3"
        >
          <div className="flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchRequest()}
            className="font-bold underline underline-offset-2 whitespace-nowrap"
          >
            Retry sync
          </button>
        </div>
      )}

      {/* ── Main Status Card ── */}
      <div className={`rounded-2xl shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] border p-4 sm:p-8 ${
        isFulfilled
          ? 'bg-emerald-950/40 border-emerald-400/40'
          : 'bg-night-2 border-night-line'
      }`}>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6">
          <div className="flex items-center space-x-3 min-w-0">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] flex-shrink-0 ${
              isFulfilled ? 'bg-emerald-500' : 'bg-haem'
            }`}>
              <Ambulance className="w-6 h-6 text-white" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
                <h1 className="text-xl sm:text-2xl font-black text-blush">Request #{request.code}</h1>
                <span className={`text-xs px-2.5 py-1 rounded-full font-black uppercase tracking-wide ${
                  isFulfilled
                    ? 'bg-emerald-400/15 text-emerald-300'
                    : request.state === 'MATCHING'
                    ? 'bg-haem/15 text-haem'
                    : 'bg-night text-blush-muted'
                }`}>
                  {request.state}
                </span>
              </div>
              <p className="text-sm text-blush-muted mt-1 break-words">
                {request.hospital?.name} · Patient Blood: <strong className="text-haem font-black">{request.patient?.bloodGroup}</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {request.isDemo === true && (
              <span className="inline-flex items-center bg-plasma/15 text-plasma border border-plasma/40 px-2.5 py-1 rounded-full text-[11px] font-bold">
                Demo data is synthetic
              </span>
            )}
            <LivePulse connected={connected} />
            <button
              type="button"
              onClick={copyShareLink}
              className="flex items-center space-x-1.5 bg-night hover:bg-night-line text-blush-muted px-3 py-1.5 rounded-lg text-xs font-semibold border border-night-line transition-colors"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
              <span>{copied ? 'Copied!' : 'Share'}</span>
            </button>
          </div>
        </div>

        {/* Units progress */}
        <div className="mb-6 p-4 bg-night rounded-xl border border-night-line">
          <div className="flex justify-between items-center mb-2">
            <div className="flex items-center space-x-2 text-sm font-bold text-blush-muted">
              <Droplets className="w-4 h-4 text-haem" aria-hidden="true" />
              <span>Units Confirmed</span>
            </div>
            <span className="text-sm font-black">
              <span className={isFulfilled ? 'text-emerald-300' : 'text-haem'}>{confirmedCount}</span>
              <span className="text-blush-muted"> / {neededCount}</span>
            </span>
          </div>
          <div className="w-full bg-night-line rounded-full h-3 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${isFulfilled ? 'bg-emerald-500' : 'bg-blood-600'}`}
              style={{ width: `${fillPercent}%` }}
            />
          </div>
        </div>

        {/* Wave progress */}
        <div aria-live="polite">
          <WaveProgressBar currentWave={request.currentWave || 1} radiusKm={request.radiusKm || 5} />
        </div>
      </div>

      {/* ── Demo Acceleration Banner (only for synthetic demo requests) ── */}
      {!isFulfilled && request.isDemo === true && (
        <div className="bg-gradient-to-r from-amber-500/10 via-blood-500/10 to-emerald-500/10 border border-plasma/40 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)]">
          <div className="flex items-center space-x-2.5 text-blush-muted">
            <Zap className="w-4 h-4 text-amber-600 flex-shrink-0 animate-bounce" aria-hidden="true" />
            <div>
              <span className="font-bold text-blush">Demo Wave Search Active:</span>
              <span className="text-blush-muted ml-1">Demo data is synthetic. You can also simulate an immediate donor response:</span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSimulateDonorResponse}
            disabled={simulating}
            className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-2.5 rounded-xl flex items-center justify-center space-x-1.5 shadow-md transition-all whitespace-nowrap disabled:opacity-60"
          >
            <Zap className="w-3.5 h-3.5 fill-white" aria-hidden="true" />
            <span>{simulating ? 'Processing...' : '⚡ Accept as Donor Now'}</span>
          </button>
        </div>
      )}

      {simError && (
        <div
          role="alert"
          className="bg-haem/10 border border-haem/40 text-blush text-xs font-medium px-4 py-3 rounded-xl flex items-center space-x-2"
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          <span>{simError}</span>
        </div>
      )}

      {/* ── Responding Donors Card ── */}
      <div className="bg-night-2 rounded-2xl shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] border border-night-line p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="font-black text-blush flex items-center space-x-2">
            <div className="w-8 h-8 bg-emerald-400/15 rounded-xl flex items-center justify-center">
              <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
            </div>
            <span>Responding Donors</span>
          </h2>
          <span className="text-xs sm:text-sm font-bold text-blush-muted bg-night px-3 py-1 rounded-full border border-night-line">
            {request.acceptances?.length || 0} responded
          </span>
        </div>

        <div aria-live="polite">
          {!request.acceptances || request.acceptances.length === 0 ? (
            <div className="text-center py-10 space-y-4">
              <div className="w-16 h-16 bg-night rounded-full flex items-center justify-center mx-auto">
                <Users className="w-8 h-8 text-blood-500 animate-pulse" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-bold text-blush-muted">Dispatching Waves & Scanning nearby donors...</p>
                <p className="text-xs text-blush-muted mt-1">
                  Simulated alerts dispatched to voluntary donors within {request.radiusKm || 5} km.
                </p>
              </div>
              <div className="flex items-center justify-center space-x-2 text-xs text-blush-muted">
                <Clock className="w-4 h-4 text-amber-600 animate-spin flex-shrink-0" style={{ animationDuration: '2s' }} aria-hidden="true" />
                <span>Escalating wave radius automatically if units remain unfulfilled</span>
              </div>
              {request.isDemo === true && (
                <button
                  type="button"
                  onClick={handleSimulateDonorResponse}
                  disabled={simulating}
                  className="inline-flex items-center space-x-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-5 py-2.5 rounded-xl shadow-md transition-all mt-2 disabled:opacity-60"
                >
                  <Zap className="w-3.5 h-3.5 fill-white" aria-hidden="true" />
                  <span>{simulating ? 'Processing Acceptance...' : '⚡ Simulate Instant Donor Response'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {request.acceptances.map((acc: any) => (
                <DonorCard key={acc.id} acc={acc} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Back link */}
      <div className="text-center pt-2">
        <Link to="/" className="inline-flex items-center space-x-1.5 text-sm text-blush-muted hover:text-haem font-medium">
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Home</span>
        </Link>
      </div>
    </div>
  );
}
