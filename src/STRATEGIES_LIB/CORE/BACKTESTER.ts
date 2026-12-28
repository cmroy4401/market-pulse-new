// src/STRATEGIES_LIB/CORE/BACKTESTER.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/BACKTESTER.ts — STEP 03 (FILE 04/90)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Zero-lookahead single-frame and 3-window Walk-Forward backtester for
 *   `BoxEligibleSignal` strategies over `FeatureFrame`, with symmetric
 *   `LONG`/`SHORT` execution, Indian equity/F&O statutory cost modeling,
 *   and `15:15` IST intraday square-off. Zero UI, zero React, zero fake data.
 *
 * INPUTS:
 *   - `FeatureFrame` & `sliceFeatureFrame` (from `CORE/FEATURE_BUILDER.ts` #01)
 *   - Causal `BacktestSignalProvider` callback returning `StrategyEvaluationResult`
 *   - Optional `BacktestConfigPatch` overrides
 *
 * EXPORTS:
 *   - Types: BacktestInstrumentMode, BacktestExitReason, BacktestCostConfig,
 *     BacktestCostConfigPatch, BacktestConfig, BacktestConfigPatch,
 *     BacktestSignalProvider, BacktestTrade, BacktestMetrics, BacktestReport,
 *     WalkForwardWindowReport, WalkForwardReport
 *   - Constants: DEFAULT_BACKTEST_COST_CONFIG, DEFAULT_BACKTEST_CONFIG
 *   - Functions: computeIndianTransactionCost, runBacktest,
 *     runWalkForwardBacktest
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, side-effect-free simulation engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `CORE/FEATURE_BUILDER.ts` (#01), `CORE/INCREMENTAL_INDICATORS.ts` (#02)
 *   - Downstream: `CORE/STRATEGY_SELECTOR.ts` (#08), `AI_AGENTS/ENGINE/BACKTEST_AGENT.ts`
 * ============================================================================
 */

import type {
  BoxEligibleSignal,
  FeatureFrame,
  StrategyEvaluationResult,
  TargetLevel,
  TradeSide,
} from "./FEATURE_BUILDER";
import {
  DEFAULT_FEATURE_CONFIG,
  hasValidStructuralRR,
  IST_SESSION_CONSTANTS,
  sliceFeatureFrame,
} from "./FEATURE_BUILDER";

/** Instrument fee schedule applied to notional entry + exit turnover. */
export type BacktestInstrumentMode =
  | "EQUITY_INTRADAY"
  | "EQUITY_DELIVERY"
  | "FNO_FUTURES"
  | "FNO_OPTIONS"
  | "ZERO_COST";

/** Terminal exit classification for a simulated position. */
export type BacktestExitReason =
  | "SL"
  | "T1"
  | "T2"
  | "T3"
  | "EOD_IST"
  | "SESSION_BREAK"
  | "END_OF_DATA";

/** Basis-point and statutory cost parameters for Indian NSE/BSE execution. */
export interface BacktestCostConfig {
  readonly mode: BacktestInstrumentMode;
  readonly slippageBps: number;
  readonly brokeragePerLegInr: number;
  readonly sttBuyRate: number;
  readonly sttSellRate: number;
  readonly exchangeTxnRate: number;
  readonly sebiFeeRate: number;
  readonly stampDutyBuyRate: number;
  readonly gstRate: number;
}

/** Optional partial overrides for `BacktestCostConfig`. */
export interface BacktestCostConfigPatch {
  readonly mode?: BacktestInstrumentMode;
  readonly slippageBps?: number;
  readonly brokeragePerLegInr?: number;
  readonly sttBuyRate?: number;
  readonly sttSellRate?: number;
  readonly exchangeTxnRate?: number;
  readonly sebiFeeRate?: number;
  readonly stampDutyBuyRate?: number;
  readonly gstRate?: number;
}

/** Simulation controls governing capital, R:R gates, EOD rules, and windows. */
export interface BacktestConfig {
  readonly initialCapitalInr: number;
  readonly riskPerTradePct: number;
  readonly minStructuralRR: number;
  readonly eodSquareOffMinuteIst: number;
  readonly maxHoldingBars: number;
  readonly minBarsForBacktest: number;
  readonly walkForwardWindows: number;
  readonly inSampleRatio: number;
  readonly cost: BacktestCostConfig;
}

/** Optional partial overrides for `BacktestConfig`. */
export interface BacktestConfigPatch {
  readonly initialCapitalInr?: number;
  readonly riskPerTradePct?: number;
  readonly minStructuralRR?: number;
  readonly eodSquareOffMinuteIst?: number;
  readonly maxHoldingBars?: number;
  readonly minBarsForBacktest?: number;
  readonly walkForwardWindows?: number;
  readonly inSampleRatio?: number;
  readonly cost?: BacktestCostConfigPatch;
}

/** Causal signal callback evaluated strictly at closed bar index `barIndex`. */
export type BacktestSignalProvider = (
  windowFrame: FeatureFrame,
  barIndex: number
) => StrategyEvaluationResult;

/** Completed trade record with gross/net PnL and R-multiple telemetry. */
export interface BacktestTrade {
  readonly strategyId: string;
  readonly category: "INTRADAY" | "SWING";
  readonly direction: TradeSide;
  readonly signalBarIndex: number;
  readonly entryBarIndex: number;
  readonly exitBarIndex: number;
  readonly entryTimeMs: number;
  readonly exitTimeMs: number;
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly protectedSl: number;
  readonly firstTargetPrice: number;
  readonly plannedRR: number;
  readonly quantity: number;
  readonly grossPnlInr: number;
  readonly totalCostInr: number;
  readonly netPnlInr: number;
  readonly netR: number;
  readonly maePct: number;
  readonly mfePct: number;
  readonly exitReason: BacktestExitReason;
}

/** Aggregated performance metrics for a single backtest or walk-forward slice. */
export interface BacktestMetrics {
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
  readonly winRate: number;
  readonly grossProfitInr: number;
  readonly grossLossInr: number;
  readonly profitFactor: number;
  readonly expectancyR: number;
  readonly maxDrawdown: number;
  readonly maxDrawdownInr: number;
  readonly netReturn: number;
  readonly netPnlInr: number;
  readonly totalCostsInr: number;
  readonly avgRR: number;
  readonly insufficientData: boolean;
}

/** Full single-frame backtest report. */
export interface BacktestReport {
  readonly symbol: string;
  readonly timeframe: string;
  readonly barCount: number;
  readonly metrics: BacktestMetrics;
  readonly equityCurve: Float64Array;
  readonly trades: readonly BacktestTrade[];
}

/** Single out-of-sample / in-sample record inside a Walk-Forward report. */
export interface WalkForwardWindowReport {
  readonly windowIndex: number;
  readonly trainStart: number;
  readonly trainEnd: number;
  readonly testStart: number;
  readonly testEnd: number;
  readonly trainMetrics: BacktestMetrics;
  readonly testMetrics: BacktestMetrics;
}

/** Aggregated 3-window Walk-Forward evaluation report. */
export interface WalkForwardReport {
  readonly symbol: string;
  readonly timeframe: string;
  readonly windowCount: number;
  readonly stitchedTestMetrics: BacktestMetrics;
  readonly windows: readonly WalkForwardWindowReport[];
  readonly insufficientData: boolean;
}

/** Default Indian intraday equity cost profile (slippage + STT/fees/GST). */
export const DEFAULT_BACKTEST_COST_CONFIG: BacktestCostConfig = Object.freeze({
  mode: "EQUITY_INTRADAY",
  slippageBps: 3,
  brokeragePerLegInr: 20,
  sttBuyRate: 0,
  sttSellRate: 0.00025,
  exchangeTxnRate: 0.0000325,
  sebiFeeRate: 0.000001,
  stampDutyBuyRate: 0.00003,
  gstRate: 0.18,
});

/** Default backtest settings anchored to IST 15:15 square-off and 1.5R floor. */
export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = Object.freeze({
  initialCapitalInr: 100_000,
  riskPerTradePct: 1.0,
  minStructuralRR: DEFAULT_FEATURE_CONFIG.minStructuralRR,
  eodSquareOffMinuteIst: IST_SESSION_CONSTANTS.EOD_SQUARE_OFF_MIN,
  maxHoldingBars: 240,
  minBarsForBacktest: 40,
  walkForwardWindows: 3,
  inSampleRatio: 0.7,
  cost: DEFAULT_BACKTEST_COST_CONFIG,
});

function posOrDefault(val: number | undefined, fallback: number): number {
  return val !== undefined && Number.isFinite(val) && val > 0 ? val : fallback;
}

function nonNegOrDefault(val: number | undefined, fallback: number): number {
  return val !== undefined && Number.isFinite(val) && val >= 0 ? val : fallback;
}

function resolveCostConfig(
  patch?: BacktestCostConfigPatch
): BacktestCostConfig {
  if (!patch) {
    return DEFAULT_BACKTEST_COST_CONFIG;
  }

  const mode = patch.mode ?? DEFAULT_BACKTEST_COST_CONFIG.mode;
  if (mode === "ZERO_COST") {
    return Object.freeze({
      mode: "ZERO_COST",
      slippageBps: 0,
      brokeragePerLegInr: 0,
      sttBuyRate: 0,
      sttSellRate: 0,
      exchangeTxnRate: 0,
      sebiFeeRate: 0,
      stampDutyBuyRate: 0,
      gstRate: 0,
    });
  }

  const base = DEFAULT_BACKTEST_COST_CONFIG;
  return Object.freeze({
    mode,
    slippageBps: nonNegOrDefault(patch.slippageBps, base.slippageBps),
    brokeragePerLegInr: nonNegOrDefault(
      patch.brokeragePerLegInr,
      base.brokeragePerLegInr
    ),
    sttBuyRate: nonNegOrDefault(patch.sttBuyRate, base.sttBuyRate),
    sttSellRate: nonNegOrDefault(patch.sttSellRate, base.sttSellRate),
    exchangeTxnRate: nonNegOrDefault(
      patch.exchangeTxnRate,
      base.exchangeTxnRate
    ),
    sebiFeeRate: nonNegOrDefault(patch.sebiFeeRate, base.sebiFeeRate),
    stampDutyBuyRate: nonNegOrDefault(
      patch.stampDutyBuyRate,
      base.stampDutyBuyRate
    ),
    gstRate: nonNegOrDefault(patch.gstRate, base.gstRate),
  });
}

function resolveBacktestConfig(patch?: BacktestConfigPatch): BacktestConfig {
  if (!patch) {
    return DEFAULT_BACKTEST_CONFIG;
  }
  const d = DEFAULT_BACKTEST_CONFIG;
  const rawMin =
    patch.minBarsForBacktest !== undefined &&
    Number.isFinite(patch.minBarsForBacktest) &&
    patch.minBarsForBacktest >= 5
      ? Math.trunc(patch.minBarsForBacktest)
      : d.minBarsForBacktest;
  const rawWindows =
    patch.walkForwardWindows !== undefined &&
    Number.isFinite(patch.walkForwardWindows) &&
    patch.walkForwardWindows >= 1
      ? Math.trunc(patch.walkForwardWindows)
      : d.walkForwardWindows;
  const rawRatio =
    patch.inSampleRatio !== undefined &&
    Number.isFinite(patch.inSampleRatio) &&
    patch.inSampleRatio > 0.2 &&
    patch.inSampleRatio < 0.95
      ? patch.inSampleRatio
      : d.inSampleRatio;
  const rawMaxHold =
    patch.maxHoldingBars !== undefined &&
    Number.isFinite(patch.maxHoldingBars) &&
    patch.maxHoldingBars >= 1
      ? Math.trunc(patch.maxHoldingBars)
      : d.maxHoldingBars;
  const rawEod =
    patch.eodSquareOffMinuteIst !== undefined &&
    Number.isFinite(patch.eodSquareOffMinuteIst) &&
    patch.eodSquareOffMinuteIst >= 0 &&
    patch.eodSquareOffMinuteIst < IST_SESSION_CONSTANTS.MINUTES_PER_DAY
      ? Math.trunc(patch.eodSquareOffMinuteIst)
      : d.eodSquareOffMinuteIst;

  return Object.freeze({
    initialCapitalInr: posOrDefault(
      patch.initialCapitalInr,
      d.initialCapitalInr
    ),
    riskPerTradePct: posOrDefault(patch.riskPerTradePct, d.riskPerTradePct),
    minStructuralRR: posOrDefault(patch.minStructuralRR, d.minStructuralRR),
    eodSquareOffMinuteIst: rawEod,
    maxHoldingBars: rawMaxHold,
    minBarsForBacktest: rawMin,
    walkForwardWindows: rawWindows,
    inSampleRatio: rawRatio,
    cost: resolveCostConfig(patch.cost),
  });
}

/**
 * Computes symmetric round-trip Indian transaction costs (STT, exchange txn,
 * SEBI fee, stamp duty, brokerage, and GST) for a `LONG` or `SHORT` trade.
 */
export function computeIndianTransactionCost(
  direction: TradeSide,
  entryNotionalInr: number,
  exitNotionalInr: number,
  cost: BacktestCostConfig
): number {
  if (cost.mode === "ZERO_COST") {
    return 0;
  }
  if (
    !Number.isFinite(entryNotionalInr) ||
    !Number.isFinite(exitNotionalInr) ||
    entryNotionalInr <= 0 ||
    exitNotionalInr <= 0
  ) {
    return 0;
  }

  const buyTurnover = direction === "LONG" ? entryNotionalInr : exitNotionalInr;
  const sellTurnover = direction === "LONG" ? exitNotionalInr : entryNotionalInr;
  const totalTurnover = entryNotionalInr + exitNotionalInr;

  const stt =
    buyTurnover * cost.sttBuyRate + sellTurnover * cost.sttSellRate;
  const exchange = totalTurnover * cost.exchangeTxnRate;
  const sebi = totalTurnover * cost.sebiFeeRate;
  const stamp = buyTurnover * cost.stampDutyBuyRate;
  const brokerage = cost.brokeragePerLegInr * 2;
  const gst = (brokerage + exchange + sebi) * cost.gstRate;

  return stt + exchange + sebi + stamp + brokerage + gst;
}
function pickFirstTargetPrice(
  signal: BoxEligibleSignal,
  entryRef: number
): number {
  const targets = signal.targets;
  for (let i = 0; i < targets.length; i += 1) {
    const t: TargetLevel = targets[i];
    if (Number.isFinite(t.price) && t.price > 0) {
      if (signal.direction === "LONG" && t.price > entryRef) {
        return t.price;
      }
      if (signal.direction === "SHORT" && t.price < entryRef) {
        return t.price;
      }
    }
  }
  return NaN;
}

function isValidBoxSignal(
  result: StrategyEvaluationResult,
  minRR: number
): result is BoxEligibleSignal {
  if (result.kind !== "SIGNAL") {
    return false;
  }
  if (
    !Number.isFinite(result.entry) ||
    !Number.isFinite(result.protectedSl) ||
    result.entry <= 0 ||
    result.protectedSl <= 0
  ) {
    return false;
  }
  const firstTarget = pickFirstTargetPrice(result, result.entry);
  if (!Number.isFinite(firstTarget)) {
    return false;
  }
  return hasValidStructuralRR(
    result.direction,
    result.entry,
    result.protectedSl,
    firstTarget,
    minRR
  );
}

function aggregateMetrics(
  trades: readonly BacktestTrade[],
  initialCapitalInr: number,
  equityCurve: Float64Array,
  insufficientData: boolean
): BacktestMetrics {
  const count = trades.length;
  if (count === 0) {
    return {
      trades: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      grossProfitInr: 0,
      grossLossInr: 0,
      profitFactor: 0,
      expectancyR: 0,
      maxDrawdown: 0,
      maxDrawdownInr: 0,
      netReturn: 0,
      netPnlInr: 0,
      totalCostsInr: 0,
      avgRR: 0,
      insufficientData,
    };
  }

  let wins = 0;
  let losses = 0;
  let grossProfitInr = 0;
  let grossLossInr = 0;
  let totalCostsInr = 0;
  let sumNetR = 0;
  let sumPlannedRR = 0;

  for (let i = 0; i < count; i += 1) {
    const tr = trades[i];
    totalCostsInr += tr.totalCostInr;
    sumNetR += tr.netR;
    sumPlannedRR += tr.plannedRR;
    if (tr.netPnlInr > 0) {
      wins += 1;
      grossProfitInr += tr.netPnlInr;
    } else if (tr.netPnlInr < 0) {
      losses += 1;
      grossLossInr += Math.abs(tr.netPnlInr);
    }
  }

  let peak = initialCapitalInr > 0 ? initialCapitalInr : 1;
  let maxDdPct = 0;
  let maxDdInr = 0;

  for (let i = 0; i < equityCurve.length; i += 1) {
    const eq = equityCurve[i];
    if (!Number.isFinite(eq)) {
      continue;
    }
    if (eq > peak) {
      peak = eq;
    }
    const ddInr = peak - eq;
    const ddPct = peak > 0 ? ddInr / peak : 0;
    if (ddInr > maxDdInr) {
      maxDdInr = ddInr;
    }
    if (ddPct > maxDdPct) {
      maxDdPct = ddPct;
    }
  }

  const lastEq =
    equityCurve.length > 0
      ? equityCurve[equityCurve.length - 1]
      : initialCapitalInr;
  const netPnlInr = lastEq - initialCapitalInr;
  const netReturn =
    initialCapitalInr > 0 ? netPnlInr / initialCapitalInr : 0;
  const profitFactor =
    grossLossInr > 0 ? grossProfitInr / grossLossInr : grossProfitInr > 0 ? 999 : 0;

  return {
    trades: count,
    wins,
    losses,
    winRate: wins / count,
    grossProfitInr,
    grossLossInr,
    profitFactor,
    expectancyR: sumNetR / count,
    maxDrawdown: maxDdPct,
    maxDrawdownInr: maxDdInr,
    netReturn,
    netPnlInr,
    totalCostsInr,
    avgRR: sumPlannedRR / count,
    insufficientData,
  };
}

/**
 * Runs a causal, zero-lookahead backtest over `frame`. A signal confirmed on
 * closed bar `i` fills on bar `i + 1` open with bounded slippage.
 */
export function runBacktest(
  frame: FeatureFrame,
  signalProvider: BacktestSignalProvider,
  configPatch?: BacktestConfigPatch
): BacktestReport {
  const cfg = resolveBacktestConfig(configPatch);
  const n = frame.length;
  const equityCurve = new Float64Array(n);
  equityCurve.fill(cfg.initialCapitalInr);

  const insufficientData =
    n < cfg.minBarsForBacktest || frame.validCandleCount < cfg.minBarsForBacktest;
  const trades: BacktestTrade[] = [];

  if (n < 2) {
    return {
      symbol: frame.symbol,
      timeframe: frame.timeframe,
      barCount: n,
      metrics: aggregateMetrics(
        trades,
        cfg.initialCapitalInr,
        equityCurve,
        true
      ),
      equityCurve,
      trades,
    };
  }

  const slipMult = cfg.cost.slippageBps / 10_000;
  let equity = cfg.initialCapitalInr;

  let inPosition = false;
  let activeSignal: BoxEligibleSignal | null = null;
  let entryBarIndex = -1;
  let entryPrice = 0;
  let protectedSl = 0;
  let targetPrice = 0;
  let riskPerUnit = 0;
  let quantity = 0;
  let peakFavorablePct = 0;
  let peakAdversePct = 0;

  let pendingSignal: BoxEligibleSignal | null = null;
  let pendingSignalBar = -1;

  for (let i = 0; i < n; i += 1) {
    if (pendingSignal !== null && !inPosition && frame.validMask[i] === 1) {
      const openPx = frame.open[i];
      if (Number.isFinite(openPx) && openPx > 0) {
        const dir = pendingSignal.direction;
        const fillPrice =
          dir === "LONG"
            ? openPx * (1 + slipMult)
            : openPx * (1 - slipMult);
        const sl = pendingSignal.protectedSl;
        const riskDist = dir === "LONG" ? fillPrice - sl : sl - fillPrice;
        const tgt = pickFirstTargetPrice(pendingSignal, fillPrice);

        if (riskDist > 0 && Number.isFinite(tgt)) {
          const riskBudget = equity * (cfg.riskPerTradePct / 100);
          const qty = Math.floor(riskBudget / riskDist);
          if (qty > 0) {
            inPosition = true;
            activeSignal = pendingSignal;
            entryBarIndex = i;
            entryPrice = fillPrice;
            protectedSl = sl;
            targetPrice = tgt;
            riskPerUnit = riskDist;
            quantity = qty;
            peakFavorablePct = 0;
            peakAdversePct = 0;
          }
        }
      }
      pendingSignal = null;
      pendingSignalBar = -1;
    }

    if (inPosition && activeSignal !== null && frame.validMask[i] === 1) {
      const dir = activeSignal.direction;
      const hi = frame.high[i];
      const lo = frame.low[i];
      const cl = frame.close[i];

      const favDist = dir === "LONG" ? hi - entryPrice : entryPrice - lo;
      const advDist = dir === "LONG" ? entryPrice - lo : hi - entryPrice;
      const favPct = favDist > 0 ? favDist / entryPrice : 0;
      const advPct = advDist > 0 ? advDist / entryPrice : 0;
      if (favPct > peakFavorablePct) peakFavorablePct = favPct;
      if (advPct > peakAdversePct) peakAdversePct = advPct;

      let exitPrice = NaN;
      let exitReason: BacktestExitReason | null = null;

      const slHit = dir === "LONG" ? lo <= protectedSl : hi >= protectedSl;
      const tgtHit = dir === "LONG" ? hi >= targetPrice : lo <= targetPrice;

      if (slHit) {
        exitPrice =
          dir === "LONG"
            ? Math.min(protectedSl, cl) * (1 - slipMult)
            : Math.max(protectedSl, cl) * (1 + slipMult);
        exitReason = "SL";
      } else if (tgtHit) {
        exitPrice =
          dir === "LONG"
            ? targetPrice * (1 - slipMult)
            : targetPrice * (1 + slipMult);
        exitReason = "T1";
      } else if (
        activeSignal.category === "INTRADAY" &&
        frame.istMinutes[i] >= cfg.eodSquareOffMinuteIst
      ) {
        exitPrice =
          dir === "LONG" ? cl * (1 - slipMult) : cl * (1 + slipMult);
        exitReason = "EOD_IST";
      } else if (
        activeSignal.category === "INTRADAY" &&
        i > entryBarIndex &&
        frame.sessionBreakMask[i] === 1
      ) {
        exitPrice = frame.open[i];
        exitReason = "SESSION_BREAK";
      } else if (i - entryBarIndex >= cfg.maxHoldingBars) {
        exitPrice =
          dir === "LONG" ? cl * (1 - slipMult) : cl * (1 + slipMult);
        exitReason = "END_OF_DATA";
      }

      if (exitReason !== null && Number.isFinite(exitPrice) && exitPrice > 0) {
        const grossPnl =
          dir === "LONG"
            ? (exitPrice - entryPrice) * quantity
            : (entryPrice - exitPrice) * quantity;
        const costInr = computeIndianTransactionCost(
          dir,
          entryPrice * quantity,
          exitPrice * quantity,
          cfg.cost
        );
        const netPnl = grossPnl - costInr;
        const riskTotal = riskPerUnit * quantity;
        const plannedRR =
          riskTotal > 0
            ? (Math.abs(targetPrice - entryPrice) * quantity) / riskTotal
            : 0;

        equity += netPnl;
        trades.push({
          strategyId: activeSignal.id,
          category: activeSignal.category,
          direction: dir,
          signalBarIndex: pendingSignalBar >= 0 ? pendingSignalBar : entryBarIndex,
          entryBarIndex,
          exitBarIndex: i,
          entryTimeMs: frame.timestampsMs[entryBarIndex],
          exitTimeMs: frame.timestampsMs[i],
          entryPrice,
          exitPrice,
          protectedSl,
          firstTargetPrice: targetPrice,
          plannedRR,
          quantity,
          grossPnlInr: grossPnl,
          totalCostInr: costInr,
          netPnlInr: netPnl,
          netR: riskTotal > 0 ? netPnl / riskTotal : 0,
          maePct: peakAdversePct,
          mfePct: peakFavorablePct,
          exitReason,
        });

        inPosition = false;
        activeSignal = null;
      }
    }

    equityCurve[i] = equity;

    if (!inPosition && pendingSignal === null && i < n - 1 && frame.validMask[i] === 1) {
      const prefix = sliceFeatureFrame(frame, 0, i + 1);
      const evalResult = signalProvider(prefix, i);
      if (isValidBoxSignal(evalResult, cfg.minStructuralRR)) {
        pendingSignal = evalResult;
        pendingSignalBar = i;
      }
    }
  }

  if (inPosition && activeSignal !== null) {
    const lastIdx = n - 1;
    const lastClose = frame.close[lastIdx];
    if (Number.isFinite(lastClose) && lastClose > 0) {
      const dir = activeSignal.direction;
      const exitPrice =
        dir === "LONG" ? lastClose * (1 - slipMult) : lastClose * (1 + slipMult);
      const grossPnl =
        dir === "LONG"
          ? (exitPrice - entryPrice) * quantity
          : (entryPrice - exitPrice) * quantity;
      const costInr = computeIndianTransactionCost(
        dir,
        entryPrice * quantity,
        exitPrice * quantity,
        cfg.cost
      );
      const netPnl = grossPnl - costInr;
      const riskTotal = riskPerUnit * quantity;
      const plannedRR =
        riskTotal > 0
          ? (Math.abs(targetPrice - entryPrice) * quantity) / riskTotal
          : 0;

      equity += netPnl;
      equityCurve[lastIdx] = equity;

      trades.push({
        strategyId: activeSignal.id,
        category: activeSignal.category,
        direction: dir,
        signalBarIndex: entryBarIndex,
        entryBarIndex,
        exitBarIndex: lastIdx,
        entryTimeMs: frame.timestampsMs[entryBarIndex],
        exitTimeMs: frame.timestampsMs[lastIdx],
        entryPrice,
        exitPrice,
        protectedSl,
        firstTargetPrice: targetPrice,
        plannedRR,
        quantity,
        grossPnlInr: grossPnl,
        totalCostInr: costInr,
        netPnlInr: netPnl,
        netR: riskTotal > 0 ? netPnl / riskTotal : 0,
        maePct: peakAdversePct,
        mfePct: peakFavorablePct,
        exitReason: "END_OF_DATA",
      });
    }
  }

  return {
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    barCount: n,
    metrics: aggregateMetrics(
      trades,
      cfg.initialCapitalInr,
      equityCurve,
      insufficientData
    ),
    equityCurve,
    trades,
  };
}

/**
 * Runs a 3-window (configurable) zero-copy Walk-Forward backtest using
 * `sliceFeatureFrame` with zero lookahead across train/test splits.
 */
export function runWalkForwardBacktest(
  frame: FeatureFrame,
  signalProvider: BacktestSignalProvider,
  configPatch?: BacktestConfigPatch
): WalkForwardReport {
  const cfg = resolveBacktestConfig(configPatch);
  const n = frame.length;
  const winCount = cfg.walkForwardWindows;
  const windows: WalkForwardWindowReport[] = [];
  const stitchedTrades: BacktestTrade[] = [];

  if (n < cfg.minBarsForBacktest * winCount) {
    const emptyCurve = new Float64Array(0);
    return {
      symbol: frame.symbol,
      timeframe: frame.timeframe,
      windowCount: winCount,
      stitchedTestMetrics: aggregateMetrics(
        stitchedTrades,
        cfg.initialCapitalInr,
        emptyCurve,
        true
      ),
      windows,
      insufficientData: true,
    };
  }

  const chunkSize = Math.floor(n / winCount);
  const stitchedCurve = new Float64Array(n);
  stitchedCurve.fill(cfg.initialCapitalInr);

  for (let w = 0; w < winCount; w += 1) {
    const start = w * chunkSize;
    const end = w === winCount - 1 ? n : (w + 1) * chunkSize;
    const span = end - start;
    const split = start + Math.max(1, Math.floor(span * cfg.inSampleRatio));

    const trainSlice = sliceFeatureFrame(frame, start, split);
    const testSlice = sliceFeatureFrame(frame, split, end);

    const trainReport = runBacktest(trainSlice, signalProvider, cfg);
    const testReport = runBacktest(testSlice, signalProvider, cfg);

    for (let t = 0; t < testReport.trades.length; t += 1) {
      stitchedTrades.push(testReport.trades[t]);
    }
    stitchedCurve.set(testReport.equityCurve, split);

    windows.push({
      windowIndex: w,
      trainStart: start,
      trainEnd: split,
      testStart: split,
      testEnd: end,
      trainMetrics: trainReport.metrics,
      testMetrics: testReport.metrics,
    });
  }

  return {
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    windowCount: winCount,
    stitchedTestMetrics: aggregateMetrics(
      stitchedTrades,
      cfg.initialCapitalInr,
      stitchedCurve,
      false
    ),
    windows,
    insufficientData: false,
  };
}
