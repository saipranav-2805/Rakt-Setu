/// <reference types="vite/client" />
import axios, { InternalAxiosRequestConfig, AxiosResponse } from 'axios';

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api/v1`
  : '/api/v1';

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

export interface ApiError extends Error {
  code?: string;
  attemptsLeft?: number;
  retryAfterSeconds?: number;
  status?: number;
}

const TOKEN_STORAGE_KEY = 'raktsetu_token';
const USER_STORAGE_KEY = 'raktsetu_user';
export const AUTH_CHANGED_EVENT = 'raktsetu-auth-changed';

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

export const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json'
  },
  withCredentials: true
});

// Request interceptor to attach JWT token if stored
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Response interceptor preserving structured error fields from backend
api.interceptors.response.use(
  (response: AxiosResponse) => response,
  (error: any) => {
    const data = error.response?.data;
    const message = data?.error || data?.message || error.message || 'Request failed';
    const err: ApiError = new Error(message);
    if (data?.code !== undefined) err.code = data.code;
    if (data?.attemptsLeft !== undefined) err.attemptsLeft = data.attemptsLeft;
    if (data?.retryAfterSeconds !== undefined) err.retryAfterSeconds = data.retryAfterSeconds;
    if (error.response?.status !== undefined) err.status = error.response.status;
    return Promise.reject(err);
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
    }>('/auth/otp/verify', payload)
};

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
