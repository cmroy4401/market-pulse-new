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
 *     - Subscribes to `useConnectionStatus`, `useMarketAvailability`, and
 *       `dataHubCoordinator` (zero legacy store/service imports).
 *     - Evaluates `getMarketSessionSnapshot()` so closed-market hours do not
 *       trigger false offline/stale alarms.
 *     - Emits `role="alert"` for error banners and `role="status"` for
 *       informational/warning states, with a guarded retry/reconnect button
 *       that prevents overlapping reconnect requests.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Live `ConnectionSummary` & `MarketAvailabilityBanner` from
 *              `../DATA_HUB`; session snapshot + `Button` / icons from
 *              `../SHARED_LIB`; `resolveShellBannerState` from `./BANNER_STATE`.
 *   - Exports: `OFFLINE_BANNER` (named) and `OfflineBannerProps`.
 *   - State:   Local `isRetrying` boolean (`useState`) + `isMountedRef`
 *              cleanup guard.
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

  const handleRetry = useCallback(() => {
    if (isRetrying) return;
    setIsRetrying(true);
    try {
      void dataHubCoordinator.reconnectDataHub();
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

  const sessionSnapshot = getMarketSessionSnapshot(new Date());
  const banner = resolveShellBannerState({
    connection,
    availabilityBanner: availability.banner,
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
        <p className="sp-banner__copy">
          <span className="sp-banner__title">{banner.title}:</span>
          <span>{banner.message}</span>
        </p>
      </div>

      {banner.retryable ? (
        <Button
          size="xs"
          variant="secondary"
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
