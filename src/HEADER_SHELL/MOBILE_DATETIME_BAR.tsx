// src/HEADER_SHELL/MOBILE_DATETIME_BAR.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/MOBILE_DATETIME_BAR.tsx — STEP 04 (FILE 5/20)
 * COMPACT MOBILE-ONLY IST DATE, CLOCK, SESSION PHASE & FEED-STATUS STRIP
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the mobile-only (`md:hidden`) IST date/time strip that ticks
 *   once per second with deterministic interval cleanup:
 *     - Displays `formatISTDate` and `formatISTClock` in `tabular-nums`.
 *     - Shows the current NSE/IST session phase pill (`OPEN`, `PRE_OPEN`,
 *       `POST_CLOSE`, `CLOSED`, `HOLIDAY`, `SPECIAL`) from `SHARED_LIB`.
 *     - Shows an honest connection LED (`Live` / `Stale` / `Syncing` / `Offline`)
 *       derived from `useConnectionStatus()` without fake status labels.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useConnectionStatus` from `../DATA_HUB`; `formatISTClock`,
 *              `formatISTDate`, `getMarketSessionSnapshot` from `../SHARED_LIB`.
 *   - Exports: `MOBILE_DATETIME_BAR` (named) and `MobileDateTimeBarProps`.
 *   - State:   Local `nowMs` (`useState`) synced on a 1s interval and
 *              resumed cleanly on tab visibility change.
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
} from "../SHARED_LIB";

export interface MobileDateTimeBarProps {
  readonly className?: string;
}

function phaseBadgeClass(phase: MarketSessionPhase): string {
  switch (phase) {
    case "OPEN":
      return "sp-phase-pill--open";
    case "PRE_OPEN":
      return "sp-phase-pill--pre";
    case "POST_CLOSE":
      return "sp-phase-pill--post";
    case "SPECIAL":
      return "sp-phase-pill--special";
    default:
      return "";
  }
}

function formatPhaseLabel(phase: MarketSessionPhase): string {
  switch (phase) {
    case "OPEN":
      return "Market Open";
    case "PRE_OPEN":
      return "Pre-Open";
    case "POST_CLOSE":
      return "Post-Close";
    case "SPECIAL":
      return "Special Session";
    case "HOLIDAY":
      return "NSE Holiday";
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
  const connection = useConnectionStatus();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const nowDate = new Date(nowMs);
  const snapshot = getMarketSessionSnapshot(nowDate);
  const isLive =
    connection.status === "connected" &&
    snapshot.phase === "OPEN" &&
    !connection.isFeedStale;

  const statusTone = isLive
    ? "live"
    : connection.isFeedStale
      ? "stale"
      : connection.status === "connecting"
        ? "connecting"
        : "offline";

  const statusLabel = isLive
    ? "Live"
    : connection.isFeedStale
      ? "Stale"
      : connection.status === "connecting"
        ? "Syncing"
        : "Offline";

  return (
    <div
      className={`sp-datetime-bar ${className}`.trim()}
      aria-label="Indian Standard Time and market session status"
    >
      <div className="sp-datetime-bar__group sp-num">
        <span>{formatISTDate(nowDate)}</span>
        <span aria-hidden="true">·</span>
        <span>{formatISTClock(nowDate)} IST</span>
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
