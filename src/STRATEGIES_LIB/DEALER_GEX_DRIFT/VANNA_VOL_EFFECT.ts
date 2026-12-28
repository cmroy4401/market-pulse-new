// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/VANNA_VOL_EFFECT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/DEALER_GEX_DRIFT/VANNA_VOL_EFFECT.ts — STEP 03 (#11)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Computes per-strike and aggregate Vanna (dDelta/dVol) and projected
 *   dealer delta-hedge drift for an explicit `ivShockPts` over real
 *   option-chain rows. Zero trade boxes, zero UI, zero fake OI/IV/shocks.
 *
 * INPUTS:
 *   - `VannaChainInput` (`spot`, `dteDays`, `lotSize`, `ivShockPts`, real
 *     strike rows, optional `riskFreeRate` = 0, `dividendYield` = 0)
 *   - `calcBlackScholesOption` and overlay contracts from `../CORE`
 *
 * EXPORTS:
 *   - Types: VannaStrikeInput, VannaChainInput, VannaStrikeOutput,
 *     VannaEffectResult
 *   - Functions: computeVannaEffect, toVannaOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE` (`calcBlackScholesOption`, `StructuralOverlayPayload`)
 *   - Downstream: `NET_DRIFT_STREAM.ts` (#13), `index.ts` (#14)
 * ============================================================================
 */

import type {
  OverlayDataRecord,
  StructuralOverlayPayload,
} from "../CORE";
import { calcBlackScholesOption, normalPdf } from "../CORE";

/** Single real option-chain strike row for Vanna computation (IV in decimal, e.g. 0.15 = 15%). */
export interface VannaStrikeInput {
  readonly strike: number;
  readonly callOi: number;
  readonly putOi: number;
  readonly callIv: number;
  readonly putIv: number;
}

/** Input envelope for `computeVannaEffect` (explicit `ivShockPts`, no fake default). */
export interface VannaChainInput {
  readonly symbol: string;
  readonly timeframe: string;
  readonly asOfMs: number;
  readonly spot: number;
  readonly dteDays: number;
  readonly lotSize: number;
  readonly ivShockPts: number;
  readonly rows: readonly VannaStrikeInput[];
  readonly riskFreeRate?: number;
  readonly dividendYield?: number;
  readonly dealerPositionSign?: number;
}

/** Per-strike Vanna sensitivity and projected delta-hedge share drift. */
export interface VannaStrikeOutput {
  readonly strike: number;
  readonly callVanna: number;
  readonly putVanna: number;
  readonly netVanna: number;
  readonly hedgeShareDrift: number;
}

/** Aggregate Vanna effect summary (no entry/SL/target/RR fields). */
export interface VannaEffectResult {
  readonly available: boolean;
  readonly spot: number;
  readonly dteDays: number;
  readonly lotSize: number;
  readonly ivShockPts: number;
  readonly validStrikeCount: number;
  readonly netVanna: number;
  readonly projectedHedgeShares: number;
  readonly projectedHedgeNotionalInr: number;
  readonly strikes: readonly VannaStrikeOutput[];
}

const MIN_VOL_EPS = 1e-6;

function isPosFinite(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

function isNonNegFinite(v: number): boolean {
  return Number.isFinite(v) && v >= 0;
}

function resolveDealerSign(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw) || raw === 0) {
    return -1;
  }
  return raw > 0 ? 1 : -1;
}

function calcVannaFromBs(
  right: "CALL" | "PUT",
  spot: number,
  strike: number,
  dteDays: number,
  iv: number,
  r: number,
  q: number
): number | null {
  if (!isPosFinite(iv) || iv < MIN_VOL_EPS) {
    return null;
  }
  const bs = calcBlackScholesOption({
    right,
    spot,
    strike,
    dteDays,
    volatility: iv,
    riskFreeRate: r,
    dividendYield: q,
  });
  if (!bs || !Number.isFinite(bs.d1) || !Number.isFinite(bs.d2)) {
    return null;
  }

  const tYears = dteDays / 365;
  const expQ = Math.exp(-q * tYears);
  const pdfD1 = normalPdf(bs.d1);
  const vanna = -expQ * pdfD1 * (bs.d2 / iv);
  return Number.isFinite(vanna) ? vanna : null;
}

/**
 * Computes per-strike and aggregate Vanna (dDelta/dVol) plus projected
 * option-book delta drift (`dealerPositionSign * netVanna * shockVol`,
 * offsetting hedge trade is opposite sign) for an explicit `ivShockPts`.
 */
export function computeVannaEffect(input: VannaChainInput): VannaEffectResult {
  const empty: VannaEffectResult = {
    available: false,
    spot: input.spot,
    dteDays: input.dteDays,
    lotSize: input.lotSize,
    ivShockPts: input.ivShockPts,
    validStrikeCount: 0,
    netVanna: 0,
    projectedHedgeShares: 0,
    projectedHedgeNotionalInr: 0,
    strikes: [],
  };

  if (
    !isPosFinite(input.spot) ||
    !isPosFinite(input.dteDays) ||
    !isPosFinite(input.lotSize) ||
    !Number.isFinite(input.ivShockPts) ||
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
  const dealerSign = resolveDealerSign(input.dealerPositionSign);
  const shockVol = input.ivShockPts * 0.01;

  const sortedRows = input.rows
    .filter((row) => isPosFinite(row.strike))
    .slice()
    .sort((a, b) => a.strike - b.strike);

  const strikes: VannaStrikeOutput[] = [];
  let netVanna = 0;
  let projectedHedgeShares = 0;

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

    let callVanna = 0;
    let putVanna = 0;
    let callDrift = 0;
    let putDrift = 0;

    if (hasCall) {
      const v = calcVannaFromBs(
        "CALL",
        input.spot,
        row.strike,
        input.dteDays,
        row.callIv,
        r,
        q
      );
      if (v !== null) {
        callVanna = v * row.callOi * input.lotSize * dealerSign;
        callDrift = callVanna * shockVol;
      }
    }

    if (hasPut) {
      const v = calcVannaFromBs(
        "PUT",
        input.spot,
        row.strike,
        input.dteDays,
        row.putIv,
        r,
        q
      );
      if (v !== null) {
        putVanna = v * row.putOi * input.lotSize * dealerSign;
        putDrift = putVanna * shockVol;
      }
    }

    const rowNetVanna = callVanna + putVanna;
    const rowDrift = callDrift + putDrift;
    if (!Number.isFinite(rowNetVanna) || !Number.isFinite(rowDrift)) continue;
    if (rowNetVanna === 0 && rowDrift === 0) continue;

    netVanna += rowNetVanna;
    projectedHedgeShares += rowDrift;

    strikes.push({
      strike: row.strike,
      callVanna,
      putVanna,
      netVanna: rowNetVanna,
      hedgeShareDrift: rowDrift,
    });
  }

  if (strikes.length === 0) {
    return empty;
  }

  return {
    available: true,
    spot: input.spot,
    dteDays: input.dteDays,
    lotSize: input.lotSize,
    ivShockPts: input.ivShockPts,
    validStrikeCount: strikes.length,
    netVanna,
    projectedHedgeShares,
    projectedHedgeNotionalInr: projectedHedgeShares * input.spot,
    strikes,
  };
}

/** Converts `VannaEffectResult` into a flat `StructuralOverlayPayload`. */
export function toVannaOverlayPayload(
  input: VannaChainInput,
  result: VannaEffectResult,
  id: string = "VANNA_VOL_EFFECT",
  name: string = "Vanna Vol Effect"
): StructuralOverlayPayload {
  const flowBias = !result.available
    ? "UNAVAILABLE"
    : result.projectedHedgeShares > 0
      ? "POSITIVE_DELTA_DRIFT"
      : result.projectedHedgeShares < 0
        ? "NEGATIVE_DELTA_DRIFT"
        : "NEUTRAL";

  const data: OverlayDataRecord = {
    // Do not conflate directional Vanna delta flow with gamma regime.
    regime: "UNAVAILABLE",
    flowBias,
    available: result.available,
    ivShockPts: result.ivShockPts,
    netVanna: result.available ? result.netVanna : null,
    projectedHedgeShares: result.available ? result.projectedHedgeShares : null,
    projectedHedgeNotionalInr: result.available
      ? result.projectedHedgeNotionalInr
      : null,
    validStrikeCount: result.validStrikeCount,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    overlayType: "DEALER_GEX_DRIFT",
    symbol: input.symbol,
    timeframe: input.timeframe,
    asOfMs: input.asOfMs,
    data,
  };
}
