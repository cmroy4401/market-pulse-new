// src/HEADER_SHELL/MOBILE_NAV.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/MOBILE_NAV.tsx — STEP 04 (FILE 8/20)
 * MOBILE FIXED BOTTOM NAVIGATION DOCK WITH SAFE-AREA & TOUCH TARGETS
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the mobile-only (`md:hidden`) bottom navigation dock consuming the
 *   single source of truth `NAV_ROUTES`:
 *     - Maps all 5 canonical routes (`/intraday`, `/market`, `/stocks`,
 *       `/agents`, `/profile`) using React Router `NavLink`.
 *     - Applies `isRouteActive(location.pathname, route)` for active tab
 *       highlighting, `aria-current="page"`, and safe-area bottom inset
 *       spacing via `.sp-nav-mobile` in `HEADER_SHELL.css`.
 *     - Preserves >= 44x44px ergonomic touch targets with zero legacy store,
 *       theme, or duplicate chrome imports.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useLocation` & `NavLink` from `react-router-dom`;
 *              `NAV_ROUTES`, `isRouteActive`, `NavRouteIconName` from
 *              `./NAV_ROUTES`.
 *   - Exports: `MOBILE_NAV` (named) and `MobileNavProps`.
 *   - State:   Stateless presentation component driven by router pathname.
 *
 * Connected Modules:
 *   - Consumed by: `APP_SHELL.tsx` (19/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20), `NAV_ROUTES.ts` (2/20), and
 *                  `DESKTOP_NAV.tsx` (7/20).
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

export interface MobileNavProps {
  readonly className?: string;
}

const MOBILE_ICON_MAP: Readonly<Record<NavRouteIconName, LucideIcon>> = {
  zap: Zap,
  layers: Layers,
  "trending-up": TrendingUp,
  bot: Bot,
  user: User,
};

/**
 * Fixed mobile bottom dock with safe-area padding and >= 44px touch targets.
 */
export function MOBILE_NAV({ className = "" }: MobileNavProps) {
  const { pathname } = useLocation();

  return (
    <nav
      aria-label="Mobile primary navigation"
      className={`sp-nav-mobile ${className}`.trim()}
    >
      {NAV_ROUTES.map((route) => {
        const Icon = MOBILE_ICON_MAP[route.icon];
        const active = isRouteActive(pathname, route);

        return (
          <NavLink
            key={route.key}
            to={route.path}
            aria-label={route.ariaLabel}
            aria-current={active ? "page" : undefined}
            className={`sp-nav-mobile__link ${active ? "is-active" : ""}`.trim()}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{route.shortLabel}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
