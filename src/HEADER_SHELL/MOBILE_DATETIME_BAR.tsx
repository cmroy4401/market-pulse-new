// src/HEADER_SHELL/MOBILE_DATETIME_BAR.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/MOBILE_DATETIME_BAR.tsx — STEP 04 (FILE 5/20)
 * COMPACT MOBILE-ONLY IST DATE, CLOCK, SESSION PHASE & FEED-STATUS STRIP
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the mobile-only (`< 768px`) IST date/time strip cleanly without
 *   running timers on desktop or hidden browser tabs:
 *     - Displays `formatISTDate` and `formatISTClock` (already includes IST).
 *     - Maps real lowercase `MarketSessionPhase` values from `SHARED_LIB`.
 *     - Shows honest connection status (`Live` / `Standby` / `Stale` /
 *       `Syncing` / `Idle` / `Offline`) from `connection.connectionStatus`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useConnectionStatus` from `../DATA_HUB`; `formatISTClock`,
 *              `formatISTDate`, `getMarketSessionSnapshot`, `useMediaQuery`
 *              from `../SHARED_LIB`.
 *   - Exports: `MOBILE_DATETIME_BAR` (named) and `MobileDateTimeBarProps`.
 *   - State:   Local `nowMs` ticked every 1s only on mobile + visible tab.
 *
 * Connected Modules:
 *   - Consumed by: `APP_SHELL.tsx` (19/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20) & `APP_HEADER.tsx` (6/20).
 * ============================================================================
 */

import { useEffect, useState } from "react";
import { useConnectionStatus } from "../DATA_HUB";
import {
  formatISTClock,
  formatISTDate,
  getMarketSessionSnapshot,
  type MarketSessionPhase,
  useMediaQuery,
} from "../SHARED_LIB";

export interface MobileDateTimeBarProps {
  readonly className?: string;
}

function phaseBadgeClass(phase: MarketSessionPhase): string {
  switch (phase) {
    case "continuous":
    case "muhurat-live":
      return "sp-phase-pill--open";
    case "pre-open-order-entry":
    case "pre-open-matching":
    case "pre-open-buffer":
    case "pre-market":
      return "sp-phase-pill--pre";
    case "closing-vwap":
    case "post-close":
      return "sp-phase-pill--post";
    case "muhurat-tba":
      return "sp-phase-pill--special";
    default:
      return "";
  }
}

function formatPhaseLabel(phase: MarketSessionPhase): string {
  switch (phase) {
    case "continuous":
      return "Market Open";
    case "muhurat-live":
      return "Muhurat Live";
    case "muhurat-tba":
      return "Muhurat TBA";
    case "pre-open-order-entry":
    case "pre-open-matching":
    case "pre-open-buffer":
      return "Pre-Open";
    case "pre-market":
      return "Pre-Market";
    case "closing-vwap":
      return "Closing";
    case "post-close":
      return "Post-Close";
    case "holiday":
      return "NSE Holiday";
    case "weekend":
      return "Weekend";
    default:
      return "Closed";
  }
}

/**
 * Compact mobile-only IST clock and live session strip.
 */
export function MOBILE_DATETIME_BAR({
  className = "",
}: MobileDateTimeBarProps) {
  const isMobile = useMediaQuery("(max-width: 767px)");
  const connection = useConnectionStatus();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isMobile) return undefined;

    let intervalId: number | null = null;

    const startTimer = () => {
      if (intervalId !== null) return;
      intervalId = window.setInterval(() => setNowMs(Date.now()), 1000);
    };
    const stopTimer = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
        startTimer();
      } else {
        stopTimer();
      }
    };

    if (document.visibilityState === "visible") {
      startTimer();
    }
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [isMobile]);

  if (!isMobile) {
    return null;
  }

  const nowDate = new Date(nowMs);
  const snapshot = getMarketSessionSnapshot(nowDate);
  const connStatus = connection.connectionStatus;
  const isHealthyConn = connStatus === "connected" || connStatus === "live";
  const isSyncing = connStatus === "connecting" || connStatus === "reconnecting";
  const isStale = connection.isFeedStale || connStatus === "stale" || connStatus === "degraded";
  const isLive = isHealthyConn && snapshot.isOpen && !isStale;

  const statusTone = isLive
    ? "live"
    : isStale
      ? "stale"
      : isSyncing
        ? "connecting"
        : isHealthyConn
          ? "live"
          : "offline";

  const statusLabel = isLive
    ? "Live"
    : isStale
      ? "Stale"
      : isSyncing
        ? "Syncing"
        : isHealthyConn
          ? "Standby"
          : connStatus === "idle"
            ? "Idle"
            : "Offline";

  return (
    <div
      role="group"
      className={`sp-datetime-bar ${className}`.trim()}
      aria-label="Indian Standard Time and market session status"
    >
      <div className="sp-datetime-bar__group sp-num">
        <span>{formatISTDate(nowDate)}</span>
        <span aria-hidden="true">·</span>
        <span>{formatISTClock(nowDate)}</span>
      </div>

      <div className="sp-datetime-bar__group">
        <span className={`sp-phase-pill ${phaseBadgeClass(snapshot.phase)}`}>
          {formatPhaseLabel(snapshot.phase)}
        </span>
        <span className={`sp-status-dot sp-status-dot--${statusTone}`}>
          <span
            className={`sp-status-dot__led ${isLive ? "sp-sonar" : ""}`.trim()}
            aria-hidden="true"
          />
          <span>{statusLabel}</span>
        </span>
      </div>
    </div>
  );
}
