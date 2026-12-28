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

  if (trCount === 0) {
    return "UNKNOWN";
  }

  const avgTrPct = (sumTrRatio / trCount) * 100;
  if (avgTrPct >= 2.2) {
    return "VOLATILE_EXPANSION";
  }
  if (avgTrPct <= 0.35) {
    return "VOLATILE_COMPRESSION";
  }

  if (Number.isFinite(anchorClose) && anchorClose > 0) {
    const retPct = ((lastClose - anchorClose) / anchorClose) * 100;
    if (retPct >= 1.8) return "TRENDING_UP";
    if (retPct <= -1.8) return "TRENDING_DOWN";
  }

  return "RANGING";
}

function computeVerifiedFirstTarget(signal: BoxEligibleSignal): number {
  const targets: readonly TargetLevel[] = signal.targets;
  if (!Array.isArray(targets) || targets.length === 0) {
    return NaN;
  }
  const t1 = targets[0];
  if (!t1 || !Number.isFinite(t1.price) || t1.price <= 0) {
    return NaN;
  }
  if (signal.direction === "LONG" && t1.price > signal.entry) return t1.price;
  if (signal.direction === "SHORT" && t1.price < signal.entry) return t1.price;
  return NaN;
}

function computeActualRR(signal: BoxEligibleSignal, firstTarget: number): number {
  if (
    !Number.isFinite(signal.entry) ||
    !Number.isFinite(signal.protectedSl) ||
    !Number.isFinite(firstTarget)
  ) {
    return NaN;
  }
  const risk =
    signal.direction === "LONG"
      ? signal.entry - signal.protectedSl
      : signal.protectedSl - signal.entry;
  const reward =
    signal.direction === "LONG"
      ? firstTarget - signal.entry
      : signal.entry - firstTarget;
  if (risk <= 0 || reward <= 0) return NaN;
  return reward / risk;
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
  const firstTarget = computeVerifiedFirstTarget(signal);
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
  if (regime === "RANGING") {
    if (descriptor.group === "CANDLE" || descriptor.group === "PULLBACK") return 0.9;
    return 0.45;
  }
  if (regime === "VOLATILE_EXPANSION") {
    if (descriptor.group === "BREAKOUT" || descriptor.group === "MOMENTUM") return 0.85;
    return 0.4;
  }
  if (regime === "VOLATILE_COMPRESSION") {
    if (descriptor.group === "BREAKOUT") return 0.9;
    return 0.5;
  }
  return 0.5;
}

function computeOverlayConfluence(
  signal: BoxEligibleSignal,
  overlays: readonly StructuralOverlayPayload[]
): number {
  if (overlays.length === 0) return 0.5;

  let matches = 0;
  let recognized = 0;

  for (let i = 0; i < overlays.length; i += 1) {
    const ov = overlays[i];
    if (!ov || !ov.data) continue;
    const data = ov.data;

    if (ov.overlayType === "DEALER_GEX_DRIFT") {
      const bias = data["regime"];
      if (typeof bias !== "string" || bias === "UNAVAILABLE") continue;
      recognized += 1;
      if (
        (signal.direction === "LONG" &&
          (bias === "POSITIVE_GAMMA_CALM" ||
            bias === "POSITIVE_GAMMA" ||
            bias === "BULL_DRIFT")) ||
        (signal.direction === "SHORT" &&
          (bias === "NEGATIVE_GAMMA_VOLATILE" ||
            bias === "NEGATIVE_GAMMA" ||
            bias === "BEAR_DRIFT"))
      ) {
        matches += 1;
      }
    } else if (ov.overlayType === "VOLUME_PROFILE_ENGINE") {
      const bias = data["bias"];
      if (typeof bias !== "string" || bias === "UNAVAILABLE") continue;
      recognized += 1;
      if (
        (signal.direction === "LONG" && bias === "BULLISH") ||
        (signal.direction === "SHORT" && bias === "BEARISH")
      ) {
        matches += 1;
      }
    } else if (ov.overlayType === "MARKET_PROFILE_TPO") {
      const bias = data["balance"];
      if (typeof bias !== "string" || bias === "UNAVAILABLE") continue;
      recognized += 1;
      if (
        (signal.direction === "LONG" && bias === "ABOVE_VALUE") ||
        (signal.direction === "SHORT" && bias === "BELOW_VALUE")
      ) {
        matches += 1;
      }
    }
  }

  return recognized > 0 ? matches / recognized : 0.5;
}

function computeBacktestEdge(
  metrics: BacktestMetrics | undefined
): number {
  if (!metrics || metrics.insufficientData || metrics.trades <= 0) {
    return 0.5;
  }
  const expVal = Number.isFinite(metrics.expectancyR) ? metrics.expectancyR : NaN;
  const pfVal =
    metrics.profitFactor === Infinity
      ? 2.5
      : Number.isFinite(metrics.profitFactor)
        ? metrics.profitFactor
        : NaN;
  if (!Number.isFinite(expVal) || !Number.isFinite(pfVal)) {
    return 0.5;
  }
  const expNorm = Math.max(0, Math.min(1, (expVal + 0.5) / 2.0));
  const pfNorm = Math.max(0, Math.min(1, pfVal / 2.5));
  return 0.6 * expNorm + 0.4 * pfNorm;
}

function normalizeConfidence(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  if (raw > 1) return Math.max(0, Math.min(1, raw / 100));
  return Math.max(0, Math.min(1, raw));
}

function normalizeRR(rr: number, minRR: number): number {
  if (!Number.isFinite(rr) || !Number.isFinite(minRR) || rr + 1e-12 < minRR) return 0;
  return Math.max(0, Math.min(1, (rr - minRR) / 2.5 + 0.5));
}

/**
 * Evaluates enabled descriptors from `registry` in 2 deterministic passes
 * (overlays first, signals second), enforces `rr >= minStructuralRR` using
 * verified level geometry, and returns at most ONE `primary` signal for the
 * chart R:R box.
 */
export function selectPrimaryStrategy(
  registry: StrategyRegistry,
  context: StrategyContext,
  backtestByStrategyId?: Readonly<Record<string, BacktestMetrics>>,
  configPatch?: SelectorConfigPatch
): StrategySelectionResult {
  const cfg = resolveSelectorConfig(configPatch);
  const regime =
    context.regime !== "UNKNOWN" ? context.regime : inferMarketRegime(context.frame);

  const overlays: StructuralOverlayPayload[] = [];
  if (context.overlays && context.overlays.length > 0) {
    for (let i = 0; i < context.overlays.length; i += 1) {
      const ov = context.overlays[i];
      if (ov && ov.kind === "OVERLAY") {
        overlays.push(ov);
      }
    }
  }

  const candidateMeta: Array<{
    cand: ScoredSignalCandidate;
    confNorm: number;
    actualRR: number;
  }> = [];

  let evaluatedOverlays = 0;
  let emittedOverlays = 0;
  let evaluatedSignals = 0;
  let acceptedSignals = 0;
  let rejectedSignals = 0;
  let neutralResults = 0;

  const descriptors: readonly StrategyDescriptor[] = registry.descriptors;

  // Pass 1: Evaluate all enabled structural overlays first so signal confluence is order-independent.
  for (let i = 0; i < descriptors.length; i += 1) {
    const d = descriptors[i];
    if (!registry.isEnabled(d.id) || !isOverlayDescriptor(d)) {
      continue;
    }

    evaluatedOverlays += 1;
    const res = d.evaluate(context);
    if (!res) {
      neutralResults += 1;
      continue;
    }
    if (res.kind === "NONE") {
      neutralResults += 1;
      continue;
    }
    if (res.kind === "OVERLAY") {
      overlays.push(res);
      emittedOverlays += 1;
    }
  }

  const contextMinRR =
    context.minStructuralRR !== undefined &&
    Number.isFinite(context.minStructuralRR) &&
    context.minStructuralRR > 0
      ? context.minStructuralRR
      : cfg.minStructuralRR;
  const globalMinRR = Math.max(cfg.minStructuralRR, contextMinRR);

  // Pass 2: Evaluate enabled box-eligible signals against the complete overlay set.
  for (let i = 0; i < descriptors.length; i += 1) {
    const d = descriptors[i];
    if (!registry.isEnabled(d.id) || !isSignalDescriptor(d)) {
      continue;
    }

    evaluatedSignals += 1;
    const res = d.evaluate(context);
    if (!res) {
      rejectedSignals += 1;
      continue;
    }
    if (res.kind === "NONE") {
      neutralResults += 1;
      continue;
    }
    if (res.kind !== "SIGNAL") {
      rejectedSignals += 1;
      continue;
    }

    const descMinRR = Number.isFinite(d.minStructuralRR) ? d.minStructuralRR : globalMinRR;
    const effectiveMinRR = Math.max(globalMinRR, descMinRR);
    if (!passesSignalGate(res, effectiveMinRR)) {
      rejectedSignals += 1;
      continue;
    }

    const firstTarget = computeVerifiedFirstTarget(res);
    const actualRR = computeActualRR(res, firstTarget);
    if (!Number.isFinite(actualRR)) {
      rejectedSignals += 1;
      continue;
    }

    acceptedSignals += 1;
    const confNorm = normalizeConfidence(res.confidence);
    const rrNorm = normalizeRR(actualRR, effectiveMinRR);
    const regimeFit = computeRegimeFit(d, res, regime);
    const overlayConfluence = computeOverlayConfluence(res, overlays);
    const btMetrics =
      backtestByStrategyId &&
      Object.prototype.hasOwnProperty.call(backtestByStrategyId, d.id)
        ? backtestByStrategyId[d.id]
        : undefined;
    const backtestEdge = computeBacktestEdge(btMetrics);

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

    const safeScore = Number.isFinite(rawScore) ? rawScore : 0;
    const cand: ScoredSignalCandidate = {
      descriptorId: d.id,
      descriptorName: d.name,
      orderIndex: i,
      score: safeScore,
      regimeFit,
      overlayConfluence,
      backtestEdge,
      signal: res,
    };
    candidateMeta.push({ cand, confNorm, actualRR });
  }

  candidateMeta.sort((a, b) => {
    if (b.cand.score !== a.cand.score) return b.cand.score - a.cand.score;
    if (b.confNorm !== a.confNorm) return b.confNorm - a.confNorm;
    if (b.actualRR !== a.actualRR) return b.actualRR - a.actualRR;
    return a.cand.orderIndex - b.cand.orderIndex;
  });

  const sortedCandidates = candidateMeta.map((m) => m.cand);
  const winner = sortedCandidates.length > 0 ? sortedCandidates[0] : null;
  const runnersUp =
    sortedCandidates.length > 1
      ? sortedCandidates.slice(1, 1 + cfg.maxRunnersUp)
      : [];

  const frame = context.frame;
  const clampedIdx =
    frame.length > 0
      ? Math.max(0, Math.min(frame.length - 1, Math.trunc(context.evalIndex)))
      : -1;
  const asOfMs =
    clampedIdx >= 0 && Number.isFinite(frame.timestampsMs[clampedIdx])
      ? frame.timestampsMs[clampedIdx]
      : 0;

  return Object.freeze({
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs,
    regime,
    primary: winner ? winner.signal : null,
    primaryDescriptorId: winner ? winner.descriptorId : null,
    runnersUp: Object.freeze(runnersUp),
    overlays: Object.freeze(overlays),
    telemetry: Object.freeze({
      evaluatedOverlays,
      emittedOverlays,
      evaluatedSignals,
      acceptedSignals,
      rejectedSignals,
      neutralResults,
    }),
  });
}
