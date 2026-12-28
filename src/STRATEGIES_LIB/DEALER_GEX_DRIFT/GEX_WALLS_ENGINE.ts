// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/GEX_WALLS_ENGINE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/DEALER_GEX_DRIFT/GEX_WALLS_ENGINE.ts — STEP 03 (#10)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Computes per-strike Call GEX, Put GEX, Net GEX, Call Wall, Put Wall,
 *   Zero-Gamma (Gamma Flip) strike via linear interpolation, and flat
 *   `StructuralOverlayPayload` output strictly from real option-chain rows.
 *   Zero trade boxes, zero UI, zero fake OI/IV/lot/strike data.
 *
 * INPUTS:
 *   - `GexChainInput` (`spot`, `dteDays`, `lotSize`, real strike rows, optional
 *     `riskFreeRate` = 0, `dividendYield` = 0, `dealerGammaSign` = -1)
 *   - `calcBlackScholesOption` and overlay contracts from `../CORE`
 *
 * EXPORTS:
 *   - Types: GexRegime, GexStrikeRowInput, GexChainInput, GexStrikeOutput,
 *     GexWallsResult
 *   - Functions: computeGexWalls, toGexOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE` (`calcBlackScholesOption`, `StructuralOverlayPayload`)
 *   - Downstream: `VANNA_VOL_EFFECT.ts` (#11), `CHARM_WIND_DECAY.ts` (#12),
 *     `NET_DRIFT_STREAM.ts` (#13), `index.ts` (#14)
 * ============================================================================
 */

import type {
  OverlayDataRecord,
  StructuralOverlayPayload,
} from "../CORE";
import { calcBlackScholesOption } from "../CORE";

/** Selector-aligned GEX regime label (`data["regime"]`). */
export type GexRegime =
  | "POSITIVE_GAMMA_CALM"
  | "NEGATIVE_GAMMA_VOLATILE"
  | "UNAVAILABLE";

/** Single real option-chain strike row (no fabricated OI/IV). */
export interface GexStrikeRowInput {
  readonly strike: number;
  readonly callOi: number;
  readonly putOi: number;
  readonly callIv: number;
  readonly putIv: number;
  readonly callVolume?: number;
  readonly putVolume?: number;
}

/** Input envelope for `computeGexWalls`. */
export interface GexChainInput {
  readonly symbol: string;
  readonly timeframe: string;
  readonly asOfMs: number;
  readonly spot: number;
  readonly dteDays: number;
  readonly lotSize: number;
  readonly rows: readonly GexStrikeRowInput[];
  readonly riskFreeRate?: number;
  readonly dividendYield?: number;
  readonly dealerGammaSign?: number;
  readonly calmNetGexThreshold?: number;
}

/** Per-strike gamma exposure breakdown. */
export interface GexStrikeOutput {
  readonly strike: number;
  readonly callGamma: number;
  readonly putGamma: number;
  readonly callGex: number;
  readonly putGex: number;
  readonly netGex: number;
  readonly cumulativeNetGex: number;
}

/** Full GEX walls & zero-gamma output (no entry/SL/target/RR fields). */
export interface GexWallsResult {
  readonly available: boolean;
  readonly regime: GexRegime;
  readonly spot: number;
  readonly dteDays: number;
  readonly lotSize: number;
  readonly validStrikeCount: number;
  readonly totalCallGex: number;
  readonly totalPutGex: number;
  readonly netGex: number;
  readonly callWall: number | null;
  readonly putWall: number | null;
  readonly zeroGamma: number | null;
  readonly strikes: readonly GexStrikeOutput[];
}

function isPosFinite(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

function isNonNegFinite(v: number): boolean {
  return Number.isFinite(v) && v >= 0;
}

function resolveDealerSign(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw) || raw === 0) {
    // Default -1 reflects traditional dealer short-option gamma hedging sign.
    return -1;
  }
  return raw > 0 ? 1 : -1;
}

function interpolateZeroGamma(
  strikes: readonly GexStrikeOutput[]
): number | null {
  if (strikes.length < 2) return null;

  for (let i = 1; i < strikes.length; i += 1) {
    const prev = strikes[i - 1];
    const curr = strikes[i];
    const g0 = prev.cumulativeNetGex;
    const g1 = curr.cumulativeNetGex;

    if (!Number.isFinite(g0) || !Number.isFinite(g1)) continue;
    if (g0 === 0) return prev.strike;

    const crossed = (g0 > 0 && g1 < 0) || (g0 < 0 && g1 > 0);
    if (crossed) {
      const denom = g1 - g0;
      if (denom === 0) return curr.strike;
      const frac = (0 - g0) / denom;
      return prev.strike + frac * (curr.strike - prev.strike);
    }
  }

  return null;
}
/**
 * Computes Call/Put/Net GEX per strike, Call/Put walls, and Zero-Gamma
 * crossing from real option-chain rows using `calcBlackScholesOption`.
 *
 * Sign convention:
 *   rawLegGex = gamma * oi * lotSize * (spot^2) * 0.01
 *   callGex = +rawCallGex * dealerSign
 *   putGex  = -rawPutGex  * dealerSign
 *   netGex  = sum(callGex + putGex)
 */
export function computeGexWalls(input: GexChainInput): GexWallsResult {
  const empty: GexWallsResult = {
    available: false,
    regime: "UNAVAILABLE",
    spot: input.spot,
    dteDays: input.dteDays,
    lotSize: input.lotSize,
    validStrikeCount: 0,
    totalCallGex: 0,
    totalPutGex: 0,
    netGex: 0,
    callWall: null,
    putWall: null,
    zeroGamma: null,
    strikes: [],
  };

  if (
    !isPosFinite(input.spot) ||
    !isPosFinite(input.dteDays) ||
    !isPosFinite(input.lotSize) ||
    !Array.isArray(input.rows) ||
    input.rows.length === 0
  ) {
    return empty;
  }

  const r =
    input.riskFreeRate !== undefined && Number.isFinite(input.riskFreeRate)
      ? input.riskFreeRate
      : 0;
  const q =
    input.dividendYield !== undefined && Number.isFinite(input.dividendYield)
      ? input.dividendYield
      : 0;
  const dealerSign = resolveDealerSign(input.dealerGammaSign);
  const spotSqScale = input.spot * input.spot * 0.01 * input.lotSize;

  const sortedRows = input.rows
    .filter((row) => isPosFinite(row.strike))
    .slice()
    .sort((a, b) => a.strike - b.strike);

  const strikeOutputs: GexStrikeOutput[] = [];
  let totalCallGex = 0;
  let totalPutGex = 0;
  let cumulativeNetGex = 0;

  let maxCallGex = -Infinity;
  let callWall: number | null = null;
  let maxPutAbsGex = -1;
  let putWall: number | null = null;

  for (let i = 0; i < sortedRows.length; i += 1) {
    const row = sortedRows[i];
    const hasCall =
      isNonNegFinite(row.callOi) &&
      row.callOi > 0 &&
      isPosFinite(row.callIv);
    const hasPut =
      isNonNegFinite(row.putOi) &&
      row.putOi > 0 &&
      isPosFinite(row.putIv);

    if (!hasCall && !hasPut) continue;

    let callGamma = 0;
    let putGamma = 0;
    let callGex = 0;
    let putGex = 0;

    if (hasCall) {
      const callBs = calcBlackScholesOption({
        right: "CALL",
        spot: input.spot,
        strike: row.strike,
        dteDays: input.dteDays,
        volatility: row.callIv,
        riskFreeRate: r,
        dividendYield: q,
      });
      if (callBs && Number.isFinite(callBs.gamma)) {
        callGamma = callBs.gamma;
        callGex = callGamma * row.callOi * spotSqScale * dealerSign;
      }
    }

    if (hasPut) {
      const putBs = calcBlackScholesOption({
        right: "PUT",
        spot: input.spot,
        strike: row.strike,
        dteDays: input.dteDays,
        volatility: row.putIv,
        riskFreeRate: r,
        dividendYield: q,
      });
      if (putBs && Number.isFinite(putBs.gamma)) {
        putGamma = putBs.gamma;
        putGex = -putGamma * row.putOi * spotSqScale * dealerSign;
      }
    }

    if (callGex === 0 && putGex === 0) continue;

    const netGex = callGex + putGex;
    cumulativeNetGex += netGex;
    totalCallGex += callGex;
    totalPutGex += putGex;

    if (callGex > maxCallGex && callGex > 0) {
      maxCallGex = callGex;
      callWall = row.strike;
    }

    const putAbs = Math.abs(putGex);
    if (putAbs > maxPutAbsGex && putAbs > 0) {
      maxPutAbsGex = putAbs;
      putWall = row.strike;
    }

    strikeOutputs.push({
      strike: row.strike,
      callGamma,
      putGamma,
      callGex,
      putGex,
      netGex,
      cumulativeNetGex,
    });
  }

  if (strikeOutputs.length === 0) {
    return empty;
  }

  const netGex = totalCallGex + totalPutGex;
  const threshold =
    input.calmNetGexThreshold !== undefined &&
    Number.isFinite(input.calmNetGexThreshold) &&
    input.calmNetGexThreshold >= 0
      ? input.calmNetGexThreshold
      : 0;

  const regime: GexRegime =
    netGex >= threshold ? "POSITIVE_GAMMA_CALM" : "NEGATIVE_GAMMA_VOLATILE";
  const zeroGamma = interpolateZeroGamma(strikeOutputs);

  return {
    available: true,
    regime,
    spot: input.spot,
    dteDays: input.dteDays,
    lotSize: input.lotSize,
    validStrikeCount: strikeOutputs.length,
    totalCallGex,
    totalPutGex,
    netGex,
    callWall,
    putWall,
    zeroGamma,
    strikes: strikeOutputs,
  };
}

/** Converts `GexWallsResult` into a flat `StructuralOverlayPayload`. */
export function toGexOverlayPayload(
  input: GexChainInput,
  result: GexWallsResult,
  id: string = "GEX_WALLS_ENGINE",
  name: string = "GEX Walls Engine"
): StructuralOverlayPayload {
  const data: OverlayDataRecord = {
    regime: result.regime,
    available: result.available,
    netGex: result.available ? result.netGex : null,
    callWall: result.callWall,
    putWall: result.putWall,
    zeroGamma: result.zeroGamma,
    validStrikeCount: result.validStrikeCount,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    category: "OVERLAY",
    overlayType: "DEALER_GEX_DRIFT",
    symbol: input.symbol,
    timeframe: input.timeframe,
    asOfMs: input.asOfMs,
    data,
  };
}
