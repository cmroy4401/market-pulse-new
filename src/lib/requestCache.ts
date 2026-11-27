interface Settled {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
}

interface Entry {
  promise: Promise<Settled>;
  until: number;
}

export interface SharedFetchOptions {
  ttlMs?: number;
  ignoreParams?: readonly string[];
  timeoutMs?: number;
}

const DEFAULT_TTL_MS = 1_500;
const DEFAULT_IGNORED = ['t', 'v', '_'] as const;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
const entries = new Map<string, Entry>();
let sweepAt = 0;

function keyFor(url: string, ignore: readonly string[]): string {
  try {
    const parsed = new URL(url, typeof location !== 'undefined' ? location.href : 'http://localhost');
    for (const name of ignore) parsed.searchParams.delete(name);
    parsed.searchParams.sort();
    return parsed.toString();
  } catch {
    return url;
  }
}

function sweep(now: number): void {
  if (now < sweepAt) return;
  sweepAt = now + 10_000;
  for (const [key, entry] of entries) if (entry.until && entry.until <= now) entries.delete(key);
}

function toResponse(settled: Settled): Response {
  return new Response(NULL_BODY_STATUS.has(settled.status) ? null : settled.body, {
    status: settled.status,
    statusText: settled.statusText,
    headers: settled.headers,
  });
}

export async function sharedFetch(
  url: string,
  init: RequestInit = {},
  options: SharedFetchOptions = {},
): Promise<Response> {
  const { ttlMs = DEFAULT_TTL_MS, ignoreParams = DEFAULT_IGNORED, timeoutMs = 20_000 } = options;
  const method = (init.method || 'GET').toUpperCase();
  if (method !== 'GET' || typeof Response === 'undefined') return fetch(url, init);

  const now = Date.now();
  sweep(now);
  const key = keyFor(url, ignoreParams);
  const hit = entries.get(key);
  if (hit && (hit.until === 0 || hit.until > now)) return toResponse(await hit.promise);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const entry: Entry = {
    until: 0,
    promise: fetch(url, { ...init, signal: controller.signal }).then(async res => {
      const settled: Settled = {
        status: res.status,
        statusText: res.statusText ?? '',
        headers: res.headers && typeof res.headers.entries === 'function' ? [...res.headers.entries()] : [],
        body: await res.text(),
      };
      if (res.ok && ttlMs > 0) {
        entry.until = Date.now() + ttlMs;
        setTimeout(() => { if (entries.get(key) === entry) entries.delete(key); }, ttlMs + 50);
      } else if (entries.get(key) === entry) entries.delete(key);
      return settled;
    }),
  };
  entry.promise.catch(() => {
    if (entries.get(key) === entry) entries.delete(key);
  }).finally(() => clearTimeout(timer));
  entries.set(key, entry);
  return toResponse(await entry.promise);
}

export function clearSharedFetch(): void {
  entries.clear();
}

export function sharedFetchSize(): number {
  return entries.size;
}
