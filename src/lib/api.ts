import axios from 'axios';
import { getBearerToken } from './firebase.ts';

export const api = axios.create({
  baseURL: '/api',
  timeout: 25000,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use(async (config) => {
  try {
    const token = await getBearerToken();
    config.headers.Authorization = `Bearer ${token}`;
  } catch {
    // Allow unauthenticated errors to surface cleanly from server 401
  }
  return config;
});

export function extractApiError(error: unknown, fallback = 'Une erreur est survenue.'): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { error?: string; details?: string[] } | undefined;
    if (data?.details && data.details.length > 0) {
      return data.details.join(' · ');
    }
    if (data?.error) return data.error;
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
