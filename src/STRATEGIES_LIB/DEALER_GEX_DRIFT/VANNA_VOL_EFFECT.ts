// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/VANNA_VOL_EFFECT.ts

import type { ParsedContractSeries } from '../../DATA_HUB';
import { marketCloseMinuteFor } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * ANALYTICAL VANNA (dDelta/dIV) & VOL EFFECT ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Computes analytical Black-Scholes Vanna exposure
 * strictly from real exchange IV and Option OI to gauge dealer hedging flow
 * during IV crush/expansion regimes.
 *
 * Transparency Rule:
 *   - Analytical BS Vanna modelled from exchange IV (`isAnalyticalModel: true`,
 *     `greekSource: 'modelled_from_exchange_iv'`), never claimed as exchange Vanna.
 *   - Returns `vannaRegime: 'UNAVAILABLE'` when IV, spot, OI, or DTE is missing.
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
  isAnalyticalModel: boolean;
  greekSource: 'modelled_from_exchange_iv' | 'unavailable';
  totalNetVanna: number;
  vannaRegime:
    | 'VANNA_BUYING_TAILWIND'
    | 'VANNA_SELLING_HEADWIND'
    | 'NEUTRAL'
    | 'UNAVAILABLE';
  description: string;
  vannaProfile: VannaPoint[];
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const RISK_FREE_RATE = 0.065;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

function getDteDays(expiry: string, isIndex: boolean): number | null {
  const midnightMs = Date.parse(`${expiry}T00:00:00+05:30`);
  if (!Number.isFinite(midnightMs)) return null;
  const closeMin = marketCloseMinuteFor(midnightMs, { isIndex });
  const expMs = midnightMs + closeMin * 60_000;
  const diff = (expMs - Date.now()) / 86_400_000;
  return diff > 0 ? diff : null;
}

/**
 * Analytical Black-Scholes Vanna (dDelta/dSigma).
 */
function calcBsVanna(
  spot: number,
  strike: number,
  tYears: number,
  iv: number
): number {
  if (spot <= 0 || strike <= 0 || tYears <= 0 || iv <= 0) return 0;

  const sigma = iv / 100;
  const sqrtT = Math.sqrt(tYears);
  const d1 =
    (Math.log(spot / strike) +
      (RISK_FREE_RATE + 0.5 * sigma * sigma) * tYears) /
    (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;

  const pdf = normalPdf(d1);
  if (pdf <= 0) return 0;

  return -pdf * (d2 / sigma);
}

export function analyzeVannaEffect(
  series: ParsedContractSeries,
  spot: number
): VannaReport {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  const isIndex = series.kind === 'index';
  const dte = getDteDays(series.expiry, isIndex);

  if (!dte || !(effectiveSpot > 0)) {
    return {
      symbol: series.symbol,
      expiry: series.expiry,
      spot: effectiveSpot,
      hasRealVanna: false,
      isAnalyticalModel: true,
      greekSource: 'unavailable',
      totalNetVanna: 0,
      vannaRegime: 'UNAVAILABLE',
      description: 'Analytical Vanna unavailable (missing IV, spot, or DTE)',
      vannaProfile: [],
    };
  }

  const tYears = dte / 365;
  const lot = series.lot || 1;
  const profile: VannaPoint[] = [];
  let netTotal = 0;
  let hasData = false;

  for (let i = 0; i < series.strikes.length; i++) {
    const k = series.strikes[i];
    const pair = series.strikeMap.get(k);
    if (!pair) continue;

    const ceIv = pair.ce?.iv;
    const peIv = pair.pe?.iv;
    const ceOi = pair.ce?.oi ?? 0;
    const peOi = pair.pe?.oi ?? 0;

    const validCe =
      typeof ceIv === 'number' && Number.isFinite(ceIv) && ceIv > 0 && ceOi > 0;
    const validPe =
      typeof peIv === 'number' && Number.isFinite(peIv) && peIv > 0 && peOi > 0;

    if (!validCe && !validPe) continue;

    hasData = true;

    const cVan = validCe
      ? calcBsVanna(effectiveSpot, k, tYears, ceIv as number) *
        ceOi *
        lot *
        0.01
      : 0;

    const pVan = validPe
      ? calcBsVanna(effectiveSpot, k, tYears, peIv as number) *
        peOi *
        lot *
        0.01
      : 0;

    const net = round2(cVan - pVan);
    netTotal += net;
    profile.push({
      strike: k,
      callVanna: round2(cVan),
      putVanna: round2(pVan),
      netVanna: net,
    });
  }

  netTotal = round2(netTotal);
  let regime: VannaReport['vannaRegime'] = 'NEUTRAL';
  let desc = 'Analytical Vanna neutral';

  if (!hasData) {
    regime = 'UNAVAILABLE';
    desc = 'Insufficient real exchange IV / OI data';
  } else if (netTotal >= 1.5) {
    regime = 'VANNA_BUYING_TAILWIND';
    desc = 'IV crush projects dealer buying tailwind (modelled from exchange IV)';
  } else if (netTotal <= -1.5) {
    regime = 'VANNA_SELLING_HEADWIND';
    desc = 'IV spike projects dealer selling headwind (modelled from exchange IV)';
  }

  return {
    symbol: series.symbol,
    expiry: series.expiry,
    spot: effectiveSpot,
    hasRealVanna: hasData,
    isAnalyticalModel: true,
    greekSource: hasData ? 'modelled_from_exchange_iv' : 'unavailable',
    totalNetVanna: netTotal,
    vannaRegime: regime,
    description: desc,
    vannaProfile: profile,
  };
}