// src/INTRADAY_BOOSTER/BOOSTER_TYPES.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/BOOSTER_TYPES.ts — STEP 07 (FILE 01/20)
 * SHARED CONTRACTS FOR THE MODULAR INTRADAY BOOSTER DESK
 * ============================================================================
 *
 * Single Responsibility:
 *   Define all immutable TypeScript contracts shared across the 20-file
 *   `src/INTRADAY_BOOSTER/` workspace:
 *     - Three honest execution lanes: `INDEX_OPT` (CE/PE), `STOCK_OPT` (CE/PE),
 *       and `CASH_EQ` (Intraday spot LONG/SHORT). Zero Futures types.
 *     - Real Option Chain / ATM leg liquidity snapshots (unquoted fields stay
 *       explicitly `null`).
 *     - Strategy signal cards, trailing/re-entry state, filters, inspector
 *       modal tabs, and optional cross-page navigation drafts (`CHART_PAGE`,
 *       `PROFILE_PAGE`, future `AI_AGENTS`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Type-only imports from `../DATA_HUB` and `../STRATEGIES_LIB`.
 *   - Exports: Lane, stage, mover, option pick, risk plan, setup card, trail
 *              state, filter, inspector, and cross-page callback types.
 *   - State:   Zero runtime state (pure type module).
 *
 * Connected Modules:
 *   - Upstream:   `../DATA_HUB`, `../STRATEGIES_LIB`.
 *   - Downstream: All modules inside `src/INTRADAY_BOOSTER/`.
 * ============================================================================
 */

import type {
  ConnectionStatus,
  MarketAvailabilityBanner,
  OptionLegLiquidityAssessment,
  OptionLegSnapshot,
  Quote,
  SeriesAnalytics,
} from "../DATA_HUB";
import type {
  BoxEligibleSignal,
  MarketRegime,
  OptionPositionPlan,
  ResearchNote,
  ScoredSignalCandidate,
  StructuralOverlayPayload,
  TradeSide,
} from "../STRATEGIES_LIB";

export type BoosterLane = "INDEX_OPT" | "STOCK_OPT" | "CASH_EQ";
export type BoosterLaneFilter = "ALL" | BoosterLane;
export type BoosterSideFilter = "ALL" | TradeSide;
export type SetupStage = "WATCH" | "ARMED" | "TRIGGERED" | "COOLDOWN" | "EXHAUSTED";
export type BoosterStageFilter = "ALL" | "ACTIONABLE" | SetupStage;
export type BoosterMobileTab = "READY" | "MOVERS" | "INDEX" | "STOCKS" | "CASH";
export type InspectorTab = "VERDICT" | "STRUCTURE" | "STRATEGIES" | "RESEARCH";
export type OptionPickSource = "chain-bundle" | "atm-snapshot" | "unavailable";

export interface MoverItem {
  readonly symbol: string;
  readonly name: string;
  readonly sector: string | null;
  readonly isIndex: boolean;
  readonly isOptionEligible: boolean;
  readonly rank: number;
  readonly direction: "GAINER" | "LOSER";
  readonly ltp: number;
  readonly changePct: number | null;
  readonly changePts: number | null;
  readonly volume: number | null;
  readonly avgVolume: number | null;
  /** Real `volume / avgVolume` ratio when both exist, else `null`. */
  readonly rvol: number | null;
  readonly quote: Quote;
  readonly barRatio: number;
}

export interface OptionContractPick {
  readonly source: OptionPickSource;
  readonly symbol: string;
  readonly optionSide: "CE" | "PE";
  readonly strikeMode: "ITM_1" | "ATM";
  readonly strike: number | null;
  readonly expiry: string | null;
  readonly dteDays: number | null;
  readonly lotSize: number | null;
  readonly ltp: number | null;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly midPrice: number | null;
  readonly spreadPts: number | null;
  readonly spreadPct: number | null;
  readonly oi: number | null;
  /** Implied volatility in percent (e.g. `14.5`), or `null` if unavailable. */
  readonly ivPct: number | null;
  readonly liquidity: OptionLegLiquidityAssessment;
  readonly unavailableReason: string | null;
}

export interface BoosterRiskPlan {
  readonly mode: "OPTION" | "CASH_EQUITY";
  readonly entry: number;
  readonly sl: number;
  readonly targets: readonly number[];
  readonly rr: number;
  readonly rrGatePassed: boolean;
  readonly riskPerUnit: number;
  readonly qty: number | null;
  readonly lots: number | null;
  readonly capitalRequiredInr: number | null;
  readonly maxRiskInr: number | null;
  readonly optionPlan: OptionPositionPlan | null;
  readonly unavailableReason: string | null;
}

export interface TrailEntryState {
  readonly key: string;
  readonly dayKey: string;
  readonly symbol: string;
  readonly side: TradeSide;
  readonly lane: BoosterLane;
  readonly strike: number | null;
  readonly entryPrice: number | null;
  readonly peakPrice: number | null;
  readonly trailStop: number | null;
  readonly attemptsToday: number;
  readonly lastClosedAtMs: number | null;
  readonly cooldownUntilMs: number | null;
}

export interface TrailStatusView {
  readonly state: TrailEntryState | null;
  readonly peakPrice: number | null;
  readonly trailStop: number | null;
  readonly attemptsToday: number;
  readonly maxAttemptsPerDay: number;
  readonly isInCooldown: boolean;
  readonly cooldownRemainingMs: number;
  readonly isExhausted: boolean;
}

export interface BoosterSetupCard {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly sector: string | null;
  readonly lane: BoosterLane;
  readonly isIndex: boolean;
  readonly direction: TradeSide;
  readonly stage: SetupStage;
  readonly spotLtp: number;
  readonly spotChangePct: number | null;
  readonly regime: MarketRegime;
  readonly score: number;
  readonly confidence: number;
  readonly timeframe: string;
  readonly asOfMs: number;
  readonly primarySignal: BoxEligibleSignal;
  readonly runnersUp: readonly ScoredSignalCandidate[];
  readonly overlays: readonly StructuralOverlayPayload[];
  readonly researchNote: ResearchNote;
  readonly optionPick: OptionContractPick | null;
  readonly riskPlan: BoosterRiskPlan;
  readonly analytics: SeriesAnalytics | null;
  readonly trail: TrailStatusView;
  readonly atmSnapshot: OptionLegSnapshot | null;
  readonly scanError: string | null;
}

export interface BoosterFilters {
  readonly lane: BoosterLaneFilter;
  readonly side: BoosterSideFilter;
  readonly stage: BoosterStageFilter;
  readonly query: string;
}

export interface BoosterScanProgress {
  readonly scanning: boolean;
  readonly totalSymbols: number;
  readonly completedSymbols: number;
  readonly lastScanAtMs: number | null;
  readonly failedSymbols: readonly string[];
}

export interface BoosterLaneBuckets {
  readonly topReady: readonly BoosterSetupCard[];
  readonly indexCalls: readonly BoosterSetupCard[];
  readonly indexPuts: readonly BoosterSetupCard[];
  readonly stockCalls: readonly BoosterSetupCard[];
  readonly stockPuts: readonly BoosterSetupCard[];
  readonly cashLongs: readonly BoosterSetupCard[];
  readonly cashShorts: readonly BoosterSetupCard[];
  readonly allSetups: readonly BoosterSetupCard[];
}

export interface BoosterJournalDraft {
  readonly symbol: string;
  readonly segment: "INDEX_OPTION" | "STOCK_OPTION" | "EQUITY_INTRADAY";
  readonly side: TradeSide;
  readonly entryPrice: number;
  readonly slPrice: number;
  readonly targetPrice: number | null;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly strike: number | null;
  readonly optionType: "CE" | "PE" | null;
  readonly expiry: string | null;
  readonly lotSize: number | null;
  readonly notes: string;
}

export interface BoosterOpenChartPayload {
  readonly symbol: string;
  readonly timeframe?: string;
  readonly signalId?: string;
  readonly direction?: TradeSide;
}

export interface IntradayBoosterProps {
  readonly capitalInr?: number;
  readonly riskPerTradePct?: number;
  readonly onOpenChart?: (payload: BoosterOpenChartPayload) => void;
  readonly onLogToJournal?: (draft: BoosterJournalDraft) => void;
  readonly onInspectAi?: (symbol: string, setup: BoosterSetupCard) => void;
}

export interface BoosterDeskState {
  readonly totalTracked: number;
  readonly quotedCount: number;
  readonly isMarketOpen: boolean;
  readonly sessionPhaseLabel: string;
  readonly connectionStatus: ConnectionStatus;
  readonly isFeedStale: boolean;
  readonly availability: MarketAvailabilityBanner | null;
  readonly lastTickAt: number | null;
  readonly gainers: readonly MoverItem[];
  readonly losers: readonly MoverItem[];
  readonly maxGainerAbsPct: number;
  readonly maxLoserAbsPct: number;
  readonly buckets: BoosterLaneBuckets;
  readonly filters: BoosterFilters;
  readonly scan: BoosterScanProgress;
  readonly storageFallbackActive: boolean;
  readonly refreshNow: () => void;
  readonly setFilters: (patch: Partial<BoosterFilters>) => void;
  readonly resetFilters: () => void;
  readonly recordAttemptClosed: (setup: BoosterSetupCard) => void;
  readonly resetSymbolTrail: (symbol: string, side: TradeSide, lane: BoosterLane) => void;
}
