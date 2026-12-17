// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/CHARM_WIND_DECAY.ts

import type { ParsedContractSeries } from '../../DATA_HUB';
import { marketCloseMinuteFor } from '../../SHARED_LIB/SESSION';

/**
 * ============================================================================
 * ANALYTICAL OPTION CHARM (dDelta/dTime) & WIND DECAY ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Computes analytical Black-Scholes Charm drift
 * strictly from real exchange IV and Option OI.
 *
 * Transparency Rule:
 *   - Values are analytical Black-Scholes Charm modelled from exchange IV
 *     (`isAnalyticalModel: true`, `greekSource: 'modelled_from_exchange_iv'`),
 *     never mislabelled as exchange-published Charm.
 *   - Returns `charmWindDir: 'UNAVAILABLE'` when IV, spot, OI, or DTE is missing.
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
  isAnalyticalModel: boolean;
  greekSource: 'modelled_from_exchange_iv' | 'unavailable';
  daysToExpiry: number | null;
  netCharmTotal: number;
  charmWindDir:
    | 'UPWARD_DRIFT'
    | 'DOWNWARD_DRIFT'
    | 'CALM_NO_DRIFT'
    | 'UNAVAILABLE';
  windIntensity: number; // 0-5
  charmProfile: StrikeCharmPoint[];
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
 * Analytical Black-Scholes Charm (dDelta/dt) per day.
 */
function calcBsCharmPerDay(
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

  const numerator = 2 * RISK_FREE_RATE * tYears - d2 * sigma * sqrtT;
  const denominator = 2 * tYears * sigma * sqrtT;

  if (Math.abs(denominator) < 1e-10) return 0;

  const charmPerYear = -normalPdf(d1) * (numerator / denominator);
  return charmPerYear / 365;
}

export function analyzeCharmWind(
  series: ParsedContractSeries,
  spot: number
): CharmWindReport {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  const isIndex = series.kind === 'index';
  const dte = getDteDays(series.expiry, isIndex);

  if (!dte || !(effectiveSpot > 0)) {
    return {
      symbol: series.symbol,
      expiry: series.expiry,
      spot: effectiveSpot,
      hasRealCharm: false,
      isAnalyticalModel: true,
      greekSource: 'unavailable',
      daysToExpiry: null,
      netCharmTotal: 0,
      charmWindDir: 'UNAVAILABLE',
      windIntensity: 0,
      charmProfile: [],
    };
  }

  const tYears = dte / 365;
  const lot = series.lot || 1;
  const profile: StrikeCharmPoint[] = [];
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

    const cCharm = validCe
      ? calcBsCharmPerDay(effectiveSpot, k, tYears, ceIv as number) *
        ceOi *
        lot *
        0.01
      : 0;

    const pCharm = validPe
      ? calcBsCharmPerDay(effectiveSpot, k, tYears, peIv as number) *
        peOi *
        lot *
        0.01
      : 0;

    const net = round2(cCharm - pCharm);
    netTotal += net;
    profile.push({
      strike: k,
      callCharm: round2(cCharm),
      putCharm: round2(pCharm),
      netCharm: net,
    });
  }

  netTotal = round2(netTotal);
  let dir: CharmWindReport['charmWindDir'] = 'CALM_NO_DRIFT';
  let intensity = 0;

  if (!hasData) {
    dir = 'UNAVAILABLE';
  } else {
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
    symbol: series.symbol,
    expiry: series.expiry,
    spot: effectiveSpot,
    hasRealCharm: hasData,
    isAnalyticalModel: true,
    greekSource: hasData ? 'modelled_from_exchange_iv' : 'unavailable',
    daysToExpiry: round2(dte),
    netCharmTotal: netTotal,
    charmWindDir: dir,
    windIntensity: intensity,
    charmProfile: profile,
  };
}