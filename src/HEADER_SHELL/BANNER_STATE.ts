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
 *     - Uses the exact lowercase `MarketSessionPhase` union from `SHARED_LIB`
 *       and `ConnectionSummary.connectionStatus` / `MarketAvailabilityBanner.kind`
 *       from `DATA_HUB`.
 *     - Suppresses false "offline/stale/connecting" alarms when the Indian
 *       market session is closed unless the backend explicitly reports an
 *       actionable issue (`no-token`, `token-expired`, `shutting-down`, or
 *       unreachable offline/error state).
 *     - Exposes severity tone (`"info" | "warn" | "error"`), concise title,
 *       message, and `retryable` flag for coordinator reconnect actions.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `ConnectionSummary` & `MarketAvailabilityBanner` types from
 *              `../DATA_HUB`; `MarketSessionPhase` from `../SHARED_LIB`.
 *   - Exports: `ShellBannerKind`, `ShellBannerTone`, `ShellBannerInput`,
 *              `ShellBannerState`, `isActiveMarketPhase`,
 *              `resolveShellBannerState`.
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

/** True during active NSE/BSE trading or extended auction/CAS phases. */
export function isActiveMarketPhase(phase: MarketSessionPhase): boolean {
  return (
    phase === "continuous" ||
    phase === "muhurat-live" ||
    phase === "pre-open-order-entry" ||
    phase === "pre-open-matching" ||
    phase === "pre-open-buffer" ||
    phase === "closing-vwap"
  );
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
    const text = String(availabilityBanner.message ?? "").trim();
    const retryable = Boolean(availabilityBanner.retryable);

    switch (availabilityBanner.kind) {
      case "closed":
        break;
      case "warming":
        if (activeSession) {
          return {
            kind: "connecting",
            tone: "info",
            title: "Warming Up",
            message: text || "Preparing live market feed snapshot.",
            retryable: false,
          };
        }
        break;
      case "shutting-down":
        return {
          kind: "shutting-down",
          tone: "warn",
          title: "Backend Restarting",
          message: text || "Feed service is restarting; reconnect shortly.",
          retryable: true,
        };
      case "no-token":
      case "token-expired":
        return {
          kind: "no-token",
          tone: "warn",
          title:
            availabilityBanner.kind === "token-expired"
              ? "Token Expired"
              : "Token Missing",
          message:
            text || "Upstox access token is missing or expired on backend.",
          retryable: false,
        };
      case "rate-limited":
        return {
          kind: "rate-limited",
          tone: "warn",
          title: "Rate Limited",
          message: text || "Upstream quote requests throttled; backing off.",
          retryable,
        };
      case "capacity-reached":
        return {
          kind: "capacity-reached",
          tone: "warn",
          title: "Feed Capacity",
          message: text || "Stream slot capacity reached; retrying.",
          retryable,
        };
      case "offline":
        return {
          kind: "offline",
          tone: activeSession ? "error" : "warn",
          title: activeSession ? "Feed Offline" : "Backend Unreachable",
          message:
            text ||
            (activeSession
              ? "Market data stream is disconnected."
              : "Last known session snapshot is shown; server unreachable."),
          retryable: true,
        };
      case "error":
        if (text) {
          return {
            kind: "error",
            tone: activeSession ? "warn" : "info",
            title: "Feed Notice",
            message: text,
            retryable,
          };
        }
        break;
      default:
        break;
    }
  }

  const connStatus = connection.connectionStatus;
  if ((connStatus === "connecting" || connStatus === "reconnecting") && activeSession) {
    return {
      kind: "connecting",
      tone: "info",
      title: connStatus === "reconnecting" ? "Reconnecting" : "Connecting",
      message: "Establishing live market feed connection.",
      retryable: false,
    };
  }

  if (connStatus === "offline") {
    const fallbackMessage = connection.availability?.message?.trim() ?? "";
    if (!activeSession && !fallbackMessage) {
      return NONE_BANNER;
    }
    return {
      kind: "offline",
      tone: activeSession ? "error" : "warn",
      title: activeSession ? "Backend Offline" : "Backend Unreachable",
      message:
        fallbackMessage ||
        (activeSession
          ? "Unable to reach Stock Pulse feed server."
          : "Last known session snapshot is shown; server unreachable."),
      retryable: true,
    };
  }

  if ((connection.isFeedStale || connStatus === "stale" || connStatus === "degraded") && activeSession) {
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
