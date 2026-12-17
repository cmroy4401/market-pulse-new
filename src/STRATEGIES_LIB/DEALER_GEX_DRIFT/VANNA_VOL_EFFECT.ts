// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/VANNA_VOL_EFFECT.ts
import type { ParsedContractSeries } from '../../DATA_HUB';

/**
 * ============================================================================
 * VANNA (dDelta/dIV) & VOL EFFECT ENGINE
 * Single Responsibility: Calculates Vanna exposure to gauge dealer hedging
 * pressure during IV shifts. Uses Analytical BS Vanna from Real IV.
 * 
 * Logic Upgrade: Full BS Vanna implementation.
 * Safety: Returns UNAVAILABLE if IV/DTE missing. No fake numbers.
 * 
 * Pure Math. Zero UI. Zero Fake Data.
 * ============================================================================
 */

export interface VannaPoint {
  strike: number;
  callVanna: number;
  putVanna: number;
  netVanna: number;
}

export interface VannaReport {
  symbol: string;
  expiry: string;
  spot: number;
  hasRealVanna: boolean;
  totalNetVanna: number;
  vannaRegime: 'VANNA_BUYING_TAILWIND' | 'VANNA_SELLING_HEADWIND' | 'NEUTRAL' | 'UNAVAILABLE';
  description: string;
  vannaProfile: VannaPoint[];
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
 * Analytical BS Vanna (dDelta/dSigma).
 * Vanna = -N'(d1) * d2 / sigma
 */
function calcBsVanna(spot: number, strike: number, tYears: number, iv: number): number {
  if (spot <= 0 || strike <= 0 || tYears <= 0 || iv <= 0) return 0;
  
  const sigma = iv / 100;
  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(spot / strike) + (RISK_FREE_RATE + 0.5 * sigma * sigma) * tYears) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  
  const pdf = normalPdf(d1);
  if (pdf <= 0) return 0;
  
  return -pdf * (d2 / sigma);
}

export function analyzeVannaEffect(series: ParsedContractSeries, spot: number): VannaReport {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  const dte = getDteDays(series.expiry);
  
  if (!dte || !(effectiveSpot > 0)) {
    return {
      symbol: series.symbol, expiry: series.expiry, spot: effectiveSpot,
      hasRealVanna: false, totalNetVanna: 0, vannaRegime: 'UNAVAILABLE',
      description: 'Vanna unavailable (missing IV or DTE)', vannaProfile: []
    };
  }

  const tYears = dte / 365;
  const lot = series.lot || 1;
  const profile: VannaPoint[] = [];
  let netTotal = 0;
  let hasData = false;

  for (const k of series.strikes) {
    const pair = series.strikeMap.get(k);
    if (!pair) continue;

    const ceIv = pair.ce?.iv;
    const peIv = pair.pe?.iv;

    if ((typeof ceIv !== 'number' || ceIv <= 0) && (typeof peIv !== 'number' || peIv <= 0)) continue;

    hasData = true;
    const ceOi = pair.ce?.oi ?? 0;
    const peOi = pair.pe?.oi ?? 0;

    const cVan = (typeof ceIv === 'number' && ceIv > 0 && ceOi > 0)
      ? calcBsVanna(effectiveSpot, k, tYears, ceIv) * ceOi * lot * 0.01
      : 0;
      
    const pVan = (typeof peIv === 'number' && peIv > 0 && peOi > 0)
      ? calcBsVanna(effectiveSpot, k, tYears, peIv) * peOi * lot * 0.01
      : 0;

    const net = round2(cVan - pVan);
    netTotal += net;
    profile.push({ strike: k, callVanna: round2(cVan), putVanna: round2(pVan), netVanna: net });
  }

  netTotal = round2(netTotal);
  let regime: VannaReport['vannaRegime'] = 'NEUTRAL';
  let desc = 'Vanna Effect neutral';

  if (!hasData) {
    regime = 'UNAVAILABLE';
    desc = 'Insufficient real IV data';
  } else if (netTotal >= 1.5) {
    regime = 'VANNA_BUYING_TAILWIND';
    desc = 'IV Crush creates dealer buying pressure';
  } else if (netTotal <= -1.5) {
    regime = 'VANNA_SELLING_HEADWIND';
    desc = 'IV Spike creates dealer selling pressure';
  }

  return {
    symbol: series.symbol, expiry: series.expiry, spot: effectiveSpot,
    hasRealVanna: hasData, totalNetVanna: netTotal, vannaRegime: regime,
    description: desc, vannaProfile: profile
  };
}