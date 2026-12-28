// src/HEADER_SHELL/APP_HEADER.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/APP_HEADER.tsx — STEP 04 (FILE 6/20)
 * TOP STICKY SHELL HEADER BAR (BRAND, IST CLOCK, SESSION STATUS & CONTROLS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the sticky Stock Pulse top header bar without fake taglines,
 *   hardcoded metrics, or legacy store/service imports:
 *     - Brand mark + "STOCK PULSE" wordmark linking to `DEFAULT_ROUTE`.
 *     - Desktop IST date/clock readout (`tabular-nums`) and live session phase
 *       pill (`OPEN`, `PRE_OPEN`, `POST_CLOSE`, `CLOSED`, `HOLIDAY`, `SPECIAL`).
 *     - Honest feed-status LED with `.sp-sonar` pulse ONLY when connected,
 *       market phase is `OPEN`, and `!connection.isFeedStale`.
 *     - `ThemeToggle` from `../SHARED_LIB` and `<ALERT_NOTIFICATION_CENTER />`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useConnectionStatus`, `useMarketStoreMeta` from `../DATA_HUB`;
 *              `ThemeToggle`, `formatISTClock`, `formatISTDate`,
 *              `getMarketSessionSnapshot` from `../SHARED_LIB`;
 *              `ALERT_NOTIFICATION_CENTER` from `./ALERT_NOTIFICATION_CENTER`;
 *              `DEFAULT_ROUTE` from `./NAV_ROUTES`.
 *   - Exports: `APP_HEADER` (named) and `AppHeaderProps`.
 *   - State:   Local `nowMs` (`useState`) ticked on a 1s interval + synced on
 *              `visibilitychange`, plus deterministic unmount cleanup.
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
import { useConnectionStatus, useMarketStoreMeta } from "../DATA_HUB";
import {
  formatISTClock,
  formatISTDate,
  getMarketSessionSnapshot,
  type MarketSessionPhase,
  ThemeToggle,
} from "../SHARED_LIB";
import { ALERT_NOTIFICATION_CENTER } from "./ALERT_NOTIFICATION_CENTER";
import { DEFAULT_ROUTE } from "./NAV_ROUTES";

export interface AppHeaderProps {
  readonly className?: string;
}

function phaseClassName(phase: MarketSessionPhase): string {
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

function phaseLabel(phase: MarketSessionPhase): string {
  switch (phase) {
    case "OPEN":
      return "OPEN";
    case "PRE_OPEN":
      return "PRE-OPEN";
    case "POST_CLOSE":
      return "POST-CLOSE";
    case "SPECIAL":
      return "SPECIAL";
    case "HOLIDAY":
      return "HOLIDAY";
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
  const meta = useMarketStoreMeta();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    const timerId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(timerId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const nowDate = new Date(nowMs);
  const snapshot = getMarketSessionSnapshot(nowDate);
  const isLiveOpen =
    connection.status === "connected" &&
    snapshot.phase === "OPEN" &&
    !connection.isFeedStale;

  const statusTone = isLiveOpen
    ? "live"
    : connection.isFeedStale
      ? "stale"
      : connection.status === "connecting"
        ? "connecting"
        : "offline";

  const statusLabel = isLiveOpen
    ? "LIVE"
    : connection.isFeedStale
      ? "STALE"
      : connection.status === "connecting"
        ? "SYNC"
        : "OFFLINE";

  const latencyLabel =
    typeof meta.lastTickAgeMs === "number" && Number.isFinite(meta.lastTickAgeMs)
      ? `${Math.max(0, Math.round(meta.lastTickAgeMs / 100) / 10)}s`
      : null;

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
          <span>STOCK PULSE</span>
        </Link>

        <div className="sp-header__clock sp-num">
          <span>{formatISTDate(nowDate)}</span>
          <span aria-hidden="true">·</span>
          <span>{formatISTClock(nowDate)} IST</span>
        </div>

        <span
          className={`sp-phase-pill ${phaseClassName(snapshot.phase)}`.trim()}
          title={snapshot.reason ?? undefined}
        >
          {phaseLabel(snapshot.phase)}
        </span>
      </div>

      <div className="sp-header__right">
        <span
          className={`sp-status-dot sp-status-dot--${statusTone}`}
          title={connection.lastError ?? `Feed status: ${statusLabel}`}
        >
          <span
            className={`sp-status-dot__led ${isLiveOpen ? "sp-sonar" : ""}`.trim()}
            aria-hidden="true"
          />
          <span className="sp-num">
            {latencyLabel && isLiveOpen ? `${statusLabel} ${latencyLabel}` : statusLabel}
          </span>
        </span>

        <ThemeToggle />
        <ALERT_NOTIFICATION_CENTER />
      </div>
    </header>
  );
}
