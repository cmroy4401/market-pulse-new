// src/HEADER_SHELL/BANNER_STATE.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/BANNER_STATE.ts — STEP 04 (FILE 3/20)
 * PURE SHELL BANNER STATE RESOLVER (CONNECTION, AVAILABILITY & SESSION PHASE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Compute the discriminated banner state (`ShellBannerState`) for
 *   `OFFLINE_BANNER.tsx` without React, DOM, or side effects:
 *     - Maps `ConnectionSummary`, `MarketAvailabilityBanner`, and
 *       `MarketSessionPhase` into one deterministic banner kind (`"none"`,
 *       `"connecting"`, `"offline"`, `"stale"`, `"rate-limited"`,
 *       `"capacity-reached"`, `"no-token"`, `"shutting-down"`, `"error"`).
 *     - Suppresses false "offline/stale" panic banners when the Indian market
 *       session is closed unless the backend itself is disconnected,
 *       shutting down, or reporting an explicit error.
 *     - Exposes severity tone (`"info" | "warn" | "error"`), concise title,
 *       message, and `retryable` flag for coordinator reconnect actions.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `ConnectionSummary` & `MarketAvailabilityBanner` types from
 *              `../DATA_HUB`; `MarketSessionPhase` from `../SHARED_LIB`.
 *   - Exports: `ShellBannerKind`, `ShellBannerTone`, `ShellBannerInput`,
 *              `ShellBannerState`, `resolveShellBannerState`.
 *   - State:   Pure function; zero runtime or store state.
 *
 * Connected Modules:
 *   - Consumed by: `OFFLINE_BANNER.tsx` (4/20) and `index.ts` (20/20).
 * ============================================================================
 */

import type {
  ConnectionSummary,
  MarketAvailabilityBanner,
} from "../DATA_HUB";
import type { MarketSessionPhase } from "../SHARED_LIB";

export type ShellBannerKind =
  | "none"
  | "connecting"
  | "offline"
  | "stale"
  | "rate-limited"
  | "capacity-reached"
  | "no-token"
  | "shutting-down"
  | "error";

export type ShellBannerTone = "info" | "warn" | "error";

export interface ShellBannerInput {
  readonly connection: ConnectionSummary;
  readonly availabilityBanner: MarketAvailabilityBanner | null | undefined;
  readonly sessionPhase: MarketSessionPhase;
}

export interface ShellBannerState {
  readonly kind: ShellBannerKind;
  readonly tone: ShellBannerTone;
  readonly title: string;
  readonly message: string;
  readonly retryable: boolean;
}

const NONE_BANNER: ShellBannerState = Object.freeze({
  kind: "none",
  tone: "info",
  title: "",
  message: "",
  retryable: false,
});

function isActiveMarketPhase(phase: MarketSessionPhase): boolean {
  return phase === "OPEN" || phase === "PRE_OPEN" || phase === "SPECIAL";
}

function classifyBannerCode(
  code: string,
  message: string,
): ShellBannerKind | null {
  const normalized = `${code} ${message}`.toUpperCase();
  if (normalized.includes("SHUTTING") || normalized.includes("RESTART")) {
    return "shutting-down";
  }
  if (normalized.includes("NO_TOKEN") || normalized.includes("TOKEN_MISSING")) {
    return "no-token";
  }
  if (normalized.includes("RATE_LIMIT") || normalized.includes("429")) {
    return "rate-limited";
  }
  if (normalized.includes("CAPACITY") || normalized.includes("MAX_CONN")) {
    return "capacity-reached";
  }
  if (normalized.includes("OFFLINE") || normalized.includes("DISCONNECT")) {
    return "offline";
  }
  if (normalized.includes("STALE")) {
    return "stale";
  }
  return null;
}

/**
 * Resolves the active top-shell banner state from live DataHub connection
 * health, backend availability notices, and the current IST session phase.
 */
export function resolveShellBannerState(
  input: ShellBannerInput,
): ShellBannerState {
  const { connection, availabilityBanner, sessionPhase } = input;
  const activeSession = isActiveMarketPhase(sessionPhase);

  if (availabilityBanner) {
    const code = String(availabilityBanner.code ?? "");
    const text = String(availabilityBanner.message ?? "").trim();
    const mapped = classifyBannerCode(code, text);

    if (mapped === "shutting-down") {
      return {
        kind: "shutting-down",
        tone: "warn",
        title: "Backend Restarting",
        message: text || "Feed service is restarting; reconnect shortly.",
        retryable: true,
      };
    }

    if (mapped === "no-token") {
      return {
        kind: "no-token",
        tone: "warn",
        title: "Token Missing",
        message: text || "Upstox access token is not configured on backend.",
        retryable: false,
      };
    }

    if (mapped === "rate-limited") {
      return {
        kind: "rate-limited",
        tone: "warn",
        title: "Rate Limited",
        message: text || "Upstream quote requests throttled; backing off.",
        retryable: true,
      };
    }

    if (mapped === "capacity-reached") {
      return {
        kind: "capacity-reached",
        tone: "warn",
        title: "Feed Capacity",
        message: text || "Stream slot capacity reached; retrying.",
        retryable: true,
      };
    }

    if (mapped === "offline" && activeSession) {
      return {
        kind: "offline",
        tone: "error",
        title: "Feed Offline",
        message: text || "Market data stream is disconnected.",
        retryable: true,
      };
    }

    if (mapped === "stale" && activeSession) {
      return {
        kind: "stale",
        tone: "warn",
        title: "Feed Stale",
        message: text || "Live quotes are delayed; check connection.",
        retryable: true,
      };
    }

    if (text && activeSession) {
      return {
        kind: "error",
        tone: "warn",
        title: "Feed Notice",
        message: text,
        retryable: true,
      };
    }
  }

  if (connection.status === "connecting" && activeSession) {
    return {
      kind: "connecting",
      tone: "info",
      title: "Connecting",
      message: "Establishing live market feed connection.",
      retryable: false,
    };
  }

  if (connection.status === "offline" || connection.status === "error") {
    if (!activeSession && !connection.lastError) {
      return NONE_BANNER;
    }
    return {
      kind: "offline",
      tone: activeSession ? "error" : "warn",
      title: activeSession ? "Backend Offline" : "Backend Unreachable",
      message:
        connection.lastError ||
        (activeSession
          ? "Unable to reach Stock Pulse feed server."
          : "Last known session snapshot is shown; server unreachable."),
      retryable: true,
    };
  }

  if (connection.isFeedStale && activeSession) {
    return {
      kind: "stale",
      tone: "warn",
      title: "Feed Stale",
      message: "No fresh ticks received within the live threshold.",
      retryable: true,
    };
  }

  return NONE_BANNER;
}
