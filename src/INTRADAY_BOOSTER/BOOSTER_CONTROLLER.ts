// src/INTRADAY_BOOSTER/BOOSTER_CONTROLLER.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/BOOSTER_CONTROLLER.ts — STEP 07 (FILE 08/20)
 * REACTIVE DATA, SCAN, TRAIL & FILTER CONTROLLER HOOK
 * ============================================================================
 *
 * Single Responsibility:
 *   Orchestrate live `DATA_HUB` feeds, throttled mover ranking, batched
 *   candle + option-chain scanning via `STRATEGIES_LIB`, persistent trail /
 *   re-entry discipline state, and filter controls inside a single
 *   React 19 StrictMode-safe hook (`useIntradayBooster`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useMarketStore`, `useConnectionStatus`, `loadCachedCandles`,
 *              `getCachedOptionChainBundle`, `getCachedMarketAnalytics`,
 *              `isOptionEligibleSymbol`, `optionChainService` from
 *              `../DATA_HUB`; `getMarketSessionSnapshot` from `../SHARED_LIB`.
 *   - Exports: `useIntradayBooster`, `buildJournalDraftFromSetup`.
 *   - State:   Throttled quotes snapshot, scanned setups map, trail map,
 *              active filters, scan progress, and cancellation generation ID.
 *
 * Connected Modules:
 *   - Upstream:   `../DATA_HUB`, `../SHARED_LIB`, `BOOSTER_CONFIG.ts`,
 *                 `BOOSTER_TYPES.ts`, `MOVERS_RANKER.ts`, `SETUP_ENGINE.ts`,
 *                 `TRAIL_REENTRY_TRACKER.ts`.
 *   - Downstream: `INTRADAY_BOOSTER.tsx`.
 * ============================================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getCachedMarketAnalytics,
  getCachedOptionChainBundle,
  isOptionEligibleSymbol,
  loadCachedCandles,
  optionChainService,
  useConnectionStatus,
  useMarketStore,
  type Quote,
} from "../DATA_HUB";
import { getMarketSessionSnapshot } from "../SHARED_LIB";
import type { TradeSide } from "../STRATEGIES_LIB";
import {
  BOOSTER_CONFIG,
  BOOSTER_DEFAULT_FILTERS,
  BOOSTER_INDEX_OPTION_SET,
} from "./BOOSTER_CONFIG";
import type {
  BoosterDeskState,
  BoosterFilters,
  BoosterJournalDraft,
  BoosterLane,
  BoosterScanProgress,
  BoosterSetupCard,
  TrailEntryState,
} from "./BOOSTER_TYPES";
import {
  rankIntradayMovers,
  selectScanCandidateSymbols,
} from "./MOVERS_RANKER";
import {
  bucketBoosterSetups,
  evaluateSymbolSetups,
  filterSetups,
} from "./SETUP_ENGINE";
import {
  clearTrailKey,
  loadTrailStore,
  recordTrailAttemptClosed,
  saveTrailStore,
  updateTrailPeak,
} from "./TRAIL_REENTRY_TRACKER";

function useThrottledValue<T>(value: T, intervalMs: number): T {
  const [throttled, setThrottled] = useState<T>(value);
  const lastUpdatedRef = useRef<number>(Date.now());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const elapsed = Date.now() - lastUpdatedRef.current;
    if (elapsed >= intervalMs) {
      lastUpdatedRef.current = Date.now();
      setThrottled(value);
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      lastUpdatedRef.current = Date.now();
      setThrottled(value);
      timerRef.current = null;
    }, Math.max(50, intervalMs - elapsed));
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [value, intervalMs]);

  return throttled;
}

const SESSION_PHASE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  continuous: "Market Open",
  "pre-market": "Pre-Market",
  "pre-open-order-entry": "Pre-Open",
  "pre-open-matching": "Pre-Open Match",
  "pre-open-buffer": "Opening Soon",
  "closing-vwap": "Closing VWAP",
  "post-close": "Post-Close",
  "after-hours": "After Hours",
  "muhurat-live": "Muhurat Live",
  "muhurat-tba": "Muhurat TBA",
  holiday: "Holiday",
  weekend: "Weekend",
});

export function buildJournalDraftFromSetup(
  setup: BoosterSetupCard,
): BoosterJournalDraft {
  const isOpt = setup.lane !== "CASH_EQ";
  const segment =
    setup.lane === "INDEX_OPT"
      ? "INDEX_OPTION"
      : setup.lane === "STOCK_OPT"
        ? "STOCK_OPTION"
        : "EQUITY_INTRADAY";

  const hasOptPlan = isOpt && setup.riskPlan.optionPlan !== null;
  const entryPrice = hasOptPlan
    ? setup.riskPlan.entry
    : setup.primarySignal.entry;
  const slPrice = hasOptPlan
    ? setup.riskPlan.sl
    : setup.primarySignal.protectedSl;
  const targetPrice = hasOptPlan
    ? (setup.riskPlan.targets[0] ?? null)
    : (setup.primarySignal.targets[0]?.price ?? null);

  const noteParts = [
    `Intraday Booster (${setup.timeframe})`,
    `Regime: ${setup.regime}`,
    `Conf: ${setup.confidence}%`,
    `R:R ${setup.riskPlan.rr.toFixed(2)}`,
  ];
  if (setup.primarySignal.reasons.length > 0) {
    noteParts.push(setup.primarySignal.reasons[0]);
  }

  return {
    symbol: setup.symbol,
    segment,
    side: isOpt ? "LONG" : setup.direction,
    entryPrice,
    slPrice,
    targetPrice,
    strategyId: setup.primarySignal.id,
    strategyName: setup.primarySignal.name,
    strike: isOpt ? (setup.optionPick?.strike ?? null) : null,
    optionType: isOpt ? (setup.optionPick?.optionSide ?? null) : null,
    expiry: isOpt ? (setup.optionPick?.expiry ?? null) : null,
    lotSize: isOpt ? (setup.optionPick?.lotSize ?? null) : null,
    notes: noteParts.join(" · "),
  };
}

export function useIntradayBooster(options?: {
  readonly capitalInr?: number;
  readonly riskPerTradePct?: number;
}): BoosterDeskState {
  const capitalInr = options?.capitalInr ?? BOOSTER_CONFIG.defaultCapitalInr;
  const riskPerTradePct =
    options?.riskPerTradePct ?? BOOSTER_CONFIG.defaultRiskPerTradePct;

  const rawQuotes = useMarketStore((s) => s.quotes);
  const rawAtm = useMarketStore((s) => s.atmPremiums);
  const quotesCount = useMarketStore((s) => s.quotesCount);
  const connection = useConnectionStatus();

  const quotes = useThrottledValue(rawQuotes, BOOSTER_CONFIG.quoteThrottleMs);
  const atmPremiums = useThrottledValue(rawAtm, BOOSTER_CONFIG.quoteThrottleMs);

  const [filters, setFiltersState] = useState<BoosterFilters>(
    BOOSTER_DEFAULT_FILTERS,
  );
  const [rawSetups, setRawSetups] = useState<readonly BoosterSetupCard[]>([]);
  const [scan, setScan] = useState<BoosterScanProgress>({
    scanning: false,
    totalSymbols: 0,
    completedSymbols: 0,
    lastScanAtMs: null,
    failedSymbols: [],
  });

  const initialTrailRef = useRef(loadTrailStore());
  const [trailEntries, setTrailEntries] = useState<
    Readonly<Record<string, TrailEntryState>>
  >(initialTrailRef.current.entries);
  const [storageFallbackActive, setStorageFallbackActive] = useState<boolean>(
    initialTrailRef.current.storageFallbackActive,
  );

  const trailEntriesRef = useRef(trailEntries);
  trailEntriesRef.current = trailEntries;
  const quotesRef = useRef<Readonly<Record<string, Quote>>>(quotes);
  quotesRef.current = quotes;
  const atmRef = useRef(atmPremiums);
  atmRef.current = atmPremiums;

  const runIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
    };
  }, []);

  const sessionSnap = useMemo(() => {
    const now = Date.now();
    return getMarketSessionSnapshot(now);
  }, [quotes, connection.lastTickAt]);

  const isMarketOpen = connection.marketOpen ?? sessionSnap.isOpen;
  const sessionPhaseLabel =
    SESSION_PHASE_LABELS[sessionSnap.phase] ??
    (isMarketOpen ? "Market Open" : "Market Closed");

  const movers = useMemo(() => rankIntradayMovers(quotes), [quotes]);

  const persistTrail = useCallback(
    (next: Readonly<Record<string, TrailEntryState>>) => {
      setTrailEntries(next);
      trailEntriesRef.current = next;
      const ok = saveTrailStore(next);
      if (!ok) setStorageFallbackActive(true);
    },
    [],
  );

  const runScan = useCallback(async () => {
    const currentRunId = ++runIdRef.current;
    const snapQuotes = quotesRef.current;
    const snapAtm = atmRef.current;
    const rankedMovers = rankIntradayMovers(snapQuotes);
    const { indexSymbols, stockSymbols } = selectScanCandidateSymbols(
      snapQuotes,
      rankedMovers,
      BOOSTER_CONFIG.maxStockScanCandidates,
    );
    const targets = [...indexSymbols, ...stockSymbols];

    if (targets.length === 0) {
      if (mountedRef.current && runIdRef.current === currentRunId) {
        setRawSetups([]);
        setScan({
          scanning: false,
          totalSymbols: 0,
          completedSymbols: 0,
          lastScanAtMs: Date.now(),
          failedSymbols: [],
        });
      }
      return;
    }

    if (mountedRef.current && runIdRef.current === currentRunId) {
      setScan((prev) => ({
        ...prev,
        scanning: true,
        totalSymbols: targets.length,
        completedSymbols: 0,
        failedSymbols: [],
      }));
    }

    const collected: BoosterSetupCard[] = [];
    const failed: string[] = [];
    let completed = 0;

    const scanOne = async (symbol: string): Promise<void> => {
      try {
        const quote = quotesRef.current[symbol];
        if (!quote || !Number.isFinite(quote.ltp) || quote.ltp <= 0) {
          return;
        }
        const needChain =
          BOOSTER_INDEX_OPTION_SET.has(symbol) ||
          isOptionEligibleSymbol(symbol);

        const candlePromise = loadCachedCandles(symbol, {
          interval: BOOSTER_CONFIG.scanTimeframe,
          stitched: true,
        });

        // Prefetch option chain bundle without failing the candle scan if unavailable.
        const chainPromise = needChain
          ? optionChainService
              .prefetchSymbolChain(symbol)
              .catch(() => getCachedOptionChainBundle(symbol))
          : Promise.resolve(null);

        const [series, bundle] = await Promise.all([candlePromise, chainPromise]);
        if (!mountedRef.current || runIdRef.current !== currentRunId) return;

        const analytics =
          bundle?.analytics ?? getCachedMarketAnalytics(symbol) ?? null;
        const atmSnapshot = snapAtm[symbol] ?? atmRef.current[symbol] ?? null;

        const cards = evaluateSymbolSetups({
          symbol,
          candles: series.candles,
          spotLtp: quote.ltp,
          spotChangePct:
            typeof quote.changePct === "number" &&
            Number.isFinite(quote.changePct)
              ? quote.changePct
              : null,
          bundle,
          atmSnapshot,
          analytics,
          trailEntries: trailEntriesRef.current,
          timeframe: BOOSTER_CONFIG.scanTimeframe,
          capitalInr,
          riskPerTradePct,
          nowMs: Date.now(),
        });

        collected.push(...cards);
      } catch {
        failed.push(symbol);
      } finally {
        completed += 1;
        if (mountedRef.current && runIdRef.current === currentRunId) {
          setScan((prev) => ({
            ...prev,
            completedSymbols: completed,
          }));
        }
      }
    };

    const concurrency = Math.max(1, BOOSTER_CONFIG.scanConcurrency);
    for (let i = 0; i < targets.length; i += concurrency) {
      if (!mountedRef.current || runIdRef.current !== currentRunId) return;
      const batch = targets.slice(i, i + concurrency);
      await Promise.all(batch.map((sym) => scanOne(sym)));
    }

    if (!mountedRef.current || runIdRef.current !== currentRunId) return;

    // Update trailing peak prices for any active setups with real live quotes.
    let nextTrail = trailEntriesRef.current;
    const nowMs = Date.now();
    for (const card of collected) {
      const isOpt = card.lane !== "CASH_EQ";
      const livePrice = isOpt ? card.optionPick?.ltp ?? null : card.spotLtp;
      if (livePrice !== null && livePrice > 0) {
        nextTrail = updateTrailPeak(nextTrail, {
          symbol: card.symbol,
          side: card.direction,
          lane: card.lane,
          strike: card.optionPick?.strike ?? null,
          entryPrice: card.riskPlan.entry,
          livePrice,
          isOptionPremium: isOpt,
          nowMs,
        });
      }
    }
    if (nextTrail !== trailEntriesRef.current) {
      persistTrail(nextTrail);
    }

    setRawSetups(collected);
    setScan({
      scanning: false,
      totalSymbols: targets.length,
      completedSymbols: completed,
      lastScanAtMs: nowMs,
      failedSymbols: failed,
    });
  }, [capitalInr, persistTrail, riskPerTradePct]);

  // Trigger initial scan once quotes arrive, then periodic re-scan while open.
  const hasScannedRef = useRef(false);
  useEffect(() => {
    if (quotesCount === 0) return;
    if (!hasScannedRef.current) {
      hasScannedRef.current = true;
      void runScan();
    }
  }, [quotesCount, runScan]);

  useEffect(() => {
    if (!isMarketOpen) return;
    const id = setInterval(() => {
      void runScan();
    }, BOOSTER_CONFIG.autoScanIntervalMs);
    return () => clearInterval(id);
  }, [isMarketOpen, runScan]);

  // Re-evaluate trail status flags cleanly when user updates trail state.
  const setupsWithLiveTrail = useMemo(() => {
    const nowMs = Date.now();
    return rawSetups.map((card) => {
      const key = `${card.symbol}:${card.lane}:${card.direction}`;
      const state = trailEntries[key] ?? null;
      const attemptsToday = state?.attemptsToday ?? 0;
      const cooldownUntilMs = state?.cooldownUntilMs ?? null;
      const cooldownRemainingMs =
        cooldownUntilMs !== null && cooldownUntilMs > nowMs
          ? cooldownUntilMs - nowMs
          : 0;
      const isInCooldown = cooldownRemainingMs > 0;
      const isExhausted =
        attemptsToday >= BOOSTER_CONFIG.maxAttemptsPerSideDay;

      let stage = card.stage;
      if (isExhausted) stage = "EXHAUSTED";
      else if (isInCooldown) stage = "COOLDOWN";

      return {
        ...card,
        stage,
        trail: {
          state,
          peakPrice: state?.peakPrice ?? null,
          trailStop: state?.trailStop ?? null,
          attemptsToday,
          maxAttemptsPerDay: BOOSTER_CONFIG.maxAttemptsPerSideDay,
          isInCooldown,
          cooldownRemainingMs,
          isExhausted,
        },
      };
    });
  }, [rawSetups, trailEntries]);

  const filteredSetups = useMemo(
    () => filterSetups(setupsWithLiveTrail, filters),
    [setupsWithLiveTrail, filters],
  );

  const buckets = useMemo(
    () => bucketBoosterSetups(filteredSetups),
    [filteredSetups],
  );

  const setFilters = useCallback((patch: Partial<BoosterFilters>) => {
    setFiltersState((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetFilters = useCallback(() => {
    setFiltersState(BOOSTER_DEFAULT_FILTERS);
  }, []);

  const recordAttemptClosed = useCallback(
    (setup: BoosterSetupCard) => {
      const next = recordTrailAttemptClosed(trailEntriesRef.current, {
        symbol: setup.symbol,
        side: setup.direction,
        lane: setup.lane,
        strike: setup.optionPick?.strike ?? null,
      });
      persistTrail(next);
    },
    [persistTrail],
  );

  const resetSymbolTrail = useCallback(
    (symbol: string, side: TradeSide, lane: BoosterLane) => {
      const next = clearTrailKey(trailEntriesRef.current, symbol, side, lane);
      persistTrail(next);
    },
    [persistTrail],
  );

  const refreshNow = useCallback(() => {
    void runScan();
  }, [runScan]);

  return {
    totalTracked: quotesCount,
    quotedCount: Object.keys(quotes).length,
    isMarketOpen,
    sessionPhaseLabel,
    connectionStatus: connection.connectionStatus,
    isFeedStale: connection.isFeedStale,
    availability: connection.availability,
    lastTickAt: connection.lastTickAt,
    gainers: movers.gainers,
    losers: movers.losers,
    maxGainerAbsPct: movers.maxGainerAbsPct,
    maxLoserAbsPct: movers.maxLoserAbsPct,
    buckets,
    filters,
    scan,
    storageFallbackActive,
    refreshNow,
    setFilters,
    resetFilters,
    recordAttemptClosed,
    resetSymbolTrail,
  };
}
