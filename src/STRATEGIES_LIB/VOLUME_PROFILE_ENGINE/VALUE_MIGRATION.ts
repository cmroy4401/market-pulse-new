// src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VALUE_MIGRATION.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/VOLUME_PROFILE_ENGINE/VALUE_MIGRATION.ts — (#18)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Compares the current session's Volume Profile Value Area (`vah`, `poc`,
 *   `val`) against the immediately preceding completed session strictly on
 *   `frame.istDayKeys[i] > 0` (never resetting on `dayKey === 0`), classifies
 *   migration, and builds flat `StructuralOverlayPayload` output. Zero trade
 *   boxes, zero UI, zero fabricated volume.
 *
 * INPUTS:
 *   - `FeatureFrame` (from `../CORE`)
 *   - `ValueMigrationConfigPatch` (`histogram`, `valueArea`, `overlapTolerance`)
 *
 * EXPORTS:
 *   - Types: ValueMigrationKind, SessionValueAreaSnapshot,
 *     ValueMigrationConfig, ValueMigrationConfigPatch, ValueMigrationResult
 *   - Constants: DEFAULT_VALUE_MIGRATION_CONFIG
 *   - Functions: computeValueMigration, toValueMigrationOverlayPayload
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic, stateless engine).
 *
 * CONNECTED MODULES:
 *   - Upstream: `../CORE` (`FeatureFrame`, `IST_SESSION_CONSTANTS`,
 *     `StructuralOverlayPayload`, `OverlayDataRecord`),
 *     `VPVR_HISTOGRAM_ENGINE.ts` (#15), `VAH_VAL_BOUNDS.ts` (#16)
 *   - Downstream: `FRESHNESS_TRACKER.ts` (#19), `index.ts` (#20)
 * ============================================================================
 */

import type {
  FeatureFrame,
  OverlayDataRecord,
  StructuralOverlayPayload,
} from "../CORE";
import type {
  ValueAreaConfigPatch,
  ValueAreaResult,
} from "./VAH_VAL_BOUNDS";
import { computeValueAreaBounds } from "./VAH_VAL_BOUNDS";
import type {
  VolumeProfileBias,
  VpvrHistogramConfigPatch,
  VpvrHistogramResult,
} from "./VPVR_HISTOGRAM_ENGINE";
import { computeVpvrHistogram } from "./VPVR_HISTOGRAM_ENGINE";

/** Auction-market migration states between prior and current sessions. */
export type ValueMigrationKind =
  | "HIGHER_VALUE"
  | "LOWER_VALUE"
  | "OVERLAPPING_HIGHER"
  | "OVERLAPPING_LOWER"
  | "INSIDE_PREVIOUS"
  | "OUTSIDE_PREVIOUS"
  | "UNAVAILABLE";

/** Session-level Value Area summary for a single IST day key. */
export interface SessionValueAreaSnapshot {
  readonly dayKey: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly totalVolume: number;
  readonly poc: number;
  readonly vah: number;
  readonly val: number;
  readonly valueArea: ValueAreaResult;
}

/** Configuration for session Value Area migration analysis. */
export interface ValueMigrationConfig {
  readonly overlapTolerancePct: number;
  readonly histogram: VpvrHistogramConfigPatch;
  readonly valueArea: ValueAreaConfigPatch;
}

/** Optional partial overrides for `ValueMigrationConfig`. */
export interface ValueMigrationConfigPatch {
  readonly overlapTolerancePct?: number;
  readonly histogram?: VpvrHistogramConfigPatch;
  readonly valueArea?: ValueAreaConfigPatch;
}

/** Session Value Area migration result (no entry/SL/target/RR fields). */
export interface ValueMigrationResult {
  readonly available: boolean;
  readonly migration: ValueMigrationKind;
  readonly bias: VolumeProfileBias;
  readonly previousSession: SessionValueAreaSnapshot | null;
  readonly currentSession: SessionValueAreaSnapshot | null;
  readonly pocDelta: number;
  readonly vahDelta: number;
  readonly valDelta: number;
  readonly overlapRatio: number;
}

/** Default migration configuration. */
export const DEFAULT_VALUE_MIGRATION_CONFIG: ValueMigrationConfig =
  Object.freeze({
    overlapTolerancePct: 0.15,
    histogram: Object.freeze({ binCount: 64 }),
    valueArea: Object.freeze({ valueAreaPct: 0.7 }),
  });

interface DayRange {
  readonly dayKey: number;
  readonly startIndex: number;
  readonly endIndex: number;
}

function collectValidIstSessions(frame: FeatureFrame): DayRange[] {
  const n = frame.length;
  const dayKeys = frame.istDayKeys;
  if (n === 0 || !dayKeys || dayKeys.length < n) {
    return [];
  }

  const ranges: DayRange[] = [];
  let activeDay = 0;
  let activeStart = -1;

  for (let i = 0; i < n; i += 1) {
    const dk = dayKeys[i];
    // Strictly skip missing/zero IST day keys; never treat 0 as a session reset.
    if (!Number.isFinite(dk) || dk <= 0) {
      continue;
    }

    if (activeStart === -1) {
      activeDay = dk;
      activeStart = i;
    } else if (dk !== activeDay) {
      ranges.push({
        dayKey: activeDay,
        startIndex: activeStart,
        endIndex: i,
      });
      activeDay = dk;
      activeStart = i;
    }
  }

  if (activeStart !== -1) {
    ranges.push({
      dayKey: activeDay,
      startIndex: activeStart,
      endIndex: n,
    });
  }

  return ranges;
}

function buildSessionSnapshot(
  frame: FeatureFrame,
  range: DayRange,
  cfg: ValueMigrationConfig
): SessionValueAreaSnapshot | null {
  const hist: VpvrHistogramResult = computeVpvrHistogram(
    frame,
    cfg.histogram,
    range.startIndex,
    range.endIndex
  );
  if (!hist.available || hist.totalVolume <= 0) {
    return null;
  }

  const va = computeValueAreaBounds(hist, cfg.valueArea);
  if (!va.available) {
    return null;
  }

  return {
    dayKey: range.dayKey,
    startIndex: range.startIndex,
    endIndex: range.endIndex,
    totalVolume: hist.totalVolume,
    poc: va.pocPrice,
    vah: va.vahPrice,
    val: va.valPrice,
    valueArea: va,
  };
}
function classifyMigration(
  prev: SessionValueAreaSnapshot,
  curr: SessionValueAreaSnapshot,
  overlapTolerancePct: number
): { migration: ValueMigrationKind; overlapRatio: number } {
  const currSpan = Math.max(curr.vah - curr.val, 0);
  const prevSpan = Math.max(prev.vah - prev.val, 0);
  const minSpan = Math.max(Math.min(currSpan, prevSpan), 1e-9);

  const overlapHigh = Math.min(prev.vah, curr.vah);
  const overlapLow = Math.max(prev.val, curr.val);
  const overlapWidth = Math.max(0, overlapHigh - overlapLow);
  const overlapRatio = overlapWidth / minSpan;

  if (curr.val >= prev.vah) {
    return { migration: "HIGHER_VALUE", overlapRatio };
  }
  if (curr.vah <= prev.val) {
    return { migration: "LOWER_VALUE", overlapRatio };
  }

  if (curr.vah > prev.vah && curr.val < prev.val) {
    return { migration: "OUTSIDE_PREVIOUS", overlapRatio };
  }
  if (curr.vah <= prev.vah && curr.val >= prev.val) {
    return { migration: "INSIDE_PREVIOUS", overlapRatio };
  }

  if (overlapRatio <= overlapTolerancePct) {
    return curr.poc >= prev.poc
      ? { migration: "HIGHER_VALUE", overlapRatio }
      : { migration: "LOWER_VALUE", overlapRatio };
  }

  return curr.poc >= prev.poc
    ? { migration: "OVERLAPPING_HIGHER", overlapRatio }
    : { migration: "OVERLAPPING_LOWER", overlapRatio };
}

function mapMigrationToBias(migration: ValueMigrationKind): VolumeProfileBias {
  if (migration === "HIGHER_VALUE" || migration === "OVERLAPPING_HIGHER") {
    return "BULLISH";
  }
  if (migration === "LOWER_VALUE" || migration === "OVERLAPPING_LOWER") {
    return "BEARISH";
  }
  if (migration === "UNAVAILABLE") {
    return "UNAVAILABLE";
  }
  return "NEUTRAL";
}

/**
 * Computes session-to-session Value Area migration using strictly valid
 * IST sessions (`istDayKeys[i] > 0`) and positive-volume bars.
 */
export function computeValueMigration(
  frame: FeatureFrame,
  configPatch?: ValueMigrationConfigPatch
): ValueMigrationResult {
  const tol =
    configPatch?.overlapTolerancePct !== undefined &&
    Number.isFinite(configPatch.overlapTolerancePct) &&
    configPatch.overlapTolerancePct >= 0 &&
    configPatch.overlapTolerancePct <= 1
      ? configPatch.overlapTolerancePct
      : DEFAULT_VALUE_MIGRATION_CONFIG.overlapTolerancePct;

  const cfg: ValueMigrationConfig = {
    overlapTolerancePct: tol,
    histogram: configPatch?.histogram ?? DEFAULT_VALUE_MIGRATION_CONFIG.histogram,
    valueArea: configPatch?.valueArea ?? DEFAULT_VALUE_MIGRATION_CONFIG.valueArea,
  };

  const sessions = collectValidIstSessions(frame);
  if (sessions.length < 2) {
    return {
      available: false,
      migration: "UNAVAILABLE",
      bias: "UNAVAILABLE",
      previousSession: null,
      currentSession: null,
      pocDelta: 0,
      vahDelta: 0,
      valDelta: 0,
      overlapRatio: 0,
    };
  }

  const prevSnap = buildSessionSnapshot(
    frame,
    sessions[sessions.length - 2],
    cfg
  );
  const currSnap = buildSessionSnapshot(
    frame,
    sessions[sessions.length - 1],
    cfg
  );

  if (!prevSnap || !currSnap) {
    return {
      available: false,
      migration: "UNAVAILABLE",
      bias: "UNAVAILABLE",
      previousSession: prevSnap,
      currentSession: currSnap,
      pocDelta: 0,
      vahDelta: 0,
      valDelta: 0,
      overlapRatio: 0,
    };
  }

  const classified = classifyMigration(prevSnap, currSnap, cfg.overlapTolerancePct);
  const bias = mapMigrationToBias(classified.migration);

  return {
    available: true,
    migration: classified.migration,
    bias,
    previousSession: prevSnap,
    currentSession: currSnap,
    pocDelta: currSnap.poc - prevSnap.poc,
    vahDelta: currSnap.vah - prevSnap.vah,
    valDelta: currSnap.val - prevSnap.val,
    overlapRatio: classified.overlapRatio,
  };
}

/** Converts `ValueMigrationResult` into a flat `StructuralOverlayPayload`. */
export function toValueMigrationOverlayPayload(
  frame: FeatureFrame,
  result: ValueMigrationResult,
  id: string = "VALUE_MIGRATION",
  name: string = "Value Area Migration"
): StructuralOverlayPayload {
  const curr = result.currentSession;
  const prev = result.previousSession;

  const data: OverlayDataRecord = {
    bias: result.bias,
    available: result.available,
    migration: result.migration,
    currentDayKey: curr ? curr.dayKey : null,
    previousDayKey: prev ? prev.dayKey : null,
    poc: curr ? curr.poc : null,
    vah: curr ? curr.vah : null,
    val: curr ? curr.val : null,
    pocDelta: result.available ? result.pocDelta : null,
    overlapRatio: result.available ? result.overlapRatio : null,
  };

  return {
    kind: "OVERLAY",
    id,
    name,
    category: "OVERLAY",
    overlayType: "VOLUME_PROFILE_ENGINE",
    symbol: frame.symbol,
    timeframe: frame.timeframe,
    asOfMs: frame.length > 0 ? frame.timestampsMs[frame.length - 1] : 0,
    data,
  };
}
