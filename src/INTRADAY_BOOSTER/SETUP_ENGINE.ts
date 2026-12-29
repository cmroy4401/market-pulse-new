// src/INTRADAY_BOOSTER/SETUP_ENGINE.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/SETUP_ENGINE.ts — STEP 07 (FILE 06/20)
 * STRATEGIES_LIB EVALUATOR & 3-LANE SETUP BUILDER
 * ============================================================================
 *
 * Single Responsibility:
 *   Evaluate `STRATEGIES_LIB` (`3` permanent box-free overlays + `41` intraday
 *   signal descriptors via `selectPrimaryStrategy`) on real cached spot
 *   candles for a symbol and produce honest `BoosterSetupCard` items:
 *     - Option-eligible index  → `INDEX_OPT` card (CE/PE real chain/ATM pick).
 *     - Option-eligible equity → `STOCK_OPT` card AND `CASH_EQ` spot card.
 *     - Cash-only equity       → `CASH_EQ` spot card only.
 *     - Deduplicates `selection.overlays` by `id`.
 *     - Enforces zero fake data and zero Futures logic.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `buildFeatureFrame`, `buildResearchNote`,
 *              `createDefaultStrategyRegistry`, `inferMarketRegime`,
 *              `selectPrimaryStrategy` from `../STRATEGIES_LIB`;
 *              `getMasterIndex`, `getMasterStock`, `isOptionEligibleSymbol`,
 *              `OptionChainDeskBundle`, `OptionLegSnapshot`,
 *              `SeriesAnalytics`, `SpotCandle` from `../DATA_HUB`.
 *   - Exports: `evaluateSymbolSetups`, `bucketBoosterSetups`, `filterSetups`,
 *              `resolveSetupStage`.
 *   - State:   Single lazy memoized `StrategyRegistry` instance.
 *
 * Connected Modules:
 *   - Upstream:   `../STRATEGIES_LIB`, `../DATA_HUB`, `BOOSTER_CONFIG.ts`,
 *                 `BOOSTER_TYPES.ts`, `OPTION_CONTRACT_PICKER.ts`,
 *                 `OPTION_RISK_PLANNER.ts`, `TRAIL_REENTRY_TRACKER.ts`.
 *   - Downstream: `BOOSTER_CONTROLLER.ts`, `INSPECTOR_MODAL.tsx`.
 * ============================================================================
 */

import {
  getMasterIndex,
  getMasterStock,
  isOptionEligibleSymbol,
  type OptionChainDeskBundle,
  type OptionLegSnapshot,
  type SeriesAnalytics,
  type SpotCandle,
} from "../DATA_HUB";
import {
  buildFeatureFrame,
  buildResearchNote,
  createDefaultStrategyRegistry,
  inferMarketRegime,
  selectPrimaryStrategy,
  type OhlcCandle,
  type StrategyRegistry,
  type StructuralOverlayPayload,
} from "../STRATEGIES_LIB";
import { BOOSTER_CONFIG, BOOSTER_INDEX_OPTION_SET } from "./BOOSTER_CONFIG";
import type {
  BoosterFilters,
  BoosterLane,
  BoosterLaneBuckets,
  BoosterSetupCard,
  SetupStage,
  TrailEntryState,
  TrailStatusView,
} from "./BOOSTER_TYPES";
import {
  inferChainStrikeStep,
  pickOptionContract,
} from "./OPTION_CONTRACT_PICKER";
import {
  buildCashEquityRiskPlan,
  buildOptionRiskPlan,
} from "./OPTION_RISK_PLANNER";
import { evaluateTrailStatus } from "./TRAIL_REENTRY_TRACKER";

let sharedRegistry: StrategyRegistry | null = null;

function getSharedIntradayRegistry(): StrategyRegistry {
  if (!sharedRegistry) {
    const full = createDefaultStrategyRegistry();
    // Keep all permanent overlays enabled + all INTRADAY signals only.
    const overrides: Record<string, boolean> = {};
    for (const desc of full.descriptors) {
      if (desc.category === "SWING") {
        overrides[desc.id] = false;
      }
    }
    sharedRegistry = full.withEnabledMap(overrides);
  }
  return sharedRegistry;
}

function toOhlcCandles(candles: readonly SpotCandle[]): OhlcCandle[] {
  const out: OhlcCandle[] = new Array<OhlcCandle>(candles.length);
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    out[i] = {
      timestampMs: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: typeof c.volume === "number" && Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
    };
  }
  return out;
}

export function resolveSetupStage(params: {
  readonly confidence: number;
  readonly rrGatePassed: boolean;
  readonly executable: boolean;
  readonly trail: TrailStatusView;
}): SetupStage {
  if (params.trail.isExhausted) return "EXHAUSTED";
  if (params.trail.isInCooldown) return "COOLDOWN";
  if (
    params.rrGatePassed &&
    params.confidence >= BOOSTER_CONFIG.triggeredConfidenceFloor &&
    params.executable
  ) {
    return "TRIGGERED";
  }
  if (
    params.rrGatePassed &&
    params.confidence >= BOOSTER_CONFIG.armedConfidenceFloor
  ) {
    return "ARMED";
  }
  return "WATCH";
}

function resolveMeta(symbol: string): {
  readonly name: string;
  readonly sector: string | null;
  readonly isIndex: boolean;
} {
  const idx = getMasterIndex(symbol);
  if (idx) {
    return { name: idx.name, sector: idx.sector ?? null, isIndex: true };
  }
  const stk = getMasterStock(symbol);
  if (stk) {
    return { name: stk.name, sector: stk.sector ?? null, isIndex: false };
  }
  return {
    name: symbol,
    sector: null,
    isIndex: BOOSTER_INDEX_OPTION_SET.has(symbol),
  };
}

/**
 * Evaluates a single symbol's real spot candles against `STRATEGIES_LIB`
 * (intraday only + 3 permanent overlays) and emits 0, 1, or 2 lane cards
 * (`INDEX_OPT` for indices; `STOCK_OPT` + `CASH_EQ` for option-eligible stocks).
 */
export function evaluateSymbolSetups(params: {
  readonly symbol: string;
  readonly candles: readonly SpotCandle[];
  readonly spotLtp: number;
  readonly spotChangePct: number | null;
  readonly bundle: OptionChainDeskBundle | null;
  readonly atmSnapshot: OptionLegSnapshot | null;
  readonly analytics: SeriesAnalytics | null;
  readonly trailEntries: Readonly<Record<string, TrailEntryState>>;
  readonly timeframe?: string;
  readonly capitalInr?: number;
  readonly riskPerTradePct?: number;
  readonly nowMs?: number;
}): readonly BoosterSetupCard[] {
  const sym = params.symbol.trim().toUpperCase();
  const timeframe = params.timeframe ?? BOOSTER_CONFIG.scanTimeframe;
  if (
    params.candles.length < BOOSTER_CONFIG.minCandlesForScan ||
    !Number.isFinite(params.spotLtp) ||
    params.spotLtp <= 0
  ) {
    return [];
  }

  const registry = getSharedIntradayRegistry();
  const ohlc = toOhlcCandles(params.candles);
  const frame = buildFeatureFrame({
    symbol: sym,
    timeframe,
    candles: ohlc,
    config: { minStructuralRR: BOOSTER_CONFIG.minStructuralRR },
  });

  const evalIndex = frame.length - 1;
  const spotPrice = params.spotLtp;
  const regime = inferMarketRegime(frame);

  const overlays: StructuralOverlayPayload[] = [];
  for (const ovDesc of registry.getEnabledOverlays()) {
    try {
      const out = ovDesc.evaluate({
        frame,
        evalIndex,
        regime,
        spotPrice,
      });
      if (out.kind === "OVERLAY") {
        overlays.push(out);
      }
    } catch {
      // Isolate individual overlay failures.
    }
  }

  const selection = selectPrimaryStrategy(
    registry,
    {
      frame,
      evalIndex,
      regime,
      overlays,
      spotPrice,
    },
    undefined,
    { minStructuralRR: BOOSTER_CONFIG.minStructuralRR },
  );

  const primary = selection.primary;
  if (!primary) return [];

  // Deduplicate overlays by id (selectPrimaryStrategy merges context.overlays).
  const ovMap = new Map<string, StructuralOverlayPayload>();
  for (const ov of selection.overlays.length > 0 ? selection.overlays : overlays) {
    ovMap.set(ov.id, ov);
  }
  const dedupedOverlays = Array.from(ovMap.values());

  const meta = resolveMeta(sym);
  const nowMs = params.nowMs ?? Date.now();
  const topScore =
    selection.runnersUp.length > 0
      ? Math.max(primary.confidence, selection.runnersUp[0].score)
      : primary.confidence;
  const cards: BoosterSetupCard[] = [];

  const optionEligible = meta.isIndex
    ? BOOSTER_INDEX_OPTION_SET.has(sym)
    : isOptionEligibleSymbol(sym);

  // Lane 1: Option Buying (`INDEX_OPT` or `STOCK_OPT`)
  if (optionEligible) {
    const lane: BoosterLane = meta.isIndex ? "INDEX_OPT" : "STOCK_OPT";
    const optionPick = pickOptionContract({
      symbol: sym,
      direction: primary.direction,
      isIndex: meta.isIndex,
      spotLtp: spotPrice,
      bundle: params.bundle,
      atmSnapshot: params.atmSnapshot,
      nowMs,
    });
    const strikeStep = inferChainStrikeStep(sym, params.bundle);
    const riskPlan = buildOptionRiskPlan({
      signal: primary,
      spotLtp: spotPrice,
      optionPick,
      strikeStep,
      capitalInr: params.capitalInr,
      riskPerTradePct: params.riskPerTradePct,
    });
    const trail = evaluateTrailStatus(
      params.trailEntries,
      sym,
      primary.direction,
      lane,
      nowMs,
    );
    const researchNote = buildResearchNote({
      signal: primary,
      regime: selection.regime,
      overlays: dedupedOverlays,
      optionPlan: riskPlan.optionPlan,
      minStructuralRR: BOOSTER_CONFIG.minStructuralRR,
    });
    const executable =
      optionPick.ltp !== null &&
      optionPick.ltp > 0 &&
      (optionPick.liquidity.executable || optionPick.source === "atm-snapshot");

    cards.push({
      id: `${sym}:${lane}:${primary.direction}:${primary.id}`,
      symbol: sym,
      name: meta.name,
      sector: meta.sector,
      lane,
      isIndex: meta.isIndex,
      direction: primary.direction,
      stage: resolveSetupStage({
        confidence: primary.confidence,
        rrGatePassed: riskPlan.rrGatePassed,
        executable,
        trail,
      }),
      spotLtp: spotPrice,
      spotChangePct: params.spotChangePct,
      regime: selection.regime,
      score: Math.round(topScore * 10) / 10,
      confidence: Math.round(primary.confidence),
      timeframe,
      asOfMs: selection.asOfMs,
      primarySignal: primary,
      runnersUp: selection.runnersUp,
      overlays: dedupedOverlays,
      researchNote,
      optionPick,
      riskPlan,
      analytics: params.analytics ?? params.bundle?.analytics ?? null,
      trail,
      atmSnapshot: params.atmSnapshot,
      scanError: null,
    });
  }

  // Lane 2: Intraday Cash Equity (`CASH_EQ` — stocks only, never indices!)
  if (!meta.isIndex) {
    const lane: BoosterLane = "CASH_EQ";
    const riskPlan = buildCashEquityRiskPlan(
      primary,
      params.capitalInr,
      params.riskPerTradePct,
    );
    const trail = evaluateTrailStatus(
      params.trailEntries,
      sym,
      primary.direction,
      lane,
      nowMs,
    );
    const researchNote = buildResearchNote({
      signal: primary,
      regime: selection.regime,
      overlays: dedupedOverlays,
      optionPlan: null,
      minStructuralRR: BOOSTER_CONFIG.minStructuralRR,
    });

    cards.push({
      id: `${sym}:${lane}:${primary.direction}:${primary.id}`,
      symbol: sym,
      name: meta.name,
      sector: meta.sector,
      lane,
      isIndex: false,
      direction: primary.direction,
      stage: resolveSetupStage({
        confidence: primary.confidence,
        rrGatePassed: riskPlan.rrGatePassed,
        executable: true,
        trail,
      }),
      spotLtp: spotPrice,
      spotChangePct: params.spotChangePct,
      regime: selection.regime,
      score: Math.round(topScore * 10) / 10,
      confidence: Math.round(primary.confidence),
      timeframe,
      asOfMs: selection.asOfMs,
      primarySignal: primary,
      runnersUp: selection.runnersUp,
      overlays: dedupedOverlays,
      researchNote,
      optionPick: null,
      riskPlan,
      analytics: params.analytics ?? params.bundle?.analytics ?? null,
      trail,
      atmSnapshot: params.atmSnapshot,
      scanError: null,
    });
  }

  return cards;
}

const STAGE_PRIORITY: Readonly<Record<SetupStage, number>> = Object.freeze({
  TRIGGERED: 4,
  ARMED: 3,
  WATCH: 2,
  COOLDOWN: 1,
  EXHAUSTED: 0,
});

function sortByRank(a: BoosterSetupCard, b: BoosterSetupCard): number {
  const stageDiff = STAGE_PRIORITY[b.stage] - STAGE_PRIORITY[a.stage];
  if (stageDiff !== 0) return stageDiff;
  if (b.confidence !== a.confidence) return b.confidence - a.confidence;
  if (b.riskPlan.rr !== a.riskPlan.rr) return b.riskPlan.rr - a.riskPlan.rr;
  return a.symbol.localeCompare(b.symbol);
}

export function filterSetups(
  setups: readonly BoosterSetupCard[],
  filters: BoosterFilters,
): readonly BoosterSetupCard[] {
  const q = filters.query.trim().toLowerCase();
  return setups.filter((s) => {
    if (filters.lane !== "ALL" && s.lane !== filters.lane) return false;
    if (filters.side !== "ALL" && s.direction !== filters.side) return false;
    if (filters.stage === "ACTIONABLE") {
      if (s.stage !== "TRIGGERED" && s.stage !== "ARMED") return false;
    } else if (filters.stage !== "ALL" && s.stage !== filters.stage) {
      return false;
    }
    if (q) {
      const hay =
        `${s.symbol} ${s.name} ${s.sector ?? ""} ${s.primarySignal.name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function bucketBoosterSetups(
  filtered: readonly BoosterSetupCard[],
): BoosterLaneBuckets {
  const sorted = [...filtered].sort(sortByRank);
  const topReady = sorted
    .filter((s) => s.stage === "TRIGGERED" || s.stage === "ARMED")
    .slice(0, BOOSTER_CONFIG.topReadyLimit);

  const indexCalls = sorted
    .filter((s) => s.lane === "INDEX_OPT" && s.direction === "LONG")
    .slice(0, BOOSTER_CONFIG.maxPerColumn);
  const indexPuts = sorted
    .filter((s) => s.lane === "INDEX_OPT" && s.direction === "SHORT")
    .slice(0, BOOSTER_CONFIG.maxPerColumn);

  const stockCalls = sorted
    .filter((s) => s.lane === "STOCK_OPT" && s.direction === "LONG")
    .slice(0, BOOSTER_CONFIG.maxPerColumn);
  const stockPuts = sorted
    .filter((s) => s.lane === "STOCK_OPT" && s.direction === "SHORT")
    .slice(0, BOOSTER_CONFIG.maxPerColumn);

  const cashLongs = sorted
    .filter((s) => s.lane === "CASH_EQ" && s.direction === "LONG")
    .slice(0, BOOSTER_CONFIG.maxPerColumn);
  const cashShorts = sorted
    .filter((s) => s.lane === "CASH_EQ" && s.direction === "SHORT")
    .slice(0, BOOSTER_CONFIG.maxPerColumn);

  return {
    topReady,
    indexCalls,
    indexPuts,
    stockCalls,
    stockPuts,
    cashLongs,
    cashShorts,
    allSetups: sorted,
  };
}
