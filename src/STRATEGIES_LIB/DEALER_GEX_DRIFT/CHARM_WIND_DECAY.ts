// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/CHARM_WIND_DECAY.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/DEALER_GEX_DRIFT/CHARM_WIND_DECAY.ts — STEP 03 (#12)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Computes per-strike and aggregate Charm (dDelta/dTime) using BSM Greeks
 *   from `../CORE`, decaying dealer hedge pressure into expiry and flagging
 *   expiry/pin unwind risk strictly when DTE is small and valid. Zero trade
 *   boxes, zero UI, zero fake OI/IV/DTE data.
 *
 * INPUTS:
 *   - `CharmChainInput` (`spot`, `dteDays`, `lotSize`, real strike rows,
 *     optional `hoursToExpiry`, `riskFreeRate` = 0, `dividendYield` = 0)
 *   - `calcBlackScholesOption` and overlay contracts from `../CORE`
 *
 * EXPORTS:
 *   - Types: CharmExpiryRisk, CharmStrikeInput, CharmChainInput,
 *     CharmStrikeOutput, CharmDecayResult
 *   - Functions: computeCharmDecay, toCharmOverlayPayload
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
import { calcBlackScholesOption } from "../CORE";

/** Expiry unwind classification gated strictly on valid DTE / hours. */
export type CharmExpiryRisk =
  | "PIN_UNWIND_HIGH"
  | "EXPIRY_DECAY_MODERATE"
  | "NORMAL_DECAY"
  | "UNAVAILABLE";

/** Single real option-chain strike row for Charm computation. */
export interface CharmStrikeInput {
  readonly strike: number;
  readonly callOi: number;
  readonly putOi: number;
  readonly callIv: number;
  readonly putIv: number;
}

/** Input envelope for `computeCharmDecay`. */
export interface CharmChainInput {
  readonly symbol: string;
  readonly timeframe: string;
  readonly asOfMs: number;
  readonly spot: number;
  readonly dteDays: number;
  readonly lotSize: number;
  readonly rows: readonly CharmStrikeInput[];
  readonly hoursToExpiry?: number;
  readonly riskFreeRate?: number;
  readonly dividendYield?: number;
  readonly dealerPositionSign?: number;
}

/** Per-strike Charm sensitivity and daily delta-hedge flow. */
export interface CharmStrikeOutput {
  readonly strike: number;
  readonly callCharm: number;
  readonly putCharm: number;
  readonly netCharm: number;
  readonly dailyDeltaFlow: number;
}

/** Aggregate Charm decay summary (no entry/SL/target/RR fields). */
export interface CharmDecayResult {
  readonly available: boolean;
  readonly spot: number;
  readonly dteDays: number;
  readonly effectiveHoursToExpiry: number;
  readonly lotSize: number;
  readonly expiryRisk: CharmExpiryRisk;
  readonly validStrikeCount: number;
  readonly netCharm: number;
  readonly projectedDecayShares: number;
  readonly projectedDecayNotionalInr: number;
  readonly strikes: readonly CharmStrikeOutput[];
}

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

function calcCharmPerSharePerDay(
  right: "CALL" | "PUT",
  spot: number,
  strike: number,
  dteDays: number,
  iv: number,
  r: number,
  q: number
): number | null {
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
  const sqrtT = Math.sqrt(tYears);
  if (!isPosFinite(sqrtT)) return null;

  const expQ = Math.exp(-q * tYears);
  const pdfD1 = Math.exp(-0.5 * bs.d1 * bs.d1) / Math.sqrt(2 * Math.PI);
  const numerator =
    2 * (r - q) * tYears - bs.d2 * iv * sqrtT;
  const denom = 2 * tYears * iv * sqrtT;
  if (!Number.isFinite(denom) || denom === 0) return null;

  const dDeltaDTau =
    right === "CALL"
      ? q * expQ * bs.delta - expQ * pdfD1 * (numerator / denom)
      : -q * expQ * Math.abs(bs.delta) - expQ * pdfD1 * (numerator / denom);

  // Convert dDelta/d(time-to-expiry in years) into per-calendar-day decay.
  const charmPerDay = -dDeltaDTau / 365;
  return Number.isFinite(charmPerDay) ? charmPerDay : null;
}
function classifyExpiryRisk(
  dteDays: number,
  effectiveHours: number
): CharmExpiryRisk {
  if (!isPosFinite(dteDays) || !isPosFinite(effectiveHours)) {
    return "UNAVAILABLE";
  }
  if (dteDays <= 1 || effectiveHours <= 6.25) {
    return "PIN_UNWIND_HIGH";
  }
  if (dteDays <= 3 || effectiveHours <= 24) {
    return "EXPIRY_DECAY_MODERATE";
  }
  return "NORMAL_DECAY";
}

/**
 * Computes per-strike and aggregate Charm (dDelta/dTime) and projected
 * daily dealer hedge decay into expiry. Returns `available: false` when
 * spot, DTE, lotSize, or real rows are invalid/missing.
 */
export function computeCharmDecay(input: CharmChainInput): CharmDecayResult {
  const empty: CharmDecayResult = {
    available: false,
    spot: input.spot,
    dteDays: input.dteDays,
    effectiveHoursToExpiry: 0,
    lotSize: input.lotSize,
    expiryRisk: "UNAVAILABLE",
    validStrikeCount: 0,
    netCharm: 0,
    projectedDecayShares: 0,
    projectedDecayNotionalInr: 0,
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
  const dealerSign = resolveDealerSign(input.dealerPositionSign);

  const effectiveHours =
    input.hoursToExpiry !== undefined && isPosFinite(input.hoursToExpiry)
      ? input.hoursToExpiry
      : input.dteDays * 24;

  const sortedRows = input.rows
    .filter((row) => isPosFinite(row.strike))
    .slice()
    .sort((a, b) => a.strike - b.strike);

  const strikes: CharmStrikeOutput[] = [];
  let netCharm = 0;
  let projectedDecayShares = 0;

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

    let callCharm = 0;
    let putCharm = 0;

    if (hasCall) {
      const c = calcCharmPerSharePerDay(
        "CALL",
        input.spot,
        row.strike,
        input.dteDays,
        row.callIv,
        r,
        q
      );
      if (c !== null) {
        callCharm = c * row.callOi * input.lotSize * dealerSign;
      }
    }

    if (hasPut) {
      const c = calcCharmPerSharePerDay(
        "PUT",
        input.spot,
        row.strike,
        input.dteDays,
        row.putIv,
        r,
        q
      );
      if (c !== null) {
        putCharm = c * row.putOi * input.lotSize * dealerSign;
      }
    }

    const rowNetCharm = callCharm + putCharm;
    if (rowNetCharm === 0) continue;

    netCharm += rowNetCharm;
    projectedDecayShares += rowNetCharm;

    strikes.push({
      strike: row.strike,
      callCharm,
      putCharm,
      netCharm: rowNetCharm,
      dailyDeltaFlow: rowNetCharm,
    });
  }

  if (strikes.length === 0) {
    return empty;
  }

  const expiryRisk = classifyExpiryRisk(input.dteDays, effectiveHours);

  return {
    available: true,
    spot: input.spot,
    dteDays: input.dteDays,
    effectiveHoursToExpiry: effectiveHours,
    lotSize: input.lotSize,
    expiryRisk,
    validStrikeCount: strikes.length,
    netCharm,
    projectedDecayShares,
    projectedDecayNotionalInr: projectedDecayShares * input.spot,
    strikes,
  };
}

/** Converts `CharmDecayResult` into a flat `StructuralOverlayPayload`. */
export function toCharmOverlayPayload(
  input: CharmChainInput,
  result: CharmDecayResult,
  id: string = "CHARM_WIND_DECAY",
  name: string = "Charm Wind Decay"
): StructuralOverlayPayload {
  const regime = !result.available
    ? "UNAVAILABLE"
    : result.expiryRisk === "PIN_UNWIND_HIGH"
      ? "NEGATIVE_GAMMA_VOLATILE"
      : "POSITIVE_GAMMA_CALM";

  const data: OverlayDataRecord = {
    regime,
    available: result.available,
    expiryRisk: result.expiryRisk,
    dteDays: result.dteDays,
    effectiveHoursToExpiry: result.effectiveHoursToExpiry,
    netCharm: result.available ? result.netCharm : null,
    projectedDecayShares: result.available ? result.projectedDecayShares : null,
    projectedDecayNotionalInr: result.available
      ? result.projectedDecayNotionalInr
      : null,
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
