// src/HEADER_SHELL/ALERT_RULES.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/ALERT_RULES.ts — STEP 04 (FILE 15/20)
 * PURE DETERMINISTIC SHELL ALERT DERIVER (SYSTEM HEALTH & REAL QUOTE MOVES)
 * ============================================================================
 *
 * Single Responsibility:
 *   Derive typed, deterministic `ShellAlert[]` items without React, DOM, or
 *   fabricated market alerts:
 *     - Emits system alerts only for genuine connection disconnects, stale
 *       feeds during active IST sessions, availability banners (token/rate-
 *       limit/capacity/restart), and finite quote-age warnings.
 *     - Emits index/market move alerts only when `sessionPhase === "OPEN"`,
 *       quote `ltp` and `changePercent` are finite, and `|changePercent|`
 *       meets or exceeds the configured threshold (default `1.5%`).
 *     - Generates stable deterministic `id` keys so `ALERT_STORE` dismissal and
 *       read states survive across live ticks.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `ConnectionSummary`, `MarketAvailabilityBanner`, `Quote` from
 *              `../DATA_HUB`; `fmtPct`, `MarketSessionPhase` from
 *              `../SHARED_LIB`.
 *   - Exports: `ShellAlertCategory`, `ShellAlertSeverity`, `ShellAlert`,
 *              `DeriveShellAlertsInput`, `DEFAULT_MOVE_THRESHOLD_PCT`,
 *              `deriveShellAlerts`.
 *   - State:   Pure function; zero runtime or store state.
 *
 * Connected Modules:
 *   - Consumed by: `ALERT_NOTIFICATION_CENTER.tsx` (17/20) and `index.ts` (20/20).
 *   - Paired with: `BANNER_STATE.ts` (3/20) & `ALERT_STORE.ts` (16/20).
 * ============================================================================
 */

import type {
  ConnectionSummary,
  MarketAvailabilityBanner,
  Quote,
} from "../DATA_HUB";
import { fmtPct, type MarketSessionPhase } from "../SHARED_LIB";

export type ShellAlertCategory = "system" | "market";

export type ShellAlertSeverity = "info" | "warn" | "error";

export interface ShellAlert {
  readonly id: string;
  readonly category: ShellAlertCategory;
  readonly severity: ShellAlertSeverity;
  readonly title: string;
  readonly message: string;
  readonly symbol?: string;
  readonly timestampMs: number;
  readonly retryable: boolean;
}

export interface DeriveShellAlertsInput {
  readonly nowMs: number;
  readonly sessionPhase: MarketSessionPhase;
  readonly connection: ConnectionSummary;
  readonly availabilityBanner: MarketAvailabilityBanner | null | undefined;
  readonly quotes: Readonly<Record<string, Quote | undefined>>;
  readonly moveThresholdPct?: number;
}

export const DEFAULT_MOVE_THRESHOLD_PCT = 1.5;

const CORE_ALERT_SYMBOLS: readonly string[] = Object.freeze([
  "NIFTY 50",
  "SENSEX",
  "NIFTY BANK",
  "NIFTY FIN SERVICE",
  "NIFTY MID SELECT",
  "INDIA VIX",
]);

function isFiniteNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isLiveSession(phase: MarketSessionPhase): boolean {
  return phase === "OPEN" || phase === "PRE_OPEN" || phase === "SPECIAL";
}

function normalizeSymbolKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

function findQuoteBySymbol(
  quotes: Readonly<Record<string, Quote | undefined>>,
  targetSymbol: string,
): Quote | undefined {
  if (quotes[targetSymbol]) return quotes[targetSymbol];
  const targetNorm = normalizeSymbolKey(targetSymbol);
  for (const [key, q] of Object.entries(quotes)) {
    if (!q) continue;
    if (normalizeSymbolKey(key) === targetNorm) return q;
    if (q.symbol && normalizeSymbolKey(q.symbol) === targetNorm) return q;
  }
  return undefined;
}

/**
 * Derives deterministic system and live-session market alerts from current
 * DataHub connection telemetry and real quotes.
 */
export function deriveShellAlerts(
  input: DeriveShellAlertsInput,
): readonly ShellAlert[] {
  const {
    nowMs,
    sessionPhase,
    connection,
    availabilityBanner,
    quotes,
    moveThresholdPct = DEFAULT_MOVE_THRESHOLD_PCT,
  } = input;

  const threshold =
    isFiniteNum(moveThresholdPct) && moveThresholdPct > 0
      ? moveThresholdPct
      : DEFAULT_MOVE_THRESHOLD_PCT;

  const activeSession = isLiveSession(sessionPhase);
  const alerts: ShellAlert[] = [];

  if (availabilityBanner) {
    const code = String(availabilityBanner.code ?? "AVAILABILITY").trim();
    const msg = String(availabilityBanner.message ?? "").trim();
    if (msg) {
      const upper = `${code} ${msg}`.toUpperCase();
      const isNoToken = upper.includes("NO_TOKEN") || upper.includes("TOKEN");
      const isFatal = upper.includes("OFFLINE") || upper.includes("SHUTTING");
      alerts.push({
        id: `sys:banner:${code.toLowerCase()}`,
        category: "system",
        severity: isFatal ? "error" : "warn",
        title: isNoToken ? "Feed Token Required" : "Feed Status Notice",
        message: msg,
        timestampMs: nowMs,
        retryable: !isNoToken,
      });
    }
  }

  if (connection.status === "offline" || connection.status === "error") {
    alerts.push({
      id: "sys:connection:offline",
      category: "system",
      severity: activeSession ? "error" : "warn",
      title: activeSession ? "Feed Disconnected" : "Backend Unreachable",
      message:
        connection.lastError ||
        "Unable to reach the Stock Pulse live feed stream.",
      timestampMs: nowMs,
      retryable: true,
    });
  } else if (connection.isFeedStale && activeSession) {
    alerts.push({
      id: "sys:feed:stale",
      category: "system",
      severity: "warn",
      title: "Feed Stale",
      message: "Live tick updates are delayed during the active session.",
      timestampMs: nowMs,
      retryable: true,
    });
  }

  if (sessionPhase === "OPEN") {
    for (const symbol of CORE_ALERT_SYMBOLS) {
      const quote = findQuoteBySymbol(quotes, symbol);
      if (!quote) continue;
      if (!isFiniteNum(quote.ltp) || !isFiniteNum(quote.changePercent)) {
        continue;
      }
      const absPct = Math.abs(quote.changePercent);
      if (absPct < threshold) continue;

      const dir = quote.changePercent >= 0 ? "up" : "down";
      const bucket = Math.floor(absPct * 2) / 2;
      alerts.push({
        id: `mkt:move:${normalizeSymbolKey(symbol)}:${dir}:${bucket}`,
        category: "market",
        severity: absPct >= threshold * 2 ? "warn" : "info",
        title: `${symbol} ${dir === "up" ? "Surge" : "Drop"}`,
        message: `${symbol} moved ${fmtPct(quote.changePercent)} in the current session.`,
        symbol,
        timestampMs:
          isFiniteNum(quote.updatedAt) && quote.updatedAt > 0
            ? quote.updatedAt
            : nowMs,
        retryable: false,
      });
    }
  }

  return Object.freeze(alerts);
}
