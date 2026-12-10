// src/DATA_HUB/API_CONFIG.ts

/**
 * Single centralized Backend API configuration & timeout helper.
 * Every REST and SSE call inside src/DATA_HUB/ resolves its URL from here.
 */
export const API_BASE_URL: string = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'http://localhost:8787'
    : '')
).replace(/\/+$/, '');

export function buildApiUrl(path: string, params?: Record<string, string | number | undefined>): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = `${API_BASE_URL}${cleanPath}`;
  if (!params) return base;

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${base}?${qs}` : base;
}

export function createTimeoutSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const cleanup = () => {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  return { signal: controller.signal, cleanup };
}

export function isTabVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}