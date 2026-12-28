// src/STRATEGIES_LIB/CORE/OPTION_CALC.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/OPTION_CALC.ts — STEP 03 (FILE 05/90)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Pure Black-Scholes-Merton option pricing, Greeks, Newton-Raphson +
 *   bisection implied-volatility solver, strike selector, and lot/risk sizing
 *   for Indian equity/F&O setups. Zero UI, zero React, zero fake Greeks.
 *
 * INPUTS:
 *   - `TradeSide` (from `CORE/FEATURE_BUILDER.ts` #01)
 *   - Caller-supplied spot, strike, DTE, real option LTP, strike step, lot size
 *
 * EXPORTS:
 *   - Types: OptionRight, OptionStrikeMode, BlackScholesInput,
 *     BlackScholesResult, ImpliedVolInput, StrikeSelectionInput,
 *     StrikeSelectionResult, OptionPlanInput, OptionPositionPlan
 *   - Constants: DEFAULT_OPTION_CALC_CONFIG
 *   - Functions: normalPdf, normalCdf, calcBlackScholesOption,
 *     solveImpliedVolatility, selectOptionStrike, buildOptionPositionPlan
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless math module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `CORE/FEATURE_BUILDER.ts` (#01), `DATA_HUB` / `SHARED_LIB`
 *   - Downstream: `INTRADAY` (#28–#63), `SWING` (#64–#89),
 *     `INTRADAY_BOOSTER/OPTION_ENGINE/`
 * ============================================================================
 */

import type { TradeSide } from "./FEATURE_BUILDER";

/** Option contract right for NSE/BSE index and stock derivatives. */
export type OptionRight = "CALL" | "PUT";

/** Strike selection mode aligned with index (1-ITM) vs stock (ATM) rules. */
export type OptionStrikeMode = "ATM" | "ITM_1" | "OTM_1";

/** Shared numeric defaults for day-count and solver tolerances. */
export interface OptionCalcConfig {
  readonly daysPerYear: number;
  readonly defaultRiskFreeRate: number;
  readonly ivMin: number;
  readonly ivMax: number;
  readonly ivTolerance: number;
  readonly ivMaxIterations: number;
  readonly minVegaForNewton: number;
}

/** Input parameters for European Black-Scholes pricing and Greeks. */
export interface BlackScholesInput {
  readonly right: OptionRight;
  readonly spot: number;
  readonly strike: number;
  readonly dteDays: number;
  readonly volatility: number;
  readonly riskFreeRate?: number;
  readonly dividendYield?: number;
}

/** Pricing and Greeks output; `thetaPerDay` is per calendar day. */
export interface BlackScholesResult {
  readonly right: OptionRight;
  readonly price: number;
  readonly intrinsic: number;
  readonly timeValue: number;
  readonly delta: number;
  readonly gamma: number;
  readonly thetaPerDay: number;
  readonly vegaPerVolPoint: number;
  readonly rhoPerRatePoint: number;
  readonly d1: number;
  readonly d2: number;
}

/** Input parameters for implied volatility inversion from real market LTP. */
export interface ImpliedVolInput {
  readonly right: OptionRight;
  readonly marketPrice: number;
  readonly spot: number;
  readonly strike: number;
  readonly dteDays: number;
  readonly riskFreeRate?: number;
  readonly dividendYield?: number;
}

/** Input parameters for deterministic strike grid selection. */
export interface StrikeSelectionInput {
  readonly direction: TradeSide;
  readonly spot: number;
  readonly strikeStep: number;
  readonly mode?: OptionStrikeMode;
  readonly availableStrikes?: readonly number[];
}

/** Selected strike output from spot + strike step (or real chain strikes). */
export interface StrikeSelectionResult {
  readonly right: OptionRight;
  readonly mode: OptionStrikeMode;
  readonly atmStrike: number;
  readonly selectedStrike: number;
  readonly moneynessPts: number;
  readonly matchedChainStrike: boolean;
}

/** Input parameters for real-LTP option trade planning (zero fake fallback). */
export interface OptionPlanInput {
  readonly direction: TradeSide;
  readonly spot: number;
  readonly strike: number;
  readonly strikeStep: number;
  readonly lotSize: number;
  readonly optionLtp: number;
  readonly optionSlLtp: number;
  readonly optionTargetsLtp: readonly number[];
  readonly capitalInr: number;
  readonly riskPerTradePct: number;
  readonly dteDays?: number;
  readonly impliedVol?: number;
  readonly riskFreeRate?: number;
  readonly dividendYield?: number;
}

/** Structured option execution plan derived strictly from real market inputs. */
export interface OptionPositionPlan {
  readonly right: OptionRight;
  readonly strike: number;
  readonly lots: number;
  readonly totalQty: number;
  readonly entryLtp: number;
  readonly slLtp: number;
  readonly targetsLtp: readonly number[];
  readonly riskPerShare: number;
  readonly riskPerLotInr: number;
  readonly capitalRequiredInr: number;
  readonly maxRiskInr: number;
  readonly rewardRiskRatio: number;
  readonly greeks: BlackScholesResult | null;
}

/** Default option pricing & IV solver constants. */
export const DEFAULT_OPTION_CALC_CONFIG: OptionCalcConfig = Object.freeze({
  daysPerYear: 365,
  defaultRiskFreeRate: 0,
  ivMin: 0.0001,
  ivMax: 5.0,
  ivTolerance: 1e-6,
  ivMaxIterations: 80,
  minVegaForNewton: 1e-8,
});

const INV_SQRT_2PI = 0.3989422804014327;
const SQRT_2 = 1.4142135623730951;

function isPosFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function isNonNegFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

/** Standard normal probability density function `phi(x)`. */
export function normalPdf(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  return INV_SQRT_2PI * Math.exp(-0.5 * x * x);
}

/**
 * Standard normal cumulative distribution function `Phi(x)` using
 * Abramowitz & Stegun rational `erf` approximation (max error ~1.5e-7).
 */
export function normalCdf(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  if (x <= -38) return 0;
  if (x >= 38) return 1;

  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / SQRT_2;

  const t = 1 / (1 + 0.3275911 * absX);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erfApprox =
    1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-absX * absX);

  return 0.5 * (1 + sign * erfApprox);
}

function calcIntrinsic(
  right: OptionRight,
  spot: number,
  strike: number,
  rateDiscountFactor: number,
  divDiscountFactor: number = 1
): number {
  if (right === "CALL") {
    return Math.max(0, spot * divDiscountFactor - strike * rateDiscountFactor);
  }
  return Math.max(0, strike * rateDiscountFactor - spot * divDiscountFactor);
}

/**
 * Computes European Black-Scholes-Merton price and Greeks.
 * Returns `null` whenever spot, strike, DTE, or volatility are invalid/non-positive.
 */
export function calcBlackScholesOption(
  input: BlackScholesInput
): BlackScholesResult | null {
  const { right, spot, strike, dteDays, volatility } = input;
  if (
    !isPosFinite(spot) ||
    !isPosFinite(strike) ||
    !isPosFinite(dteDays) ||
    !isPosFinite(volatility)
  ) {
    return null;
  }

  const r =
    input.riskFreeRate !== undefined && Number.isFinite(input.riskFreeRate)
      ? input.riskFreeRate
      : DEFAULT_OPTION_CALC_CONFIG.defaultRiskFreeRate;
  const q =
    input.dividendYield !== undefined && Number.isFinite(input.dividendYield)
      ? input.dividendYield
      : 0;

  const tYears = dteDays / DEFAULT_OPTION_CALC_CONFIG.daysPerYear;
  const sqrtT = Math.sqrt(tYears);
  const volSqrtT = volatility * sqrtT;
  if (!isPosFinite(sqrtT) || !isPosFinite(volSqrtT)) {
    return null;
  }

  const expQ = Math.exp(-q * tYears);
  const expR = Math.exp(-r * tYears);
  const d1 =
    (Math.log(spot / strike) + (r - q + 0.5 * volatility * volatility) * tYears) /
    volSqrtT;
  const d2 = d1 - volSqrtT;

  const pdfD1 = normalPdf(d1);
  const nd1 = normalCdf(d1);
  const nd2 = normalCdf(d2);
  const nNegD1 = normalCdf(-d1);
  const nNegD2 = normalCdf(-d2);

  let price: number;
  let delta: number;
  let thetaAnnual: number;
  let rhoAnnual: number;

  if (right === "CALL") {
    price = spot * expQ * nd1 - strike * expR * nd2;
    delta = expQ * nd1;
    thetaAnnual =
      (-spot * expQ * pdfD1 * volatility) / (2 * sqrtT) -
      r * strike * expR * nd2 +
      q * spot * expQ * nd1;
    rhoAnnual = strike * tYears * expR * nd2;
  } else {
    price = strike * expR * nNegD2 - spot * expQ * nNegD1;
    delta = expQ * (nd1 - 1);
    thetaAnnual =
      (-spot * expQ * pdfD1 * volatility) / (2 * sqrtT) +
      r * strike * expR * nNegD2 -
      q * spot * expQ * nNegD1;
    rhoAnnual = -strike * tYears * expR * nNegD2;
  }

  if (!Number.isFinite(price)) {
    return null;
  }
  if (price < 0 && price > -1e-6) {
    price = 0;
  } else if (price < 0) {
    return null;
  }

  const gamma = (expQ * pdfD1) / (spot * volSqrtT);
  const vegaPerVolPoint = (spot * expQ * pdfD1 * sqrtT) * 0.01;
  const thetaPerDay = thetaAnnual / DEFAULT_OPTION_CALC_CONFIG.daysPerYear;
  const rhoPerRatePoint = rhoAnnual * 0.01;

  const intrinsic = calcIntrinsic(right, spot, strike, expR, expQ);
  const timeValue = Math.max(0, price - intrinsic);

  return {
    right,
    price,
    intrinsic,
    timeValue,
    delta,
    gamma,
    thetaPerDay,
    vegaPerVolPoint,
    rhoPerRatePoint,
    d1,
    d2,
  };
}
/**
 * Solves implied volatility from a real observed option market price using
 * Newton-Raphson with bisection fallback. Returns `null` if inputs are invalid
 * or if the price violates no-arbitrage bounds.
 */
export function solveImpliedVolatility(input: ImpliedVolInput): number | null {
  const { right, marketPrice, spot, strike, dteDays } = input;
  if (
    !isPosFinite(marketPrice) ||
    !isPosFinite(spot) ||
    !isPosFinite(strike) ||
    !isPosFinite(dteDays)
  ) {
    return null;
  }

  const r =
    input.riskFreeRate !== undefined && Number.isFinite(input.riskFreeRate)
      ? input.riskFreeRate
      : DEFAULT_OPTION_CALC_CONFIG.defaultRiskFreeRate;
  const q =
    input.dividendYield !== undefined && Number.isFinite(input.dividendYield)
      ? input.dividendYield
      : 0;

  const tYears = dteDays / DEFAULT_OPTION_CALC_CONFIG.daysPerYear;
  const expR = Math.exp(-r * tYears);
  const expQ = Math.exp(-q * tYears);
  const intrinsic = calcIntrinsic(right, spot, strike, expR, expQ);
  if (marketPrice < intrinsic - 1e-6) {
    return null;
  }

  const cfg = DEFAULT_OPTION_CALC_CONFIG;
  let low = cfg.ivMin;
  let high = cfg.ivMax;
  let vol = 0.2;

  const lowRes = calcBlackScholesOption({
    right,
    spot,
    strike,
    dteDays,
    volatility: low,
    riskFreeRate: r,
    dividendYield: q,
  });
  const highRes = calcBlackScholesOption({
    right,
    spot,
    strike,
    dteDays,
    volatility: high,
    riskFreeRate: r,
    dividendYield: q,
  });

  if (!lowRes || !highRes) {
    return null;
  }
  if (marketPrice <= lowRes.price) {
    return null;
  }
  if (marketPrice >= highRes.price) {
    return null;
  }

  for (let iter = 0; iter < cfg.ivMaxIterations; iter += 1) {
    const res = calcBlackScholesOption({
      right,
      spot,
      strike,
      dteDays,
      volatility: vol,
      riskFreeRate: r,
      dividendYield: q,
    });
    if (!res) {
      break;
    }

    const diff = res.price - marketPrice;
    if (Math.abs(diff) <= cfg.ivTolerance) {
      return vol;
    }

    if (diff < 0) {
      low = vol;
    } else {
      high = vol;
    }

    const vegaRaw = res.vegaPerVolPoint * 100;
    if (Math.abs(vegaRaw) < cfg.minVegaForNewton) {
      vol = 0.5 * (low + high);
      continue;
    }

    const candidate = vol - diff / vegaRaw;
    if (candidate > low && candidate < high) {
      vol = candidate;
    } else {
      vol = 0.5 * (low + high);
    }
  }

  for (let b = 0; b < cfg.ivMaxIterations; b += 1) {
    const mid = 0.5 * (low + high);
    const res = calcBlackScholesOption({
      right,
      spot,
      strike,
      dteDays,
      volatility: mid,
      riskFreeRate: r,
      dividendYield: q,
    });
    if (!res) {
      return null;
    }
    const diff = res.price - marketPrice;
    if (Math.abs(diff) <= cfg.ivTolerance || high - low <= cfg.ivTolerance) {
      return mid;
    }
    if (diff < 0) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return 0.5 * (low + high);
}

/**
 * Selects ATM, 1-ITM, or OTM-1 strike for `LONG` (CALL) or `SHORT` (PUT).
 * Returns `null` if spot or strikeStep is invalid.
 */
export function selectOptionStrike(
  input: StrikeSelectionInput
): StrikeSelectionResult | null {
  if (!isPosFinite(input.spot) || !isPosFinite(input.strikeStep)) {
    return null;
  }

  const right: OptionRight = input.direction === "LONG" ? "CALL" : "PUT";
  const mode: OptionStrikeMode = input.mode ?? "ATM";
  const step = input.strikeStep;
  const atmStrike = Number((Math.round(input.spot / step) * step).toFixed(6));

  let offsetSteps = 0;
  if (mode === "ITM_1") {
    offsetSteps = right === "CALL" ? -1 : 1;
  } else if (mode === "OTM_1") {
    offsetSteps = right === "CALL" ? 1 : -1;
  }

  let selectedStrike = Number((atmStrike + offsetSteps * step).toFixed(6));
  if (!isPosFinite(selectedStrike)) {
    return null;
  }
  let matchedChainStrike = false;

  if (input.availableStrikes && input.availableStrikes.length > 0) {
    let bestStrike = NaN;
    let bestDist = Infinity;
    for (let i = 0; i < input.availableStrikes.length; i += 1) {
      const s = input.availableStrikes[i];
      if (!isPosFinite(s)) continue;
      const dist = Math.abs(s - selectedStrike);
      if (dist < bestDist) {
        bestDist = dist;
        bestStrike = s;
      }
    }
    if (Number.isFinite(bestStrike)) {
      selectedStrike = bestStrike;
      matchedChainStrike = true;
    }
  }

  if (!isPosFinite(selectedStrike)) {
    return null;
  }

  const moneynessPts =
    right === "CALL" ? input.spot - selectedStrike : selectedStrike - input.spot;

  return {
    right,
    mode,
    atmStrike,
    selectedStrike,
    moneynessPts,
    matchedChainStrike,
  };
}

/**
 * Builds an option lot/risk plan strictly from real observed option LTP and
 * lot size. Returns `null` whenever real market inputs are missing or invalid.
 */
export function buildOptionPositionPlan(
  input: OptionPlanInput
): OptionPositionPlan | null {
  if (
    !isPosFinite(input.spot) ||
    !isPosFinite(input.strike) ||
    !isPosFinite(input.strikeStep) ||
    !isPosFinite(input.lotSize) ||
    !isPosFinite(input.optionLtp) ||
    !isPosFinite(input.optionSlLtp) ||
    !isPosFinite(input.capitalInr) ||
    !isPosFinite(input.riskPerTradePct)
  ) {
    return null;
  }

  const lotSize = Math.trunc(input.lotSize);
  if (lotSize <= 0) {
    return null;
  }

  const riskPerShare = input.optionLtp - input.optionSlLtp;
  if (!isPosFinite(riskPerShare)) {
    return null;
  }

  const maxRiskInr = input.capitalInr * (input.riskPerTradePct / 100);
  const riskPerLotInr = riskPerShare * lotSize;
  const costPerLotInr = input.optionLtp * lotSize;
  if (!isPosFinite(maxRiskInr) || !isPosFinite(riskPerLotInr) || !isPosFinite(costPerLotInr)) {
    return null;
  }

  const riskLots = Math.floor(maxRiskInr / riskPerLotInr);
  const capitalLots = Math.floor(input.capitalInr / costPerLotInr);
  const lots = Math.min(riskLots, capitalLots);
  if (lots <= 0) {
    return null;
  }

  const validTargets: number[] = [];
  for (let i = 0; i < input.optionTargetsLtp.length; i += 1) {
    const t = input.optionTargetsLtp[i];
    if (isPosFinite(t) && t > input.optionLtp) {
      validTargets.push(t);
    }
  }

  const firstTarget = validTargets.length > 0 ? validTargets[0] : NaN;
  const rewardRiskRatio =
    Number.isFinite(firstTarget) ? (firstTarget - input.optionLtp) / riskPerShare : 0;

  const right: OptionRight = input.direction === "LONG" ? "CALL" : "PUT";
  const totalQty = lots * lotSize;
  const capitalRequiredInr = input.optionLtp * totalQty;

  const greeks =
    input.dteDays !== undefined &&
    input.impliedVol !== undefined &&
    isNonNegFinite(input.dteDays) &&
    input.dteDays > 0 &&
    isPosFinite(input.impliedVol)
      ? calcBlackScholesOption({
          right,
          spot: input.spot,
          strike: input.strike,
          dteDays: input.dteDays,
          volatility: input.impliedVol,
          riskFreeRate: input.riskFreeRate,
          dividendYield: input.dividendYield,
        })
      : null;

  return {
    right,
    strike: input.strike,
    lots,
    totalQty,
    entryLtp: input.optionLtp,
    slLtp: input.optionSlLtp,
    targetsLtp: validTargets,
    riskPerShare,
    riskPerLotInr,
    capitalRequiredInr,
    maxRiskInr,
    rewardRiskRatio,
    greeks,
  };
}
