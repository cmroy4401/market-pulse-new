// src/STRATEGIES_LIB/MARKET_PROFILE_TPO/INITIAL_BALANCE_EXT.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/MARKET_PROFILE_TPO/INITIAL_BALANCE_EXT.ts — (#22)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Computes IST Initial Balance (`IB`: `09:15–10:15 IST`, minutes `555–615`,
 *   periods `A` + `B`), `ibHigh`, `ibLow`, `ibRange`, `ibComplete`, upside/
 *   downside range extensions (`extUp`, `extDown`, `extMultiple`), auction
 *   day-type classification, and flat `StructuralOverlayPayload` summary.
 *   Never treats `dayKey <= 0` as a session reset. Zero trade boxes, zero UI.
 *
 * INPUTS:
 *   - `FeatureFrame`, `IST_SESSION_CONSTANTS`, `toIstDayKey`,
 *     `StructuralOverlayPayload`, `OverlayDataRecord` (from `../CORE`)
 *   - `TpoDistributionResult`, `istMinuteOfDayFromMs` (from #21)
 *
 * EXPORTS:
 *   - Types: TpoDayType, InitialBalanceConfig, InitialBalanceConfigPatch,
 *     InitialBalanceResult
 *   - Constants: DEFAULT_INITIAL_BALANCE_CONFIG
 *   - Functions: computeInitialBalanceExt, toInitialBalanceOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE`, `TPO_DISTRIBUTION_ENGINE.ts` (#21)
 *   - Downstream: `THIN_PROFILE_TREND.ts` (#26), `index.ts` (#27)
 * ============================================================================
 */

import type {
  FeatureFrame,
  OverlayDataRecord,
  StructuralOverlayPayload,
} from "../CORE";
import { IST_SESSION_CONSTANTS, toIstDayKey } from "../CORE";
import type {
  TpoBalanceState,
  TpoDistributionResult,
} from "./TPO_DISTRIBUTION_ENGINE";
import { istMinuteOfDayFromMs } from "./TPO_DISTRIBUTION_ENGINE";

/** Auction-market day-type classification derived from IB extension. */
export type TpoDayType =
  | "NORMAL"
  | "NORMAL_VARIATION"
  | "TREND"
  | "NEUTRAL"
  | "FORMING"
  | "UNAVAILABLE";

/** Configuration for IST Initial Balance (`09:15–10:15 IST`) extension math. */
export interface InitialBalanceConfig {
  readonly ibStartMinuteIst: number;
  readonly ibEndMinuteIst: number;
  readonly sessionCloseMinuteIst: number;
  readonly trendExtensionMultiple: number;
  readonly normalVariationMultiple: number;
}

/** Optional partial overrides for `InitialBalanceConfig`. */
export interface InitialBalanceConfigPatch {
  readonly ibStartMinuteIst?: number;
  readonly ibEndMinuteIst?: number;
  readonly trendExtensionMultiple?: number;
  readonly normalVariationMultiple?: number;
}

/** Initial Balance & range-extension result (no entry/SL/target/RR fields). */
export interface InitialBalanceResult {
  readonly available: boolean;
  readonly dayKey: number;
  readonly ibComplete: boolean;
  readonly ibBarCount: number;
  readonly ibHigh: number;
  readonly ibLow: number;
  readonly ibMid: number;
  readonly ibRange: number;
  readonly sessionHigh: number;
  readonly sessionLow: number;
  readonly lastValidClose: number;
  readonly extUp: number;
  readonly extDown: number;
  readonly extMultiple: number;
  readonly balance: TpoBalanceState;
  readonly dayType: TpoDayType;
}

/** Default NSE/BSE IST Initial Balance window (`09:15–10:15 IST` = `555–615`). */
export const DEFAULT_INITIAL_BALANCE_CONFIG: InitialBalanceConfig =
  Object.freeze({
    ibStartMinuteIst: IST_SESSION_CONSTANTS.MARKET_OPEN_MIN,
    ibEndMinuteIst: IST_SESSION_CONSTANTS.MARKET_OPEN_MIN + 60,
    sessionCloseMinuteIst: IST_SESSION_CONSTANTS.MARKET_CLOSE_MIN,
    trendExtensionMultiple: 2.0,
    normalVariationMultiple: 1.25,
  });

function isPosFinite(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

function resolveLastFiniteTimestampMs(frame: FeatureFrame): number {
  for (let i = frame.length - 1; i >= 0; i -= 1) {
    const ts = frame.timestampsMs[i];
    if (Number.isFinite(ts) && ts > 0) return ts;
  }
  return 0;
}

function resolveIbConfig(
  patch?: InitialBalanceConfigPatch
): InitialBalanceConfig {
  const d = DEFAULT_INITIAL_BALANCE_CONFIG;
  const start =
    patch?.ibStartMinuteIst !== undefined &&
    Number.isFinite(patch.ibStartMinuteIst)
      ? Math.trunc(patch.ibStartMinuteIst)
      : d.ibStartMinuteIst;
  const candidateEnd =
    patch?.ibEndMinuteIst !== undefined && Number.isFinite(patch.ibEndMinuteIst)
      ? Math.trunc(patch.ibEndMinuteIst)
      : d.ibEndMinuteIst;
  const end = candidateEnd > start ? candidateEnd : start + 60;
  const trendMult =
    patch?.trendExtensionMultiple !== undefined &&
    Number.isFinite(patch.trendExtensionMultiple) &&
    patch.trendExtensionMultiple > 1
      ? patch.trendExtensionMultiple
      : d.trendExtensionMultiple;
  const rawVarMult =
    patch?.normalVariationMultiple !== undefined &&
    Number.isFinite(patch.normalVariationMultiple) &&
    patch.normalVariationMultiple >= 1
      ? patch.normalVariationMultiple
      : d.normalVariationMultiple;
  const varMult = Math.min(rawVarMult, trendMult);

  return {
    ibStartMinuteIst: start,
    ibEndMinuteIst: end,
    sessionCloseMinuteIst: d.sessionCloseMinuteIst,
    trendExtensionMultiple: trendMult,
    normalVariationMultiple: varMult,
  };
}

function classifyDayType(
  ibComplete: boolean,
  extMultiple: number,
  extUp: number,
  extDown: number,
  hasZeroIbBreakout: boolean,
  cfg: InitialBalanceConfig
): TpoDayType {
  if (!ibComplete) return "FORMING";
  // Classic Market Profile: extensions on BOTH sides of IB denote a NEUTRAL day.
  if (extUp > 0 && extDown > 0) return "NEUTRAL";
  if (hasZeroIbBreakout) return "TREND";
  if (extMultiple >= cfg.trendExtensionMultiple) return "TREND";
  if (extMultiple >= cfg.normalVariationMultiple) return "NORMAL_VARIATION";
  return "NORMAL";
}

function classifyBalanceVsIb(
  close: number,
  ibHigh: number,
  ibLow: number,
  resolvedDayKey: number,
  tpo?: TpoDistributionResult
): TpoBalanceState {
  if (
    tpo &&
    tpo.available &&
    tpo.balance !== "UNAVAILABLE" &&
    tpo.dayKey === resolvedDayKey
  ) {
    return tpo.balance;
  }
  if (!isPosFinite(close) || !isPosFinite(ibHigh) || !isPosFinite(ibLow)) {
    return "UNAVAILABLE";
  }
  if (close > ibHigh) return "ABOVE_VALUE";
  if (close < ibLow) return "BELOW_VALUE";
  return "INSIDE_VALUE";
}

/**
 * Computes IST Initial Balance (`09:15–10:15 IST`) and range extensions for
 * the latest (or explicit) valid IST session (`dayKey > 0`).
 */
export function computeInitialBalanceExt(
  frame: FeatureFrame,
  configPatch?: InitialBalanceConfigPatch,
  tpo?: TpoDistributionResult,
  targetDayKey?: number
): InitialBalanceResult {
  const cfg = resolveIbConfig(configPatch);
  const n = frame.length;

  const empty: InitialBalanceResult = {
    available: false,
    dayKey:
      targetDayKey !== undefined && Number.isFinite(targetDayKey)
        ? Math.trunc(targetDayKey)
        : 0,
    ibComplete: false,
    ibBarCount: 0,
    ibHigh: 0,
    ibLow: 0,
    ibMid: 0,
    ibRange: 0,
    sessionHigh: 0,
    sessionLow: 0,
    lastValidClose: 0,
    extUp: 0,
    extDown: 0,
    extMultiple: 0,
    balance: "UNAVAILABLE",
    dayType: "UNAVAILABLE",
  };

  if (n === 0) return empty;

  let resolvedDayKey = 0;
  if (targetDayKey !== undefined) {
    if (!Number.isFinite(targetDayKey) || targetDayKey <= 0) {
      return empty;
    }
    resolvedDayKey = Math.trunc(targetDayKey);
  } else {
    for (let i = n - 1; i >= 0; i -= 1) {
      const dk =
        frame.istDayKeys && frame.istDayKeys.length === n && frame.istDayKeys[i] > 0
          ? frame.istDayKeys[i]
          : toIstDayKey(frame.timestampsMs[i]);
      if (dk > 0) {
        resolvedDayKey = dk;
        break;
      }
    }
  }

  if (resolvedDayKey <= 0) return empty;

  let ibHigh = -Infinity;
  let ibLow = Infinity;
  let ibBarCount = 0;
  let sawPostIbBar = false;

  let sessionHigh = -Infinity;
  let sessionLow = Infinity;
  let lastValidClose = NaN;
  let validSessionBars = 0;

  for (let i = 0; i < n; i += 1) {
    const dk =
      frame.istDayKeys && frame.istDayKeys.length === n && frame.istDayKeys[i] > 0
        ? frame.istDayKeys[i]
        : toIstDayKey(frame.timestampsMs[i]);
    if (dk !== resolvedDayKey || frame.validMask[i] !== 1) continue;

    const hi = frame.high[i];
    const lo = frame.low[i];
    const cl = frame.close[i];
    if (!isPosFinite(hi) || !isPosFinite(lo) || !isPosFinite(cl) || hi < lo) {
      continue;
    }

    const minIst = istMinuteOfDayFromMs(frame.timestampsMs[i]);
    if (minIst < cfg.ibStartMinuteIst || minIst > cfg.sessionCloseMinuteIst) {
      continue;
    }

    validSessionBars += 1;
    if (hi > sessionHigh) sessionHigh = hi;
    if (lo < sessionLow) sessionLow = lo;
    lastValidClose = cl;

    if (minIst < cfg.ibEndMinuteIst) {
      if (hi > ibHigh) ibHigh = hi;
      if (lo < ibLow) ibLow = lo;
      ibBarCount += 1;
    } else {
      sawPostIbBar = true;
    }
  }

  if (
    validSessionBars === 0 ||
    ibBarCount === 0 ||
    !Number.isFinite(ibHigh) ||
    !Number.isFinite(ibLow) ||
    ibHigh < ibLow
  ) {
    return { ...empty, dayKey: resolvedDayKey };
  }

  const ibRange = Math.max(0, ibHigh - ibLow);
  const ibMid = 0.5 * (ibHigh + ibLow);
  const ibComplete = sawPostIbBar;

  const extUp = Math.max(0, sessionHigh - ibHigh);
  const extDown = Math.max(0, ibLow - sessionLow);
  const totalSessionRange = Math.max(0, sessionHigh - sessionLow);
  const hasZeroIbBreakout = ibRange === 0 && totalSessionRange > 0;
  const extMultiple = ibRange > 0 ? totalSessionRange / ibRange : 0;

  const balance = classifyBalanceVsIb(
    lastValidClose,
    ibHigh,
    ibLow,
    resolvedDayKey,
    tpo
  );
  const dayType = classifyDayType(
    ibComplete,
    extMultiple,
    extUp,
    extDown,
    hasZeroIbBreakout,
    cfg
  );

  return {
    available: true,
    dayKey: resolvedDayKey,
    ibComplete,
    ibBarCount,
    ibHigh,
    ibLow,
    ibMid,
    ibRange,
    sessionHigh,
    sessionLow,
    lastValidClose,
    extUp,
    extDown,
    extMultiple,
    balance,
    dayType,
  };
}

/** Converts `InitialBalanceResult` into a flat `StructuralOverlayPayload`. */
export function toInitialBalanceOverlayPayload(
  frame: FeatureFrame,
  result: InitialBalanceResult,
  id: string = "INITIAL_BALANCE_EXT",
  name: string = "Initial Balance Extension"
): StructuralOverlayPayload {
  const data: OverlayDataRecord = {
    balance: result.balance,
    available: result.available,
    dayKey: result.dayKey,
    ibComplete: result.ibComplete,
    ibHigh: result.available ? result.ibHigh : null,
    ibLow: result.available ? result.ibLow : null,
    ibRange: result.available ? result.ibRange : null,
    extUp: result.available ? result.extUp : null,
    extDown: result.available ? result.extDown : null,
    extMultiple: result.available ? result.extMultiple : null,
    dayType: result.dayType,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    overlayType: "MARKET_PROFILE_TPO",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: resolveLastFiniteTimestampMs(frame),
    data,
  };
}
