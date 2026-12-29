// src/INTRADAY_BOOSTER/TRAIL_REENTRY_TRACKER.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/TRAIL_REENTRY_TRACKER.ts — STEP 07 (FILE 07/20)
 * PERSISTENT TRAILING STOP, COOLDOWN & DAILY ATTEMPT TRACKER
 * ============================================================================
 *
 * Single Responsibility:
 *   Manage intraday trade discipline state cleanly without mutable globals:
 *     - Tracks peak price and trailing stop once gain exceeds
 *       `trailActivationPct` (`12%`).
 *     - Enforces `10m` re-entry cooldown after a closed attempt.
 *     - Enforces max `2` attempts per `(symbol, side, lane)` per IST day.
 *     - Persists to `localStorage` with automatic IST day rollover and
 *       graceful in-memory fallback when storage is unavailable or blocked.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `marketParts` from `../SHARED_LIB`; `BOOSTER_CONFIG` and
 *              `BOOSTER_TRAIL_STORAGE_KEY` from `./BOOSTER_CONFIG`.
 *   - Exports: `makeTrailKey`, `loadTrailStore`, `saveTrailStore`,
 *              `evaluateTrailStatus`, `updateTrailPeak`,
 *              `recordTrailAttemptClosed`, `clearTrailKey`,
 *              `TrailStoreSnapshot`.
 *   - State:   Pure immutable map helpers (caller owns React state ref).
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `BOOSTER_CONFIG.ts`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `SETUP_ENGINE.ts`, `BOOSTER_CONTROLLER.ts`.
 * ============================================================================
 */

import { marketParts } from "../SHARED_LIB";
import { BOOSTER_CONFIG, BOOSTER_TRAIL_STORAGE_KEY } from "./BOOSTER_CONFIG";
import type {
  BoosterLane,
  TrailEntryState,
  TrailStatusView,
} from "./BOOSTER_TYPES";
import type { TradeSide } from "../STRATEGIES_LIB";

export interface TrailStoreSnapshot {
  readonly entries: Readonly<Record<string, TrailEntryState>>;
  readonly storageFallbackActive: boolean;
}

export function makeTrailKey(
  symbol: string,
  side: TradeSide,
  lane: BoosterLane,
): string {
  return `${symbol.trim().toUpperCase()}:${lane}:${side}`;
}

export function getTodayIstKey(nowMs: number = Date.now()): string {
  return marketParts(nowMs).dateKey;
}

function isValidTrailEntry(raw: unknown): raw is TrailEntryState {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.key === "string" &&
    typeof r.dayKey === "string" &&
    typeof r.symbol === "string" &&
    (r.side === "LONG" || r.side === "SHORT") &&
    (r.lane === "INDEX_OPT" || r.lane === "STOCK_OPT" || r.lane === "CASH_EQ") &&
    typeof r.attemptsToday === "number" &&
    Number.isFinite(r.attemptsToday) &&
    r.attemptsToday >= 0
  );
}

/**
 * Loads today's IST trail entries from `localStorage`, discarding stale prior
 * session records automatically. Falls back to an empty in-memory map cleanly.
 */
export function loadTrailStore(nowMs: number = Date.now()): TrailStoreSnapshot {
  const today = getTodayIstKey(nowMs);
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return { entries: {}, storageFallbackActive: true };
    }
    const raw = window.localStorage.getItem(BOOSTER_TRAIL_STORAGE_KEY);
    if (!raw) {
      return { entries: {}, storageFallbackActive: false };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { entries: {}, storageFallbackActive: false };
    }
    const out: Record<string, TrailEntryState> = {};
    for (const [k, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidTrailEntry(val) && val.dayKey === today) {
        out[k] = val;
      }
    }
    return { entries: out, storageFallbackActive: false };
  } catch {
    return { entries: {}, storageFallbackActive: true };
  }
}

/**
 * Saves today's trail entries to `localStorage`. Returns `false` if storage
 * threw (e.g. private mode / quota exceeded) so the UI can warn transparently.
 */
export function saveTrailStore(
  entries: Readonly<Record<string, TrailEntryState>>,
): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return false;
    }
    window.localStorage.setItem(
      BOOSTER_TRAIL_STORAGE_KEY,
      JSON.stringify(entries),
    );
    return true;
  } catch {
    return false;
  }
}

export function evaluateTrailStatus(
  entries: Readonly<Record<string, TrailEntryState>>,
  symbol: string,
  side: TradeSide,
  lane: BoosterLane,
  nowMs: number = Date.now(),
): TrailStatusView {
  const today = getTodayIstKey(nowMs);
  const key = makeTrailKey(symbol, side, lane);
  const raw = entries[key] ?? null;
  const state = raw && raw.dayKey === today ? raw : null;

  const attemptsToday = state?.attemptsToday ?? 0;
  const cooldownUntilMs = state?.cooldownUntilMs ?? null;
  const cooldownRemainingMs =
    cooldownUntilMs !== null && cooldownUntilMs > nowMs
      ? cooldownUntilMs - nowMs
      : 0;

  return {
    state,
    peakPrice: state?.peakPrice ?? null,
    trailStop: state?.trailStop ?? null,
    attemptsToday,
    maxAttemptsPerDay: BOOSTER_CONFIG.maxAttemptsPerSideDay,
    isInCooldown: cooldownRemainingMs > 0,
    cooldownRemainingMs,
    isExhausted: attemptsToday >= BOOSTER_CONFIG.maxAttemptsPerSideDay,
  };
}

/**
 * Updates observed peak favorable price and computes a locked trailing stop
 * once favorable move reaches `trailActivationPct` above entry.
 */
export function updateTrailPeak(
  entries: Readonly<Record<string, TrailEntryState>>,
  params: {
    readonly symbol: string;
    readonly side: TradeSide;
    readonly lane: BoosterLane;
    readonly strike: number | null;
    readonly entryPrice: number;
    readonly livePrice: number;
    readonly isOptionPremium: boolean;
    readonly nowMs?: number;
  },
): Readonly<Record<string, TrailEntryState>> {
  if (
    !Number.isFinite(params.entryPrice) ||
    params.entryPrice <= 0 ||
    !Number.isFinite(params.livePrice) ||
    params.livePrice <= 0
  ) {
    return entries;
  }

  const nowMs = params.nowMs ?? Date.now();
  const today = getTodayIstKey(nowMs);
  const key = makeTrailKey(params.symbol, params.side, params.lane);
  const existing = entries[key]?.dayKey === today ? entries[key] : null;

  // Option buying is always long premium; cash equity can be LONG or SHORT.
  const isLongPrice = params.isOptionPremium || params.side === "LONG";
  const prevPeak = existing?.peakPrice ?? params.livePrice;
  const nextPeak = isLongPrice
    ? Math.max(prevPeak, params.livePrice)
    : Math.min(prevPeak, params.livePrice);

  const gainPct = isLongPrice
    ? ((nextPeak - params.entryPrice) / params.entryPrice) * 100
    : ((params.entryPrice - nextPeak) / params.entryPrice) * 100;

  let nextTrailStop = existing?.trailStop ?? null;
  if (gainPct >= BOOSTER_CONFIG.trailActivationPct) {
    const gainPts = isLongPrice
      ? nextPeak - params.entryPrice
      : params.entryPrice - nextPeak;
    const candidate = isLongPrice
      ? params.entryPrice + gainPts * BOOSTER_CONFIG.trailLockRatio
      : params.entryPrice - gainPts * BOOSTER_CONFIG.trailLockRatio;
    const rounded = Math.round(candidate * 100) / 100;
    if (nextTrailStop === null) {
      nextTrailStop = rounded;
    } else {
      nextTrailStop = isLongPrice
        ? Math.max(nextTrailStop, rounded)
        : Math.min(nextTrailStop, rounded);
    }
  }

  if (
    existing &&
    existing.peakPrice === nextPeak &&
    existing.trailStop === nextTrailStop &&
    existing.strike === params.strike
  ) {
    return entries;
  }

  const nextEntry: TrailEntryState = {
    key,
    dayKey: today,
    symbol: params.symbol.toUpperCase(),
    side: params.side,
    lane: params.lane,
    strike: params.strike,
    entryPrice: params.entryPrice,
    peakPrice: nextPeak,
    trailStop: nextTrailStop,
    attemptsToday: existing?.attemptsToday ?? 0,
    lastClosedAtMs: existing?.lastClosedAtMs ?? null,
    cooldownUntilMs: existing?.cooldownUntilMs ?? null,
  };

  return { ...entries, [key]: nextEntry };
}

/**
 * Records a closed attempt on `(symbol, side, lane)`, incrementing the daily
 * attempt counter and arming the `10m` re-entry cooldown.
 */
export function recordTrailAttemptClosed(
  entries: Readonly<Record<string, TrailEntryState>>,
  params: {
    readonly symbol: string;
    readonly side: TradeSide;
    readonly lane: BoosterLane;
    readonly strike: number | null;
    readonly nowMs?: number;
  },
): Readonly<Record<string, TrailEntryState>> {
  const nowMs = params.nowMs ?? Date.now();
  const today = getTodayIstKey(nowMs);
  const key = makeTrailKey(params.symbol, params.side, params.lane);
  const existing = entries[key]?.dayKey === today ? entries[key] : null;
  const attemptsToday = (existing?.attemptsToday ?? 0) + 1;

  const nextEntry: TrailEntryState = {
    key,
    dayKey: today,
    symbol: params.symbol.toUpperCase(),
    side: params.side,
    lane: params.lane,
    strike: params.strike ?? existing?.strike ?? null,
    entryPrice: existing?.entryPrice ?? null,
    peakPrice: existing?.peakPrice ?? null,
    trailStop: existing?.trailStop ?? null,
    attemptsToday,
    lastClosedAtMs: nowMs,
    cooldownUntilMs: nowMs + BOOSTER_CONFIG.reentryCooldownMs,
  };

  return { ...entries, [key]: nextEntry };
}

export function clearTrailKey(
  entries: Readonly<Record<string, TrailEntryState>>,
  symbol: string,
  side: TradeSide,
  lane: BoosterLane,
): Readonly<Record<string, TrailEntryState>> {
  const key = makeTrailKey(symbol, side, lane);
  if (!(key in entries)) return entries;
  const copy: Record<string, TrailEntryState> = { ...entries };
  delete copy[key];
  return copy;
}
