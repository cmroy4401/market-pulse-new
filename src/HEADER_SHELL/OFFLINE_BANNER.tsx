// src/HEADER_SHELL/OFFLINE_BANNER.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/OFFLINE_BANNER.tsx — STEP 04 (FILE 4/20)
 * ACCESSIBLE CONNECTION, FEED-STALENESS & AVAILABILITY BANNER COMPONENT
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the slim top-shell connection and market-availability banner using
 *   live `DATA_HUB` selectors, `SHARED_LIB` session/chrome primitives, and
 *   pure `BANNER_STATE.ts` classification:
 *     - Reads `useMarketAvailability()` directly (`MarketAvailabilityBanner | null`).
 *     - Calls `dataHubCoordinator.reconnect()` on guarded Retry clicks.
 *     - Refreshes session phase across IST market transitions via
 *       `getNextSessionTransition()`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `dataHubCoordinator`, `useConnectionStatus`,
 *              `useMarketAvailability` from `../DATA_HUB`; session helpers +
 *              `Button` / icons from `../SHARED_LIB`; `resolveShellBannerState`.
 *   - Exports: `OFFLINE_BANNER` (named) and `OfflineBannerProps`.
 *   - State:   Local `isRetrying` flag + `nowMs` updated on session transitions.
 *
 * Connected Modules:
 *   - Consumed by: `APP_SHELL.tsx` (19/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20) & `BANNER_STATE.ts` (3/20).
 * ============================================================================
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  dataHubCoordinator,
  useConnectionStatus,
  useMarketAvailability,
} from "../DATA_HUB";
import {
  AlertTriangleIcon,
  Button,
  getMarketSessionSnapshot,
  getNextSessionTransition,
  RefreshIcon,
} from "../SHARED_LIB";
import { resolveShellBannerState } from "./BANNER_STATE";

export interface OfflineBannerProps {
  readonly className?: string;
}

/**
 * Slim accessible banner shown only when `resolveShellBannerState` returns
 * a non-`none` connection or backend availability condition.
 */
export function OFFLINE_BANNER({ className = "" }: OfflineBannerProps) {
  const connection = useConnectionStatus();
  const availability = useMarketAvailability();
  const [isRetrying, setIsRetrying] = useState(false);
  const [phaseTickMs, setPhaseTickMs] = useState<number>(() => Date.now());
  const mountedRef = useRef(true);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const next = getNextSessionTransition(new Date(phaseTickMs));
    const waitMs = next ? Math.max(1_000, Math.min(next.msUntil + 250, 3_600_000)) : 60_000;
    const timer = window.setTimeout(() => {
      if (mountedRef.current) {
        setPhaseTickMs(Date.now());
      }
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [phaseTickMs]);

  const handleRetry = useCallback(() => {
    if (isRetrying) return;
    setIsRetrying(true);
    try {
      dataHubCoordinator.reconnect();
    } catch {
      // Coordinator may reject when stopped; keep UI resilient.
    } finally {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setIsRetrying(false);
        }
      }, 1500);
    }
  }, [isRetrying]);

  const sessionSnapshot = getMarketSessionSnapshot(new Date(phaseTickMs));
  const banner = resolveShellBannerState({
    connection,
    availabilityBanner: availability,
    sessionPhase: sessionSnapshot.phase,
  });

  if (banner.kind === "none") {
    return null;
  }

  const toneClass =
    banner.tone === "error"
      ? "sp-banner--error"
      : banner.tone === "warn"
        ? "sp-banner--warn"
        : "";

  const ariaRole = banner.tone === "error" ? "alert" : "status";

  return (
    <div
      role={ariaRole}
      aria-live={banner.tone === "error" ? "assertive" : "polite"}
      data-banner-kind={banner.kind}
      className={`sp-banner ${toneClass} ${className}`.trim()}
    >
      <div className="sp-banner__content">
        <AlertTriangleIcon size={15} />
        <p className="sp-banner__copy" title={banner.message}>
          <span className="sp-banner__title">{banner.title}:</span>
          <span>{banner.message}</span>
        </p>
      </div>

      {banner.retryable ? (
        <Button
          size="XS"
          intent="secondary"
          disabled={isRetrying}
          onClick={handleRetry}
          aria-label="Reconnect market feed"
        >
          <RefreshIcon size={13} />
          <span>{isRetrying ? "Reconnecting" : "Retry"}</span>
        </Button>
      ) : null}
    </div>
  );
}
