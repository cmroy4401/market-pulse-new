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
 *     - Uses exact lowercase `MarketSessionPhase` values from `SHARED_LIB`,
 *       `ConnectionSummary.connectionStatus` / `availability` and
 *       `Quote.changePct` from `DATA_HUB`.
 *     - Uses canonical `DATA_HUB` index symbols (`NIFTY`, `SENSEX`,
 *       `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `INDIAVIX`).
 *     - Preserves stable event timestamps (`availabilityBanner.at`,
 *       `connection.lastTickAt`, `quote.updatedAt`) so alert ages advance
 *       truthfully instead of resetting to "Just now".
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
  "NIFTY",
  "SENSEX",
  "BANKNIFTY",
  "FINNIFTY",
  "MIDCPNIFTY",
  "INDIAVIX",
]);

function isFiniteNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isLiveSession(phase: MarketSessionPhase): boolean {
  return (
    phase === "continuous" ||
    phase === "muhurat-live" ||
    phase === "pre-open-order-entry" ||
    phase === "pre-open-matching" ||
    phase === "pre-open-buffer" ||
    phase === "closing-vwap"
  );
}

function isContinuousOpen(phase: MarketSessionPhase): boolean {
  return phase === "continuous" || phase === "muhurat-live";
}

function findQuoteBySymbol(
  quotes: Readonly<Record<string, Quote | undefined>>,
  targetSymbol: string,
): Quote | undefined {
  if (quotes[targetSymbol]) return quotes[targetSymbol];
  for (const q of Object.values(quotes)) {
    if (q && q.symbol === targetSymbol) return q;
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

  if (
    availabilityBanner &&
    availabilityBanner.kind !== "closed" &&
    availabilityBanner.kind !== "warming"
  ) {
    const code = String(availabilityBanner.code ?? availabilityBanner.kind).trim();
    const msg = String(availabilityBanner.message ?? "").trim();
    if (msg) {
      const isNoToken =
        availabilityBanner.kind === "no-token" ||
        availabilityBanner.kind === "token-expired";
      const isFatal =
        availabilityBanner.kind === "offline" ||
        availabilityBanner.kind === "shutting-down";
      alerts.push({
        id: `sys:banner:${code.toLowerCase()}`,
        category: "system",
        severity: isFatal ? "error" : "warn",
        title: isNoToken ? "Feed Token Required" : "Feed Status Notice",
        message: msg,
        timestampMs:
          isFiniteNum(availabilityBanner.at) && availabilityBanner.at > 0
            ? availabilityBanner.at
            : nowMs,
        retryable: Boolean(availabilityBanner.retryable) && !isNoToken,
      });
    }
  }

  const connStatus = connection.connectionStatus;
  if (connStatus === "offline") {
    alerts.push({
      id: "sys:connection:offline",
      category: "system",
      severity: activeSession ? "error" : "warn",
      title: activeSession ? "Feed Disconnected" : "Backend Unreachable",
      message:
        connection.availability?.message ||
        "Unable to reach the Stock Pulse live feed stream.",
      timestampMs:
        isFiniteNum(connection.lastTickAt) && connection.lastTickAt > 0
          ? connection.lastTickAt
          : isFiniteNum(connection.availability?.at) && connection.availability.at > 0
            ? connection.availability.at
            : nowMs,
      retryable: true,
    });
  } else if (
    (connection.isFeedStale || connStatus === "stale" || connStatus === "degraded") &&
    activeSession
  ) {
    alerts.push({
      id: "sys:feed:stale",
      category: "system",
      severity: "warn",
      title: "Feed Stale",
      message: "Live tick updates are delayed during the active session.",
      timestampMs:
        isFiniteNum(connection.lastTickAt) && connection.lastTickAt > 0
          ? connection.lastTickAt
          : nowMs,
      retryable: true,
    });
  }

  if (isContinuousOpen(sessionPhase)) {
    for (const symbol of CORE_ALERT_SYMBOLS) {
      const quote = findQuoteBySymbol(quotes, symbol);
      if (!quote) continue;
      if (!isFiniteNum(quote.ltp) || !isFiniteNum(quote.changePct)) {
        continue;
      }
      const absPct = Math.abs(quote.changePct);
      if (absPct < threshold) continue;

      const dir = quote.changePct >= 0 ? "up" : "down";
      const bucket = Math.floor(absPct);
      alerts.push({
        id: `mkt:move:${symbol}:${dir}:${bucket}`,
        category: "market",
        severity: absPct >= threshold * 2 ? "warn" : "info",
        title: `${symbol} ${dir === "up" ? "Surge" : "Drop"}`,
        message: `${symbol} moved ${fmtPct(quote.changePct)} in the current session.`,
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
