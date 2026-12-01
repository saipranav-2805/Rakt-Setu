/// <reference types="vite/client" />
import axios, { AxiosResponse, InternalAxiosRequestConfig } from 'axios';

export const API_ORIGIN = import.meta.env.VITE_API_URL?.replace(/\/$/, '') || '';
export const API_BASE = API_ORIGIN ? `${API_ORIGIN}/api/v1` : '/api/v1';

export type OtpChannel = 'twilio_whatsapp' | 'meta_cloud' | 'console' | 'demo';

export interface SandboxJoinHint {
  number: string;
  joinCode: string;
  whatsappUrl: string;
}

export interface PublicOtpConfig {
  otpChannel: OtpChannel;
  sandboxJoinHint: SandboxJoinHint | null;
  demoEnabled: boolean;
}

export interface AuthUser {
  id: string;
  phone: string;
  name: string;
  role: 'requester' | 'donor' | 'admin';
  status: string;
}

export interface HealthCheckResponse {
  ok: boolean;
  status?: string;
  uptime: number;
  redis: string;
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
export const AUTH_CHANGED_EVENT = 'raktsetu-auth-changed';
export const SERVER_AWAKE_EVENT = 'raktsetu-server-awake';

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
  const wasWaking = serverWaking;
  if (wasWaking) {
    serverWaking = false;
    wakeListeners.forEach((listener) => listener(false));
  }
  window.dispatchEvent(new Event(SERVER_AWAKE_EVENT));
}

export async function checkServerHealth(): Promise<HealthCheckResponse> {
  const fallbackOffline: HealthCheckResponse = {
    ok: false,
    uptime: 0,
    redis: 'disabled',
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
        redis: typeof data.redis === 'string' ? data.redis : 'disabled',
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
          redis: 'disabled',
          mongo: 'connected'
        };
      }
    }

    return fallbackOffline;
  } catch {
    return fallbackOffline;
  }
}

export const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json'
  },
  withCredentials: true
});

function buildApiError(error: any): ApiError {
  const data = error.response?.data;
  const message = data?.error || data?.message || error.message || 'Request failed';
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

// Request interceptor to attach JWT token if stored
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

type RetryableRequestConfig = InternalAxiosRequestConfig & { _retry?: boolean };

// Response interceptor: wake detection, single-flight 401 refresh, and structured ApiError
api.interceptors.response.use(
  (response: AxiosResponse) => {
    if (serverWaking) {
      markServerAwake();
    }
    return response;
  },
  async (error: any) => {
    const isCanceled = axios.isCancel(error) || error.code === 'ERR_CANCELED';
    const status = error.response?.status;

    if (!isCanceled && (!error.response || status === 502 || status === 503)) {
      markServerWaking();
    }

    const originalRequest = error.config as RetryableRequestConfig | undefined;
    const reqUrl = String(originalRequest?.url || '');
    const isAuthBypass =
      reqUrl.includes('/auth/refresh') ||
      reqUrl.includes('/auth/otp/');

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
);

export const configAPI = {
  getPublic: () => api.get<{ success?: boolean } & PublicOtpConfig>('/config/public')
};

export const authAPI = {
  sendOtp: (phone: string, purpose: 'login' | 'register' = 'login') =>
    api.post<{
      success: boolean;
      message: string;
      maskedPhone?: string;
      cooldownSeconds?: number;
      expiresInSeconds?: number;
    }>('/auth/otp/send', { phone, purpose }),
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
    }>('/auth/refresh'),
  logout: () => api.post<{ success: boolean }>('/auth/logout'),
  me: () =>
    api.get<{
      success: boolean;
      user: AuthUser;
    }>('/auth/me')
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
  create: (data: any) => api.post('/requests', data),
  getByCode: (code: string) => api.get(`/requests/${code}`),
  accept: (idOrCode: string, body?: any, query?: string) =>
    api.post(`/requests/${idOrCode}/accept${query ? `?${query}` : ''}`, body || {}),
  simulateAccept: (code: string) => api.post(`/requests/${code}/simulate-accept`),
  close: (id: string, reason: string) => api.post(`/requests/${id}/close`, { reason })
};

export const donorsAPI = {
  register: (donorData: any) => api.post('/donors', donorData),
  updateProfile: (profileData: any) => api.patch('/donors/me', profileData)
};

export const adminAPI = {
  getStats: () => api.get('/admin/stats'),
  getFlaggedRequests: () => api.get('/admin/requests?flagged=true'),
  banUser: (userId: string, reason?: string) => api.post(`/admin/users/${userId}/ban`, { reason })
};
