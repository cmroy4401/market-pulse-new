// src/AI_AGENTS/HEALTH_MONITOR.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/HEALTH_MONITOR.ts — STEP 06 (FILE 07/16)
 * ULTRA-LIGHT WEBSITE HEALTH MONITOR, POPUP DEDUPE & SAFE AUTO-HEAL
 * ============================================================================
 *
 * Single Responsibility:
 *   Passively monitor live app health (zero heavy loops, ~0% CPU):
 *     - Missing core indices (`NIFTY`, `BANKNIFTY`, `SENSEX`)
 *     - Stale / disconnected feed during trading hours
 *     - Global `window.error` & `unhandledrejection` runtime traps
 *     - Safe Auto-Heal actions (flush stale AI/news cache, dispatch
 *       `sp:health-heal` event for SSE reconnect / candle refresh, and build
 *       a copyable diagnosis prompt since browsers cannot auto-edit code).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `marketStore` from `../DATA_HUB`; `isMarketOpen` from
 *              `../SHARED_LIB`.
 *   - Exports: `healthMonitor` helpers (`reportHealthIssue`,
 *              `dismissHealthToast`, `setHealthSnoozed`, `runAutoHeal`,
 *              `runHealthCheck`, `startHealthMonitor`, `useHealthSnapshot`).
 *   - State:   Bounded alert ring (25 entries), 60s dedupe map, snooze flag.
 * ============================================================================
 */

import { useSyncExternalStore } from "react";
import { invalidateCandleCache, marketStore } from "../DATA_HUB";
import { isMarketOpen } from "../SHARED_LIB";
import { clearAiClientCache } from "./AI_API_CLIENT";
import { AI_CONFIG, CORE_MONITORED_INDICES } from "./AI_CONFIG";
import type {
  HealthAlert,
  HealthCategory,
  HealthSeverity,
  HealthSnapshot,
} from "./AI_TYPES";
import { clearNewsMatcherCache } from "./NEWS_MATCHER";

type Listener = () => void;

function readInitialSnooze(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage?.getItem(AI_CONFIG.snoozeStorageKey) === "1"
    );
  } catch {
    return false;
  }
}

let state: HealthSnapshot = {
  score: 100,
  status: "HEALTHY",
  lastCheckedAt: 0,
  liveQuotesCount: 0,
  missingCoreIndices: [],
  autoHealsCount: 0,
  snoozed: readInitialSnooze(),
  alerts: [],
  activeToast: null,
};

const listeners = new Set<Listener>();
const dedupeTimestamps = new Map<string, number>();

let refCount = 0;
let intervalId: ReturnType<typeof setInterval> | null = null;
let cleanupErrors: (() => void) | null = null;

function emit(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Isolate subscriber errors.
    }
  }
}

function computeScore(alerts: readonly HealthAlert[], missingCount: number): number {
  let score = 100;
  score -= missingCount * 10;
  const recentCutoff = Date.now() - 5 * 60_000;
  for (const a of alerts) {
    if (a.timestampMs < recentCutoff) continue;
    if (a.severity === "ERROR") score -= 18;
    else if (a.severity === "WARN") score -= 8;
  }
  return Math.max(0, Math.min(100, score));
}

function makeFixPrompt(code: string, title: string, message: string): string {
  return `Stock Pulse Health Alert [${code}] — ${title}\nDetails: ${message}\nPlease inspect the affected module, identify the root cause, and suggest a minimal verified fix.`;
}

export function reportHealthIssue(params: {
  readonly code: string;
  readonly severity: HealthSeverity;
  readonly category: HealthCategory;
  readonly title: string;
  readonly message: string;
  readonly actionTaken?: string | null;
  readonly canAutoHeal?: boolean;
}): HealthAlert | null {
  const now = Date.now();
  const prev = dedupeTimestamps.get(params.code) ?? 0;
  if (now - prev < AI_CONFIG.healthToastDedupeMs) {
    return null;
  }
  dedupeTimestamps.set(params.code, now);

  const alert: HealthAlert = {
    id: `${params.code}-${now}`,
    code: params.code,
    severity: params.severity,
    category: params.category,
    title: params.title,
    message: params.message,
    actionTaken: params.actionTaken ?? null,
    fixPrompt: makeFixPrompt(params.code, params.title, params.message),
    timestampMs: now,
    canAutoHeal: Boolean(params.canAutoHeal),
  };

  const alerts = [alert, ...state.alerts].slice(0, AI_CONFIG.healthMaxLogEntries);
  const score = computeScore(alerts, state.missingCoreIndices.length);
  const status: HealthSnapshot["status"] =
    params.severity === "HEALED"
      ? "HEALING"
      : score >= 80
        ? "HEALTHY"
        : "DEGRADED";

  state = {
    ...state,
    score,
    status,
    alerts,
    activeToast: state.snoozed ? state.activeToast : alert,
  };
  emit();
  return alert;
}

export function dismissHealthToast(): void {
  if (!state.activeToast) return;
  state = { ...state, activeToast: null };
  emit();
}

export function setHealthSnoozed(snoozed: boolean): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(AI_CONFIG.snoozeStorageKey, snoozed ? "1" : "0");
    }
  } catch {
    // Ignore storage quota errors.
  }
  state = {
    ...state,
    snoozed,
    activeToast: snoozed ? null : state.activeToast,
  };
  emit();
}

/**
 * Runs safe non-destructive runtime self-healing:
 *   - Flushes stale AI, news, and candle caches.
 *   - Dispatches `sp:health-heal` so App/DataHub can reconnect SSE cleanly.
 */
export function runAutoHeal(code = "MANUAL_HEAL"): void {
  try {
    clearAiClientCache();
    clearNewsMatcherCache();
    invalidateCandleCache();
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("sp:health-heal", { detail: { code, at: Date.now() } }),
      );
    }
  } catch {
    // Never throw inside heal path.
  }

  dedupeTimestamps.delete(`HEALED_${code}`);
  state = {
    ...state,
    autoHealsCount: state.autoHealsCount + 1,
    status: "HEALING",
    activeToast: null,
  };
  reportHealthIssue({
    code: `HEALED_${code}`,
    severity: "HEALED",
    category: "FEED",
    title: "Auto-Heal Applied",
    message: "Stale caches cleared aur live stream reconnect signal bhej diya gaya.",
    actionTaken: "clearCaches + sp:health-heal",
    canAutoHeal: false,
  });
}

export function runHealthCheck(nowMs: number = Date.now()): void {
  const snap = marketStore.getState();
  const liveQuotesCount = snap.quotesCount;
  const missing: string[] = [];

  for (const sym of CORE_MONITORED_INDICES) {
    const q = snap.quotes[sym];
    if (!q || !Number.isFinite(q.ltp) || q.ltp <= 0) {
      missing.push(sym);
    }
  }

  const score = computeScore(state.alerts, missing.length);
  state = {
    ...state,
    lastCheckedAt: nowMs,
    liveQuotesCount,
    missingCoreIndices: missing,
    score,
    status: score >= 80 ? "HEALTHY" : "DEGRADED",
  };
  emit();

  const open = snap.marketOpen ?? isMarketOpen(nowMs);
  if (open && snap.connectionStatus !== "live" && liveQuotesCount === 0) {
    reportHealthIssue({
      code: "FEED_DISCONNECTED",
      severity: "WARN",
      category: "FEED",
      title: "Live Feed Disconnected",
      message: "Market open hai par live quotes abhi nahi aa rahe.",
      canAutoHeal: true,
    });
  } else if (
    open &&
    snap.lastTickAt !== null &&
    nowMs - snap.lastTickAt > AI_CONFIG.staleFeedWarnMs
  ) {
    reportHealthIssue({
      code: "FEED_STALE",
      severity: "WARN",
      category: "FEED",
      title: "Feed Delayed",
      message: `Last live tick ${Math.round((nowMs - snap.lastTickAt) / 1000)}s pehle aaya tha.`,
      canAutoHeal: true,
    });
  }

  if (liveQuotesCount > 0 && missing.length > 0) {
    reportHealthIssue({
      code: "CORE_INDEX_MISSING",
      severity: "WARN",
      category: "INDEX",
      title: "Core Index Missing",
      message: `Missing live quote(s): ${missing.join(", ")}.`,
      canAutoHeal: true,
    });
  }
}

export function startHealthMonitor(): () => void {
  refCount += 1;
  if (refCount === 1 && typeof window !== "undefined") {
    const onError = (event: ErrorEvent) => {
      const msg = event.message || "Unexpected runtime error";
      reportHealthIssue({
        code: "RUNTIME_ERROR",
        severity: "ERROR",
        category: "RUNTIME",
        title: "Runtime Error Detected",
        message: msg.slice(0, 180),
        canAutoHeal: true,
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const raw = event.reason;
      const msg =
        raw instanceof Error
          ? raw.message
          : typeof raw === "string"
            ? raw
            : "Unhandled async error";
      reportHealthIssue({
        code: "ASYNC_REJECTION",
        severity: "ERROR",
        category: "API",
        title: "Async / API Failure",
        message: msg.slice(0, 180),
        canAutoHeal: true,
      });
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    cleanupErrors = () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };

    runHealthCheck();
    intervalId = setInterval(() => runHealthCheck(), AI_CONFIG.healthCheckIntervalMs);
  }

  return () => {
    refCount = Math.max(0, refCount - 1);
    if (refCount === 0) {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
      if (cleanupErrors) {
        cleanupErrors();
        cleanupErrors = null;
      }
    }
  };
}

export function getHealthSnapshot(): HealthSnapshot {
  return state;
}

export function subscribeHealth(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHealthSnapshot(): HealthSnapshot {
  return useSyncExternalStore(
    subscribeHealth,
    getHealthSnapshot,
    getHealthSnapshot,
  );
}
