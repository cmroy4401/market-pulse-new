// src/SHARED_LIB/FORMAT/BUILDUP_LOGIC.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/FORMAT/BUILDUP_LOGIC.ts — STEP 02 (FILE 06/37)
 * UNIT-SAFE BUILDUP CLASSIFIER, ADAPTIVE NOISE FLOORS & DUAL-LEG PAIR ENGINE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the deterministic, unit-safe price-vs-OI buildup classification
 *   and institutional option-flow interpretation engine for NSE/BSE markets:
 *     - Strict unit normalization (`percent`, `ratio`, `current/previous`, or
 *       `delta/previous`) with zero/negative-denominator guards so missing OI
 *       yields `'UNAVAILABLE'` rather than fabricated neutral/buildup states.
 *     - Timeframe- and instrument-calibrated noise floors (`1m`..`session`,
 *       `equity` / `futures` / `option`) with optional `atrPct` / `ivPct`
 *       volatility-adaptive scaling.
 *     - Live SSE anti-flicker hysteresis dead-band (`0.75x` exit floor when
 *       preserving an active buildup quadrant across boundary ticks).
 *     - OI-to-volume stickiness weighting (distinguishing fresh institutional
 *       positioning from high-volume intraday churn) and log-damped `0..100`
 *       conviction scoring.
 *     - Seller-dominant Indian F&O CE/PE underlying bias decoding, dual-leg
 *       strike-pair regime detection (`STRADDLE_WRITING_PIN`,
 *       `BULLISH_SQUEEZE_CONFIRMATION`, `BEARISH_BREAKDOWN_CONFIRMATION`,
 *       `BREAKOUT_EXPANSION`), multi-timeframe consensus, and batch breadth
 *       distribution summaries.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `./NUMBER_FORMATTERS`.
 *   - Exports: `BUILDUP_TIMEFRAME_FLOORS`, `BUILDUP_INSTRUMENT_MULTIPLIERS`,
 *              `BUILDUP_HYSTERESIS_RATIO`, `BUILDUP_SHORT_CODES`,
 *              `BuildUpCode`, `ShortBuildUpCode`, `BuildUpTimeframe`,
 *              `BuildUpInstrumentKind`, `BuildUpStrength`, `DirectionalBias`,
 *              `OptionContractSide`, `OptionDeskAction`, `StrikePairRegime`,
 *              `DeltaUnit`, `BuildUpNoiseFloor`, `DeltaResolveInput`,
 *              `BuildUpInput`, `BuildUpClassification`,
 *              `OptionBuildUpInterpretation`, `StrikePairBuildupAnalysis`,
 *              `MultiTimeframeBuildupEntry`, `MultiTimeframeConsensus`,
 *              `BuildUpDistributionSummary`, `resolveDeltaPct`,
 *              `getBuildUpNoiseFloor`, `toShortBuildupCode`,
 *              `fromShortBuildupCode`, `classifyBuildUp`,
 *              `interpretOptionBuildup`, `classifyOptionLegBuildUp`,
 *              `analyzeStrikeBuildupPair`, `computeMultiTimeframeConsensus`,
 *              `isActionableBuildUp`, `summarizeBuildupDistribution`.
 *   - State:   Zero mutable module state (100% pure deterministic functions).
 *
 * Connected Modules:
 *   - Imports: `./NUMBER_FORMATTERS`
 *   - Used by: `FORMAT/MARKET_VOCABULARY.ts`, `FORMAT/index.ts`,
 *              `STRATEGIES_LIB/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`,
 *              `AI_AGENTS/`, and `CHART_PAGE/` via `@/SHARED_LIB`.
 * ============================================================================
 */

import {
  isFiniteNumber,
  normalizeZero,
  roundToDecimals,
} from './NUMBER_FORMATTERS';
import type { NumericInput } from './NUMBER_FORMATTERS';

export type BuildUpCode =
  | 'LONG_BUILDUP'
  | 'SHORT_BUILDUP'
  | 'SHORT_COVERING'
  | 'LONG_UNWINDING'
  | 'NEUTRAL'
  | 'UNAVAILABLE';

export type ShortBuildUpCode = 'LB' | 'SB' | 'SC' | 'LU' | 'NT' | 'NA';

export type BuildUpTimeframe =
  | '1m'
  | '3m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '1d'
  | 'session';

export type BuildUpInstrumentKind = 'equity' | 'futures' | 'option';

export type BuildUpStrength = 'none' | 'weak' | 'moderate' | 'strong' | 'extreme';

export type DirectionalBias = 'bullish' | 'bearish' | 'neutral';

export type OptionContractSide = 'CE' | 'PE';

export type OptionDeskAction =
  | 'CALL_BUYING'
  | 'CALL_WRITING'
  | 'CALL_SHORT_COVERING'
  | 'CALL_LONG_UNWINDING'
  | 'PUT_BUYING'
  | 'PUT_WRITING'
  | 'PUT_SHORT_COVERING'
  | 'PUT_LONG_UNWINDING'
  | 'NEUTRAL'
  | 'UNAVAILABLE';

export type StrikePairRegime =
  | 'STRADDLE_WRITING_PIN'
  | 'BULLISH_SQUEEZE_CONFIRMATION'
  | 'BEARISH_BREAKDOWN_CONFIRMATION'
  | 'BREAKOUT_EXPANSION'
  | 'BULLISH_FLOW'
  | 'BEARISH_FLOW'
  | 'MIXED_CONFLICT'
  | 'QUIET'
  | 'UNAVAILABLE';

export type DeltaUnit = 'percent' | 'ratio';

export interface BuildUpNoiseFloor {
  readonly timeframe: BuildUpTimeframe;
  readonly instrumentKind: BuildUpInstrumentKind;
  /** Minimum absolute price move (%) required to leave the neutral band. */
  readonly pricePct: number;
  /** Minimum absolute OI change (%) required to leave the neutral band. */
  readonly oiPct: number;
  /** Volatility multiplier applied on top of static baseline (`1` when static). */
  readonly adaptiveScale: number;
}

export interface DeltaResolveInput {
  /** Direct change value (`1.25` when `unit: 'percent'`, or `0.0125` when `unit: 'ratio'`). */
  readonly pct?: NumericInput;
  /** Interpretation of `pct` (default: `'percent'`). */
  readonly unit?: DeltaUnit;
  /** Current level (used with `previous` when `pct` is omitted). */
  readonly current?: NumericInput;
  /** Reference baseline level (must be strictly `> 0`). */
  readonly previous?: NumericInput;
  /** Signed absolute change (`current - previous`, used with `previous` when `pct` and `current` are omitted). */
  readonly delta?: NumericInput;
  /** Allow `current < 0` (default: `false` since spot/option prices & OI are non-negative). */
  readonly allowNegativeCurrent?: boolean;
}

export interface BuildUpInput {
  /** Direct price change value (interpreted via `priceUnit`, default `'percent'`). */
  readonly priceChangePct?: NumericInput;
  readonly priceUnit?: DeltaUnit;
  readonly priceCurrent?: NumericInput;
  readonly pricePrevious?: NumericInput;
  readonly priceDelta?: NumericInput;

  /** Direct OI change value (interpreted via `oiUnit`, default `'percent'`). */
  readonly oiChangePct?: NumericInput;
  readonly oiUnit?: DeltaUnit;
  readonly oiCurrent?: NumericInput;
  readonly oiPrevious?: NumericInput;
  readonly oiDelta?: NumericInput;

  /** Optional traded volume for OI-to-volume stickiness weighting. */
  readonly volume?: NumericInput;
  /** Optional timeframe calibration (default: `'5m'`). */
  readonly timeframe?: BuildUpTimeframe;
  /** Optional instrument kind (default: `'equity'`). */
  readonly instrumentKind?: BuildUpInstrumentKind;
  /** Optional daily ATR (%) for dynamic volatility-scaled noise floors. */
  readonly atrPct?: NumericInput;
  /** Optional option IV (%) for dynamic option-premium noise floors. */
  readonly ivPct?: NumericInput;
  /** Optional custom minimum absolute price change (%) overriding computed floor. */
  readonly minPricePct?: NumericInput;
  /** Optional custom minimum absolute OI change (%) overriding computed floor. */
  readonly minOiPct?: NumericInput;
  /** Previous classification on the same series to enable hysteresis anti-flicker. */
  readonly previousCode?: BuildUpCode | null;
}

export interface BuildUpClassification {
  readonly code: BuildUpCode;
  readonly shortCode: ShortBuildUpCode;
  /** Bias of the contract itself (`LONG_BUILDUP`/`SHORT_COVERING` -> `'bullish'`). */
  readonly contractBias: DirectionalBias;
  readonly strength: BuildUpStrength;
  /** Log-damped bounded conviction score in `[0, 100]`. */
  readonly score: number;
  readonly priceChangePct: number | null;
  readonly oiChangePct: number | null;
  readonly floor: BuildUpNoiseFloor;
  readonly passedPriceFloor: boolean;
  readonly passedOiFloor: boolean;
  readonly hysteresisApplied: boolean;
  /** `|oiDelta| / volume` when both are available, else `null`. */
  readonly oiToVolumeRatio: number | null;
  /** Conviction multiplier derived from OI stickiness (`[0.75, 1.15]`, `1` when unavailable). */
  readonly stickinessMultiplier: number;
}

export interface OptionBuildUpInterpretation {
  readonly side: OptionContractSide;
  readonly classification: BuildUpClassification;
  /** Underlying index/stock directional implication (accounts for CE vs PE inversion). */
  readonly underlyingBias: DirectionalBias;
  /** Institutional NSE/BSE option desk action label. */
  readonly deskAction: OptionDeskAction;
}

export interface StrikePairBuildupAnalysis {
  readonly strike: number | null;
  readonly ce: OptionBuildUpInterpretation;
  readonly pe: OptionBuildUpInterpretation;
  readonly regime: StrikePairRegime;
  readonly netUnderlyingBias: DirectionalBias;
  /** Combined pair conviction score (`0..100`). */
  readonly pairScore: number;
  /** Signed directional balance (`-100` strong bearish .. `+100` strong bullish). */
  readonly netBiasScore: number;
}

export interface MultiTimeframeBuildupEntry {
  readonly timeframe: BuildUpTimeframe;
  readonly classification: BuildUpClassification | OptionBuildUpInterpretation;
  /** Optional custom weight (defaults to timeframe hierarchy weight). */
  readonly weight?: number;
}

export interface MultiTimeframeConsensus {
  readonly bias: DirectionalBias;
  readonly dominantCode: BuildUpCode;
  readonly alignedCount: number;
  readonly totalValidCount: number;
  /** Weighted directional agreement ratio in `[0, 1]`. */
  readonly alignmentRatio: number;
  /** `true` when both bullish and bearish actionable timeframes coexist. */
  readonly divergenceDetected: boolean;
  /** Weighted net conviction score (`0..100`). */
  readonly consensusScore: number;
}

export interface BuildUpDistributionSummary {
  readonly total: number;
  readonly validCount: number;
  readonly actionableCount: number;
  readonly counts: Readonly<Record<BuildUpCode, number>>;
  readonly bullishCount: number;
  readonly bearishCount: number;
  readonly neutralCount: number;
  readonly dominantCode: BuildUpCode;
  /** Signed flow skew across actionable items (`-100` bearish .. `+100` bullish). */
  readonly netFlowScore: number;
  /** Mean conviction score across actionable items (`0` if none actionable). */
  readonly meanActionableScore: number;
}

/**
 * Exit-to-entry hysteresis ratio (`0.75`): once a series enters an active
 * buildup quadrant, boundary ticks remain locked until either leg drops below
 * `75%` of the entry threshold or flips direction.
 */
export const BUILDUP_HYSTERESIS_RATIO = 0.75;

/** Baseline price (%) and OI (%) noise floors per timeframe for spot/futures. */
export const BUILDUP_TIMEFRAME_FLOORS: Readonly<
  Record<
    BuildUpTimeframe,
    {
      readonly pricePct: number;
      readonly oiPct: number;
      readonly minutes: number;
      readonly mtfWeight: number;
    }
  >
> = Object.freeze({
  '1m': Object.freeze({ pricePct: 0.08, oiPct: 0.25, minutes: 1, mtfWeight: 0.6 }),
  '3m': Object.freeze({ pricePct: 0.12, oiPct: 0.4, minutes: 3, mtfWeight: 0.8 }),
  '5m': Object.freeze({ pricePct: 0.16, oiPct: 0.55, minutes: 5, mtfWeight: 1.0 }),
  '15m': Object.freeze({ pricePct: 0.25, oiPct: 0.85, minutes: 15, mtfWeight: 1.35 }),
  '30m': Object.freeze({ pricePct: 0.35, oiPct: 1.15, minutes: 30, mtfWeight: 1.5 }),
  '1h': Object.freeze({ pricePct: 0.45, oiPct: 1.5, minutes: 60, mtfWeight: 1.7 }),
  '1d': Object.freeze({ pricePct: 0.6, oiPct: 2.0, minutes: 375, mtfWeight: 2.0 }),
  session: Object.freeze({ pricePct: 0.35, oiPct: 1.25, minutes: 375, mtfWeight: 1.8 }),
});

/** Instrument volatility multipliers applied to baseline timeframe floors. */
export const BUILDUP_INSTRUMENT_MULTIPLIERS: Readonly<
  Record<
    BuildUpInstrumentKind,
    { readonly priceMult: number; readonly oiMult: number }
  >
> = Object.freeze({
  equity: Object.freeze({ priceMult: 1.0, oiMult: 1.0 }),
  futures: Object.freeze({ priceMult: 0.9, oiMult: 0.95 }),
  option: Object.freeze({ priceMult: 8.5, oiMult: 1.15 }),
});

/** Canonical compact 2-letter wire codes matching Option Chain tables. */
export const BUILDUP_SHORT_CODES: Readonly<Record<BuildUpCode, ShortBuildUpCode>> =
  Object.freeze({
    LONG_BUILDUP: 'LB',
    SHORT_BUILDUP: 'SB',
    SHORT_COVERING: 'SC',
    LONG_UNWINDING: 'LU',
    NEUTRAL: 'NT',
    UNAVAILABLE: 'NA',
  });

const SHORT_TO_LONG_MAP: Readonly<Record<ShortBuildUpCode, BuildUpCode>> =
  Object.freeze({
    LB: 'LONG_BUILDUP',
    SB: 'SHORT_BUILDUP',
    SC: 'SHORT_COVERING',
    LU: 'LONG_UNWINDING',
    NT: 'NEUTRAL',
    NA: 'UNAVAILABLE',
  });

const REFERENCE_DAILY_ATR_PCT = 1.5;
const REFERENCE_INDIA_IV_PCT = 15;
const SESSION_MINUTES = 375;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Resolves a percentage delta safely from direct percent, decimal ratio,
 * `(current, previous)`, or `(delta, previous)`. Returns `null` when required
 * operands are missing, non-finite, or have a non-positive denominator.
 */
export function resolveDeltaPct(input: DeltaResolveInput): number | null {
  if (isFiniteNumber(input.pct)) {
    const raw = input.unit === 'ratio' ? input.pct * 100 : input.pct;
    return normalizeZero(roundToDecimals(raw, 4));
  }

  if (!isFiniteNumber(input.previous) || input.previous <= 0) {
    return null;
  }

  if (isFiniteNumber(input.current)) {
    if (!input.allowNegativeCurrent && input.current < 0) {
      return null;
    }
    const pct = ((input.current - input.previous) / input.previous) * 100;
    return normalizeZero(roundToDecimals(pct, 4));
  }

  if (isFiniteNumber(input.delta)) {
    const pct = (input.delta / input.previous) * 100;
    return normalizeZero(roundToDecimals(pct, 4));
  }

  return null;
}

/**
 * Computes the calibrated noise floor for `(timeframe, instrumentKind)` with
 * optional volatility-adaptive scaling via `atrPct` (spot/futures) or `ivPct`
 * (options).
 */
export function getBuildUpNoiseFloor(
  timeframe: BuildUpTimeframe = '5m',
  instrumentKind: BuildUpInstrumentKind = 'equity',
  options?: {
    readonly atrPct?: NumericInput;
    readonly ivPct?: NumericInput;
    readonly minPricePct?: NumericInput;
    readonly minOiPct?: NumericInput;
  }
): BuildUpNoiseFloor {
  const base = BUILDUP_TIMEFRAME_FLOORS[timeframe];
  const mult = BUILDUP_INSTRUMENT_MULTIPLIERS[instrumentKind];

  let adaptiveScale = 1;
  if (
    instrumentKind === 'option' &&
    isFiniteNumber(options?.ivPct) &&
    options.ivPct > 0
  ) {
    adaptiveScale = clamp(options.ivPct / REFERENCE_INDIA_IV_PCT, 0.8, 2.2);
  } else if (isFiniteNumber(options?.atrPct) && options.atrPct > 0) {
    const tfRatio = Math.sqrt(base.minutes / SESSION_MINUTES);
    const expectedTfAtr = Math.max(0.15, REFERENCE_DAILY_ATR_PCT * tfRatio);
    const actualTfAtr = options.atrPct * tfRatio;
    adaptiveScale = clamp(actualTfAtr / expectedTfAtr, 0.75, 2.5);
  }

  const computedPrice =
    isFiniteNumber(options?.minPricePct) && options.minPricePct >= 0
      ? options.minPricePct
      : base.pricePct * mult.priceMult * adaptiveScale;

  const oiScale = 0.5 + 0.5 * adaptiveScale;
  const computedOi =
    isFiniteNumber(options?.minOiPct) && options.minOiPct >= 0
      ? options.minOiPct
      : base.oiPct * mult.oiMult * oiScale;

  return Object.freeze({
    timeframe,
    instrumentKind,
    pricePct: roundToDecimals(computedPrice, 4),
    oiPct: roundToDecimals(computedOi, 4),
    adaptiveScale: roundToDecimals(adaptiveScale, 3),
  });
}

/** Converts a canonical `BuildUpCode` to its compact 2-letter table code. */
export function toShortBuildupCode(code: BuildUpCode): ShortBuildUpCode {
  return BUILDUP_SHORT_CODES[code];
}

/** Converts a compact 2-letter wire/table code (`LB`/`SB`/`SC`/`LU`/`NT`/`NA`) back to `BuildUpCode`. */
export function fromShortBuildupCode(
  shortCode: string | null | undefined
): BuildUpCode {
  if (typeof shortCode !== 'string') {
    return 'UNAVAILABLE';
  }
  const key = shortCode.trim().toUpperCase() as ShortBuildUpCode;
  return SHORT_TO_LONG_MAP[key] ?? 'UNAVAILABLE';
}
function isActiveQuadrant(code: BuildUpCode | null | undefined): boolean {
  return (
    code === 'LONG_BUILDUP' ||
    code === 'SHORT_BUILDUP' ||
    code === 'SHORT_COVERING' ||
    code === 'LONG_UNWINDING'
  );
}

function resolveRawQuadrant(
  priceChangePct: number,
  oiChangePct: number
): BuildUpCode {
  if (priceChangePct > 0 && oiChangePct > 0) {
    return 'LONG_BUILDUP';
  }
  if (priceChangePct < 0 && oiChangePct > 0) {
    return 'SHORT_BUILDUP';
  }
  if (priceChangePct > 0 && oiChangePct < 0) {
    return 'SHORT_COVERING';
  }
  if (priceChangePct < 0 && oiChangePct < 0) {
    return 'LONG_UNWINDING';
  }
  return 'NEUTRAL';
}

function getContractBiasForCode(code: BuildUpCode): DirectionalBias {
  if (code === 'LONG_BUILDUP' || code === 'SHORT_COVERING') {
    return 'bullish';
  }
  if (code === 'SHORT_BUILDUP' || code === 'LONG_UNWINDING') {
    return 'bearish';
  }
  return 'neutral';
}

function resolveOiStickiness(input: BuildUpInput): {
  readonly ratio: number | null;
  readonly multiplier: number;
} {
  if (!isFiniteNumber(input.volume) || input.volume <= 0) {
    return { ratio: null, multiplier: 1 };
  }

  let absOiChange: number | null = null;
  if (isFiniteNumber(input.oiDelta)) {
    absOiChange = Math.abs(input.oiDelta);
  } else if (
    isFiniteNumber(input.oiCurrent) &&
    isFiniteNumber(input.oiPrevious)
  ) {
    absOiChange = Math.abs(input.oiCurrent - input.oiPrevious);
  }

  if (absOiChange === null) {
    return { ratio: null, multiplier: 1 };
  }

  const ratio = roundToDecimals(absOiChange / input.volume, 4);

  // Sticky institutional flow (high OI change relative to traded volume) boosts conviction;
  // pure intraday scalping churn (tiny net OI retention vs huge volume) dampens it.
  let multiplier: number;
  if (ratio >= 0.35) {
    multiplier = 1.15;
  } else if (ratio >= 0.15) {
    multiplier = 1.0 + ((ratio - 0.15) / 0.2) * 0.15;
  } else if (ratio >= 0.04) {
    multiplier = 0.88 + ((ratio - 0.04) / 0.11) * 0.12;
  } else {
    multiplier = 0.78 + (ratio / 0.04) * 0.1;
  }

  return {
    ratio,
    multiplier: roundToDecimals(clamp(multiplier, 0.75, 1.15), 3),
  };
}

function classifyStrength(score: number): BuildUpStrength {
  if (score <= 0) {
    return 'none';
  }
  if (score < 40) {
    return 'weak';
  }
  if (score < 65) {
    return 'moderate';
  }
  if (score < 85) {
    return 'strong';
  }
  return 'extreme';
}

/**
 * Classifies price-vs-OI buildup using unit-safe normalization, adaptive noise
 * floors, optional live-tick hysteresis anti-flicker, OI-to-volume stickiness,
 * and log-damped `0..100` conviction scoring.
 */
export function classifyBuildUp(input: BuildUpInput): BuildUpClassification {
  const timeframe = input.timeframe ?? '5m';
  const instrumentKind = input.instrumentKind ?? 'equity';
  const floor = getBuildUpNoiseFloor(timeframe, instrumentKind, {
    atrPct: input.atrPct,
    ivPct: input.ivPct,
    minPricePct: input.minPricePct,
    minOiPct: input.minOiPct,
  });

  const priceChangePct = resolveDeltaPct({
    pct: input.priceChangePct,
    unit: input.priceUnit,
    current: input.priceCurrent,
    previous: input.pricePrevious,
    delta: input.priceDelta,
  });

  const oiChangePct = resolveDeltaPct({
    pct: input.oiChangePct,
    unit: input.oiUnit,
    current: input.oiCurrent,
    previous: input.oiPrevious,
    delta: input.oiDelta,
  });

  const stickiness = resolveOiStickiness(input);

  if (priceChangePct === null || oiChangePct === null) {
    return Object.freeze({
      code: 'UNAVAILABLE',
      shortCode: 'NA',
      contractBias: 'neutral',
      strength: 'none',
      score: 0,
      priceChangePct,
      oiChangePct,
      floor,
      passedPriceFloor: false,
      passedOiFloor: false,
      hysteresisApplied: false,
      oiToVolumeRatio: stickiness.ratio,
      stickinessMultiplier: stickiness.multiplier,
    });
  }

  const rawQuadrant = resolveRawQuadrant(priceChangePct, oiChangePct);
  const absPrice = Math.abs(priceChangePct);
  const absOi = Math.abs(oiChangePct);

  const passedBasePrice = absPrice >= floor.pricePct && priceChangePct !== 0;
  const passedBaseOi = absOi >= floor.oiPct && oiChangePct !== 0;

  let hysteresisApplied = false;
  let passedPriceFloor = passedBasePrice;
  let passedOiFloor = passedBaseOi;

  // Apply hysteresis dead-band only when staying inside the previous active quadrant.
  if (
    (!passedBasePrice || !passedBaseOi) &&
    isActiveQuadrant(input.previousCode) &&
    rawQuadrant === input.previousCode
  ) {
    const exitPriceFloor = floor.pricePct * BUILDUP_HYSTERESIS_RATIO;
    const exitOiFloor = floor.oiPct * BUILDUP_HYSTERESIS_RATIO;
    if (
      absPrice >= exitPriceFloor &&
      absOi >= exitOiFloor &&
      priceChangePct !== 0 &&
      oiChangePct !== 0
    ) {
      passedPriceFloor = true;
      passedOiFloor = true;
      hysteresisApplied = true;
    }
  }

  if (!passedPriceFloor || !passedOiFloor || rawQuadrant === 'NEUTRAL') {
    return Object.freeze({
      code: 'NEUTRAL',
      shortCode: 'NT',
      contractBias: 'neutral',
      strength: 'none',
      score: 0,
      priceChangePct,
      oiChangePct,
      floor,
      passedPriceFloor,
      passedOiFloor,
      hysteresisApplied: false,
      oiToVolumeRatio: stickiness.ratio,
      stickinessMultiplier: stickiness.multiplier,
    });
  }

  // Log-damped conviction score balancing both legs (geometric + min-leg blend).
  const denomPrice = Math.max(floor.pricePct, 0.01);
  const denomOi = Math.max(floor.oiPct, 0.01);
  const priceMultiple = absPrice / denomPrice;
  const oiMultiple = absOi / denomOi;
  const rawIntensity =
    0.6 * Math.sqrt(priceMultiple * oiMultiple) +
    0.4 * Math.min(priceMultiple, oiMultiple);

  const damped = 28 * Math.log2(1 + rawIntensity * 1.35) * stickiness.multiplier;
  const score = Math.round(clamp(damped, 1, 100));

  return Object.freeze({
    code: rawQuadrant,
    shortCode: BUILDUP_SHORT_CODES[rawQuadrant],
    contractBias: getContractBiasForCode(rawQuadrant),
    strength: classifyStrength(score),
    score,
    priceChangePct,
    oiChangePct,
    floor,
    passedPriceFloor,
    passedOiFloor,
    hysteresisApplied,
    oiToVolumeRatio: stickiness.ratio,
    stickinessMultiplier: stickiness.multiplier,
  });
}

/** Returns `true` when the classification represents one of the 4 active buildup regimes. */
export function isActionableBuildUp(
  item: BuildUpClassification | OptionBuildUpInterpretation | null | undefined
): boolean {
  if (!item) {
    return false;
  }
  const code = 'classification' in item ? item.classification.code : item.code;
  return isActiveQuadrant(code);
}
const CE_INTERPRETATION: Readonly<
  Record<
    BuildUpCode,
    { readonly underlyingBias: DirectionalBias; readonly deskAction: OptionDeskAction }
  >
> = Object.freeze({
  LONG_BUILDUP: Object.freeze({
    underlyingBias: 'bullish',
    deskAction: 'CALL_BUYING',
  }),
  SHORT_BUILDUP: Object.freeze({
    underlyingBias: 'bearish',
    deskAction: 'CALL_WRITING',
  }),
  SHORT_COVERING: Object.freeze({
    underlyingBias: 'bullish',
    deskAction: 'CALL_SHORT_COVERING',
  }),
  LONG_UNWINDING: Object.freeze({
    underlyingBias: 'bearish',
    deskAction: 'CALL_LONG_UNWINDING',
  }),
  NEUTRAL: Object.freeze({
    underlyingBias: 'neutral',
    deskAction: 'NEUTRAL',
  }),
  UNAVAILABLE: Object.freeze({
    underlyingBias: 'neutral',
    deskAction: 'UNAVAILABLE',
  }),
});

const PE_INTERPRETATION: Readonly<
  Record<
    BuildUpCode,
    { readonly underlyingBias: DirectionalBias; readonly deskAction: OptionDeskAction }
  >
> = Object.freeze({
  LONG_BUILDUP: Object.freeze({
    underlyingBias: 'bearish',
    deskAction: 'PUT_BUYING',
  }),
  SHORT_BUILDUP: Object.freeze({
    underlyingBias: 'bullish',
    deskAction: 'PUT_WRITING',
  }),
  SHORT_COVERING: Object.freeze({
    underlyingBias: 'bearish',
    deskAction: 'PUT_SHORT_COVERING',
  }),
  LONG_UNWINDING: Object.freeze({
    underlyingBias: 'bullish',
    deskAction: 'PUT_LONG_UNWINDING',
  }),
  NEUTRAL: Object.freeze({
    underlyingBias: 'neutral',
    deskAction: 'NEUTRAL',
  }),
  UNAVAILABLE: Object.freeze({
    underlyingBias: 'neutral',
    deskAction: 'UNAVAILABLE',
  }),
});

/**
 * Pure mapping from `(CE | PE, BuildUpCode)` into NSE/BSE seller-dominant
 * underlying directional bias and exact institutional desk action.
 */
export function interpretOptionBuildup(
  side: OptionContractSide,
  code: BuildUpCode
): {
  readonly underlyingBias: DirectionalBias;
  readonly deskAction: OptionDeskAction;
} {
  return side === 'CE' ? CE_INTERPRETATION[code] : PE_INTERPRETATION[code];
}

/**
 * Classifies a single option contract (`CE` or `PE`) using option-calibrated
 * floors by default and returns both raw contract metrics and underlying bias.
 */
export function classifyOptionLegBuildUp(
  side: OptionContractSide,
  input: BuildUpInput
): OptionBuildUpInterpretation {
  const classification = classifyBuildUp({
    ...input,
    instrumentKind: input.instrumentKind ?? 'option',
  });
  const mapped = interpretOptionBuildup(side, classification.code);

  return Object.freeze({
    side,
    classification,
    underlyingBias: mapped.underlyingBias,
    deskAction: mapped.deskAction,
  });
}

function isOptionInterpretation(
  value: BuildUpInput | OptionBuildUpInterpretation
): value is OptionBuildUpInterpretation {
  return (
    typeof value === 'object' &&
    value !== null &&
    'classification' in value &&
    'deskAction' in value
  );
}

function signedBiasScore(
  bias: DirectionalBias,
  score: number
): number {
  if (bias === 'bullish') {
    return score;
  }
  if (bias === 'bearish') {
    return -score;
  }
  return 0;
}

/**
 * Cross-analyzes both CE and PE legs at a single strike to detect institutional
 * pair regimes: Straddle Writing Pin, Bullish Squeeze Confirmation, Bearish
 * Breakdown Confirmation, Breakout Expansion, directional flow, or conflict.
 */
export function analyzeStrikeBuildupPair(
  ceInput: OptionBuildUpInterpretation | BuildUpInput,
  peInput: OptionBuildUpInterpretation | BuildUpInput,
  strike: number | null = null
): StrikePairBuildupAnalysis {
  const ce = isOptionInterpretation(ceInput)
    ? ceInput
    : classifyOptionLegBuildUp('CE', ceInput);
  const pe = isOptionInterpretation(peInput)
    ? peInput
    : classifyOptionLegBuildUp('PE', peInput);

  const ceCode = ce.classification.code;
  const peCode = pe.classification.code;
  const ceActive = isActiveQuadrant(ceCode);
  const peActive = isActiveQuadrant(peCode);

  let regime: StrikePairRegime;
  let netUnderlyingBias: DirectionalBias;

  if (ceCode === 'UNAVAILABLE' && peCode === 'UNAVAILABLE') {
    regime = 'UNAVAILABLE';
    netUnderlyingBias = 'neutral';
  } else if (ceCode === 'SHORT_BUILDUP' && peCode === 'SHORT_BUILDUP') {
    regime = 'STRADDLE_WRITING_PIN';
    netUnderlyingBias = 'neutral';
  } else if (ceCode === 'LONG_BUILDUP' && peCode === 'LONG_BUILDUP') {
    regime = 'BREAKOUT_EXPANSION';
    netUnderlyingBias = 'neutral';
  } else if (peCode === 'SHORT_BUILDUP' && ceCode === 'SHORT_COVERING') {
    regime = 'BULLISH_SQUEEZE_CONFIRMATION';
    netUnderlyingBias = 'bullish';
  } else if (ceCode === 'SHORT_BUILDUP' && peCode === 'SHORT_COVERING') {
    regime = 'BEARISH_BREAKDOWN_CONFIRMATION';
    netUnderlyingBias = 'bearish';
  } else if (ceActive && peActive) {
    if (ce.underlyingBias === pe.underlyingBias && ce.underlyingBias !== 'neutral') {
      regime =
        ce.underlyingBias === 'bullish' ? 'BULLISH_FLOW' : 'BEARISH_FLOW';
      netUnderlyingBias = ce.underlyingBias;
    } else {
      regime = 'MIXED_CONFLICT';
      netUnderlyingBias = 'neutral';
    }
  } else if (ceActive && ce.underlyingBias !== 'neutral') {
    regime = ce.underlyingBias === 'bullish' ? 'BULLISH_FLOW' : 'BEARISH_FLOW';
    netUnderlyingBias = ce.underlyingBias;
  } else if (peActive && pe.underlyingBias !== 'neutral') {
    regime = pe.underlyingBias === 'bullish' ? 'BULLISH_FLOW' : 'BEARISH_FLOW';
    netUnderlyingBias = pe.underlyingBias;
  } else {
    regime = 'QUIET';
    netUnderlyingBias = 'neutral';
  }

  const ceSigned = signedBiasScore(ce.underlyingBias, ce.classification.score);
  const peSigned = signedBiasScore(pe.underlyingBias, pe.classification.score);
  const netBiasScore = Math.round(clamp((ceSigned + peSigned) / 2, -100, 100));

  let pairScore = 0;
  if (
    regime === 'STRADDLE_WRITING_PIN' ||
    regime === 'BREAKOUT_EXPANSION' ||
    regime === 'BULLISH_SQUEEZE_CONFIRMATION' ||
    regime === 'BEARISH_BREAKDOWN_CONFIRMATION'
  ) {
    pairScore = Math.round(
      clamp((ce.classification.score + pe.classification.score) / 2 + 10, 0, 100)
    );
  } else if (regime === 'BULLISH_FLOW' || regime === 'BEARISH_FLOW') {
    pairScore =
      ceActive && peActive
        ? Math.round((ce.classification.score + pe.classification.score) / 2)
        : Math.max(ce.classification.score, pe.classification.score);
  } else if (regime === 'MIXED_CONFLICT') {
    pairScore = Math.round(Math.abs(ce.classification.score - pe.classification.score) * 0.5);
  }

  return Object.freeze({
    strike: isFiniteNumber(strike) ? strike : null,
    ce,
    pe,
    regime,
    netUnderlyingBias,
    pairScore,
    netBiasScore,
  });
}

/**
 * Aggregates multi-timeframe buildup classifications (e.g. `5m`, `15m`,
 * `session`) into a weighted directional consensus with divergence detection.
 */
export function computeMultiTimeframeConsensus(
  entries: readonly MultiTimeframeBuildupEntry[]
): MultiTimeframeConsensus {
  let totalValidCount = 0;
  let totalWeight = 0;
  let bullishWeight = 0;
  let bearishWeight = 0;
  let weightedSignedScore = 0;
  let bullishCount = 0;
  let bearishCount = 0;

  const codeWeights: Record<BuildUpCode, number> = {
    LONG_BUILDUP: 0,
    SHORT_BUILDUP: 0,
    SHORT_COVERING: 0,
    LONG_UNWINDING: 0,
    NEUTRAL: 0,
    UNAVAILABLE: 0,
  };

  for (const entry of entries) {
    const cls =
      'classification' in entry.classification
        ? entry.classification.classification
        : entry.classification;
    if (cls.code === 'UNAVAILABLE') {
      continue;
    }

    const bias =
      'underlyingBias' in entry.classification
        ? entry.classification.underlyingBias
        : cls.contractBias;

    const w =
      isFiniteNumber(entry.weight) && entry.weight > 0
        ? entry.weight
        : BUILDUP_TIMEFRAME_FLOORS[entry.timeframe].mtfWeight;

    totalValidCount += 1;
    totalWeight += w;
    codeWeights[cls.code] += w;

    if (bias === 'bullish') {
      bullishCount += 1;
      bullishWeight += w;
      weightedSignedScore += w * cls.score;
    } else if (bias === 'bearish') {
      bearishCount += 1;
      bearishWeight += w;
      weightedSignedScore -= w * cls.score;
    }
  }

  if (totalValidCount === 0 || totalWeight === 0) {
    return Object.freeze({
      bias: 'neutral',
      dominantCode: 'UNAVAILABLE',
      alignedCount: 0,
      totalValidCount: 0,
      alignmentRatio: 0,
      divergenceDetected: false,
      consensusScore: 0,
    });
  }

  let bias: DirectionalBias = 'neutral';
  let alignedWeight = 0;
  let alignedCount = 0;

  if (bullishWeight > bearishWeight && bullishWeight > 0) {
    bias = 'bullish';
    alignedWeight = bullishWeight;
    alignedCount = bullishCount;
  } else if (bearishWeight > bullishWeight && bearishWeight > 0) {
    bias = 'bearish';
    alignedWeight = bearishWeight;
    alignedCount = bearishCount;
  }

  let dominantCode: BuildUpCode = 'NEUTRAL';
  let bestCodeWeight = 0;
  const orderedCodes: readonly BuildUpCode[] = [
    'LONG_BUILDUP',
    'SHORT_BUILDUP',
    'SHORT_COVERING',
    'LONG_UNWINDING',
    'NEUTRAL',
  ];
  for (const c of orderedCodes) {
    if (codeWeights[c] > bestCodeWeight) {
      bestCodeWeight = codeWeights[c];
      dominantCode = c;
    }
  }

  const divergenceDetected = bullishCount > 0 && bearishCount > 0;
  const alignmentRatio = roundToDecimals(alignedWeight / totalWeight, 3);
  const consensusScore = Math.round(
    clamp(Math.abs(weightedSignedScore / totalWeight), 0, 100)
  );

  return Object.freeze({
    bias,
    dominantCode,
    alignedCount,
    totalValidCount,
    alignmentRatio,
    divergenceDetected,
    consensusScore,
  });
}

/**
 * Summarizes buildup distribution and net directional flow across a watchlist,
 * sector basket, or option-chain strike window.
 */
export function summarizeBuildupDistribution(
  items: readonly (BuildUpClassification | OptionBuildUpInterpretation)[]
): BuildUpDistributionSummary {
  const counts: Record<BuildUpCode, number> = {
    LONG_BUILDUP: 0,
    SHORT_BUILDUP: 0,
    SHORT_COVERING: 0,
    LONG_UNWINDING: 0,
    NEUTRAL: 0,
    UNAVAILABLE: 0,
  };

  let validCount = 0;
  let actionableCount = 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let neutralCount = 0;
  let actionableScoreSum = 0;
  let signedScoreSum = 0;

  for (const item of items) {
    const cls = 'classification' in item ? item.classification : item;
    const bias = 'underlyingBias' in item ? item.underlyingBias : cls.contractBias;

    counts[cls.code] += 1;
    if (cls.code === 'UNAVAILABLE') {
      continue;
    }

    validCount += 1;
    if (isActiveQuadrant(cls.code)) {
      actionableCount += 1;
      actionableScoreSum += cls.score;
      if (bias === 'bullish') {
        bullishCount += 1;
        signedScoreSum += cls.score;
      } else if (bias === 'bearish') {
        bearishCount += 1;
        signedScoreSum -= cls.score;
      } else {
        neutralCount += 1;
      }
    } else {
      neutralCount += 1;
    }
  }

  let dominantCode: BuildUpCode = validCount === 0 ? 'UNAVAILABLE' : 'NEUTRAL';
  let bestCount = 0;
  const actionableCodes: readonly BuildUpCode[] = [
    'LONG_BUILDUP',
    'SHORT_BUILDUP',
    'SHORT_COVERING',
    'LONG_UNWINDING',
  ];
  for (const c of actionableCodes) {
    if (counts[c] > bestCount) {
      bestCount = counts[c];
      dominantCode = c;
    }
  }

  const netFlowScore =
    actionableCount > 0
      ? Math.round(clamp(signedScoreSum / actionableCount, -100, 100))
      : 0;
  const meanActionableScore =
    actionableCount > 0 ? Math.round(actionableScoreSum / actionableCount) : 0;

  return Object.freeze({
    total: items.length,
    validCount,
    actionableCount,
    counts: Object.freeze(counts),
    bullishCount,
    bearishCount,
    neutralCount,
    dominantCode,
    netFlowScore,
    meanActionableScore,
  });
}
