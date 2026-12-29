// src/HEADER_SHELL/APP_SHELL.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/APP_SHELL.tsx — STEP 04 (FILE 19/20)
 * MASTER STOCK PULSE APPLICATION SHELL (HEADER, BANNERS, INDICES & NAVS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Assemble the persistent Stock Pulse layout shell around route `children`:
 *     - Imports `./HEADER_SHELL.css` once for the shell grid, safe-area
 *       spacing, sonar pulse, ticker marquee, and error-boundary card.
 *     - Renders sticky top chrome (`APP_HEADER`, `OFFLINE_BANNER`,
 *       `MOBILE_DATETIME_BAR`, `DESKTOP_NAV`) plus route-aware indices strip
 *       (`INDICES_GRID` on `/` or `/intraday`; `INDICES_TICKER` on all other
 *       tabs).
 *     - Wraps `children` inside `<main>` + `SHELL_ERROR_BOUNDARY` keyed by
 *       `location.pathname` so a single-tab error never kills header/nav,
 *       and renders `MOBILE_NAV` at the bottom on mobile viewports.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useLocation` from `react-router-dom`; `ReactNode` from
 *              `react`; `./HEADER_SHELL.css`, `./NAV_ROUTES`, `./APP_HEADER`,
 *              `./OFFLINE_BANNER`, `./MOBILE_DATETIME_BAR`, `./DESKTOP_NAV`,
 *              `./INDICES_GRID`, `./INDICES_TICKER`, `./MOBILE_NAV`, and
 *              `./SHELL_ERROR_BOUNDARY`.
 *   - Exports: `APP_SHELL` (named) and `AppShellProps`.
 *   - State:   Stateless shell layout driven by router location & callbacks.
 *
 * Connected Modules:
 *   - Consumed by: `index.ts` (20/20) and root `src/App.tsx`.
 * ============================================================================
 */

import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import "./HEADER_SHELL.css";
import { APP_HEADER } from "./APP_HEADER";
import { DESKTOP_NAV } from "./DESKTOP_NAV";
import { INDICES_GRID } from "./INDICES_GRID";
import { INDICES_TICKER } from "./INDICES_TICKER";
import { MOBILE_DATETIME_BAR } from "./MOBILE_DATETIME_BAR";
import { MOBILE_NAV } from "./MOBILE_NAV";
import { isRouteActive, NAV_ROUTE_MAP, normalizePathname } from "./NAV_ROUTES";
import { OFFLINE_BANNER } from "./OFFLINE_BANNER";
import { SHELL_ERROR_BOUNDARY } from "./SHELL_ERROR_BOUNDARY";

export interface AppShellProps {
  readonly children: ReactNode;
  readonly onSelectIndex?: (symbol: string) => void;
  readonly onBoundaryReset?: () => void;
  readonly className?: string;
}

/**
 * Master responsive application shell wrapping active route content.
 */
export function APP_SHELL({
  children,
  onSelectIndex,
  onBoundaryReset,
  className = "",
}: AppShellProps) {
  const { pathname } = useLocation();
  const normalizedPath = normalizePathname(pathname);
  const showIntradayGrid = isRouteActive(normalizedPath, NAV_ROUTE_MAP.intraday);
  const isChartRoute = normalizedPath.startsWith("/chart");

  return (
    <div className={`sp-shell ${className}`.trim()}>
      <div className="sp-shell__sticky-top">
        <APP_HEADER />
        <OFFLINE_BANNER />
        {!isChartRoute ? <MOBILE_DATETIME_BAR /> : null}
        <DESKTOP_NAV />
      </div>

      <div className="sp-shell__indices-slot">
        {showIntradayGrid ? (
          <INDICES_GRID onSelectIndex={onSelectIndex} />
        ) : !isChartRoute ? (
          <INDICES_TICKER onSelectIndex={onSelectIndex} />
        ) : null}
      </div>

      <main className={`sp-shell__main${isChartRoute ? " sp-shell__main--chart" : ""}`}>
        <SHELL_ERROR_BOUNDARY
          resetKey={normalizedPath}
          onReset={onBoundaryReset}
        >
          {children}
        </SHELL_ERROR_BOUNDARY>
      </main>

      <MOBILE_NAV />
    </div>
  );
}
