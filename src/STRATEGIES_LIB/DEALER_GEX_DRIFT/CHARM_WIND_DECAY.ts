// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/CHARM_WIND_DECAY.ts

import type { ParsedContractSeries } from '../../DATA_HUB';

/**
 * ============================================================================
 * OPTION CHARM & TIME-DECAY DRIFT ENGINE (THE WIND)
 * Single Responsibility: Calculates Option Charm (dDelta / dTime) per strike
 * strictly from real exchange IV & OI, outputting Net Charm Direction and
 * Wind Intensity for dealer time-decay hedging drift (Zero Trade Boxes).
 * Benchmarked: EzOptions-Schwab & gex-options-realtime.
 * 100% Real Exchange Data. Zero Fake IVs/DTEs. Zero UI. Zero External Links.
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
  charmWindDir:
    | 'UPWARD_DRIFT'
    | 'DOWNWARD_DRIFT'
    | 'CALM_NO_DRIFT'
    | 'UNAVAILABLE';
  windIntensity: number; // 0 if unavailable, else 1 (gentle) to 5 (strong gale)
  charmProfile: StrikeCharmPoint[];
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const RISK_FREE_RATE = 0.065; // 6.5% RBI Repo Rate baseline

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

function resolveDteDays(
  expiry: string,
  overrideDays?: number
): number | null {
  if (
    typeof overrideDays === 'number' &&
    Number.isFinite(overrideDays) &&
    overrideDays > 0
  ) {
    return overrideDays;
  }

  // Uses Standard NSE Derivative Contract Resolution Times (Closing Auctions Adjusted)
  const expMs = Date.parse(`${expiry}T15:30:00+05:30`);
  if (!Number.isFinite(expMs)) return null;

  const nowMs = Date.now();
  if (expMs <= nowMs) return null;

  return Math.max(0.02, (expMs - nowMs) / (86_400 * 1000));
}

/**
 * Analytical Black-Scholes Spot Charm (q = 0 assumption per typical IND practices): dDelta / dt (per trading day).
 * Mathematical Parity Proof: Because Delta_Put = Delta_Call - 1, 
 * the time derivative `d/dt` of the constant 1 is exactly 0. 
 * Therefore Call and Put Charm functions remain EXACTLY identical computationally when assuming q = 0.
 */
function calculateSpotCharmPerDay(
  spot: number,
  strike: number,
  timeYears: number,
  ivFrac: number
): number {
  if (spot <= 0 || strike <= 0 || timeYears <= 0 || ivFrac <= 0) return 0;

  const sqrtT = Math.sqrt(timeYears);
  const denom = 2 * timeYears * ivFrac * sqrtT;
  if (denom <= 1e-10) return 0;

  const d1 =
    (Math.log(spot / strike) +
      (RISK_FREE_RATE + 0.5 * ivFrac * ivFrac) * timeYears) /
    (ivFrac * sqrtT);
  const d2 = d1 - ivFrac * sqrtT;

  const charmPerYear =
    -normalPdf(d1) * ((2 * RISK_FREE_RATE * timeYears - d2 * ivFrac * sqrtT) / denom);
  
  const charmPerDay = charmPerYear / 365;
  return Number.isFinite(charmPerDay) ? charmPerDay : 0;
}

/**
 * Calculates Charm (dDelta / dTime per day) across strikes strictly using real exchange IV.
 * Master RULE ENFORCED: Skipped if Fake IV required. ZERO Synthetics generated for failed quotes!
 */
export function calculateNetCharmProfile(
  series: ParsedContractSeries,
  spot: number,
  daysToExpiry?: number
): StrikeCharmPoint[] {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  if (!(effectiveSpot > 0) || series.strikes.length === 0) return [];

  const dteDays = resolveDteDays(series.expiry, daysToExpiry);
  if (dteDays === null) return [];

  const timeYears = dteDays / 365;
  const lot = series.lot || 1;
  const map = series.strikeMap;
  const out: StrikeCharmPoint[] = [];

  for (let i = 0; i < series.strikes.length; i++) {
    const k = series.strikes[i];
    const pair = map.get(k);
    if (!pair) continue;

    const ce = pair.ce;
    const pe = pair.pe;

    // Checks explicitly mapped to ignore default falsies from exchange payloads 
    const hasCeIv = ce?.iv != null && Number.isFinite(ce.iv) && ce.iv > 0.05;
    const hasPeIv = pe?.iv != null && Number.isFinite(pe.iv) && pe.iv > 0.05;

    // Zero Fake Data Check: strictly skipped, uncalculated arrays discarded cleanly
    if (!hasCeIv && !hasPeIv) continue;

    const ceOi = ce?.oi ?? 0;
    const peOi = pe?.oi ?? 0;

    // Extract actual specific Option-side Volatility separately so we factor volatility skew cleanly
    const ceCharmPerUnit =
      hasCeIv && ceOi > 0
        ? calculateSpotCharmPerDay(effectiveSpot, k, timeYears, (ce!.iv as number) / 100)
        : 0;
        
    const peCharmPerUnit =
      hasPeIv && peOi > 0
        ? calculateSpotCharmPerDay(effectiveSpot, k, timeYears, (pe!.iv as number) / 100)
        : 0;

    const callCharmTotal = round2(ceCharmPerUnit * ceOi * lot * 0.01);
    const putCharmTotal = round2(peCharmPerUnit * peOi * lot * 0.01);
    const netCharm = round2(callCharmTotal - putCharmTotal);

    out.push({
      strike: k,
      callCharm: callCharmTotal,
      putCharm: putCharmTotal,
      netCharm,
    });
  }

  return out;
}

/**
 * Calculates Net Charm Wind direction and intensity rating for dealer hedging drift.
 */
export function analyzeCharmWind(
  series: ParsedContractSeries,
  spot: number,
  daysToExpiry?: number
): CharmWindReport {
  const effectiveSpot = spot > 0 ? spot : series.spot;
  const dteDays = resolveDteDays(series.expiry, daysToExpiry);
  const profile = calculateNetCharmProfile(series, effectiveSpot, daysToExpiry);

  if (dteDays === null || profile.length === 0) {
    return {
      symbol: series.symbol,
      expiry: series.expiry,
      spot: effectiveSpot,
      hasRealCharm: false,
      daysToExpiry: dteDays !== null ? round2(dteDays) : null,
      netCharmTotal: 0,
      charmWindDir: 'UNAVAILABLE',
      windIntensity: 0,
      charmProfile: [],
    };
  }

  let netCharmTotal = 0;
  for (let i = 0; i < profile.length; i++) {
    netCharmTotal += profile[i].netCharm;
  }
  netCharmTotal = round2(netCharmTotal);

  let charmWindDir: CharmWindReport['charmWindDir'] = 'CALM_NO_DRIFT';
  const absCharm = Math.abs(netCharmTotal);

  if (netCharmTotal >= 2.5) {
    charmWindDir = 'UPWARD_DRIFT';
  } else if (netCharmTotal <= -2.5) {
    charmWindDir = 'DOWNWARD_DRIFT';
  }

  let windIntensity = 1;
  if (absCharm >= 25) windIntensity = 5;
  else if (absCharm >= 15) windIntensity = 4;
  else if (absCharm >= 8) windIntensity = 3;
  else if (absCharm >= 3) windIntensity = 2;

  return {
    symbol: series.symbol,
    expiry: series.expiry,
    spot: effectiveSpot,
    hasRealCharm: true,
    daysToExpiry: round2(dteDays),
    netCharmTotal,
    charmWindDir,
    windIntensity,
    charmProfile: profile,
  };
}