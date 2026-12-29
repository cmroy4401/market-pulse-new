// src/App.tsx
/**
 * ============================================================================
 * FILE: src/App.tsx
 * ROOT STOCK PULSE APPLICATION ROUTER (100% MODULAR CUTOVER)
 * ============================================================================
 *
 * Single Responsibility:
 *   Mount the unified Stock Pulse workspace powered exclusively by the
 *   upgraded modular layers (`DATA_HUB`, `SHARED_LIB`, `STYLES_LIB`,
 *   `STRATEGIES_LIB`, `HEADER_SHELL`, `INTRADAY_BOOSTER`, `STOCKS_TAB`,
 *   `CHART_PAGE`, `PROFILE_PAGE`, `AI_AGENTS`, and the rewired Market Tab):
 *     - Boots `startDataHub()` and `startHealthMonitor()` with clean teardown.
 *     - Connects `sp:health-heal` → `dataHubCoordinator.reconnect()` +
 *       `refreshNow()` for safe one-click self-healing.
 *     - Connects `sp:open-chart` (from Market Tab FlowPopup) and all tab
 *       `onOpenChart` callbacks cleanly to `/chart?symbol=...`.
 *     - Links `PROFILE_PAGE` (`onOpenOnChart`) directly into `CHART_PAGE`
 *       with the `journalTradeMarker` overlay.
 *     - Lazy-loads every tab chunk for fast mobile/PC initial load.
 *     - Supports legacy standalone `?chart=SYMBOL` deep-links.
 * ============================================================================
 */

import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import {
  BrowserRouter as Router,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  HEALTH_TOAST,
  startHealthMonitor,
} from "./AI_AGENTS";
import type { ChartTimeframe } from "./CHART_PAGE";
import {
  dataHubCoordinator,
  startDataHub,
} from "./DATA_HUB";
import {
  APP_SHELL,
  DEFAULT_ROUTE,
  OFFLINE_BANNER,
  SHELL_ERROR_BOUNDARY,
} from "./HEADER_SHELL";
import type {
  BoosterJournalDraft,
  BoosterOpenChartPayload,
} from "./INTRADAY_BOOSTER";
import type { JournalTradeRecord } from "./PROFILE_PAGE";

// Lazy-load every main page chunk so first paint stays ultra-fast on mobile & PC.
const IntradayBoosterPage = lazy(() =>
  import("./INTRADAY_BOOSTER").then((m) => ({ default: m.INTRADAY_BOOSTER })),
);
const MarketSectorFlow = lazy(() =>
  import("./pages/market/MarketFlowPage").then((m) => ({
    default: m.MarketSectorFlow,
  })),
);
const StocksTabPage = lazy(() =>
  import("./STOCKS_TAB").then((m) => ({ default: m.STOCKS_TAB })),
);
const AiAgentsPage = lazy(() =>
  import("./AI_AGENTS").then((m) => ({ default: m.AI_AGENTS_PAGE })),
);
const ProfilePage = lazy(() =>
  import("./PROFILE_PAGE").then((m) => ({ default: m.PROFILE_PAGE })),
);
const ChartPage = lazy(() =>
  import("./CHART_PAGE").then((m) => ({ default: m.CHART_PAGE })),
);

const VALID_TIMEFRAMES = new Set<ChartTimeframe>([
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
  "4h",
  "1d",
  "1w",
]);

function toChartTimeframe(raw?: string | null): ChartTimeframe | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toLowerCase() as ChartTimeframe;
  return VALID_TIMEFRAMES.has(clean) ? clean : undefined;
}

const PageLoader = () => (
  <div
    className="flex h-full min-h-[40vh] w-full items-center justify-center text-sm"
    style={{ color: "var(--text-muted, #94a3b8)" }}
    role="status"
  >
    Loading…
  </div>
);

interface ChartRouteProps {
  readonly journalMarker: JournalTradeRecord | null;
  readonly onClearJournalMarker: () => void;
}

function ChartRoute({ journalMarker, onClearJournalMarker }: ChartRouteProps) {
  const [params] = useSearchParams();
  const rawSym = params.get("symbol") || params.get("chart") || "NIFTY";
  const initialSymbol = rawSym.trim().toUpperCase() || "NIFTY";
  const initialTimeframe = toChartTimeframe(params.get("tf"));

  return (
    <ChartPage
      initialSymbol={initialSymbol}
      initialTimeframe={initialTimeframe}
      journalTradeMarker={
        journalMarker && journalMarker.symbol === initialSymbol
          ? journalMarker
          : null
      }
      onClearJournalMarker={onClearJournalMarker}
    />
  );
}

function AppRoutes() {
  const navigate = useNavigate();
  const [journalMarker, setJournalMarker] =
    useState<JournalTradeRecord | null>(null);

  const openChartBySymbol = useCallback(
    (symbol: string, timeframe?: string) => {
      const clean = symbol.trim().toUpperCase();
      if (!clean) return;
      const tf = toChartTimeframe(timeframe);
      const q = new URLSearchParams({ symbol: clean });
      if (tf) q.set("tf", tf);
      navigate(`/chart?${q.toString()}`);
    },
    [navigate],
  );

  const handleBoosterOpenChart = useCallback(
    (payload: BoosterOpenChartPayload) => {
      setJournalMarker(null);
      openChartBySymbol(payload.symbol, payload.timeframe);
    },
    [openChartBySymbol],
  );

  const handleLogToJournal = useCallback(
    (draft: BoosterJournalDraft) => {
      navigate("/profile", { state: { journalDraft: draft } });
    },
    [navigate],
  );

  const handleInspectAi = useCallback(
    (symbol: string) => {
      navigate("/agents", { state: { focusSymbol: symbol } });
    },
    [navigate],
  );

  const handleOpenTradeOnChart = useCallback(
    (trade: JournalTradeRecord) => {
      setJournalMarker(trade);
      openChartBySymbol(trade.symbol, "5m");
    },
    [openChartBySymbol],
  );

  const handleClearJournalMarker = useCallback(() => {
    setJournalMarker(null);
  }, []);

  // Listen to decoupled `sp:open-chart` events emitted by Market Tab FlowPopup.
  useEffect(() => {
    const onOpenChartEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ symbol?: string }>).detail;
      if (detail?.symbol) {
        setJournalMarker(null);
        openChartBySymbol(detail.symbol);
      }
    };
    window.addEventListener("sp:open-chart", onOpenChartEvent);
    return () => window.removeEventListener("sp:open-chart", onOpenChartEvent);
  }, [openChartBySymbol]);

  return (
    <APP_SHELL
      onSelectIndex={(symbol) => {
        setJournalMarker(null);
        openChartBySymbol(symbol);
      }}
    >
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Navigate to={DEFAULT_ROUTE} replace />} />
          <Route
            path="/intraday"
            element={
              <IntradayBoosterPage
                onOpenChart={handleBoosterOpenChart}
                onLogToJournal={handleLogToJournal}
                onInspectAi={handleInspectAi}
              />
            }
          />
          <Route path="/market" element={<MarketSectorFlow />} />
          <Route
            path="/stocks"
            element={
              <StocksTabPage
                onOpenChart={(sym) => {
                  setJournalMarker(null);
                  openChartBySymbol(sym);
                }}
              />
            }
          />
          <Route path="/agents" element={<AiAgentsPage />} />
          <Route
            path="/profile"
            element={<ProfilePage onOpenOnChart={handleOpenTradeOnChart} />}
          />
          <Route
            path="/chart"
            element={
              <ChartRoute
                journalMarker={journalMarker}
                onClearJournalMarker={handleClearJournalMarker}
              />
            }
          />
          <Route path="*" element={<Navigate to={DEFAULT_ROUTE} replace />} />
        </Routes>
      </Suspense>
    </APP_SHELL>
  );
}

export default function App() {
  const searchParams =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;
  const standaloneChartSymbol = searchParams?.get("chart");

  useEffect(() => {
    const stopHub = startDataHub();
    const stopHealth = startHealthMonitor();

    const onHealthHeal = () => {
      try {
        dataHubCoordinator.reconnect();
        void dataHubCoordinator.refreshNow();
      } catch {
        // Ignore reconnect errors inside heal hook.
      }
    };
    window.addEventListener("sp:health-heal", onHealthHeal);

    return () => {
      window.removeEventListener("sp:health-heal", onHealthHeal);
      stopHealth();
      stopHub();
    };
  }, []);

  if (standaloneChartSymbol) {
    const cleanSym = standaloneChartSymbol.trim().toUpperCase() || "NIFTY";
    const tf = toChartTimeframe(searchParams?.get("tf"));
    return (
      <div
        className="flex flex-col overflow-hidden"
        style={{ height: "100dvh", width: "100vw", background: "var(--bg)" }}
      >
        <OFFLINE_BANNER />
        <div className="min-h-0 flex-1 overflow-auto">
          <SHELL_ERROR_BOUNDARY resetKey={cleanSym}>
            <Suspense fallback={<PageLoader />}>
              <ChartPage initialSymbol={cleanSym} initialTimeframe={tf} />
            </Suspense>
          </SHELL_ERROR_BOUNDARY>
        </div>
        <HEALTH_TOAST />
      </div>
    );
  }

  return (
    <Router>
      <AppRoutes />
      <HEALTH_TOAST />
    </Router>
  );
}