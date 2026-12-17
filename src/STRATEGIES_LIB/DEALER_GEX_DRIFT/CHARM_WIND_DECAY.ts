// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/CHARM_WIND_DECAY.ts
import type { ParsedContractSeries } from '../../DATA_HUB';

/**
 * ============================================================================
 * OPTION CHARM (dDelta/dTime) & WIND DECAY ENGINE
 * Single Responsibility: Calculates Charm drift strictly from Real IV.
 * Uses Analytical Black-Scholes Charm formula when exchange charm is absent.
 * 
 * Logic Upgrade: Added full BS Charm implementation.
 * Safety: Returns UNAVAILABLE if IV or DTE is missing. No synthetic fills.
 * 
 * Pure Math. Zero UI. Zero Fake Data.
 * ============================================================================
 */

export interface StrikeCharmPoint {
  strike: number;
  callCharm: number;
  putCharm: number;
  netCharm: number;
}

export interface CharmWindReport {
  symbol: string;
  expiry: string;
  spot: number;
  hasRealCharm: boolean;
  daysToExpiry: number | null;
  netCharmTotal: number;
  charmWindDir: 'UPWARD_DRIFT' | 'DOWNWARD_DRIFT' | 'CALM_NO_DRIFT' | 'UNAVAILABLE';
  windIntensity: number; // 0-5
  charmProfile: StrikeCharmPoint[];
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const RISK_FREE_RATE = 0.065;

function round2(v: number): number { return Math.round(v * 100) / 100; }
function normalPdf(x: number): number { return Math.exp(-0.5 * x * x) / SQRT_2PI; }

function getDteDays(expiry: string): number | null {
  const expMs = Date.parse(`${expiry}T15:30:00+05:30`);
  if (!Number.isFinite(expMs)) return null;
  const diff = (expMs - Date.now()) / 86_400_000;
  return diff > 0 ? diff : null;
}

/**
 * Analytical BS Charm (dDelta/dt) per day.
 * Formula assumes q=0 (no dividend) for simplicity in Indian F&O context unless specified.
 */
function calcBsCharmPerDay(spot: number, strike: number, tYears: number, iv: number): number {
  if (spot <= 0 || strike <= 0 || tYears <= 0 || iv <= 0) return 0;
  
  const sigma = iv / 100;
  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(spot / strike) + (RISK_FREE_RATE + 0.5 * sigma * sigma) * tYears) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  
  // Charm = -N'(d1) * (2*r*t - d2*sigma*sqrt(t)) / (2*t*sigma*sqrt(t))
  // Divided by 365 to get per-day value
  const numerator = 2 * RISK_FREE_RATE * tYears - d2 * sigma * sqrtT;
  const denominator = 2 * tYears * sigma * sqrtT;
  
  if (Math.abs(denominator) < 1e-10) return 0;
  
  const charmPerYear = -normalPdf(d1) * (numerator / denominator);
  return charmPerYear / 365;
}

export function analyzeCharmWind(series: ParsedContractSeries, spot: number): CharmWindReport {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  const dte = getDteDays(series.expiry);
  
  if (!dte || !(effectiveSpot > 0)) {
    return {
      symbol: series.symbol, expiry: series.expiry, spot: effectiveSpot,
      hasRealCharm: false, daysToExpiry: null, netCharmTotal: 0,
      charmWindDir: 'UNAVAILABLE', windIntensity: 0, charmProfile: []
    };
  }

  const tYears = dte / 365;
  const lot = series.lot || 1;
  const profile: StrikeCharmPoint[] = [];
  let netTotal = 0;
  let hasData = false;

  for (const k of series.strikes) {
    const pair = series.strikeMap.get(k);
    if (!pair) continue;

    const ceIv = pair.ce?.iv;
    const peIv = pair.pe?.iv;
    
    // Strictly require Real IV
    if ((typeof ceIv !== 'number' || ceIv <= 0) && (typeof peIv !== 'number' || peIv <= 0)) continue;
    
    hasData = true;
    const ceOi = pair.ce?.oi ?? 0;
    const peOi = pair.pe?.oi ?? 0;

    const cCharm = (typeof ceIv === 'number' && ceIv > 0 && ceOi > 0) 
      ? calcBsCharmPerDay(effectiveSpot, k, tYears, ceIv) * ceOi * lot * 0.01 
      : 0;
      
    const pCharm = (typeof peIv === 'number' && peIv > 0 && peOi > 0) 
      ? calcBsCharmPerDay(effectiveSpot, k, tYears, peIv) * peOi * lot * 0.01 
      : 0;

    const net = round2(cCharm - pCharm);
    netTotal += net;
    profile.push({ strike: k, callCharm: round2(cCharm), putCharm: round2(pCharm), netCharm: net });
  }

  netTotal = round2(netTotal);
  let dir: CharmWindReport['charmWindDir'] = 'CALM_NO_DRIFT';
  let intensity = 0;

  if (!hasData) dir = 'UNAVAILABLE';
  else {
    const abs = Math.abs(netTotal);
    if (netTotal > 2) dir = 'UPWARD_DRIFT';
    else if (netTotal < -2) dir = 'DOWNWARD_DRIFT';
    
    if (abs >= 20) intensity = 5;
    else if (abs >= 10) intensity = 4;
    else if (abs >= 5) intensity = 3;
    else if (abs >= 2) intensity = 2;
    else intensity = 1;
  }

  return {
    symbol: series.symbol, expiry: series.expiry, spot: effectiveSpot,
    hasRealCharm: hasData, daysToExpiry: round2(dte), netCharmTotal: netTotal,
    charmWindDir: dir, windIntensity: intensity, charmProfile: profile
  };
}