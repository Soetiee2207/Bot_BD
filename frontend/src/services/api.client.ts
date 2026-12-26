import axios, { type AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import type { ApiErrorDetail, ApiErrorResponse } from '../types/api.types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';
const CSRF_COOKIE_NAME = 'hrmb_csrf';
const CSRF_HEADER_NAME = 'X-CSRF-Token';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [1200, 2500];

interface RetryableConfig extends InternalAxiosRequestConfig {
  __retryCount?: number;
}

let inMemoryCsrfToken: string | null = null;
let unauthorizedHandler: ((code?: string) => void) | null = null;

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

export function setUnauthorizedHandler(handler: ((code?: string) => void) | null): void {
  unauthorizedHandler = handler;
}

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const cookies = document.cookie ? document.cookie.split('; ') : [];
  for (const cookie of cookies) {
    const eqIndex = cookie.indexOf('=');
    if (eqIndex === -1) continue;
    const key = cookie.slice(0, eqIndex);
    if (key === name) {
      return decodeURIComponent(cookie.slice(eqIndex + 1));
    }
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface NormalizedApiError {
  status: number | null;
  code: string;
  message: string;
  details?: ApiErrorDetail[];
  isNetworkError: boolean;
}

export function normalizeApiError(error: unknown): NormalizedApiError {
  if (axios.isAxiosError<ApiErrorResponse>(error)) {
    if (error.response) {
      const status = error.response.status;
      if (RETRYABLE_STATUSES.has(status)) {
        return {
          status,
          code: `HTTP_${status}`,
          message: `Máy chủ đang khởi động lại hoặc bận tạm thời (${status}). Vui lòng đợi vài giây rồi thử lại.`,
          isNetworkError: false,
        };
      }
      const serverError = error.response.data?.error;
      const details = Array.isArray(serverError?.details) ? serverError.details : undefined;
      const firstDetail = details?.[0]?.message;
      return {
        status,
        code: serverError?.code || 'UNKNOWN_ERROR',
        message: firstDetail || serverError?.message || 'Đã xảy ra lỗi từ máy chủ.',
        details,
        isNetworkError: false,
      };
    }
    if (error.code === 'ECONNABORTED') {
      return {
        status: null,
        code: 'TIMEOUT_ERROR',
        message: 'Yêu cầu quá thời gian chờ phản hồi từ máy chủ. Vui lòng thử lại.',
        isNetworkError: true,
      };
    }
    return {
      status: null,
      code: 'NETWORK_ERROR',
      message: 'Không thể kết nối tới máy chủ Backend.',
      isNetworkError: true,
    };
  }
  return {
    status: null,
    code: 'UNKNOWN_ERROR',
    message: 'Đã xảy ra lỗi không xác định.',
    isNetworkError: false,
  };
}

export const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 25000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const method = (config.method || 'GET').toUpperCase();
    if (MUTATING_METHODS.has(method)) {
      const csrfToken = getCookie(CSRF_COOKIE_NAME) ?? inMemoryCsrfToken;
      if (csrfToken) {
        config.headers.set(CSRF_HEADER_NAME, csrfToken);
      }
    }
    return config;
  },
  (error: unknown) => Promise.reject(error)
);

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ApiErrorResponse>) => {
    const config = error.config as RetryableConfig | undefined;
    const method = (config?.method || 'GET').toUpperCase();
    const status = error.response?.status;
    const isTransient =
      (status !== undefined && RETRYABLE_STATUSES.has(status)) ||
      (!error.response && error.code !== 'ERR_CANCELED');

    // Auto-retry idempotent GET requests during Render wake-up / deploy blips
    if (config && method === 'GET' && isTransient) {
      const retryCount = config.__retryCount ?? 0;
      if (retryCount < RETRY_DELAYS_MS.length) {
        config.__retryCount = retryCount + 1;
        await sleep(RETRY_DELAYS_MS[retryCount]!);
        return apiClient.request(config);
      }
    }

    if (error.response?.data instanceof Blob) {
      const blob = error.response.data;
      const contentType = blob.type || '';
      if (!contentType || contentType.includes('json') || contentType.includes('text')) {
        try {
          const text = await blob.text();
          const parsed = JSON.parse(text) as ApiErrorResponse;
          if (parsed && typeof parsed === 'object' && 'error' in parsed) {
            error.response.data = parsed;
          }
        } catch {
          // Non-JSON blob payload — keep original error data
        }
      }
    }

    const normalized = normalizeApiError(error);
    const requestUrl = error.config?.url || '';
    const isAuthProbe = requestUrl.endsWith('/auth/me') || requestUrl.endsWith('/auth/login');

    if (normalized.status === 401 && !isAuthProbe && unauthorizedHandler) {
      unauthorizedHandler(normalized.code);
    }

    return Promise.reject(error);
  }
);
