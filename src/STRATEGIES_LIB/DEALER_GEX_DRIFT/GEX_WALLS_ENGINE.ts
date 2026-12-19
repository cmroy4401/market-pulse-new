// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/GEX_WALLS_ENGINE.ts

import type { ParsedContractQuote, ParsedContractSeries } from '../../DATA_HUB';
import { marketCloseMinuteFor, marketParts } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * DEALER GEX WALLS, GAMMA FLIP & MAX PAIN ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Calculates Net GEX per strike, GEX Call/Put Walls,
 * separate Pure OI Call/Put Walls, Gamma Flip (Zero Gamma), and Max Pain
 * strictly from real exchange Option Chain quotes.
 *
 * Transparency Rule:
 *   - Uses exchange gamma when provided (`greekSource: 'exchange_gamma'`).
 *   - If exchange gamma is absent but real exchange IV is present, computes
 *     analytical Black-Scholes gamma modelled from exchange IV
 *     (`isModelledFromIv: true`, `greekSource: 'modelled_from_exchange_iv'`).
 *   - If both exchange gamma and usable IV are missing, returns
 *     `hasRealGex: false` and `regime: 'UNAVAILABLE'` (zero fake numbers).
 * ============================================================================
 */

export interface StrikeGexPoint {
  strike: number;
  callGex: number;
  putGex: number;
  netGex: number;
}

export type GexGreekSource =
  | 'exchange_gamma'
  | 'modelled_from_exchange_iv'
  | 'unavailable';

export interface GexWallsReport {
  symbol: string;
  expiry: string;
  spot: number;
  hasRealGex: boolean;
  isModelledFromIv: boolean;
  greekSource: GexGreekSource;
  isExpiryDay: boolean;
  callWallStrike: number | null;
  putWallStrike: number | null;
  oiCallWallStrike: number | null;
  oiPutWallStrike: number | null;
  gammaFlipPrice: number | null;
  maxPainStrike: number | null;
  pcr: number | null;
  totalNetGex: number;
  regime: 'POSITIVE_GAMMA_CALM' | 'NEGATIVE_GAMMA_VOLATILE' | 'UNAVAILABLE';
  gexProfile: StrikeGexPoint[];
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const RISK_FREE_RATE = 0.065; // RBI Repo Rate baseline

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

function resolveTimeToExpiryYears(
  expiry: string,
  isIndex: boolean
): { timeYears: number; isExpiryDay: boolean } {
  const nowMs = Date.now();
  const todayKey = marketParts(nowMs).dateKey;
  const isExpiryDay = Boolean(expiry) && expiry === todayKey;

  const midnightMs = Date.parse(`${expiry}T00:00:00+05:30`);
  if (!Number.isFinite(midnightMs)) {
    return { timeYears: 0, isExpiryDay };
  }

  const closeMin = marketCloseMinuteFor(midnightMs, { isIndex });
  const expMs = midnightMs + closeMin * 60_000;
  const diffDays = (expMs - nowMs) / 86_400_000;

  if (diffDays <= 0) {
    return { timeYears: 0, isExpiryDay };
  }

  return { timeYears: Math.max(0.02, diffDays) / 365, isExpiryDay };
}

/**
 * Resolves Gamma: Prefers Exchange Gamma; otherwise computes analytical BS Gamma
 * modelled from real exchange IV. Returns null if neither is valid.
 */
function resolveLegGamma(
  leg: ParsedContractQuote | null,
  spot: number,
  strike: number,
  timeYears: number
): { gamma: number; isModelled: boolean } | null {
  if (!leg || !(spot > 0) || !(strike > 0)) return null;

  // 1. Exchange-supplied gamma
  const exchGamma = leg.gamma;
  if (
    typeof exchGamma === 'number' &&
    Number.isFinite(exchGamma) &&
    exchGamma > 0
  ) {
    return { gamma: exchGamma, isModelled: false };
  }

  // 2. Analytical BS gamma modelled strictly from real exchange IV
  if (
    typeof leg.iv === 'number' &&
    Number.isFinite(leg.iv) &&
    leg.iv > 0 &&
    timeYears > 0
  ) {
    const sigma = leg.iv / 100;
    const sqrtT = Math.sqrt(timeYears);
    const denom = spot * sigma * sqrtT;
    if (denom <= 1e-8) return null;

    const d1 =
      (Math.log(spot / strike) +
        (RISK_FREE_RATE + 0.5 * sigma * sigma) * timeYears) /
      (sigma * sqrtT);
    const gamma = normalPdf(d1) / denom;

    return Number.isFinite(gamma) && gamma > 0
      ? { gamma, isModelled: true }
      : null;
  }

  return null;
}

export function calculateNetGexPerStrike(
  series: ParsedContractSeries,
  spot: number
): { profile: StrikeGexPoint[]; isModelled: boolean } {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  if (!(effectiveSpot > 0) || series.strikes.length === 0) {
    return { profile: [], isModelled: false };
  }

  const isIndex = series.kind === 'index';
  const { timeYears } = resolveTimeToExpiryYears(series.expiry, isIndex);
  if (timeYears <= 0) {
    return { profile: [], isModelled: false };
  }

  const lot = series.lot || 1;
  const map = series.strikeMap;
  const out: StrikeGexPoint[] = [];
  let anyModelled = false;

  for (let i = 0; i < series.strikes.length; i++) {
    const k = series.strikes[i];
    const pair = map.get(k);
    if (!pair) continue;

    const ceRes = resolveLegGamma(pair.ce, effectiveSpot, k, timeYears);
    const peRes = resolveLegGamma(pair.pe, effectiveSpot, k, timeYears);

    if (!ceRes && !peRes) continue;
    if (ceRes?.isModelled || peRes?.isModelled) anyModelled = true;

    const ceOi = pair.ce?.oi ?? 0;
    const peOi = pair.pe?.oi ?? 0;

    const callGex =
      ceRes && ceOi > 0
        ? round2((ceOi * lot * ceRes.gamma * effectiveSpot * effectiveSpot) / 100)
        : 0;
    const putGex =
      peRes && peOi > 0
        ? round2((peOi * lot * peRes.gamma * effectiveSpot * effectiveSpot) / 100)
        : 0;

    const netGex = round2(callGex - putGex);
    out.push({ strike: k, callGex, putGex, netGex });
  }

  return { profile: out, isModelled: anyModelled };
}

/**
 * Pure Open Interest Call & Put Walls (independent of Gamma / IV availability).
 */
function computePureOiWalls(
  series: ParsedContractSeries,
  effectiveSpot: number
): { oiCallWallStrike: number | null; oiPutWallStrike: number | null } {
  if (!(effectiveSpot > 0)) {
    return { oiCallWallStrike: null, oiPutWallStrike: null };
  }

  let maxCallOi = -1;
  let maxPutOi = -1;
  let oiCallWallStrike: number | null = null;
  let oiPutWallStrike: number | null = null;

  for (let i = 0; i < series.quotes.length; i++) {
    const q = series.quotes[i];
    // Missing OI is unavailable, not an observed zero.
    if (q.oi === null || !(q.oi > 0)) continue;

    if (q.side === 'CE' && q.strike >= effectiveSpot) {
      if (
        q.oi > maxCallOi ||
        (q.oi === maxCallOi &&
          (oiCallWallStrike === null || q.strike < oiCallWallStrike))
      ) {
        maxCallOi = q.oi;
        oiCallWallStrike = q.strike;
      }
    } else if (q.side === 'PE' && q.strike <= effectiveSpot) {
      if (
        q.oi > maxPutOi ||
        (q.oi === maxPutOi &&
          (oiPutWallStrike === null || q.strike > oiPutWallStrike))
      ) {
        maxPutOi = q.oi;
        oiPutWallStrike = q.strike;
      }
    }
  }

  return { oiCallWallStrike, oiPutWallStrike };
}

export function findGexWalls(
  series: ParsedContractSeries,
  spot: number
): GexWallsReport {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  const isIndex = series.kind === 'index';
  const { isExpiryDay } = resolveTimeToExpiryYears(series.expiry, isIndex);

  const { profile, isModelled } = calculateNetGexPerStrike(series, effectiveSpot);
  const { oiCallWallStrike, oiPutWallStrike } = computePureOiWalls(
    series,
    effectiveSpot
  );

  let maxCallGex = 0;
  let maxPutGex = 0;
  let callWallStrike: number | null = null;
  let putWallStrike: number | null = null;
  let totalNetGex = 0;
  let hasRealGex = false;

  for (let i = 0; i < profile.length; i++) {
    const pt = profile[i];
    if (pt.callGex > 0 || pt.putGex > 0) hasRealGex = true;
    totalNetGex += pt.netGex;

    if (pt.strike >= effectiveSpot && pt.callGex > maxCallGex) {
      maxCallGex = pt.callGex;
      callWallStrike = pt.strike;
    }
    if (pt.strike <= effectiveSpot && pt.putGex > maxPutGex) {
      maxPutGex = pt.putGex;
      putWallStrike = pt.strike;
    }
  }

  // Gamma Flip: Linear interpolation where Net GEX crosses zero
  let gammaFlipPrice: number | null = null;
  for (let i = 0; i < profile.length - 1; i++) {
    const p1 = profile[i];
    const p2 = profile[i + 1];
    if ((p1.netGex < 0 && p2.netGex > 0) || (p1.netGex > 0 && p2.netGex < 0)) {
      const denom = Math.abs(p1.netGex) + Math.abs(p2.netGex);
      if (denom > 0) {
        const frac = Math.abs(p1.netGex) / denom;
        gammaFlipPrice = round2(p1.strike + frac * (p2.strike - p1.strike));
      }
      break;
    }
  }

  // Incomplete OI cannot support a complete max-pain or PCR calculation.
  // Genuine zero OI remains distinct from a missing value.
  const hasMissingOi = series.quotes.some((q) => q.oi === null);
  const hasUsableOi = series.quotes.some((q) => q.oi !== null && q.oi > 0);

  // Max Pain Calculation
  let minPain = Infinity;
  let maxPainStrike: number | null = null;
  if (!hasMissingOi && hasUsableOi) {
    for (let sIdx = 0; sIdx < series.strikes.length; sIdx++) {
      const testStrike = series.strikes[sIdx];
      let pain = 0;
      for (let qIdx = 0; qIdx < series.quotes.length; qIdx++) {
        const q = series.quotes[qIdx];
        if (q.oi === null || q.oi <= 0) continue;
        if (q.side === 'CE' && testStrike > q.strike) {
          pain += (testStrike - q.strike) * q.oi;
        } else if (q.side === 'PE' && testStrike < q.strike) {
          pain += (q.strike - testStrike) * q.oi;
        }
      }
      if (pain < minPain) {
        minPain = pain;
        maxPainStrike = testStrike;
      }
    }
  }

  // PCR requires reported OI on both sides, not just an absent put side.
  let totalCeOi = 0;
  let totalPeOi = 0;
  let hasCe = false;
  let hasPe = false;
  for (let i = 0; i < series.quotes.length; i++) {
    const q = series.quotes[i];
    if (q.oi === null) continue;
    if (q.side === 'CE') {
      hasCe = true;
      totalCeOi += q.oi;
    } else if (q.side === 'PE') {
      hasPe = true;
      totalPeOi += q.oi;
    }
  }
  const pcr = !hasMissingOi && hasCe && hasPe && totalCeOi > 0
    ? round2(totalPeOi / totalCeOi)
    : null;

  let regime: GexWallsReport['regime'] = 'UNAVAILABLE';
  let greekSource: GexGreekSource = 'unavailable';

  if (hasRealGex) {
    regime =
      totalNetGex >= 0 ? 'POSITIVE_GAMMA_CALM' : 'NEGATIVE_GAMMA_VOLATILE';
    greekSource = isModelled ? 'modelled_from_exchange_iv' : 'exchange_gamma';
  }

  return {
    symbol: series.symbol,
    expiry: series.expiry,
    spot: effectiveSpot,
    hasRealGex,
    isModelledFromIv: hasRealGex ? isModelled : false,
    greekSource,
    isExpiryDay,
    callWallStrike,
    putWallStrike,
    oiCallWallStrike,
    oiPutWallStrike,
    gammaFlipPrice,
    maxPainStrike,
    pcr,
    totalNetGex: round2(totalNetGex),
    regime,
    gexProfile: profile,
  };
}