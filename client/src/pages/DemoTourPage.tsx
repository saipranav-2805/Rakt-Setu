import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Circle, CircleMarker, MapContainer, Marker, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet';
import {
  AlertCircle,
  Ambulance,
  CheckCircle2,
  ChevronLeft,
  Droplets,
  ExternalLink,
  FileText,
  Layers,
  Lock,
  MapPin,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  Unlock,
  Users,
  Waves,
  X,
  XCircle,
} from 'lucide-react';
import DemoStory from '../components/DemoStory';
import SimulationReport from '../components/SimulationReport';
import { useEventSource } from '../hooks/useEventSource';
import {
  API_ORIGIN,
  ApiError,
  DemoAcceptanceRecord,
  DemoAuditEventRecord,
  DemoAuditVerifyResponse,
  DemoNotificationRecord,
  DemoRankedCandidate,
  DemoScenarioRequest,
  DemoTimelineEvent,
  PublicOtpConfig,
  demoAPI,
  DemoScenarioKey,
  getDemoScenarioId,
  getDemoToken,
  setDemoSession,
} from '../services/api';
import { plainLabel } from '../utils/labels';
import { REPO_URL } from '../utils/links';

const DEFAULT_HOSPITAL_COORDS: [number, number] = [78.411, 17.432]; // [lng, lat] Apollo Jubilee Hills, Hyderabad

function toLatLng(coords?: [number, number]): [number, number] | null {
  if (!coords || coords.length !== 2) return null;
  const [lng, lat] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return [lat, lng];
}

const hospitalPinIcon = L.divIcon({
  className: 'raktsetu-hospital-pin',
  html: `<div style="width:32px;height:32px;border-radius:9999px;background:#be123c;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(190,18,60,0.45);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:900;font-size:15px;">+</div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
  popupAnchor: [0, -16],
});

function MapAutoFitter({ center, radiusKm }: { center: [number, number]; radiusKm: number }) {
  const map = useMap();
  const prevRadiusRef = useRef<number>(0);

  useEffect(() => {
    const targetZoom =
      radiusKm <= 5 ? 12 : radiusKm <= 15 ? 11 : radiusKm <= 30 ? 10 : 9;
    if (prevRadiusRef.current !== radiusKm) {
      prevRadiusRef.current = radiusKm;
      map.flyTo(center, targetZoom, { duration: 0.75 });
    }
  }, [center, radiusKm, map]);

  return null;
}

interface DonorMapPoint {
  donorId: string;
  label: string;
  bloodGroup: string;
  latLng: [number, number];
  distanceKm?: number;
  score?: number;
  wave?: number;
  status: 'ACCEPTED' | 'WAITLISTED' | 'DECLINED' | 'NOTIFIED' | 'CANDIDATE';
}

function computeBackendStep(params: {
  request: DemoScenarioRequest | null;
  rankedCandidates: DemoRankedCandidate[];
  notifications: DemoNotificationRecord[];
  acceptances: DemoAcceptanceRecord[];
  auditEvents: DemoAuditEventRecord[];
  timelineEvents: DemoTimelineEvent[];
}): number {
  const { request, rankedCandidates, notifications, acceptances, auditEvents } = params;
  if (!request) return 1;

  const hasAccepted = acceptances.some((a) => a.status === 'ACCEPTED');
  const isFulfilled = request.state === 'FULFILLED';

  if (isFulfilled && auditEvents.length > 0) return 7;
  if (hasAccepted) return 6;
  if (acceptances.length > 0) return 5;
  if ((request.currentWave ?? 0) >= 2) return 4;
  if ((request.currentWave ?? 0) >= 1 && notifications.length > 0) return 3;
  if (rankedCandidates.length > 0 || (request.currentWave ?? 0) >= 1) return 2;
  return 1;
}

interface DemoTourPageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function DemoTourPage({ publicConfig }: DemoTourPageProps) {
  const { scenarioId = '' } = useParams<{ scenarioId: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const scenarioParam = searchParams.get('scenario');
  const scenarioKey: DemoScenarioKey | undefined =
    scenarioParam === 'rare-blood' || scenarioParam === 'mass-casualty' || scenarioParam === 'standard'
      ? scenarioParam
      : undefined;

  const [demoToken, setDemoToken] = useState<string | null>(() => {
    const storedScenario = getDemoScenarioId();
    const storedToken = getDemoToken();
    return storedScenario === scenarioId && storedToken ? storedToken : null;
  });

  const [request, setRequest] = useState<DemoScenarioRequest | null>(null);
  const [rankedCandidates, setRankedCandidates] = useState<DemoRankedCandidate[]>([]);
  const [notifications, setNotifications] = useState<DemoNotificationRecord[]>([]);
  const [acceptances, setAcceptances] = useState<DemoAcceptanceRecord[]>([]);
  const [auditEvents, setAuditEvents] = useState<DemoAuditEventRecord[]>([]);
  const [timelineEvents, setTimelineEvents] = useState<DemoTimelineEvent[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [restarting, setRestarting] = useState(false);

  // Guided tour state
  const [activeStep, setActiveStep] = useState(1);
  const [autoFollow, setAutoFollow] = useState(true);
  const [tourSkipped, setTourSkipped] = useState(false);
  const [contactRevealOverride, setContactRevealOverride] = useState<'auto' | 'masked' | 'revealed'>('auto');
  const [showArchitectureModal, setShowArchitectureModal] = useState(false);

  // Audit chain verification state
  const [auditVerifyResult, setAuditVerifyResult] = useState<DemoAuditVerifyResponse | null>(null);
  const [verifyingAudit, setVerifyingAudit] = useState(false);
  const [auditVerifyError, setAuditVerifyError] = useState('');

  const startedScenarioRef = useRef<string | null>(null);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const prevHighestStepRef = useRef<number>(1);

  // Sync token when URL scenarioId changes
  useEffect(() => {
    const storedScenario = getDemoScenarioId();
    const storedToken = getDemoToken();
    setDemoToken(storedScenario === scenarioId && storedToken ? storedToken : null);
    setRequest(null);
    setRankedCandidates([]);
    setNotifications([]);
    setAcceptances([]);
    setAuditEvents([]);
    setTimelineEvents([]);
    setAuditVerifyResult(null);
    setAuditVerifyError('');
    setActiveStep(1);
    setAutoFollow(true);
    setTourSkipped(false);
    setError('');
    prevHighestStepRef.current = 1;
  }, [scenarioId]);

  const applyStatePayload = useCallback(
    (data: {
      request: DemoScenarioRequest | null;
      rankedCandidates?: DemoRankedCandidate[];
      notifications?: DemoNotificationRecord[];
      acceptances?: DemoAcceptanceRecord[];
      auditEvents?: DemoAuditEventRecord[];
      timelineEvents?: DemoTimelineEvent[];
    }) => {
      if (data.request) setRequest(data.request);
      if (Array.isArray(data.rankedCandidates)) setRankedCandidates(data.rankedCandidates);
      if (Array.isArray(data.notifications)) setNotifications(data.notifications);
      if (Array.isArray(data.acceptances)) setAcceptances(data.acceptances);
      if (Array.isArray(data.auditEvents)) setAuditEvents(data.auditEvents);
      if (Array.isArray(data.timelineEvents)) setTimelineEvents(data.timelineEvents);
    },
    []
  );

  const fetchScenarioState = useCallback(async () => {
    if (!scenarioId || !demoToken) return null;
    const res = await demoAPI.getScenarioState(scenarioId, demoToken);
    if (res.data?.success) {
      applyStatePayload(res.data);
      return res.data;
    }
    return null;
  }, [scenarioId, demoToken, applyStatePayload]);

  // Initial mount: recover state from server, or start scenario if fresh
  useEffect(() => {
    let active = true;

    async function bootstrap() {
      if (!scenarioId) return;
      if (!demoToken) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError('');

      try {
        const stateData = await fetchScenarioState();
        if (!active) return;

        if (!stateData?.request && startedScenarioRef.current !== scenarioId) {
          startedScenarioRef.current = scenarioId;
          const startRes = await demoAPI.startScenario(scenarioId, demoToken, scenarioKey);
          if (!active) return;
          if (startRes.data?.request) {
            setRequest(startRes.data.request);
          }
          await fetchScenarioState();
        }
      } catch (err) {
        if (!active) return;
        const apiErr = err as ApiError;
        setError(apiErr.message || 'Unable to load demo scenario state.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void bootstrap();
    return () => {
      active = false;
    };
  }, [scenarioId, demoToken, fetchScenarioState]);

  // Real-time SSE connection
  const requestId = request?.id || request?._id || null;
  const sseUrl = requestId ? `${API_ORIGIN}/api/v1/requests/${requestId}/stream` : null;
  const { data: sseEvent, connected } = useEventSource(sseUrl, {
    onReconnect: () => {
      void fetchScenarioState();
    },
  });

  useEffect(() => {
    if (!sseEvent) return;
    if (sseEvent.type === 'wave.started' || sseEvent.type === 'WAVE_ADVANCED') {
      const wave = sseEvent.payload?.wave;
      const radiusKm = sseEvent.payload?.radiusKm;
      setRequest((prev) =>
        prev
          ? {
              ...prev,
              currentWave: wave ?? prev.currentWave,
              radiusKm: radiusKm ?? prev.radiusKm,
            }
          : prev
      );
      void fetchScenarioState();
    } else if (
      sseEvent.type === 'request.created' ||
      sseEvent.type === 'notification.sent' ||
      sseEvent.type === 'acceptance.confirmed' ||
      sseEvent.type === 'acceptance.waitlisted' ||
      sseEvent.type === 'request.fulfilled' ||
      sseEvent.type === 'DONOR_ACCEPTED' ||
      sseEvent.type === 'DONOR_WAITLISTED'
    ) {
      void fetchScenarioState();
    }
  }, [sseEvent, fetchScenarioState]);

  // Fallback polling while scenario is non-terminal
  useEffect(() => {
    if (!request || !demoToken) return;
    const isTerminal =
      request.state === 'FULFILLED' || request.state === 'CANCELLED' || request.state === 'EXPIRED';
    if (isTerminal) return;

    let busy = false; // never queue a second poll behind one that is still waiting
    const timer = window.setInterval(() => {
      if (busy) return;
      busy = true;
      fetchScenarioState()
        .catch(() => null) // the next poll tries again
        .finally(() => {
          busy = false;
        });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [request?.state, demoToken, fetchScenarioState]);

  // Compute backend-driven tour step & auto-advance if autoFollow is active
  const highestBackendStep = useMemo(
    () =>
      computeBackendStep({
        request,
        rankedCandidates,
        notifications,
        acceptances,
        auditEvents,
        timelineEvents,
      }),
    [request, rankedCandidates, notifications, acceptances, auditEvents, timelineEvents]
  );

  // Step 8 unlocks as soon as Step 7 (fulfilled + audit trail) is reached
  const maxUnlockedStep = highestBackendStep >= 7 ? 8 : highestBackendStep;

  useEffect(() => {
    if (highestBackendStep > prevHighestStepRef.current) {
      prevHighestStepRef.current = highestBackendStep;
      // The visitor moves through the story with Next; we never jump ahead for them.
    }
  }, [highestBackendStep, autoFollow]);

  const handleSelectStep = (step: number) => {
    setAutoFollow(false);
    setActiveStep(step);
  };

  const handleRestartDemo = async () => {
    setRestarting(true);
    setError('');
    try {
      const res = await demoAPI.createSession();
      if (res.data?.success && res.data.scenarioId && res.data.accessToken) {
        setDemoSession(res.data.scenarioId, res.data.accessToken);
        startedScenarioRef.current = null;
        navigate(`/demo/${res.data.scenarioId}${scenarioKey ? `?scenario=${scenarioKey}` : ''}`);
      }
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message || 'Failed to start a fresh demo session.');
    } finally {
      setRestarting(false);
    }
  };

  const handleVerifyAudit = async () => {
    if (!scenarioId || !demoToken) return;
    setVerifyingAudit(true);
    setAuditVerifyError('');
    try {
      const res = await demoAPI.verifyAuditChain(scenarioId, demoToken);
      if (res.data?.success) {
        setAuditVerifyResult(res.data);
      }
    } catch (err) {
      const apiErr = err as ApiError;
      setAuditVerifyError(apiErr.message || 'Failed to verify audit chain.');
    } finally {
      setVerifyingAudit(false);
    }
  };

  // Build Leaflet map center & donor pins from live backend records
  const hospitalCoords = request?.hospital?.location?.coordinates || DEFAULT_HOSPITAL_COORDS;
  const hospitalLatLng: [number, number] = toLatLng(hospitalCoords) || [17.432, 78.411];
  const currentRadiusKm = request?.radiusKm || 5;

  const donorMapPoints = useMemo<DonorMapPoint[]>(() => {
    const byDonor = new Map<string, DonorMapPoint>();

    for (const cand of rankedCandidates) {
      const latLng = toLatLng(cand.coordinates || cand.location?.coordinates);
      if (!latLng) continue;
      byDonor.set(cand.donorId, {
        donorId: cand.donorId,
        label: cand.firstName || cand.donorFirstName || cand.name || 'Donor',
        bloodGroup: cand.bloodGroup,
        latLng,
        distanceKm: cand.distanceKm,
        score: cand.score,
        wave: cand.wave,
        status: 'CANDIDATE',
      });
    }

    for (const notif of notifications) {
      const existing = byDonor.get(notif.donorId);
      const latLng = toLatLng(notif.coordinates) || existing?.latLng;
      if (!latLng) continue;
      let status: DonorMapPoint['status'] = 'NOTIFIED';
      if (notif.response === 'DECLINED') status = 'DECLINED';
      else if (notif.response === 'ACCEPTED') status = 'ACCEPTED';
      else if (notif.response === 'WAITLISTED') status = 'WAITLISTED';
      byDonor.set(notif.donorId, {
        donorId: notif.donorId,
        label: notif.donorFirstName || notif.firstName || existing?.label || 'Donor',
        bloodGroup: notif.bloodGroup || existing?.bloodGroup || 'B+',
        latLng,
        distanceKm: notif.distanceKm ?? existing?.distanceKm,
        score: existing?.score,
        wave: notif.wave,
        status,
      });
    }

    for (const acc of acceptances) {
      if (!acc.donorId) continue;
      const existing = byDonor.get(acc.donorId);
      const latLng = toLatLng(acc.coordinates) || existing?.latLng;
      if (!latLng) continue;
      byDonor.set(acc.donorId, {
        donorId: acc.donorId,
        label: acc.donorFirstName || acc.firstName || existing?.label || 'Donor',
        bloodGroup: acc.bloodGroup || existing?.bloodGroup || 'B+',
        latLng,
        distanceKm: existing?.distanceKm,
        score: existing?.score,
        wave: existing?.wave,
        status: acc.status === 'ACCEPTED' ? 'ACCEPTED' : 'WAITLISTED',
      });
    }

    return Array.from(byDonor.values());
  }, [rankedCandidates, notifications, acceptances]);

  if (publicConfig?.demoEnabled === false) {
    return (
      <div className="max-w-xl mx-auto bg-night-2 rounded-2xl border border-night-line p-8 text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-plasma mx-auto" />
        <h1 className="text-xl font-black text-blush">The demo is turned off</h1>
        <p className="text-sm text-blush-muted">
          It has been switched off on this server for now.
        </p>
        <Link
          to="/"
          className="inline-flex items-center space-x-1.5 text-sm font-bold text-blush hover:underline"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </Link>
      </div>
    );
  }

  if (!demoToken) {
    return (
      <div className="max-w-lg mx-auto bg-night-2 rounded-2xl border border-night-line p-8 text-center space-y-4 shadow-sm">
        <div className="w-14 h-14 bg-plasma/15 rounded-2xl flex items-center justify-center mx-auto">
          <Play className="w-7 h-7 text-plasma" />
        </div>
        <h1 className="text-xl font-black text-blush">Start the demo</h1>
        <p className="text-sm text-blush-muted leading-relaxed">
          Watch one simulated request go from alert to confirmed donors. It takes about ten seconds, and nobody real is contacted.
        </p>
        {error && (
          <div role="alert" className="bg-haem/15 border border-haem/40 text-blush text-xs px-3 py-2 rounded-xl">
            {error}
          </div>
        )}
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
          <button
            type="button"
            onClick={handleRestartDemo}
            disabled={restarting}
            className="inline-flex items-center justify-center space-x-2 bg-haem hover:bg-[#FF5464] text-night font-black px-5 py-3 rounded-xl text-sm disabled:opacity-60"
          >
            <Play className="w-4 h-4 fill-night" />
            <span>{restarting ? 'Starting…' : 'Run the live demo'}</span>
          </button>
          <Link
            to="/"
            className="inline-flex items-center justify-center space-x-1.5 bg-night hover:bg-night-line text-blush font-semibold px-4 py-3 rounded-xl text-sm"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Home</span>
          </Link>
        </div>
      </div>
    );
  }

  const isFulfilled = request?.state === 'FULFILLED';
  const acceptedCount = acceptances.filter((a) => a.status === 'ACCEPTED').length;
  const waitlistedCount = acceptances.filter((a) => a.status === 'WAITLISTED').length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 -mt-2 sm:-mt-4">
        <div>
          <h1 className="font-display font-semibold text-[26px] sm:text-[30px] leading-tight text-blush">See a request, step by step</h1>
          <p className="text-blush-muted text-[15px]">
            <span className="mr-2 inline-block rounded bg-plasma px-1.5 py-0.5 text-[11px] font-bold tracking-wide text-night align-[1px]">IT IS SIMULATED</span>
            The server, matching and database are real. The donors are made up, and nobody is contacted.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1.5 text-[13px] text-blush-muted">
            <span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-400 live-dot' : 'bg-blush-muted'}`} aria-hidden="true" />
            {connected ? 'Live connection' : 'Connecting…'}
          </span>
        </div>
      </div>

      {error && request && (
        <div
          role="alert"
          className="bg-haem/15 border border-haem/40 text-blush text-xs font-medium px-4 py-3 rounded-xl flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={handleRestartDemo}
            className="bg-haem hover:bg-[#FF5464] text-night font-bold px-3 py-1.5 rounded-lg text-xs whitespace-nowrap"
          >
            Start a new demo
          </button>
        </div>
      )}

      {loading && !request ? (
        <div role="status" className="rounded-[26px] bg-night-2 border border-night-line min-h-[420px] flex items-center justify-center p-8">
          <p className="text-blush-muted">Creating the request…</p>
        </div>
      ) : error && !request ? (
        <div
          role="alert"
          className="max-w-lg mx-auto bg-night-2 rounded-2xl border border-night-line p-6 sm:p-8 text-center space-y-4 shadow-sm"
        >
          <div className="w-14 h-14 bg-haem/15 rounded-2xl flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7 text-haem" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-black text-blush">The demo couldn’t load</h2>
          <p className="text-sm text-blush-muted leading-relaxed">{error}</p>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError('');
                void fetchScenarioState().finally(() => setLoading(false));
              }}
              className="inline-flex items-center justify-center space-x-2 bg-night hover:bg-night-line text-blush font-bold px-5 py-3 rounded-xl text-sm border border-night-line"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Try again</span>
            </button>
            <button
              type="button"
              onClick={handleRestartDemo}
              disabled={restarting}
              className="inline-flex items-center justify-center space-x-2 bg-haem hover:bg-[#FF5464] text-night font-black px-5 py-3 rounded-xl text-sm disabled:opacity-60"
            >
              <Play className="w-4 h-4 fill-night" aria-hidden="true" />
              <span>{restarting ? 'Starting…' : 'Start a new demo'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-12 min-w-0">
            <DemoStory
              step={activeStep}
              maxUnlocked={maxUnlockedStep}
              request={request}
              notifications={notifications}
              acceptances={acceptances}
              auditEvents={auditEvents}
              onStep={(n) => setActiveStep(Math.max(1, Math.min(8, n)))}
              onRestart={handleRestartDemo}
              restarting={restarting}
              onShowDetails={() => detailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            />
          </div>

          <div ref={detailsRef} className="lg:col-span-12 pt-10 scroll-mt-24">
            <h2 className="font-display font-semibold text-[28px] sm:text-[36px] text-blush">How it works underneath</h2>
            <p className="text-blush-muted mt-1 max-w-[62ch]">
              The same run in full detail: the real map, who replied, how donors were ranked, and a log that shows if
              anyone changes it.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => setShowArchitectureModal(true)} className="btn border-[1.5px] border-night-line text-blush hover:border-blush-muted min-h-[44px]">
                <Layers className="w-4 h-4" aria-hidden="true" />
                <span>How it’s built</span>
              </button>
              <button type="button" onClick={handleRestartDemo} disabled={restarting} className="btn border-[1.5px] border-night-line text-blush hover:border-blush-muted min-h-[44px]">
                <RotateCcw className={`w-4 h-4 ${restarting ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Run it again</span>
              </button>
            </div>
          </div>

          {/* Main Live Visualization Column */}
          <div className="lg:col-span-12 space-y-5 min-w-0">
            {/* 1. Live Interactive Leaflet Map */}
            <div className="bg-night-2 rounded-2xl border border-night-line shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-night-line flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <MapPin className="w-4 h-4 text-haem" aria-hidden="true" />
                  <h2 className="text-sm font-black text-blush">
                    The search on a real map
                  </h2>
                </div>
                <div className="flex items-center flex-wrap gap-3 text-[11px] font-semibold text-blush-muted">
                  <span className="inline-flex items-center space-x-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-haem" />
                    <span>Hospital</span>
                  </span>
                  <span className="inline-flex items-center space-x-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
                    <span>Alerted</span>
                  </span>
                  <span className="inline-flex items-center space-x-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                    <span>Confirmed</span>
                  </span>
                  <span className="inline-flex items-center space-x-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                    <span>On standby</span>
                  </span>
                  <span className="inline-flex items-center space-x-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-500" />
                    <span>Said no</span>
                  </span>
                </div>
              </div>

              <div className="h-[300px] sm:h-[380px] w-full max-w-full overflow-hidden relative z-0">
                <MapContainer
                  center={hospitalLatLng}
                  zoom={12}
                  scrollWheelZoom={false}
                  className="h-full w-full"
                >
                  <TileLayer
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  />
                  <MapAutoFitter center={hospitalLatLng} radiusKm={currentRadiusKm} />

                  {/* Faint Wave 1 reference ring when escalated */}
                  {currentRadiusKm > 5 && (
                    <Circle
                      center={hospitalLatLng}
                      radius={5000}
                      pathOptions={{
                        color: '#64748b',
                        weight: 1,
                        dashArray: '4 6',
                        fillOpacity: 0.02,
                      }}
                    />
                  )}

                  {/* Active Wave Radius Circle */}
                  <Circle
                    center={hospitalLatLng}
                    radius={currentRadiusKm * 1000}
                    pathOptions={{
                      color: isFulfilled ? '#10b981' : currentRadiusKm >= 15 ? '#7c3aed' : '#2563eb',
                      weight: 2.5,
                      fillColor: isFulfilled ? '#10b981' : currentRadiusKm >= 15 ? '#8b5cf6' : '#3b82f6',
                      fillOpacity: 0.1,
                    }}
                  />

                  {/* Hospital Marker */}
                  <Marker position={hospitalLatLng} icon={hospitalPinIcon}>
                    <Popup>
                      <div className="text-xs space-y-1">
                        <div className="font-black text-blush">
                          {request?.hospital?.name || 'Apollo Hospital'}
                        </div>
                        <div className="text-blush-muted">
                          Needs {request?.unitsNeeded ?? 2} units of <strong>{request?.patient?.bloodGroup || 'B+'}</strong>
                        </div>
                        <div className="text-blue-700 font-semibold">
                          Searching within {currentRadiusKm} km
                        </div>
                      </div>
                    </Popup>
                  </Marker>

                  {/* Donor Pins */}
                  {donorMapPoints.map((pt) => {
                    const color =
                      pt.status === 'ACCEPTED'
                        ? '#10b981'
                        : pt.status === 'WAITLISTED'
                        ? '#f59e0b'
                        : pt.status === 'DECLINED'
                        ? '#94a3b8'
                        : pt.status === 'NOTIFIED'
                        ? '#3b82f6'
                        : '#6366f1';
                    return (
                      <CircleMarker
                        key={pt.donorId}
                        center={pt.latLng}
                        radius={pt.status === 'ACCEPTED' ? 9 : 7}
                        pathOptions={{
                          color: '#ffffff',
                          weight: 2,
                          fillColor: color,
                          fillOpacity: 0.95,
                        }}
                      >
                        <Tooltip direction="top" offset={[0, -6]}>
                          <div className="text-[11px] font-semibold">
                            {pt.label} ({pt.bloodGroup}) · {plainLabel(pt.status)}
                            {pt.distanceKm !== undefined ? ` · ${pt.distanceKm.toFixed(1)} km` : ''}
                          </div>
                        </Tooltip>
                      </CircleMarker>
                    );
                  })}
                </MapContainer>
              </div>
            </div>

            {/* 2. Live Acceptances & Privacy-Masked Contact Reveal */}
            <div className="bg-night-2 rounded-2xl border border-night-line shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <Users className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                  <h2 className="text-sm font-black text-blush">
                    Donors who said yes ({acceptances.length})
                  </h2>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="bg-emerald-400/15 text-emerald-300 font-black px-2.5 py-1 rounded-full">
                    {acceptedCount} confirmed
                  </span>
                  <span className="bg-plasma/15 text-plasma font-black px-2.5 py-1 rounded-full">
                    {waitlistedCount} on standby
                  </span>
                </div>
              </div>

              <div aria-live="polite">
                {acceptances.length === 0 ? (
                  <div className="bg-night border border-night-line rounded-xl p-5 text-center space-y-1.5">
                    <Waves className="w-5 h-5 text-blue-500 mx-auto animate-pulse" aria-hidden="true" />
                    <p className="text-xs font-bold text-blush-muted">
                      Waiting for donors to reply…
                    </p>
                    <p className="text-[11px] text-blush-muted">
                      The nearest donors can’t come, so the circle widens and several say yes at once.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {acceptances.map((acc, idx) => {
                      const isAccepted = acc.status === 'ACCEPTED';
                      const isMaskedDemoView = contactRevealOverride === 'masked';
                      const unlocked =
                        !isMaskedDemoView && (acc.contactUnlocked !== false && isAccepted);
                      const revealedPhone = acc.donorPhoneRevealed || acc.phone;
                      const maskedPhone = acc.donorPhoneMasked || acc.phoneMasked || '+91 •••••• 0000';
                      return (
                        <div
                          key={acc.id || acc._id || idx}
                          className={`rounded-xl border p-4 space-y-2.5 ${
                            isAccepted
                              ? 'bg-emerald-400/10 border-emerald-400/40'
                              : 'bg-plasma/10 border-plasma/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-black text-blush truncate">
                                {acc.donorFirstName || acc.firstName || 'Donor'} (simulated)
                              </div>
                              <div className="text-xs text-blush-muted mt-0.5">
                                Blood:{' '}
                                <span className="font-black text-haem bg-haem/15 px-1.5 py-0.5 rounded">
                                  {acc.bloodGroup || 'B+'}
                                </span>
                              </div>
                            </div>
                            <span
                              className={`text-[10px] font-black px-2.5 py-1 rounded-full flex-shrink-0 ${
                                isAccepted
                                  ? 'bg-emerald-400/15 text-emerald-300'
                                  : 'bg-plasma/15 text-plasma'
                              }`}
                            >
                              {plainLabel(acc.status)}
                            </span>
                          </div>

                          <div className="bg-night-2/80 rounded-lg px-3 py-2 border border-night-line flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center space-x-1.5 text-blush-muted font-semibold">
                              {unlocked ? (
                                <Unlock className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 text-blush-muted" aria-hidden="true" />
                              )}
                              <span>{unlocked ? 'Number shared with the family' : 'Number stays hidden'}</span>
                            </span>
                            <span className="font-mono font-bold text-blush">
                              {unlocked && revealedPhone ? revealedPhone : maskedPhone}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 3. Ranked Candidates + 5-Factor Score Breakdown */}
            <div className="bg-night-2 rounded-2xl border border-night-line shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <Droplets className="w-4 h-4 text-haem" aria-hidden="true" />
                  <h2 className="text-sm font-black text-blush">
                    How donors were ranked ({rankedCandidates.length} within {currentRadiusKm} km)
                  </h2>
                </div>
                <span className="text-[11px] font-semibold text-blush-muted">
                  Distance 40% · Past replies 25% · Same blood group 15% · Recently active 10% · Not asked lately 10%
                </span>
              </div>

              {rankedCandidates.length === 0 ? (
                <p className="text-xs text-blush-muted py-3">Ranking the nearest donors…</p>
              ) : (
                <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                  {rankedCandidates.slice(0, 8).map((cand, idx) => (
                    <div
                      key={cand.donorId || idx}
                      className="rounded-xl border border-night-line bg-night/70 p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center space-x-2.5 min-w-0">
                          <span className="w-6 h-6 rounded-lg bg-haem text-night text-xs font-black flex items-center justify-center flex-shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-black text-blush">
                              {cand.firstName || cand.donorFirstName || cand.name || 'Donor'}
                            </span>
                            <span className="text-[11px] font-black text-haem bg-haem/15 px-1.5 py-0.5 rounded">
                              {cand.bloodGroup}
                            </span>
                            <span className="text-[11px] text-blush-muted">
                              {cand.distanceKm?.toFixed(1)} km
                            </span>
                          </div>
                        </div>
                        <span className="text-xs font-black text-plasma bg-plasma/15 px-2.5 py-0.5 rounded-full">
                          {(cand.score * 100).toFixed(1)}%
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-[10px] text-blush-muted">
                        <div className="bg-night-2 rounded px-2 py-1 border border-night-line">
                          <span className="text-blush-muted block">Distance</span>
                          <strong className="text-blush">{cand.breakdown?.proximityScore?.toFixed(2)}</strong>
                        </div>
                        <div className="bg-night-2 rounded px-2 py-1 border border-night-line">
                          <span className="text-blush-muted block">Past replies</span>
                          <strong className="text-blush">{cand.breakdown?.responseScore?.toFixed(2)}</strong>
                        </div>
                        <div className="bg-night-2 rounded px-2 py-1 border border-night-line">
                          <span className="text-blush-muted block">Same blood group</span>
                          <strong className="text-blush">{cand.breakdown?.exactMatchBonus?.toFixed(2)}</strong>
                        </div>
                        <div className="bg-night-2 rounded px-2 py-1 border border-night-line">
                          <span className="text-blush-muted block">Recently active</span>
                          <strong className="text-blush">{cand.breakdown?.recencyOfActivity?.toFixed(2)}</strong>
                        </div>
                        <div className="bg-night-2 rounded px-2 py-1 border border-night-line">
                          <span className="text-blush-muted block">Not asked lately</span>
                          <strong className="text-blush">{cand.breakdown?.fatigueInverse?.toFixed(2)}</strong>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 4. Isolated Hash-Chained Audit Trail & Cryptographic Verifier */}
            <div className="bg-night text-blush rounded-2xl border border-night-line shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-black flex items-center space-x-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                    <span>Tamper-evident log</span>
                  </h2>
                  <p className="text-[11px] text-blush-muted mt-0.5">
                    Each entry carries a fingerprint (SHA-256 hash) of the one before it, so changing an old entry breaks every
                    one after it. Demo runs keep their own log.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleVerifyAudit}
                  disabled={verifyingAudit}
                  className="inline-flex items-center space-x-1.5 bg-emerald-500 hover:bg-emerald-400 text-night font-black px-3.5 py-2 rounded-xl text-xs disabled:opacity-60 focus-visible:outline-white"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>{verifyingAudit ? 'Checking…' : 'Check the log'}</span>
                </button>
              </div>

              {auditVerifyResult && (
                <div
                  role="status"
                  className={`rounded-xl px-3.5 py-2.5 text-xs flex items-center space-x-2 border ${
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
                      ? `All ${auditVerifyResult.count} entries check out. Nothing has been changed.`
                      : `The log was changed at entry ${auditVerifyResult.brokenAtId || 'unknown'}.`}
                  </span>
                </div>
              )}

              {auditVerifyError && (
                <div role="alert" className="text-xs text-rose-300">{auditVerifyError}</div>
              )}

              {auditEvents.length === 0 ? (
                <p className="text-xs text-blush-muted py-3">
                  Entries appear here as donors are alerted and reply…
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {auditEvents.map((evt, idx) => (
                    <div
                      key={evt.id || evt._id || idx}
                      className="bg-night-2/5 border border-white/10 rounded-xl p-3 text-[11px] font-mono space-y-1 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-amber-300 font-bold truncate">{plainLabel(evt.type)}</span>
                        <span className="text-blush-muted flex-shrink-0">#{idx + 1}</span>
                      </div>
                      <div className="text-blush-muted truncate">previous: {evt.prevHash}</div>
                      <div className="text-emerald-300 truncate">this entry: {evt.hash}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 5. Simulation report (after the request is fulfilled) */}
            {maxUnlockedStep >= 7 && (
              <SimulationReport request={request} notifications={notifications} acceptances={acceptances} />
            )}
          </div>
        </div>
      )}

      {/* Architecture & 50-Way Concurrency Modal */}
      {showArchitectureModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="How RaktSetu is built"
          className="fixed inset-0 z-50 bg-night/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-night-2 rounded-3xl max-w-2xl w-full p-5 sm:p-8 shadow-2xl border border-night-line space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center space-x-1.5 bg-haem/15 text-haem px-2.5 py-1 rounded-full text-[11px] font-black">
                  <Layers className="w-3.5 h-3.5" />
                  <span>For engineers</span>
                </span>
                <h2 className="text-xl font-black text-blush mt-2">
                  How it’s built
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowArchitectureModal(false)}
                className="p-2 rounded-xl bg-night hover:bg-night-line text-blush-muted"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="bg-night border border-night-line rounded-2xl p-4 space-y-1">
                <h3 className="font-bold text-blush">Never too many donors</h3>
                <p className="text-blush-muted leading-relaxed">
                  When 50 donors accept 2 places at the same moment, exactly 2 are confirmed and 48 go on standby. One conditional MongoDB update decides each place.
                </p>
              </div>
              <div className="bg-night border border-night-line rounded-2xl p-4 space-y-1">
                <h3 className="font-bold text-blush">Nearest first</h3>
                <p className="text-blush-muted leading-relaxed">
                  A 2dsphere index finds donors around the hospital. They are ranked by distance, past replies, blood group match, recent activity and how lately they were asked.
                </p>
              </div>
              <div className="bg-night border border-night-line rounded-2xl p-4 space-y-1">
                <h3 className="font-bold text-blush">Survives a restart</h3>
                <p className="text-blush-muted leading-relaxed">
                  The search widens from 5 to 15, 30 and 50 km. The next step’s time is saved with the request, so a restarted server carries on. The page updates live over server-sent events.
                </p>
              </div>
              <div className="bg-night border border-night-line rounded-2xl p-4 space-y-1">
                <h3 className="font-bold text-blush">Private and traceable</h3>
                <p className="text-blush-muted leading-relaxed">
                  A donor’s number stays hidden until they are confirmed. Every change goes into a SHA-256 hash chain, so edits to old entries show.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-night-line">
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center space-x-1.5 bg-haem hover:bg-[#FF5464] text-night font-bold px-4 py-2 rounded-xl text-xs"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>See the code</span>
                </a>
                <a
                  href={`${REPO_URL}#readme`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center space-x-1.5 bg-night hover:bg-night-line text-blush font-bold px-4 py-2 rounded-xl text-xs border border-night-line"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Read the write-up</span>
                </a>
              </div>
              <button
                type="button"
                onClick={() => setShowArchitectureModal(false)}
                className="text-xs font-bold text-blush-muted hover:text-blush px-3 py-2"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
