// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/GEX_WALLS_ENGINE.ts
import type { ParsedContractQuote, ParsedContractSeries } from '../../DATA_HUB';
import { marketParts } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * DEALER GEX WALLS, GAMMA FLIP & MAX PAIN ENGINE
 * Single Responsibility: Calculates Net GEX per strike, Call/Put Walls,
 * Gamma Flip (Zero Gamma), and Max Pain strictly from real exchange Option Chain.
 * 
 * Logic Upgrade: If exchange gamma is missing, uses Black-Scholes analytical
 * gamma derived from real IV. Never claims "exchange gamma" if modelled.
 * 
 * Pure Math. Zero UI. Zero Fake Data.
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
  hasRealGex: boolean; // True only if exchange gamma OR valid IV exists
  isModelledFromIv: boolean; // True if BS formula used due to missing exchange gamma
  isExpiryDay: boolean;
  callWallStrike: number | null;
  putWallStrike: number | null;
  gammaFlipPrice: number | null;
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

function resolveTimeToExpiryYears(expiry: string): { timeYears: number; isExpiryDay: boolean } {
  const nowMs = Date.now();
  const todayKey = marketParts(nowMs).dateKey;
  const isExpiryDay = Boolean(expiry) && expiry === todayKey;
  
  const expMs = Date.parse(`${expiry}T15:30:00+05:30`);
  if (!Number.isFinite(expMs)) return { timeYears: 0, isExpiryDay };
  
  const diffDays = Math.max(0.02, (expMs - nowMs) / (86_400 * 1000));
  return { timeYears: diffDays / 365, isExpiryDay };
}

/**
 * Resolves Gamma: Prefers Exchange Gamma. Falls back to BS Analytical Gamma from Real IV.
 * Returns null if neither is available (Zero Fake Data).
 */
function resolveLegGamma(
  leg: ParsedContractQuote | null,
  spot: number,
  strike: number,
  timeYears: number
): { gamma: number; isModelled: boolean } | null {
  if (!leg || !(spot > 0) || !(strike > 0)) return null;

  // 1. Prefer Exchange Provided Gamma
  const exchGamma = (leg as any).gamma;
  if (typeof exchGamma === 'number' && Number.isFinite(exchGamma) && exchGamma > 0) {
    return { gamma: exchGamma, isModelled: false };
  }

  // 2. Fallback: Analytical BS Gamma from Real IV
  if (typeof leg.iv === 'number' && Number.isFinite(leg.iv) && leg.iv > 0 && timeYears > 0) {
    const sigma = leg.iv / 100;
    const sqrtT = Math.sqrt(timeYears);
    const denom = spot * sigma * sqrtT;
    if (denom <= 1e-8) return null;

    const d1 = (Math.log(spot / strike) + (RISK_FREE_RATE + 0.5 * sigma * sigma) * timeYears) / (sigma * sqrtT);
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
  if (!(effectiveSpot > 0) || series.strikes.length === 0) return { profile: [], isModelled: false };

  const { timeYears } = resolveTimeToExpiryYears(series.expiry);
  if (timeYears <= 0) return { profile: [], isModelled: false };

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

    if (!ceRes && !peRes) continue; // Skip if no valid gamma source

    if (ceRes?.isModelled || peRes?.isModelled) anyModelled = true;

    const ceOi = pair.ce?.oi ?? 0;
    const peOi = pair.pe?.oi ?? 0;

    // GEX = OI * Lot * Gamma * Spot^2 / 100
    const callGex = ceRes && ceOi > 0 ? round2((ceOi * lot * ceRes.gamma * effectiveSpot * effectiveSpot) / 100) : 0;
    const putGex = peRes && peOi > 0 ? round2((peOi * lot * peRes.gamma * effectiveSpot * effectiveSpot) / 100) : 0;
    
    // Dealer Perspective: Long Calls (+), Short Puts (-)
    const netGex = round2(callGex - putGex);

    out.push({ strike: k, callGex, putGex, netGex });
  }

  return { profile: out, isModelled: anyModelled };
}

export function findGexWalls(series: ParsedContractSeries, spot: number): GexWallsReport {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  const { isExpiryDay } = resolveTimeToExpiryYears(series.expiry);
  
  const { profile, isModelled } = calculateNetGexPerStrike(series, effectiveSpot);
  
  let maxCallGex = 0;
  let maxPutGex = 0;
  let callWallStrike: number | null = null;
  let putWallStrike: number | null = null;
  let totalNetGex = 0;
  let hasRealGex = false;

  for (const pt of profile) {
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
      const frac = Math.abs(p1.netGex) / (Math.abs(p1.netGex) + Math.abs(p2.netGex));
      gammaFlipPrice = round2(p1.strike + frac * (p2.strike - p1.strike));
      break;
    }
  }

  // Max Pain Calculation
  let minPain = Infinity;
  let maxPainStrike: number | null = null;
  for (const testStrike of series.strikes) {
    let pain = 0;
    for (const q of series.quotes) {
      if (q.oi <= 0) continue;
      if (q.side === 'CE' && testStrike > q.strike) pain += (testStrike - q.strike) * q.oi;
      if (q.side === 'PE' && testStrike < q.strike) pain += (q.strike - testStrike) * q.oi;
    }
    if (pain < minPain) {
      minPain = pain;
      maxPainStrike = testStrike;
    }
  }

  // PCR
  let totalCeOi = 0, totalPeOi = 0;
  for (const q of series.quotes) {
    if (q.side === 'CE') totalCeOi += q.oi;
    else totalPeOi += q.oi;
  }
  const pcr = totalCeOi > 0 ? round2(totalPeOi / totalCeOi) : null;

  let regime: GexWallsReport['regime'] = 'UNAVAILABLE';
  if (hasRealGex) {
    regime = totalNetGex >= 0 ? 'POSITIVE_GAMMA_CALM' : 'NEGATIVE_GAMMA_VOLATILE';
  }

  return {
    symbol: series.symbol,
    expiry: series.expiry,
    spot: effectiveSpot,
    hasRealGex,
    isModelledFromIv: isModelled,
    isExpiryDay,
    callWallStrike,
    putWallStrike,
    gammaFlipPrice,
    maxPainStrike,
    pcr,
    totalNetGex: round2(totalNetGex),
    regime,
    gexProfile: profile,
  };
}