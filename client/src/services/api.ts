/// <reference types="vite/client" />
import axios, { InternalAxiosRequestConfig, AxiosResponse } from 'axios';

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api/v1`
  : '/api/v1';

export const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json'
  },
  withCredentials: true
});

// Request interceptor to attach JWT token if stored
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = localStorage.getItem('raktsetu_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Response interceptor for consistent error handling
api.interceptors.response.use(
  (response: AxiosResponse) => response,
  (error: any) => {
    const message = error.response?.data?.error || error.response?.data?.message || error.message;
    return Promise.reject(new Error(message));
  }
);

export const authAPI = {
  sendOtp: (phone: string) => api.post('/auth/otp/send', { phone }),
  verifyOtp: (payload: { phone: string; code: string; name?: string; role?: string }) =>
    api.post('/auth/otp/verify', payload)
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
