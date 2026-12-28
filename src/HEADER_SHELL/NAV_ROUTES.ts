// src/HEADER_SHELL/NAV_ROUTES.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/NAV_ROUTES.ts — STEP 04 (FILE 2/20)
 * SINGLE-SOURCE-OF-TRUTH ROUTE DEFINITIONS & PATH MATCHING FOR APP SHELL
 * ============================================================================
 *
 * Single Responsibility:
 *   Define and freeze the 5 primary Stock Pulse navigation routes (`/intraday`,
 *   `/market`, `/stocks`, `/agents`, `/profile`), their typed keys, default
 *   route (`/intraday`), icon identifiers, and deterministic pathname
 *   matching (`isRouteActive`, `resolveNavRoute`) for desktop & mobile navs.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Pathname strings (`string`) from React Router (`useLocation`).
 *   - Exports: `NavRouteKey`, `NavRouteIconName`, `NavRouteItem`,
 *              `DEFAULT_ROUTE`, `NAV_ROUTES`, `NAV_ROUTE_MAP`,
 *              `normalizePathname`, `isRouteActive`, `resolveNavRoute`.
 *   - State:   Pure immutable constants (`Object.freeze`); zero React or
 *              runtime store state.
 *
 * Connected Modules:
 *   - Consumed by: `DESKTOP_NAV.tsx` (7/20), `MOBILE_NAV.tsx` (8/20),
 *                  `APP_SHELL.tsx` (19/20), and `index.ts` (20/20).
 * ============================================================================
 */

export type NavRouteKey =
  | "intraday"
  | "market"
  | "stocks"
  | "agents"
  | "profile";

export type NavRouteIconName =
  | "zap"
  | "layers"
  | "trending-up"
  | "bot"
  | "user";

export interface NavRouteItem {
  readonly key: NavRouteKey;
  readonly path: `/${NavRouteKey}`;
  readonly label: string;
  readonly shortLabel: string;
  readonly ariaLabel: string;
  readonly icon: NavRouteIconName;
  readonly aliases: readonly string[];
}

export const DEFAULT_ROUTE: NavRouteItem["path"] = "/intraday";

const RAW_NAV_ROUTES: readonly NavRouteItem[] = [
  {
    key: "intraday",
    path: "/intraday",
    label: "Intraday",
    shortLabel: "Intraday",
    ariaLabel: "Intraday Booster",
    icon: "zap",
    aliases: ["/", "/intraday-booster"],
  },
  {
    key: "market",
    path: "/market",
    label: "Market",
    shortLabel: "Market",
    ariaLabel: "Market & Option Chain",
    icon: "layers",
    aliases: ["/chain", "/oi", "/heatmap"],
  },
  {
    key: "stocks",
    path: "/stocks",
    label: "Stocks",
    shortLabel: "Stocks",
    ariaLabel: "Stocks & Sectors",
    icon: "trending-up",
    aliases: ["/indices", "/sectors"],
  },
  {
    key: "agents",
    path: "/agents",
    label: "AI Agents",
    shortLabel: "Agents",
    ariaLabel: "AI Trading Agents",
    icon: "bot",
    aliases: ["/ai-agents", "/swing"],
  },
  {
    key: "profile",
    path: "/profile",
    label: "Profile",
    shortLabel: "Profile",
    ariaLabel: "Profile & Journal",
    icon: "user",
    aliases: ["/journal"],
  },
];

export const NAV_ROUTES: readonly NavRouteItem[] = Object.freeze(
  RAW_NAV_ROUTES.map((item) =>
    Object.freeze({
      ...item,
      aliases: Object.freeze([...item.aliases]),
    }),
  ),
);

export const NAV_ROUTE_MAP: Readonly<Record<NavRouteKey, NavRouteItem>> =
  Object.freeze({
    intraday: NAV_ROUTES[0],
    market: NAV_ROUTES[1],
    stocks: NAV_ROUTES[2],
    agents: NAV_ROUTES[3],
    profile: NAV_ROUTES[4],
  });

/**
 * Normalizes a URL pathname by stripping trailing slashes (except root `/`)
 * and collapsing duplicate slashes so route checks stay deterministic.
 */
export function normalizePathname(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed) return "/";
  const withoutQuery = trimmed.split("?")[0]?.split("#")[0] ?? "/";
  const collapsed = withoutQuery.replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.slice(0, -1);
  }
  return collapsed.startsWith("/") ? collapsed : `/${collapsed}`;
}

function matchesPrefix(pathname: string, base: string): boolean {
  if (base === "/") return pathname === "/";
  return pathname === base || pathname.startsWith(`${base}/`);
}

/**
 * Returns true when `pathname` matches the route's primary path, a nested
 * sub-route under it, or one of its registered legacy aliases.
 */
export function isRouteActive(pathname: string, route: NavRouteItem): boolean {
  const normalized = normalizePathname(pathname);
  if (matchesPrefix(normalized, route.path)) return true;
  for (const alias of route.aliases) {
    const cleanAlias = normalizePathname(alias);
    if (matchesPrefix(normalized, cleanAlias)) return true;
  }
  return false;
}

/**
 * Resolves the active `NavRouteItem` for a pathname, falling back to
 * `NAV_ROUTES[0]` (`/intraday`) for root or unknown paths.
 */
export function resolveNavRoute(pathname: string): NavRouteItem {
  const normalized = normalizePathname(pathname);
  for (const route of NAV_ROUTES) {
    if (route.path !== DEFAULT_ROUTE && isRouteActive(normalized, route)) {
      return route;
    }
  }
  return NAV_ROUTES[0];
}
