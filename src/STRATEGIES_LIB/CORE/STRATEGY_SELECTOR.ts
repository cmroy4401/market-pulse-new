// src/STRATEGIES_LIB/CORE/STRATEGY_SELECTOR.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/STRATEGY_SELECTOR.ts — STEP 03 (FILE 08/90)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Deterministic live ranking engine that evaluates enabled descriptors from
 *   `STRATEGY_REGISTRY`, collects `StructuralOverlayPayload` items (zero box
 *   fields), drops `NONE` or invalid-R:R signals, and selects at most ONE
 *   `primary` `BoxEligibleSignal` for the chart R:R box. Zero UI, zero React.
 *
 * INPUTS:
 *   - `StrategyRegistry`, `isOverlayDescriptor`, `isSignalDescriptor`
 *     (from `CORE/STRATEGY_REGISTRY.ts` #07)
 *   - `StrategyContext`, `BoxEligibleSignal`, `StructuralOverlayPayload`,
 *     `MarketRegime`, `hasValidStructuralRR` (from `CORE/FEATURE_BUILDER.ts` #01)
 *   - Optional `BacktestMetrics` map (from `CORE/BACKTESTER.ts` #04)
 *
 * EXPORTS:
 *   - Types: SelectorWeights, SelectorConfig, SelectorConfigPatch,
 *     ScoredSignalCandidate, SelectorTelemetry, StrategySelectionResult
 *   - Constants: DEFAULT_SELECTOR_CONFIG
 *   - Functions: inferMarketRegime, selectPrimaryStrategy
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless selector).
 *
 * CONNECTED MODULES:
 *   - Upstream: `CORE/FEATURE_BUILDER.ts` (#01), `CORE/BACKTESTER.ts` (#04),
 *     `CORE/STRATEGY_REGISTRY.ts` (#07)
 *   - Downstream: `CORE/index.ts` (#09), `src/STRATEGIES_LIB/index.ts`,
 *     `CHART_PAGE/ENGINE/`
 * ============================================================================
 */

import type { BacktestMetrics } from "./BACKTESTER";
import type {
  BoxEligibleSignal,
  FeatureFrame,
  MarketRegime,
  StrategyContext,
  StructuralOverlayPayload,
  TargetLevel,
} from "./FEATURE_BUILDER";
import { DEFAULT_FEATURE_CONFIG, hasValidStructuralRR } from "./FEATURE_BUILDER";
import type {
  SignalStrategyDescriptor,
  StrategyDescriptor,
  StrategyRegistry,
} from "./STRATEGY_REGISTRY";
import { isOverlayDescriptor, isSignalDescriptor } from "./STRATEGY_REGISTRY";

/** Relative weights used to rank valid `BoxEligibleSignal` candidates. */
export interface SelectorWeights {
  readonly confidence: number;
  readonly rr: number;
  readonly regimeFit: number;
  readonly overlayConfluence: number;
  readonly backtestEdge: number;
}

/** Configuration governing R:R gates, scoring weights, and runner-up cap. */
export interface SelectorConfig {
  readonly minStructuralRR: number;
  readonly maxRunnersUp: number;
  readonly weights: SelectorWeights;
}

/** Optional partial overrides for `SelectorConfig`. */
export interface SelectorConfigPatch {
  readonly minStructuralRR?: number;
  readonly maxRunnersUp?: number;
  readonly weights?: Partial<SelectorWeights>;
}

/** Scored signal candidate retained for audit and `runnersUp` logging. */
export interface ScoredSignalCandidate {
  readonly descriptorId: string;
  readonly descriptorName: string;
  readonly orderIndex: number;
  readonly score: number;
  readonly regimeFit: number;
  readonly overlayConfluence: number;
  readonly backtestEdge: number;
  readonly signal: BoxEligibleSignal;
}

/** Per-evaluation counters for telemetry and debugging. */
export interface SelectorTelemetry {
  readonly evaluatedOverlays: number;
  readonly emittedOverlays: number;
  readonly evaluatedSignals: number;
  readonly acceptedSignals: number;
  readonly rejectedSignals: number;
  readonly neutralResults: number;
}

/** Output envelope; ONLY `primary` draws the chart R:R box. */
export interface StrategySelectionResult {
  readonly symbol: string;
  readonly timeframe: string;
  readonly asOfMs: number;
  readonly regime: MarketRegime;
  readonly primary: BoxEligibleSignal | null;
  readonly primaryDescriptorId: string | null;
  readonly runnersUp: readonly ScoredSignalCandidate[];
  readonly overlays: readonly StructuralOverlayPayload[];
  readonly telemetry: SelectorTelemetry;
}

/** Default ranking weights calibrated for NSE/BSE spot & F&O setups. */
export const DEFAULT_SELECTOR_CONFIG: SelectorConfig = Object.freeze({
  minStructuralRR: DEFAULT_FEATURE_CONFIG.minStructuralRR,
  maxRunnersUp: 5,
  weights: Object.freeze({
    confidence: 0.35,
    rr: 0.2,
    regimeFit: 0.2,
    overlayConfluence: 0.15,
    backtestEdge: 0.1,
  }),
});

function nonNegOrDefault(val: number | undefined, fallback: number): number {
  return val !== undefined && Number.isFinite(val) && val >= 0 ? val : fallback;
}

function resolveSelectorConfig(patch?: SelectorConfigPatch): SelectorConfig {
  if (!patch) {
    return DEFAULT_SELECTOR_CONFIG;
  }
  const d = DEFAULT_SELECTOR_CONFIG;
  const w = patch.weights;

  const minRR =
    patch.minStructuralRR !== undefined &&
    Number.isFinite(patch.minStructuralRR) &&
    patch.minStructuralRR > 0
      ? patch.minStructuralRR
      : d.minStructuralRR;

  const maxRunnersUp =
    patch.maxRunnersUp !== undefined &&
    Number.isFinite(patch.maxRunnersUp) &&
    patch.maxRunnersUp >= 0
      ? Math.trunc(patch.maxRunnersUp)
      : d.maxRunnersUp;

  return Object.freeze({
    minStructuralRR: minRR,
    maxRunnersUp,
    weights: Object.freeze({
      confidence: nonNegOrDefault(w?.confidence, d.weights.confidence),
      rr: nonNegOrDefault(w?.rr, d.weights.rr),
      regimeFit: nonNegOrDefault(w?.regimeFit, d.weights.regimeFit),
      overlayConfluence: nonNegOrDefault(
        w?.overlayConfluence,
        d.weights.overlayConfluence
      ),
      backtestEdge: nonNegOrDefault(w?.backtestEdge, d.weights.backtestEdge),
    }),
  });
}

function lastFiniteClose(frame: FeatureFrame): number {
  for (let i = frame.length - 1; i >= 0; i -= 1) {
    if (frame.validMask[i] === 1 && Number.isFinite(frame.close[i])) {
      return frame.close[i];
    }
  }
  return NaN;
}

/**
 * Infers a coarse `MarketRegime` from causal `FeatureFrame` returns & range.
 * Returns `"UNKNOWN"` when insufficient valid bars exist (no fake trend).
 */
export function inferMarketRegime(frame: FeatureFrame): MarketRegime {
  const n = frame.length;
  if (n < 20 || frame.validCandleCount < 20) {
    return "UNKNOWN";
  }

  const lastClose = lastFiniteClose(frame);
  if (!Number.isFinite(lastClose) || lastClose <= 0) {
    return "UNKNOWN";
  }

  const lookback = Math.min(20, n - 1);
  let anchorClose = NaN;
  for (let i = n - 1 - lookback; i >= 0; i -= 1) {
    if (frame.validMask[i] === 1 && Number.isFinite(frame.close[i]) && frame.close[i] > 0) {
      anchorClose = frame.close[i];
      break;
    }
  }

  let sumTrRatio = 0;
  let trCount = 0;
  const start = Math.max(0, n - 14);
  for (let i = start; i < n; i += 1) {
    if (frame.validMask[i] === 1 && Number.isFinite(frame.tr[i]) && frame.close[i] > 0) {
      sumTrRatio += frame.tr[i] / frame.close[i];
      trCount += 1;
    }
  }

  const avgTrPct = trCount > 0 ? (sumTrRatio / trCount) * 100 : 0;
  if (avgTrPct >= 2.2) {
    return "HIGH_VOLATILITY";
  }
  if (trCount > 0 && avgTrPct <= 0.35) {
    return "LOW_VOLATILITY";
  }

  if (Number.isFinite(anchorClose) && anchorClose > 0) {
    const retPct = ((lastClose - anchorClose) / anchorClose) * 100;
    if (retPct >= 1.8) return "TRENDING_UP";
    if (retPct <= -1.8) return "TRENDING_DOWN";
  }

  return "RANGE_BOUND";
}
function pickFirstTargetPrice(signal: BoxEligibleSignal): number {
  const targets: readonly TargetLevel[] = signal.targets;
  for (let i = 0; i < targets.length; i += 1) {
    const px = targets[i].price;
    if (!Number.isFinite(px) || px <= 0) continue;
    if (signal.direction === "LONG" && px > signal.entry) return px;
    if (signal.direction === "SHORT" && px < signal.entry) return px;
  }
  return NaN;
}

function passesSignalGate(
  signal: BoxEligibleSignal,
  minStructuralRR: number
): boolean {
  if (signal.kind !== "SIGNAL") return false;
  if (
    !Number.isFinite(signal.entry) ||
    !Number.isFinite(signal.protectedSl) ||
    signal.entry <= 0 ||
    signal.protectedSl <= 0
  ) {
    return false;
  }
  const firstTarget = pickFirstTargetPrice(signal);
  if (!Number.isFinite(firstTarget)) return false;

  return hasValidStructuralRR(
    signal.direction,
    signal.entry,
    signal.protectedSl,
    firstTarget,
    minStructuralRR
  );
}

function computeRegimeFit(
  descriptor: SignalStrategyDescriptor,
  signal: BoxEligibleSignal,
  regime: MarketRegime
): number {
  if (regime === "UNKNOWN") return 0.5;
  if (regime === "TRENDING_UP") {
    if (signal.direction === "LONG" && descriptor.group !== "PULLBACK") return 1;
    if (descriptor.group === "PULLBACK") return 0.7;
    return 0.25;
  }
  if (regime === "TRENDING_DOWN") {
    if (signal.direction === "SHORT" && descriptor.group !== "PULLBACK") return 1;
    if (descriptor.group === "PULLBACK") return 0.7;
    return 0.25;
  }
  if (regime === "RANGE_BOUND") {
    if (descriptor.group === "CANDLE" || descriptor.group === "PULLBACK") return 0.9;
    return 0.45;
  }
  if (regime === "HIGH_VOLATILITY") {
    if (descriptor.group === "BREAKOUT" || descriptor.group === "MOMENTUM") return 0.85;
    return 0.4;
  }
  return descriptor.group === "CANDLE" ? 0.7 : 0.5;
}

function computeOverlayConfluence(
  signal: BoxEligibleSignal,
  overlays: readonly StructuralOverlayPayload[]
): number {
  if (overlays.length === 0) return 0.5;

  let matches = 0;
  let total = 0;

  for (let i = 0; i < overlays.length; i += 1) {
    const ov = overlays[i];
    const data = ov.data;
    total += 1;

    if (ov.overlayType === "DEALER_GEX_DRIFT") {
      const bias = data["regime"];
      if (
        (signal.direction === "LONG" && (bias === "POSITIVE_GAMMA" || bias === "BULL_DRIFT")) ||
        (signal.direction === "SHORT" && (bias === "NEGATIVE_GAMMA" || bias === "BEAR_DRIFT"))
      ) {
        matches += 1;
      }
    } else if (ov.overlayType === "VOLUME_PROFILE_ENGINE") {
      const bias = data["bias"];
      if (
        (signal.direction === "LONG" && bias === "BULLISH") ||
        (signal.direction === "SHORT" && bias === "BEARISH")
      ) {
        matches += 1;
      }
    } else if (ov.overlayType === "MARKET_PROFILE_TPO") {
      const bias = data["balance"];
      if (
        (signal.direction === "LONG" && bias === "ABOVE_VALUE") ||
        (signal.direction === "SHORT" && bias === "BELOW_VALUE")
      ) {
        matches += 1;
      }
    }
  }

  return total > 0 ? matches / total : 0.5;
}

function computeBacktestEdge(
  metrics: BacktestMetrics | undefined
): number {
  if (!metrics || metrics.insufficientData || metrics.trades === 0) {
    return 0.5;
  }
  const expNorm = Math.max(0, Math.min(1, (metrics.expectancyR + 0.5) / 2.0));
  const pfNorm = Math.max(0, Math.min(1, metrics.profitFactor / 2.5));
  return 0.6 * expNorm + 0.4 * pfNorm;
}

function normalizeConfidence(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  if (raw > 1) return Math.max(0, Math.min(1, raw / 100));
  return Math.max(0, Math.min(1, raw));
}

function normalizeRR(rr: number, minRR: number): number {
  if (!Number.isFinite(rr) || rr < minRR) return 0;
  return Math.max(0, Math.min(1, (rr - minRR) / 2.5 + 0.5));
}

/**
 * Evaluates enabled descriptors from `registry`, collects structural overlays,
 * enforces `rr >= minStructuralRR`, and returns at most ONE `primary` signal
 * for the chart R:R box.
 */
export function selectPrimaryStrategy(
  registry: StrategyRegistry,
  context: StrategyContext,
  backtestByStrategyId?: Readonly<Record<string, BacktestMetrics>>,
  configPatch?: SelectorConfigPatch
): StrategySelectionResult {
  const cfg = resolveSelectorConfig(configPatch);
  const regime = inferMarketRegime(context.frame);

  const overlays: StructuralOverlayPayload[] = [];
  const candidates: ScoredSignalCandidate[] = [];

  let evaluatedOverlays = 0;
  let emittedOverlays = 0;
  let evaluatedSignals = 0;
  let acceptedSignals = 0;
  let rejectedSignals = 0;
  let neutralResults = 0;

  const descriptors: readonly StrategyDescriptor[] = registry.descriptors;

  for (let i = 0; i < descriptors.length; i += 1) {
    const d = descriptors[i];
    if (!registry.isEnabled(d.id)) {
      continue;
    }

    if (isOverlayDescriptor(d)) {
      evaluatedOverlays += 1;
      const res = d.evaluate(context);
      if (res.kind === "NONE") {
        neutralResults += 1;
        continue;
      }
      if (res.kind === "OVERLAY") {
        overlays.push(res);
        emittedOverlays += 1;
      }
      continue;
    }

    if (isSignalDescriptor(d)) {
      evaluatedSignals += 1;
      const res = d.evaluate(context);
      if (res.kind === "NONE") {
        neutralResults += 1;
        continue;
      }
      if (res.kind !== "SIGNAL") {
        rejectedSignals += 1;
        continue;
      }

      const effectiveMinRR = Math.max(cfg.minStructuralRR, d.minStructuralRR);
      if (!passesSignalGate(res, effectiveMinRR)) {
        rejectedSignals += 1;
        continue;
      }

      acceptedSignals += 1;
      const confNorm = normalizeConfidence(res.confidence);
      const rrNorm = normalizeRR(res.rr, effectiveMinRR);
      const regimeFit = computeRegimeFit(d, res, regime);
      const overlayConfluence = computeOverlayConfluence(res, overlays);
      const backtestEdge = computeBacktestEdge(
        backtestByStrategyId ? backtestByStrategyId[d.id] : undefined
      );

      const w = cfg.weights;
      const weightSum =
        w.confidence + w.rr + w.regimeFit + w.overlayConfluence + w.backtestEdge;
      const rawScore =
        weightSum > 0
          ? (w.confidence * confNorm +
              w.rr * rrNorm +
              w.regimeFit * regimeFit +
              w.overlayConfluence * overlayConfluence +
              w.backtestEdge * backtestEdge) /
            weightSum
          : confNorm;

      candidates.push({
        descriptorId: d.id,
        descriptorName: d.name,
        orderIndex: i,
        score: rawScore,
        regimeFit,
        overlayConfluence,
        backtestEdge,
        signal: res,
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.signal.confidence !== a.signal.confidence) {
      return b.signal.confidence - a.signal.confidence;
    }
    if (b.signal.rr !== a.signal.rr) return b.signal.rr - a.signal.rr;
    return a.orderIndex - b.orderIndex;
  });

  const winner = candidates.length > 0 ? candidates[0] : null;
  const runnersUp =
    candidates.length > 1
      ? candidates.slice(1, 1 + cfg.maxRunnersUp)
      : [];

  return Object.freeze({
    symbol: context.symbol,
    timeframe: context.timeframe,
    asOfMs: context.asOfMs,
    regime,
    primary: winner ? winner.signal : null,
    primaryDescriptorId: winner ? winner.descriptorId : null,
    runnersUp,
    overlays,
    telemetry: {
      evaluatedOverlays,
      emittedOverlays,
      evaluatedSignals,
      acceptedSignals,
      rejectedSignals,
      neutralResults,
    },
  });
}
