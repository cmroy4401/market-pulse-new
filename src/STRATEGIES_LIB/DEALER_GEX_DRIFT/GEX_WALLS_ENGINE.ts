// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/GEX_WALLS_ENGINE.ts

import type { ParsedContractQuote, ParsedContractSeries } from '../../DATA_HUB';
import { marketParts } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * DEALER GEX WALLS, GAMMA FLIP & 0DTE EXPIRY PIN ENGINE
 * Single Responsibility: Pure math calculation for Net GEX per strike, Call Wall,
 * Put Wall, Gamma Flip (Zero Gamma), True Max Pain, Gamma Pin Strike, and
 * Dealer Gamma Regime strictly from real exchange Option Chain IV/Gamma & OI.
 * Benchmarked: aakash-code/GammaGEX (NSE Upstox) & Edge-GEX-Lab.
 * 100% Real Exchange Data. Zero Guessed Deltas/IVs. Zero Trade Boxes. Zero UI.
 * ============================================================================
 */

export interface StrikeGexPoint {
  strike: number;
  callGex: number;
  putGex: number;
  netGex: number;
}

export interface GexWallsReport {
  symbol: string;
  expiry: string;
  spot: number;
  hasRealGex: boolean;
  isExpiryDay: boolean;
  callWallStrike: number | null;
  putWallStrike: number | null;
  gammaFlipPrice: number | null;
  gammaPinStrike: number | null;
  maxPainStrike: number | null;
  pcr: number | null;
  totalNetGex: number;
  regime: 'POSITIVE_GAMMA_CALM' | 'NEGATIVE_GAMMA_VOLATILE' | 'UNAVAILABLE';
  gexProfile: StrikeGexPoint[];
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const RISK_FREE_RATE = 0.065; // 6.5% RBI Repo Rate baseline

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

function resolveTimeToExpiryYears(expiry: string): {
  timeYears: number;
  isExpiryDay: boolean;
} {
  const nowMs = Date.now();
  const todayKey = marketParts(nowMs).dateKey;
  const isExpiryDay = Boolean(expiry) && expiry === todayKey;

  const expMs = Date.parse(`${expiry}T15:30:00+05:30`);
  if (!Number.isFinite(expMs)) {
    return { timeYears: 0, isExpiryDay };
  }

  const diffDays = Math.max(0.02, (expMs - nowMs) / (86_400 * 1000));
  return {
    timeYears: diffDays / 365,
    isExpiryDay,
  };
}

/**
 * Resolves exact Option Gamma strictly from real exchange Gamma (if provided)
 * or analytical Black-Scholes Gamma from real exchange Implied Volatility (IV).
 * Zero-fallback guarantee means it returns null instead of a faked gamma profile.
 */
function resolveRealLegGamma(
  leg: ParsedContractQuote | null,
  spot: number,
  strike: number,
  timeYears: number
): number | null {
  if (!leg || !(spot > 0) || !(strike > 0)) return null;

  const optionalGamma = (leg as ParsedContractQuote & { gamma?: number | null }).gamma;
  if (typeof optionalGamma === 'number' && Number.isFinite(optionalGamma) && optionalGamma > 0) {
    return optionalGamma;
  }

  if (
    typeof leg.iv === 'number' &&
    Number.isFinite(leg.iv) &&
    leg.iv > 0 &&
    timeYears > 0
  ) {
    const sigma = leg.iv / 100;
    const sqrtT = Math.sqrt(timeYears);
    const denom = spot * sigma * sqrtT; // Black-scholes spot denom expansion
    if (denom <= 1e-8) return null;

    const d1 =
      (Math.log(spot / strike) +
        (RISK_FREE_RATE + 0.5 * sigma * sigma) * timeYears) /
      (sigma * sqrtT);
      
    const gamma = normalPdf(d1) / denom;
    return Number.isFinite(gamma) && gamma > 0 ? gamma : null;
  }

  return null;
}

/**
 * Iterates completely over intrinsic losses algorithm to build authentic Max Pain projection (Zero defaults).
 */
function computeTrueMaxPain(series: ParsedContractSeries): number | null {
  if (series.strikes.length === 0) return null;

  let bestStrike: number | null = null;
  let minTotalPain = Infinity;

  // Calculates aggregated options loss against every expiration strike hypothesis 
  for (let i = 0; i < series.strikes.length; i++) {
    const expirySpot = series.strikes[i];
    let totalPain = 0;

    for (let j = 0; j < series.strikes.length; j++) {
      const k = series.strikes[j];
      const pair = series.strikeMap.get(k);
      if (!pair) continue;

      if (pair.ce && pair.ce.oi > 0 && expirySpot > k) {
        totalPain += (expirySpot - k) * pair.ce.oi;
      }
      if (pair.pe && pair.pe.oi > 0 && k > expirySpot) {
        totalPain += (k - expirySpot) * pair.pe.oi;
      }
    }

    if (totalPain < minTotalPain) {
      minTotalPain = totalPain;
      bestStrike = expirySpot;
    }
  }

  return minTotalPain < Infinity ? bestStrike : null;
}

export function calculateNetGexPerStrike(
  series: ParsedContractSeries,
  spot: number
): StrikeGexPoint[] {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  if (!(effectiveSpot > 0) || series.strikes.length === 0) return [];

  const { timeYears } = resolveTimeToExpiryYears(series.expiry);
  if (timeYears <= 0) return [];

  const lot = series.lot || 1;
  const map = series.strikeMap;
  const out: StrikeGexPoint[] = [];

  for (let i = 0; i < series.strikes.length; i++) {
    const k = series.strikes[i];
    const pair = map.get(k);
    if (!pair) continue;

    const ceGamma = resolveRealLegGamma(pair.ce, effectiveSpot, k, timeYears);
    const peGamma = resolveRealLegGamma(pair.pe, effectiveSpot, k, timeYears);

    // ZERO FAKE DATA Strict Filter: Missing actual exposure variables cleanly avoids drawing synthetics
    if (ceGamma === null && peGamma === null) continue;

    const ceOi = pair.ce?.oi ?? 0;
    const peOi = pair.pe?.oi ?? 0;

    // Spot squared weighting transforms numerical contract bounds into actual exposure capitalization per percentage unit moves
    const callGex =
      ceGamma !== null && ceOi > 0
        ? round2((ceOi * lot * ceGamma * effectiveSpot * effectiveSpot) / 100)
        : 0;
    const putGex =
      peGamma !== null && peOi > 0
        ? round2((peOi * lot * peGamma * effectiveSpot * effectiveSpot) / 100)
        : 0;
    const netGex = round2(callGex - putGex);

    out.push({
      strike: k,
      callGex,
      putGex,
      netGex,
    });
  }

  return out;
}

export function findGexWalls(
  series: ParsedContractSeries,
  spot: number
): GexWallsReport {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  const { isExpiryDay } = resolveTimeToExpiryYears(series.expiry);
  const profile = calculateNetGexPerStrike(series, effectiveSpot);

  let maxCallGex = 0;
  let maxPutGex = 0;
  let maxCombinedGex = 0;
  let callWallStrike: number | null = null;
  let putWallStrike: number | null = null;
  let gammaPinStrike: number | null = null;
  let totalNetGex = 0;
  let hasRealGex = false;

  for (let i = 0; i < profile.length; i++) {
    const pt = profile[i];
    if (pt.callGex > 0 || pt.putGex > 0) hasRealGex = true;
    totalNetGex += pt.netGex;

    const combinedGex = pt.callGex + pt.putGex;
    if (combinedGex > maxCombinedGex) {
      maxCombinedGex = combinedGex;
      gammaPinStrike = pt.strike;
    }

    if (pt.strike >= effectiveSpot && pt.callGex > 0) {
      if (
        pt.callGex > maxCallGex ||
        (pt.callGex === maxCallGex &&
          callWallStrike !== null &&
          pt.strike < callWallStrike)
      ) {
        maxCallGex = pt.callGex;
        callWallStrike = pt.strike;
      }
    }

    if (pt.strike <= effectiveSpot && pt.putGex > 0) {
      if (
        pt.putGex > maxPutGex ||
        (pt.putGex === maxPutGex &&
          putWallStrike !== null &&
          pt.strike > putWallStrike)
      ) {
        maxPutGex = pt.putGex;
        putWallStrike = pt.strike;
      }
    }
  }

  // Sub-strike crossing point accurately scaled across Gamma transition edges
  let gammaFlipPrice: number | null = null;
  for (let i = 0; i < profile.length - 1; i++) {
    const p1 = profile[i];
    const p2 = profile[i + 1];
    if (p1.netGex === 0 && (p1.callGex > 0 || p1.putGex > 0)) {
      gammaFlipPrice = p1.strike;
      break;
    }
    if ((p1.netGex < 0 && p2.netGex > 0) || (p1.netGex > 0 && p2.netGex < 0)) {
      const frac =
        Math.abs(p1.netGex) / (Math.abs(p1.netGex) + Math.abs(p2.netGex));
      gammaFlipPrice = round2(p1.strike + frac * (p2.strike - p1.strike));
      break;
    }
  }

  let totalCeOi = 0;
  let totalPeOi = 0;
  for (let i = 0; i < series.quotes.length; i++) {
    const q = series.quotes[i];
    if (q.side === 'CE') totalCeOi += q.oi;
    else totalPeOi += q.oi;
  }
  
  const pcr = totalCeOi > 0 ? round2(totalPeOi / totalCeOi) : null;
  
  // Applies genuine iteration instead of `series.atm` override rule shortcut
  const maxPainStrike = computeTrueMaxPain(series); 

  let regime: GexWallsReport['regime'] = 'UNAVAILABLE';
  if (hasRealGex) {
    if (gammaFlipPrice !== null) {
      regime =
        effectiveSpot >= gammaFlipPrice
          ? 'POSITIVE_GAMMA_CALM'
          : 'NEGATIVE_GAMMA_VOLATILE';
    } else {
      regime =
        totalNetGex >= 0 ? 'POSITIVE_GAMMA_CALM' : 'NEGATIVE_GAMMA_VOLATILE';
    }
  }

  return {
    symbol: series.symbol,
    expiry: series.expiry,
    spot: effectiveSpot,
    hasRealGex,
    isExpiryDay,
    callWallStrike,
    putWallStrike,
    gammaFlipPrice,
    gammaPinStrike,
    maxPainStrike,
    pcr,
    totalNetGex: round2(totalNetGex),
    regime,
    gexProfile: profile,
  };
}