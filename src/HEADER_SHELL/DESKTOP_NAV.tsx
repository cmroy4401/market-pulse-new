// src/HEADER_SHELL/DESKTOP_NAV.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/DESKTOP_NAV.tsx — STEP 04 (FILE 7/20)
 * DESKTOP HORIZONTAL PRIMARY NAVIGATION TAB RAIL
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the horizontal desktop/tablet primary navigation bar (`hidden md:flex`
 *   via `.sp-nav-desktop` in `HEADER_SHELL.css`) consuming the single source of
 *   truth `NAV_ROUTES`:
 *     - Maps all 5 canonical routes (`/intraday`, `/market`, `/stocks`,
 *       `/agents`, `/profile`) using React Router `NavLink`.
 *     - Uses `isRouteActive(location.pathname, route)` so legacy aliases and
 *       nested sub-routes highlight the right tab and expose `aria-current="page"`.
 *     - Renders crisp Lucide icons with `aria-hidden="true"` and keyboard-safe
 *       focus handling using `src/STYLES_LIB/` tokens only.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useLocation` & `NavLink` from `react-router-dom`;
 *              `NAV_ROUTES`, `isRouteActive`, `NavRouteIconName` from
 *              `./NAV_ROUTES`.
 *   - Exports: `DESKTOP_NAV` (named) and `DesktopNavProps`.
 *   - State:   Stateless presentation component driven by router pathname.
 *
 * Connected Modules:
 *   - Consumed by: `APP_SHELL.tsx` (19/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20), `NAV_ROUTES.ts` (2/20), and
 *                  `MOBILE_NAV.tsx` (8/20).
 * ============================================================================
 */

import {
  Bot,
  Layers,
  TrendingUp,
  User,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";
import {
  isRouteActive,
  NAV_ROUTES,
  type NavRouteIconName,
} from "./NAV_ROUTES";

export interface DesktopNavProps {
  readonly className?: string;
}

const ROUTE_ICON_MAP: Readonly<Record<NavRouteIconName, LucideIcon>> = {
  zap: Zap,
  layers: Layers,
  "trending-up": TrendingUp,
  bot: Bot,
  user: User,
};

/**
 * Horizontal desktop primary navigation bar mapped from `NAV_ROUTES`.
 */
export function DESKTOP_NAV({ className = "" }: DesktopNavProps) {
  const { pathname } = useLocation();

  return (
    <nav
      aria-label="Primary navigation"
      className={`sp-nav-desktop ${className}`.trim()}
    >
      {NAV_ROUTES.map((route) => {
        const Icon = ROUTE_ICON_MAP[route.icon];
        const active = isRouteActive(pathname, route);

        return (
          <NavLink
            key={route.key}
            to={route.path}
            aria-label={route.ariaLabel}
            aria-current={active ? "page" : undefined}
            className={`sp-nav-desktop__link ${active ? "is-active" : ""}`.trim()}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{route.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
