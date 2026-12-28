// src/STRATEGIES_LIB/DEALER_GEX_DRIFT/NET_DRIFT_STREAM.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/DEALER_GEX_DRIFT/NET_DRIFT_STREAM.ts — STEP 03 (#13)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Combines real outputs from `GEX_WALLS_ENGINE` (#10), `VANNA_VOL_EFFECT`
 *   (#11), and `CHARM_WIND_DECAY` (#12) into a deterministic dealer drift
 *   snapshot, flat `StructuralOverlayPayload` (`DEALER_GEX_DRIFT`), and
 *   ready-to-register `OverlayStrategyDescriptor`. Zero trade boxes, zero UI.
 *
 * INPUTS:
 *   - `NetDriftStreamInput` (`symbol`, `timeframe`, `asOfMs`, `spot`,
 *     `dteDays`, `lotSize`, real strike rows, optional `ivShockPts`,
 *     `hoursToExpiry`, `riskFreeRate`, `dividendYield`, `dealerSign`)
 *   - Contracts from `../CORE` and engines #10–#12
 *
 * EXPORTS:
 *   - Types: NetDriftStreamInput, NetDriftSnapshot, DealerGexContext
 *   - Functions: computeNetDriftStream, toDealerGexOverlayPayload,
 *     createDealerGexOverlayDescriptor
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless aggregator).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, `GEX_WALLS_ENGINE.ts` (#10),
 *     `VANNA_VOL_EFFECT.ts` (#11), `CHARM_WIND_DECAY.ts` (#12)
 *   - Downstream: `index.ts` (#14), `CORE/STRATEGY_REGISTRY.ts` (#07),
 *     `CORE/STRATEGY_SELECTOR.ts` (#08)
 * ============================================================================
 */

import type {
  OverlayDataRecord,
  OverlayStrategyDescriptor,
  StrategyContext,
  StrategyNeutralResult,
  StructuralOverlayPayload,
} from "../CORE";
import type { GexChainInput, GexRegime } from "./GEX_WALLS_ENGINE";
import { computeGexWalls } from "./GEX_WALLS_ENGINE";
import type { VannaChainInput } from "./VANNA_VOL_EFFECT";
import { computeVannaEffect } from "./VANNA_VOL_EFFECT";
import type { CharmChainInput, CharmExpiryRisk } from "./CHARM_WIND_DECAY";
import { computeCharmDecay } from "./CHARM_WIND_DECAY";

/** Combined strike row accepted by all three GEX drift engines. */
export interface NetDriftStrikeRow {
  readonly strike: number;
  readonly callOi: number;
  readonly putOi: number;
  readonly callIv: number;
  readonly putIv: number;
  readonly callVolume?: number;
  readonly putVolume?: number;
}

/** Input envelope for `computeNetDriftStream`. */
export interface NetDriftStreamInput {
  readonly symbol: string;
  readonly timeframe: string;
  readonly asOfMs: number;
  readonly spot: number;
  readonly dteDays: number;
  readonly lotSize: number;
  readonly rows: readonly NetDriftStrikeRow[];
  readonly ivShockPts?: number;
  readonly hoursToExpiry?: number;
  readonly riskFreeRate?: number;
  readonly dividendYield?: number;
  readonly dealerSign?: number;
  readonly calmNetGexThreshold?: number;
}

/** Deterministic dealer drift snapshot combining Gamma, Vanna, and Charm. */
export interface NetDriftSnapshot {
  readonly available: boolean;
  readonly regime: GexRegime;
  readonly expiryRisk: CharmExpiryRisk;
  readonly spot: number;
  readonly dteDays: number;
  readonly lotSize: number;
  readonly validStrikeCount: number;
  readonly netGex: number;
  readonly callWall: number | null;
  readonly putWall: number | null;
  readonly zeroGamma: number | null;
  readonly spotToFlipPct: number | null;
  readonly netVanna: number;
  readonly projectedVannaShares: number;
  readonly netCharm: number;
  readonly projectedCharmShares: number;
  readonly biasScore: number;
}

/** Optional metadata bag carried on `StrategyContext` for overlay evaluation. */
export interface DealerGexContext extends StrategyContext {
  readonly optionChain?: {
    readonly spot: number;
    readonly dteDays: number;
    readonly lotSize: number;
    readonly rows: readonly NetDriftStrikeRow[];
    readonly ivShockPts?: number;
    readonly hoursToExpiry?: number;
    readonly riskFreeRate?: number;
    readonly dividendYield?: number;
    readonly dealerSign?: number;
  };
}

function isPosFinite(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

function resolveContextAsOfMs(ctx: StrategyContext): number {
  const frame = ctx.frame;
  if (!frame || frame.length === 0) return 0;
  const rawIdx = Number.isFinite(ctx.evalIndex) ? Math.trunc(ctx.evalIndex) : frame.length - 1;
  const idx = Math.max(0, Math.min(frame.length - 1, rawIdx));
  const ts = frame.timestampsMs[idx];
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Computes a unified dealer drift snapshot from `GEX_WALLS_ENGINE`,
 * `VANNA_VOL_EFFECT`, and `CHARM_WIND_DECAY` using strictly real inputs.
 */
export function computeNetDriftStream(
  input: NetDriftStreamInput
): NetDriftSnapshot {
  const gexInput: GexChainInput = {
    symbol: input.symbol,
    timeframe: input.timeframe,
    asOfMs: input.asOfMs,
    spot: input.spot,
    dteDays: input.dteDays,
    lotSize: input.lotSize,
    rows: input.rows,
    riskFreeRate: input.riskFreeRate,
    dividendYield: input.dividendYield,
    dealerGammaSign: input.dealerSign,
    calmNetGexThreshold: input.calmNetGexThreshold,
  };
  const gex = computeGexWalls(gexInput);

  if (!gex.available) {
    return {
      available: false,
      regime: "UNAVAILABLE",
      expiryRisk: "UNAVAILABLE",
      spot: input.spot,
      dteDays: input.dteDays,
      lotSize: input.lotSize,
      validStrikeCount: 0,
      netGex: 0,
      callWall: null,
      putWall: null,
      zeroGamma: null,
      spotToFlipPct: null,
      netVanna: 0,
      projectedVannaShares: 0,
      netCharm: 0,
      projectedCharmShares: 0,
      biasScore: 0,
    };
  }

  const hasShock =
    input.ivShockPts !== undefined && Number.isFinite(input.ivShockPts);
  const vannaInput: VannaChainInput = {
    symbol: input.symbol,
    timeframe: input.timeframe,
    asOfMs: input.asOfMs,
    spot: input.spot,
    dteDays: input.dteDays,
    lotSize: input.lotSize,
    ivShockPts: hasShock ? (input.ivShockPts as number) : 0,
    rows: input.rows,
    riskFreeRate: input.riskFreeRate,
    dividendYield: input.dividendYield,
    dealerPositionSign: input.dealerSign,
  };
  const vanna = hasShock ? computeVannaEffect(vannaInput) : null;

  const charmInput: CharmChainInput = {
    symbol: input.symbol,
    timeframe: input.timeframe,
    asOfMs: input.asOfMs,
    spot: input.spot,
    dteDays: input.dteDays,
    lotSize: input.lotSize,
    rows: input.rows,
    hoursToExpiry: input.hoursToExpiry,
    riskFreeRate: input.riskFreeRate,
    dividendYield: input.dividendYield,
    dealerPositionSign: input.dealerSign,
  };
  const charm = computeCharmDecay(charmInput);

  const spotToFlipPct =
    gex.zeroGamma !== null &&
    Number.isFinite(gex.zeroGamma) &&
    isPosFinite(input.spot)
      ? ((input.spot - gex.zeroGamma) / input.spot) * 100
      : null;

  const gexDenom = Math.abs(gex.totalCallGex) + Math.abs(gex.totalPutGex);
  const gexScale =
    Number.isFinite(gexDenom) && gexDenom > 0 && Number.isFinite(gex.netGex)
      ? clamp(gex.netGex / gexDenom, -1, 1)
      : 0;

  const vannaShares = vanna && vanna.available ? vanna.projectedHedgeShares : 0;
  const charmShares = charm.available ? charm.projectedDecayShares : 0;
  const hasVannaFlow = vanna !== null && vanna.available && Math.abs(vannaShares) > 0;
  const flowDenom = Math.abs(vannaShares) + Math.abs(charmShares);
  const flowScale =
    hasVannaFlow && Number.isFinite(flowDenom) && flowDenom > 0
      ? clamp((vannaShares + charmShares) / flowDenom, -1, 1)
      : 0;

  const biasScore = hasVannaFlow
    ? clamp(0.65 * gexScale + 0.35 * flowScale, -1, 1)
    : clamp(gexScale, -1, 1);

  return {
    available: true,
    regime: gex.regime,
    expiryRisk: charm.available ? charm.expiryRisk : "UNAVAILABLE",
    spot: input.spot,
    dteDays: input.dteDays,
    lotSize: input.lotSize,
    validStrikeCount: gex.validStrikeCount,
    netGex: gex.netGex,
    callWall: gex.callWall,
    putWall: gex.putWall,
    zeroGamma: gex.zeroGamma,
    spotToFlipPct,
    netVanna: vanna && vanna.available ? vanna.netVanna : 0,
    projectedVannaShares: vannaShares,
    netCharm: charm.available ? charm.netCharm : 0,
    projectedCharmShares: charmShares,
    biasScore,
  };
}

/** Converts `NetDriftSnapshot` into a flat `DEALER_GEX_DRIFT` overlay payload. */
export function toDealerGexOverlayPayload(
  input: NetDriftStreamInput,
  snapshot: NetDriftSnapshot,
  id: string = "DEALER_GEX_DRIFT",
  name: string = "Dealer GEX Drift"
): StructuralOverlayPayload {
  const data: OverlayDataRecord = {
    regime: snapshot.regime,
    available: snapshot.available,
    expiryRisk: snapshot.expiryRisk,
    netGex: snapshot.available ? snapshot.netGex : null,
    callWall: snapshot.callWall,
    putWall: snapshot.putWall,
    zeroGamma: snapshot.zeroGamma,
    spotToFlipPct: snapshot.spotToFlipPct,
    netVanna: snapshot.available ? snapshot.netVanna : null,
    netCharm: snapshot.available ? snapshot.netCharm : null,
    biasScore: snapshot.available ? snapshot.biasScore : null,
    validStrikeCount: snapshot.validStrikeCount,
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

/** Creates an `OverlayStrategyDescriptor` ready for `CORE/STRATEGY_REGISTRY`. */
export function createDealerGexOverlayDescriptor(
  id: string = "DEALER_GEX_DRIFT",
  name: string = "Dealer GEX Drift",
  defaultEnabled: boolean = true
): OverlayStrategyDescriptor {
  return {
    id,
    name,
    category: "OVERLAY",
    group: "OVERLAY",
    overlayType: "DEALER_GEX_DRIFT",
    timeframes: ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"],
    minStructuralRR: 0,
    defaultEnabled,
    evaluate: (
      ctx: StrategyContext
    ): StructuralOverlayPayload | StrategyNeutralResult => {
      const asOfMs = resolveContextAsOfMs(ctx);
      const ext = ctx as DealerGexContext;
      const chain = ext.optionChain;
      if (!chain) {
        return {
          kind: "NONE",
          id,
          asOfMs,
          reason: "OPTION_CHAIN_UNAVAILABLE",
        };
      }

      const streamInput: NetDriftStreamInput = {
        symbol: ctx.frame.symbol,
        timeframe: ctx.frame.timeframe,
        asOfMs,
        spot: chain.spot,
        dteDays: chain.dteDays,
        lotSize: chain.lotSize,
        rows: chain.rows,
        ivShockPts: chain.ivShockPts,
        hoursToExpiry: chain.hoursToExpiry,
        riskFreeRate: chain.riskFreeRate,
        dividendYield: chain.dividendYield,
        dealerSign: chain.dealerSign,
      };
      const snap = computeNetDriftStream(streamInput);
      if (!snap.available) {
        return {
          kind: "NONE",
          id,
          asOfMs,
          reason: "GEX_DRIFT_UNAVAILABLE",
        };
      }
      return toDealerGexOverlayPayload(streamInput, snap, id, name);
    },
  };
}
