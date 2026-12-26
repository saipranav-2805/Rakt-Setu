/// <reference types="vite/client" />
import axios, { AxiosResponse, InternalAxiosRequestConfig } from 'axios';

export const API_ORIGIN = import.meta.env.VITE_API_URL?.replace(/\/$/, '') || '';
export const API_BASE = API_ORIGIN ? `${API_ORIGIN}/api/v1` : '/api/v1';

export type OtpChannel = 'console' | 'demo' | 'email';

export interface PublicOtpConfig {
  otpChannel: OtpChannel;
  sandboxJoinHint: null;
  demoEnabled: boolean;
}

export interface DispatchRunStats {
  sampleCount: number;
  medianDispatchMs: number | null;
}

export interface PublicStatsWave {
  waveNumber: number;
  radiusKm: number;
  delayMinutes: number;
}

export interface PublicStatsResponse {
  success: boolean;
  donors: {
    seeded: number;
    real: number;
    total: number;
  };
  dispatch: {
    demoRuns: DispatchRunStats;
    realRuns: DispatchRunStats;
    allRuns: DispatchRunStats;
  };
  waveEngine: {
    waveCount: number;
    maxRadiusKm: number;
    waves: PublicStatsWave[];
  };
}

export interface AuthUser {
  id: string;
  phone: string;
  name: string;
  role: 'requester' | 'donor';
  status: string;
}

export interface HealthCheckResponse {
  ok: boolean;
  status?: string;
  uptime: number;
  mongo: string;
  timestamp?: string;
}

export interface ApiError extends Error {
  code?: string;
  attemptsLeft?: number;
  retryAfterSeconds?: number;
  status?: number;
}

const TOKEN_STORAGE_KEY = 'raktsetu_token';
const USER_STORAGE_KEY = 'raktsetu_user';
const DEMO_TOKEN_STORAGE_KEY = 'raktsetu_demo_token';
const DEMO_SCENARIO_STORAGE_KEY = 'raktsetu_demo_scenario';
export const AUTH_CHANGED_EVENT = 'raktsetu-auth-changed';
export const SERVER_AWAKE_EVENT = 'raktsetu-server-awake';

export function getDemoToken(): string | null {
  try {
    return sessionStorage.getItem(DEMO_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getDemoScenarioId(): string | null {
  try {
    return sessionStorage.getItem(DEMO_SCENARIO_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setDemoSession(scenarioId: string, token: string): void {
  try {
    sessionStorage.setItem(DEMO_TOKEN_STORAGE_KEY, token);
    sessionStorage.setItem(DEMO_SCENARIO_STORAGE_KEY, scenarioId);
  } catch {
    // Ignore storage quota errors in restricted browsing contexts
  }
}

export function clearDemoSession(): void {
  try {
    sessionStorage.removeItem(DEMO_TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(DEMO_SCENARIO_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function getStoredUser(): AuthUser | null {
  const raw = localStorage.getItem(USER_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export function setAuthSession(token: string, user: AuthUser): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

export function clearAuthSession(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
}

// ── Server Wake State Pub/Sub ──
type WakeListener = (waking: boolean) => void;
let serverWaking = false;
const wakeListeners = new Set<WakeListener>();

export function isServerWaking(): boolean {
  return serverWaking;
}

export function subscribeWakeState(listener: WakeListener): () => void {
  wakeListeners.add(listener);
  return () => {
    wakeListeners.delete(listener);
  };
}

export function markServerWaking(): void {
  if (serverWaking) return;
  serverWaking = true;
  wakeListeners.forEach((listener) => listener(true));
}

export function markServerAwake(): void {
  if (!serverWaking) return;
  serverWaking = false;
  wakeListeners.forEach((listener) => listener(false));
  window.dispatchEvent(new Event(SERVER_AWAKE_EVENT));
}

/** How long a request waits for a sleeping server before giving up. */
const WAKE_WAIT_MS = 90_000;

/** Resolves true once the server answers, or false if it is still asleep after `maxMs`. */
export function waitForServerAwake(maxMs = WAKE_WAIT_MS): Promise<boolean> {
  if (!serverWaking) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (awake: boolean) => {
      window.clearTimeout(timer);
      unsubscribe();
      resolve(awake);
    };
    const timer = window.setTimeout(() => finish(false), maxMs);
    const unsubscribe = subscribeWakeState((waking) => {
      if (!waking) finish(true);
    });
  });
}

// ── Requests someone is waiting for ──
// Counts requests in progress, leaving out the ones the site makes by itself (`background`), so the
// site only mentions a sleeping server when it is actually holding someone up.
let foregroundRequests = 0;
const foregroundListeners = new Set<(count: number) => void>();

export function getForegroundRequests(): number {
  return foregroundRequests;
}

export function subscribeForegroundRequests(listener: (count: number) => void): () => void {
  foregroundListeners.add(listener);
  return () => {
    foregroundListeners.delete(listener);
  };
}

function countForeground(config: { background?: boolean } | undefined, change: 1 | -1): void {
  if (!config || config.background) return;
  foregroundRequests = Math.max(0, foregroundRequests + change);
  foregroundListeners.forEach((listener) => listener(foregroundRequests));
}

const HEALTH_REUSE_MS = 15_000;
let healthInFlight: Promise<HealthCheckResponse> | null = null;
let lastHealthy: { at: number; result: HealthCheckResponse } | null = null;

/**
 * Ask the server whether it is up. Several components need this at page load, so they share one
 * request, and a recent healthy answer is reused unless the server has since stopped responding.
 */
export function checkServerHealth(): Promise<HealthCheckResponse> {
  if (healthInFlight) return healthInFlight;
  if (!serverWaking && lastHealthy && Date.now() - lastHealthy.at < HEALTH_REUSE_MS) {
    return Promise.resolve(lastHealthy.result);
  }
  healthInFlight = probeServerHealth()
    .then((result) => {
      lastHealthy = result.ok ? { at: Date.now(), result } : null;
      return result;
    })
    .finally(() => {
      healthInFlight = null;
    });
  return healthInFlight;
}

async function probeServerHealth(): Promise<HealthCheckResponse> {
  const fallbackOffline: HealthCheckResponse = {
    ok: false,
    uptime: 0,
    mongo: 'disconnected'
  };

  try {
    const res = await axios.get(`${API_ORIGIN}/health`, { timeout: 8000 });
    const data = res.data;

    if (data && typeof data === 'object' && typeof data.ok === 'boolean') {
      return {
        ok: data.ok,
        status: data.status,
        uptime: typeof data.uptime === 'number' ? data.uptime : 0,
        mongo: typeof data.mongo === 'string' ? data.mongo : 'disconnected',
        timestamp: data.timestamp
      };
    }

    // In local Vite dev (`npm run dev`), `/health` may fall through to SPA HTML
    // because vite.config.ts only proxies `/api`. Probe `/api/v1/config/public` in that case.
    const contentType = String(res.headers?.['content-type'] || '');
    if (!API_ORIGIN && (contentType.includes('text/html') || typeof data === 'string')) {
      const cfgRes = await axios.get(`${API_BASE}/config/public`, { timeout: 8000 });
      if (cfgRes.status >= 200 && cfgRes.status < 300 && typeof cfgRes.data === 'object') {
        return {
          ok: true,
          status: 'ok',
          uptime: 0,
                mongo: 'connected'
        };
      }
    }

    return fallbackOffline;
  } catch {
    return fallbackOffline;
  }
}

/** Longer than a cold start (30 to 60 s), so a slow wake-up isn't mistaken for a dead server. */
export const REQUEST_TIMEOUT_MS = 75_000;

export const api = axios.create({
  baseURL: API_BASE,
  timeout: REQUEST_TIMEOUT_MS,
  headers: {
    'Content-Type': 'application/json'
  },
  withCredentials: true
});

function buildApiError(error: any): ApiError {
  const data = error.response?.data;
  const timedOut = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT';
  const message =
    data?.error ||
    data?.message ||
    (timedOut
      ? 'The server took too long to answer. Please try again.'
      : error.request && !error.response
        ? 'Could not reach the server. Check your connection and try again.'
        : error.message) ||
    'Request failed';
  const err: ApiError = new Error(message);
  if (data?.code !== undefined) err.code = data.code;
  if (data?.attemptsLeft !== undefined) err.attemptsLeft = data.attemptsLeft;
  if (data?.retryAfterSeconds !== undefined) err.retryAfterSeconds = data.retryAfterSeconds;
  if (error.response?.status !== undefined) err.status = error.response.status;
  return err;
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessTokenSingleFlight(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await authAPI.refresh();
        const { accessToken, user } = res.data || {};
        if (!accessToken) return null;

        const resolvedUser = user || getStoredUser();
        if (resolvedUser) {
          setAuthSession(accessToken, resolvedUser);
        } else {
          localStorage.setItem(TOKEN_STORAGE_KEY, accessToken);
          window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
        }
        return accessToken;
      } catch (err: any) {
        const status = err?.status ?? err?.response?.status;
        if (status === 401 || status === 403) {
          if (getStoredToken() || getStoredUser()) {
            clearAuthSession();
          }
        }
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

// Request interceptor: hold requests while the server is waking, then attach the JWT if stored
// (never attach the real login token to /demo/ calls)
api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  countForeground(config, 1);
  if (serverWaking) await waitForServerAwake();
  const reqUrl = String(config.url || '');
  if (!config.headers.Authorization && !reqUrl.includes('/demo/')) {
    const token = getStoredToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Safe to send twice, so it may be repeated once if it hit a sleeping server. */
    retryAfterWake?: boolean;
    /** Made by the site itself, so nobody is waiting for the answer. */
    background?: boolean;
  }
}

type RetryableRequestConfig = InternalAxiosRequestConfig & { _retry?: boolean; _wakeRetry?: boolean };

/**
 * No answer at all, or an error from whatever sits in front of the API: the host's gateway (502 to
 * 504) or the local dev proxy (500). The API uses these codes itself too (for example when an email
 * can't be sent), but always with a JSON body, which means it is awake.
 */
export function isServerAsleepError(error: any): boolean {
  if (axios.isCancel(error) || error.code === 'ERR_CANCELED') return false;
  if (!error.response) return Boolean(error.config);
  const { status, data } = error.response;
  const answeredByApi = Boolean(data) && typeof data === 'object' && 'success' in data;
  return status >= 500 && status <= 504 && status !== 501 && !answeredByApi;
}

// Response interceptor: wake detection, single-flight 401 refresh, and structured ApiError
api.interceptors.response.use(
  (response: AxiosResponse) => {
    countForeground(response.config, -1);
    if (serverWaking) {
      markServerAwake();
    }
    return response;
  },
  async (error: any) => {
    try {
      return await recoverOrReject(error);
    } finally {
      countForeground(error.config, -1);
    }
  }
);

async function recoverOrReject(error: any): Promise<AxiosResponse> {
  const status = error.response?.status;
  const originalRequest = error.config as RetryableRequestConfig | undefined;

  // One retry per request: a second failure is reported, so a broken endpoint can't loop.
  if (isServerAsleepError(error) && !originalRequest?._wakeRetry) {
    markServerWaking();
    const repeatable = originalRequest?.method?.toLowerCase() === 'get' || originalRequest?.retryAfterWake;
    if (originalRequest && repeatable) {
      originalRequest._wakeRetry = true;
      if (await waitForServerAwake()) return api(originalRequest);
    }
  }

  const reqUrl = String(originalRequest?.url || '');
  const isAuthBypass =
    reqUrl.includes('/auth/refresh') ||
    reqUrl.includes('/auth/otp/') ||
    reqUrl.includes('/demo/');

  if (
    status === 401 &&
    originalRequest &&
    !originalRequest._retry &&
    !isAuthBypass
  ) {
    originalRequest._retry = true;
    const newToken = await refreshAccessTokenSingleFlight();
    if (newToken) {
      if (originalRequest.headers) {
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
      }
      return api(originalRequest);
    }
  }

  return Promise.reject(buildApiError(error));
}

export const configAPI = {
  getPublic: () => api.get<{ success?: boolean } & PublicOtpConfig>('/config/public', { background: true })
};

export const statsAPI = {
  getPublicStats: () => api.get<PublicStatsResponse>('/stats')
};

export const authAPI = {
  sendOtp: (phone: string, purpose: 'login' | 'register' = 'login', email?: string) =>
    api.post<{
      success: boolean;
      message: string;
      maskedPhone?: string;
      maskedEmail?: string;
      cooldownSeconds?: number;
      expiresInSeconds?: number;
      demoOtp?: string;
    }>('/auth/otp/send', { phone, purpose, ...(email ? { email } : {}) }),
  verifyOtp: (payload: {
    phone: string;
    code: string;
    purpose?: 'login' | 'register';
    name?: string;
    role?: string;
  }) =>
    api.post<{
      success: boolean;
      accessToken: string;
      user: AuthUser;
    }>('/auth/otp/verify', payload),
  refresh: () =>
    api.post<{
      success: boolean;
      accessToken: string;
      user: AuthUser;
    }>('/auth/refresh', undefined, { background: true }),
  logout: () => api.post<{ success: boolean }>('/auth/logout'),
  me: () =>
    api.get<{
      success: boolean;
      user: AuthUser;
    }>('/auth/me', { background: true })
};

export async function restoreSession(): Promise<AuthUser | null> {
  const token = getStoredToken();
  if (token) {
    try {
      const res = await authAPI.me();
      if (res.data?.user) {
        const latestToken = getStoredToken() || token;
        setAuthSession(latestToken, res.data.user);
        return res.data.user;
      }
    } catch {
      // 401 is already handled by single-flight interceptor; fall through if needed
      return null;
    }
  }

  // No local token: attempt silent restoration via HttpOnly refresh cookie
  const refreshedToken = await refreshAccessTokenSingleFlight();
  if (!refreshedToken) {
    return null;
  }

  const storedUser = getStoredUser();
  if (storedUser) {
    return storedUser;
  }

  try {
    const meRes = await authAPI.me();
    if (meRes.data?.user) {
      setAuthSession(refreshedToken, meRes.data.user);
      return meRes.data.user;
    }
  } catch {
    return null;
  }

  return null;
}

export const requestsAPI = {
  // The idempotency key makes the server return the first request again instead of creating another.
  create: (data: any, idempotencyKey: string) =>
    api.post('/requests', { ...data, idempotencyKey }, { retryAfterWake: true }),
  getByCode: (code: string) => api.get(`/requests/${code}`),
  accept: (idOrCode: string, body?: any, query?: string) =>
    api.post(`/requests/${idOrCode}/accept${query ? `?${query}` : ''}`, body || {}),
  decline: (idOrCode: string, query?: string) =>
    api.post(`/requests/${idOrCode}/decline${query ? `?${query}` : ''}`, {}),
  simulateAccept: (code: string) => api.post(`/requests/${code}/simulate-accept`),
  close: (id: string, reason: string) => api.post(`/requests/${id}/close`, { reason })
};

export interface DonorAlert {
  requestId: string;
  code: string;
  bloodGroup: string;
  unitsNeeded: number;
  unitsConfirmed: number;
  urgency?: string;
  state: string;
  open: boolean;
  hospitalName?: string;
  hospitalAddress?: string;
  distanceKm: number | null;
  alertedAt: string;
  myResponse: 'ACCEPTED' | 'WAITLISTED' | 'DECLINED' | 'CANCELLED' | null;
}

export const donorsAPI = {
  register: (donorData: any) => api.post('/donors', donorData),
  updateProfile: (profileData: any) => api.patch('/donors/me', profileData),
  myAlerts: () => api.get<{ success: boolean; isDonor: boolean; alerts: DonorAlert[] }>('/donors/me/alerts'),
  declineAlert: (requestId: string) => api.post(`/donors/me/alerts/${requestId}/decline`)
};

export interface DemoSessionResponse {
  success: boolean;
  scenarioId: string;
  accessToken: string;
  expiresInSeconds: number;
}

export interface DemoScoreBreakdown {
  proximityScore: number;
  responseScore: number;
  exactMatchBonus: number;
  recencyOfActivity: number;
  fatigueInverse: number;
}

export interface DemoRankedCandidate {
  donorId: string;
  firstName?: string;
  donorFirstName?: string;
  name?: string;
  bloodGroup: string;
  distanceKm: number;
  score: number;
  wave?: number;
  coordinates?: [number, number];
  location?: { type?: string; coordinates: [number, number] };
  breakdown: DemoScoreBreakdown;
}

export interface DemoNotificationRecord {
  id?: string;
  _id?: string;
  donorId: string;
  donorFirstName?: string;
  firstName?: string;
  bloodGroup?: string;
  distanceKm?: number;
  coordinates?: [number, number];
  wave: number;
  status: string;
  response?: string | null;
  phoneMasked?: string;
  createdAt?: string;
}

export interface DemoAcceptanceRecord {
  id?: string;
  _id?: string;
  donorId?: string;
  donorFirstName?: string;
  firstName?: string;
  bloodGroup?: string;
  status: 'ACCEPTED' | 'WAITLISTED' | string;
  acceptedAt?: string;
  contactUnlocked?: boolean;
  phone?: string;
  donorPhoneRevealed?: string;
  donorPhoneMasked?: string;
  phoneMasked?: string;
  coordinates?: [number, number];
}

export interface DemoAuditEventRecord {
  id?: string;
  _id?: string;
  type: string;
  actor: string;
  prevHash: string;
  hash: string;
  chainScope?: string;
  createdAt?: string;
  payload?: Record<string, any>;
}

export interface DemoTimelineEvent {
  type: string;
  timestamp?: string;
  payload?: Record<string, any>;
}

export interface DemoScenarioRequest {
  id?: string;
  _id?: string;
  code: string;
  patient: {
    age?: number;
    gender?: string;
    bloodGroup: string;
  };
  compatibleGroups?: string[];
  unitsNeeded: number;
  unitsConfirmed: number;
  hospital: {
    name: string;
    address: string;
    location: {
      type?: string;
      coordinates: [number, number];
    };
  };
  urgency?: string;
  state: string;
  currentWave: number;
  radiusKm: number;
  isDemo?: boolean;
  demoScenarioId?: string;
  expiresAt?: string;
}

export interface DemoScenarioStateResponse {
  success: boolean;
  request: DemoScenarioRequest | null;
  rankedCandidates: DemoRankedCandidate[];
  notifications: DemoNotificationRecord[];
  acceptances: DemoAcceptanceRecord[];
  auditEvents: DemoAuditEventRecord[];
  timelineEvents: DemoTimelineEvent[];
}

export interface DemoAuditVerifyResponse {
  success: boolean;
  valid: boolean;
  count: number;
  brokenAtId?: string;
}

export type DemoScenarioKey = 'standard' | 'rare-blood' | 'mass-casualty';

export const DEMO_SCENARIO_OPTIONS: ReadonlyArray<{ key: DemoScenarioKey; title: string; summary: string }> = [
  { key: 'standard', title: 'Two units of B+', summary: 'Wave 1 declines, wave 2 answers, five donors race for two slots.' },
  { key: 'rare-blood', title: 'One unit of O-', summary: 'Few compatible donors, so the search widens.' },
  { key: 'mass-casualty', title: 'Four units of AB+', summary: 'More donors answer than there are slots.' }
];

export interface LiveOverview {
  generatedAt: string;
  collections: Array<{ name: string; count: number; demoCount?: number }>;
  recentRequests: Array<{
    code: string;
    bloodGroup: string;
    state: string;
    unitsConfirmed: number;
    unitsNeeded: number;
    wave: number;
    hospital: string;
    isDemo: boolean;
    createdAt: string;
  }>;
  recentAudit: Array<{
    seq: string;
    type: string;
    requestCode: string | null;
    hash: string;
    prevHash: string;
    isDemo: boolean;
    createdAt: string;
  }>;
}

export interface NearbyFacility {
  id: string;
  name: string;
  type: 'hospital' | 'blood_bank';
  address: string;
  lat: number;
  lng: number;
  distanceKm: number;
}

export const geoAPI = {
  reverse: (lat: number, lng: number) =>
    api.get<{ success: boolean; city: string; pincode: string }>('/geo/reverse', { params: { lat, lng } })
};

export const liveAPI = {
  overview: () => api.get<LiveOverview & { success: boolean }>('/live/overview')
};

export const demoAPI = {
  createSession: () => api.post<DemoSessionResponse>('/demo/session', undefined, { retryAfterWake: true }),
  startScenario: (id: string, demoToken: string, scenario?: DemoScenarioKey) =>
    api.post<{ success: boolean; request: DemoScenarioRequest }>(
      `/demo/scenarios/${encodeURIComponent(id)}/start`,
      scenario ? { scenario } : {},
      { headers: { Authorization: `Bearer ${demoToken}` } }
    ),
  getScenarioState: (id: string, demoToken: string) =>
    api.get<DemoScenarioStateResponse>(
      `/demo/scenarios/${encodeURIComponent(id)}/state`,
      { headers: { Authorization: `Bearer ${demoToken}` } }
    ),
  verifyAuditChain: (id: string, demoToken: string) =>
    api.get<DemoAuditVerifyResponse>(
      `/demo/scenarios/${encodeURIComponent(id)}/audit-verify`,
      { headers: { Authorization: `Bearer ${demoToken}` } }
    )
};

