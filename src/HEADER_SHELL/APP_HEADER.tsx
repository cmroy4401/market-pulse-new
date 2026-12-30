// src/HEADER_SHELL/APP_HEADER.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/APP_HEADER.tsx — STEP 04 (FILE 6/20)
 * TOP STICKY SHELL HEADER BAR (BRAND, IST CLOCK, SESSION STATUS & CONTROLS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the sticky Stock Pulse top header bar without fake taglines,
 *   hardcoded metrics, or tick-storm re-renders:
 *     - Brand mark + "STOCK PULSE" wordmark linking to `DEFAULT_ROUTE`.
 *     - Desktop IST date/clock readout (`formatISTClock` already includes IST)
 *       and live NSE/BSE `MarketSessionPhase` pill.
 *     - Honest feed-status LED reading `connection.connectionStatus` with
 *       `.sp-sonar` pulse ONLY when connected/live, `snapshot.isOpen`, and
 *       `!connection.isFeedStale`.
 *     - Reads `marketStore.getState().lastTickAt` inside the 1s clock tick to
 *       avoid re-rendering the entire header on every quote tick batch.
 *     - `ThemeToggle` from `../SHARED_LIB` and `<ALERT_NOTIFICATION_CENTER />`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `marketStore`, `useConnectionStatus` from `../DATA_HUB`;
 *              `ThemeToggle`, `formatISTClock`, `formatISTDate`,
 *              `getMarketSessionSnapshot` from `../SHARED_LIB`;
 *              `ALERT_NOTIFICATION_CENTER`, `DEFAULT_ROUTE`.
 *   - Exports: `APP_HEADER` (named) and `AppHeaderProps`.
 *   - State:   Local `nowMs` (`useState`) ticked on a 1s interval paused while
 *              tab is hidden.
 *
 * Connected Modules:
 *   - Consumed by: `APP_SHELL.tsx` (19/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20), `NAV_ROUTES.ts` (2/20),
 *                  `MOBILE_DATETIME_BAR.tsx` (5/20), and
 *                  `ALERT_NOTIFICATION_CENTER.tsx` (17/20).
 * ============================================================================
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { marketStore, useConnectionStatus } from "../DATA_HUB";
import {
  formatISTClock,
  formatISTDate,
  getMarketSessionSnapshot,
  type MarketSessionPhase,
  ThemeToggle,
} from "../SHARED_LIB";
import { ACCENT_SWITCHER } from "./ACCENT_SWITCHER";
import { ALERT_NOTIFICATION_CENTER } from "./ALERT_NOTIFICATION_CENTER";
import { DEFAULT_ROUTE } from "./NAV_ROUTES";

export interface AppHeaderProps {
  readonly className?: string;
}

function phaseClassName(phase: MarketSessionPhase): string {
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

function phaseLabel(phase: MarketSessionPhase): string {
  switch (phase) {
    case "continuous":
      return "OPEN";
    case "muhurat-live":
      return "MUHURAT LIVE";
    case "muhurat-tba":
      return "MUHURAT TBA";
    case "pre-open-order-entry":
    case "pre-open-matching":
    case "pre-open-buffer":
      return "PRE-OPEN";
    case "pre-market":
      return "PRE-MARKET";
    case "closing-vwap":
      return "CLOSING";
    case "post-close":
      return "POST-CLOSE";
    case "holiday":
      return "HOLIDAY";
    case "weekend":
      return "WEEKEND";
    default:
      return "CLOSED";
  }
}

/**
 * Sticky top shell bar with Stock Pulse identity, IST clock, session state,
 * theme switch, and diagnostic alert bell.
 */
export function APP_HEADER({ className = "" }: AppHeaderProps) {
  const connection = useConnectionStatus();
  const [clockState, setClockState] = useState<{ nowMs: number; lastTickAt: number | null }>(
    () => ({
      nowMs: Date.now(),
      lastTickAt: marketStore.getState().lastTickAt,
    })
  );

  useEffect(() => {
    let timerId: number | null = null;

    const sample = () => {
      setClockState({
        nowMs: Date.now(),
        lastTickAt: marketStore.getState().lastTickAt,
      });
    };

    const startTimer = () => {
      if (timerId !== null) return;
      timerId = window.setInterval(sample, 1000);
    };

    const stopTimer = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        sample();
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
  }, []);

  const nowDate = new Date(clockState.nowMs);
  const snapshot = getMarketSessionSnapshot(nowDate);
  const connStatus = connection.connectionStatus;
  const isHealthyConn = connStatus === "connected" || connStatus === "live";
  const isSyncing = connStatus === "connecting" || connStatus === "reconnecting";
  const isStale = connection.isFeedStale || connStatus === "stale" || connStatus === "degraded";
  const isLiveOpen = isHealthyConn && snapshot.isOpen && !isStale;

  const statusTone = isLiveOpen
    ? "live"
    : isStale
      ? "stale"
      : isSyncing
        ? "connecting"
        : isHealthyConn
          ? "live"
          : "offline";

  const statusLabel = isLiveOpen
    ? "LIVE"
    : isStale
      ? "STALE"
      : isSyncing
        ? "SYNC"
        : isHealthyConn
          ? "STANDBY"
          : connStatus === "idle"
            ? "IDLE"
            : "OFFLINE";

  const lastTickAgeMs =
    typeof clockState.lastTickAt === "number" && Number.isFinite(clockState.lastTickAt)
      ? Math.max(0, clockState.nowMs - clockState.lastTickAt)
      : null;
  const latencyLabel =
    lastTickAgeMs !== null ? `${Math.round(lastTickAgeMs / 100) / 10}s` : null;

  const phaseTitle =
    snapshot.dayStatus.holiday?.name ??
    snapshot.dayStatus.specialSession?.name ??
    snapshot.casPhase?.label ??
    undefined;

  const statusTitle = connection.availability?.message ?? `Feed status: ${statusLabel}`;

  return (
    <header className={`sp-header ${className}`.trim()}>
      <div className="sp-header__left">
        <Link
          to={DEFAULT_ROUTE}
          className="sp-header__brand"
          aria-label="Stock Pulse home"
        >
          <span className="sp-header__mark" aria-hidden="true">
            SP
          </span>
          <span className="sp-header__wordmark">STOCK PULSE</span>
        </Link>

        <div className="sp-header__clock sp-num">
          <span>{formatISTDate(nowDate)}</span>
          <span aria-hidden="true">·</span>
          <span>{formatISTClock(nowDate)}</span>
        </div>

        <span
          className={`sp-phase-pill ${phaseClassName(snapshot.phase)}`.trim()}
          title={phaseTitle}
        >
          {phaseLabel(snapshot.phase)}
        </span>
      </div>

      <div className="sp-header__right">
        <span
          className={`sp-status-dot sp-status-dot--${statusTone}`}
          title={statusTitle}
        >
          <span
            className={`sp-status-dot__led ${isLiveOpen ? "sp-sonar" : ""}`.trim()}
            aria-hidden="true"
          />
          <span className="sp-num">
            {latencyLabel && isLiveOpen ? `${statusLabel} ${latencyLabel}` : statusLabel}
          </span>
        </span>

        <ACCENT_SWITCHER />
        <ThemeToggle />
        <ALERT_NOTIFICATION_CENTER />
      </div>
    </header>
  );
}
