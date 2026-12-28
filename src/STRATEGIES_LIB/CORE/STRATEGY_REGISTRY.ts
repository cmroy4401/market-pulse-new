// src/STRATEGIES_LIB/CORE/STRATEGY_REGISTRY.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/STRATEGY_REGISTRY.ts — STEP 03 (FILE 07/90)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Compile-time separated descriptor catalog and immutable registry store for
 *   all structural overlay families (GEX, Volume Profile, TPO) and tradeable
 *   signal strategies (32 INTRADAY + 23 SWING). Zero UI, zero React, zero
 *   fake signals.
 *
 * INPUTS:
 *   - `StrategyContext`, `StructuralOverlayPayload`, `BoxEligibleSignal`,
 *     `StrategyNeutralResult`, `StrategyCategory`, `StructuralOverlayType`
 *     (from `CORE/FEATURE_BUILDER.ts` #01)
 *
 * EXPORTS:
 *   - Types: StrategyGroup, StrategyTimeframeTag, OverlayEvaluator,
 *     SignalEvaluator, OverlayStrategyDescriptor, SignalStrategyDescriptor,
 *     StrategyDescriptor, StrategyRegistryStats, StrategyRegistrySnapshot,
 *     StrategyRegistry
 *   - Guards: isOverlayDescriptor, isSignalDescriptor
 *   - Filters: getOverlayDescriptors, getSignalDescriptors
 *   - Factory: createStrategyRegistry
 *
 * IN-MEMORY STATE:
 *   None on module globals; each `StrategyRegistry` instance holds its own
 *   frozen descriptor array and `Record<string, boolean>` enable map.
 *
 * CONNECTED MODULES:
 *   - Upstream: `CORE/FEATURE_BUILDER.ts` (#01)
 *   - Downstream: `CORE/STRATEGY_SELECTOR.ts` (#08), `CORE/index.ts` (#09),
 *     `src/STRATEGIES_LIB/index.ts`
 * ============================================================================
 */

import type {
  BoxEligibleSignal,
  StrategyCategory,
  StrategyContext,
  StrategyNeutralResult,
  StructuralOverlayPayload,
  StructuralOverlayType,
} from "./FEATURE_BUILDER";

/** Functional strategy sub-grouping across INTRADAY (47) and SWING (23). */
export type StrategyGroup =
  | "OVERLAY"
  | "BREAKOUT"
  | "MOMENTUM"
  | "CANDLE"
  | "PULLBACK"
  | "REVERSAL"
  | "VWAP";

/** Canonical timeframe tags supported by registered descriptors. */
export type StrategyTimeframeTag =
  | "1m"
  | "3m"
  | "5m"
  | "15m"
  | "30m"
  | "1h"
  | "4h"
  | "1d"
  | "1w";

/** Evaluator contract for structural overlays (zero entry/SL/target/RR). */
export type OverlayEvaluator = (
  ctx: StrategyContext
) => StructuralOverlayPayload | StrategyNeutralResult;

/** Evaluator contract for box-eligible signal strategies (rr >= 1.5). */
export type SignalEvaluator = (
  ctx: StrategyContext
) => BoxEligibleSignal | StrategyNeutralResult;

/** Shared metadata fields common to every registered descriptor. */
export interface StrategyDescriptorBase {
  readonly id: string;
  readonly name: string;
  readonly category: StrategyCategory;
  readonly group: StrategyGroup;
  readonly timeframes: readonly StrategyTimeframeTag[];
  readonly minStructuralRR: number;
  readonly defaultEnabled: boolean;
}

/** Permanent structural overlay descriptor (compile-time box-free). */
export interface OverlayStrategyDescriptor extends StrategyDescriptorBase {
  readonly category: "OVERLAY";
  readonly group: "OVERLAY";
  readonly overlayType: StructuralOverlayType;
  readonly evaluate: OverlayEvaluator;
}

/** Box-eligible signal strategy descriptor (INTRADAY or SWING). */
export interface SignalStrategyDescriptor extends StrategyDescriptorBase {
  readonly category: "INTRADAY" | "SWING";
  readonly group:
    | "BREAKOUT"
    | "MOMENTUM"
    | "CANDLE"
    | "PULLBACK"
    | "REVERSAL"
    | "VWAP";
  readonly evaluate: SignalEvaluator;
}

/** Exhaustive discriminated union of all descriptors in `STRATEGY_REGISTRY`. */
export type StrategyDescriptor =
  | OverlayStrategyDescriptor
  | SignalStrategyDescriptor;

/** Summary counts for a `StrategyRegistry` catalog. */
export interface StrategyRegistryStats {
  readonly total: number;
  readonly enabled: number;
  readonly overlays: number;
  readonly intraday: number;
  readonly swing: number;
}

/** Serializable snapshot of descriptor IDs and enable states. */
export interface StrategyRegistrySnapshot {
  readonly enabledIds: readonly string[];
  readonly disabledIds: readonly string[];
  readonly stats: StrategyRegistryStats;
}

/** Immutable-friendly registry interface with controlled enable overrides. */
export interface StrategyRegistry {
  readonly descriptors: readonly StrategyDescriptor[];
  readonly enabledMap: Readonly<Record<string, boolean>>;
  getById: (id: string) => StrategyDescriptor | undefined;
  isEnabled: (id: string) => boolean;
  getEnabledDescriptors: () => readonly StrategyDescriptor[];
  getEnabledOverlays: () => readonly OverlayStrategyDescriptor[];
  getEnabledSignals: () => readonly SignalStrategyDescriptor[];
  filterByCategory: (category: StrategyCategory) => readonly StrategyDescriptor[];
  filterByGroup: (group: StrategyGroup) => readonly StrategyDescriptor[];
  filterByTimeframe: (
    timeframe: StrategyTimeframeTag
  ) => readonly StrategyDescriptor[];
  withEnabled: (id: string, enabled: boolean) => StrategyRegistry;
  withEnabledMap: (
    overrides: Readonly<Record<string, boolean>>
  ) => StrategyRegistry;
  toggleEnabled: (id: string) => StrategyRegistry;
  getStats: () => StrategyRegistryStats;
  toSnapshot: () => StrategyRegistrySnapshot;
}

/** Type guard identifying structural overlay descriptors. */
export function isOverlayDescriptor(
  descriptor: StrategyDescriptor
): descriptor is OverlayStrategyDescriptor {
  return descriptor.category === "OVERLAY";
}

/** Type guard identifying `INTRADAY` / `SWING` box-eligible descriptors. */
export function isSignalDescriptor(
  descriptor: StrategyDescriptor
): descriptor is SignalStrategyDescriptor {
  return descriptor.category === "INTRADAY" || descriptor.category === "SWING";
}

/** Returns all registered structural overlay descriptors in order. */
export function getOverlayDescriptors(
  descriptors: readonly StrategyDescriptor[]
): readonly OverlayStrategyDescriptor[] {
  const out: OverlayStrategyDescriptor[] = [];
  for (let i = 0; i < descriptors.length; i += 1) {
    const d = descriptors[i];
    if (isOverlayDescriptor(d)) {
      out.push(d);
    }
  }
  return out;
}

/** Returns all registered `INTRADAY` and `SWING` signal descriptors in order. */
export function getSignalDescriptors(
  descriptors: readonly StrategyDescriptor[]
): readonly SignalStrategyDescriptor[] {
  const out: SignalStrategyDescriptor[] = [];
  for (let i = 0; i < descriptors.length; i += 1) {
    const d = descriptors[i];
    if (isSignalDescriptor(d)) {
      out.push(d);
    }
  }
  return out;
}
function validateDescriptors(
  descriptors: readonly StrategyDescriptor[]
): readonly StrategyDescriptor[] {
  const seen = Object.create(null) as Record<string, boolean>;
  const frozenList: StrategyDescriptor[] = new Array(descriptors.length);

  for (let i = 0; i < descriptors.length; i += 1) {
    const d = descriptors[i];
    const id = d.id.trim();
    if (id.length === 0) {
      throw new Error(`StrategyDescriptor at index ${i} is missing a valid id.`);
    }
    if (seen[id]) {
      throw new Error(`Duplicate StrategyDescriptor id detected: "${id}".`);
    }
    if (typeof d.name !== "string" || d.name.trim().length === 0) {
      throw new Error(`StrategyDescriptor "${id}" is missing a valid name.`);
    }
    if (!Array.isArray(d.timeframes) || d.timeframes.length === 0) {
      throw new Error(`StrategyDescriptor "${id}" must declare at least one timeframe.`);
    }
    if (
      d.category !== "OVERLAY" &&
      d.category !== "INTRADAY" &&
      d.category !== "SWING"
    ) {
      throw new Error(`StrategyDescriptor "${id}" has invalid category.`);
    }
    if (typeof d.evaluate !== "function") {
      throw new Error(`StrategyDescriptor "${id}" is missing an evaluate function.`);
    }
    if (isOverlayDescriptor(d) && d.group !== "OVERLAY") {
      throw new Error(
        `Overlay descriptor "${id}" must use group "OVERLAY".`
      );
    }
    if (isSignalDescriptor(d)) {
      if ((d.group as string) === "OVERLAY") {
        throw new Error(
          `Signal descriptor "${id}" cannot use group "OVERLAY".`
        );
      }
      if (
        !Number.isFinite(d.minStructuralRR) ||
        d.minStructuralRR < 1.5
      ) {
        throw new Error(
          `Signal descriptor "${id}" must declare finite minStructuralRR >= 1.5.`
        );
      }
    }

    seen[id] = true;
    const frozenTimeframes = Object.freeze(d.timeframes.slice());
    frozenList[i] = Object.freeze({
      ...d,
      id,
      name: d.name.trim(),
      timeframes: frozenTimeframes,
    }) as StrategyDescriptor;
  }

  return Object.freeze(frozenList);
}

function buildEnabledMap(
  descriptors: readonly StrategyDescriptor[],
  overrides?: Readonly<Record<string, boolean>>
): Readonly<Record<string, boolean>> {
  const map = Object.create(null) as Record<string, boolean>;
  for (let i = 0; i < descriptors.length; i += 1) {
    const d = descriptors[i];
    const hasOverride =
      overrides !== undefined &&
      Object.prototype.hasOwnProperty.call(overrides, d.id) &&
      typeof overrides[d.id] === "boolean";
    map[d.id] = hasOverride ? Boolean(overrides[d.id]) : d.defaultEnabled;
  }
  return Object.freeze(map);
}

function buildRegistryFromFrozen(
  descriptors: readonly StrategyDescriptor[],
  enabledMap: Readonly<Record<string, boolean>>
): StrategyRegistry {
  const indexById = Object.create(null) as Record<string, StrategyDescriptor>;
  for (let i = 0; i < descriptors.length; i += 1) {
    const d = descriptors[i];
    indexById[d.id] = d;
  }

  const getById = (id: string): StrategyDescriptor | undefined =>
    Object.prototype.hasOwnProperty.call(indexById, id) ? indexById[id] : undefined;

  const isEnabled = (id: string): boolean =>
    Object.prototype.hasOwnProperty.call(enabledMap, id) && enabledMap[id] === true;

  const getEnabledDescriptors = (): readonly StrategyDescriptor[] => {
    const out: StrategyDescriptor[] = [];
    for (let i = 0; i < descriptors.length; i += 1) {
      const d = descriptors[i];
      if (enabledMap[d.id] === true) {
        out.push(d);
      }
    }
    return Object.freeze(out);
  };

  const getEnabledOverlays = (): readonly OverlayStrategyDescriptor[] => {
    const out: OverlayStrategyDescriptor[] = [];
    for (let i = 0; i < descriptors.length; i += 1) {
      const d = descriptors[i];
      if (enabledMap[d.id] === true && isOverlayDescriptor(d)) {
        out.push(d);
      }
    }
    return Object.freeze(out);
  };

  const getEnabledSignals = (): readonly SignalStrategyDescriptor[] => {
    const out: SignalStrategyDescriptor[] = [];
    for (let i = 0; i < descriptors.length; i += 1) {
      const d = descriptors[i];
      if (enabledMap[d.id] === true && isSignalDescriptor(d)) {
        out.push(d);
      }
    }
    return Object.freeze(out);
  };

  const filterByCategory = (
    category: StrategyCategory
  ): readonly StrategyDescriptor[] => {
    const out: StrategyDescriptor[] = [];
    for (let i = 0; i < descriptors.length; i += 1) {
      const d = descriptors[i];
      if (d.category === category) {
        out.push(d);
      }
    }
    return Object.freeze(out);
  };

  const filterByGroup = (
    group: StrategyGroup
  ): readonly StrategyDescriptor[] => {
    const out: StrategyDescriptor[] = [];
    for (let i = 0; i < descriptors.length; i += 1) {
      const d = descriptors[i];
      if (d.group === group) {
        out.push(d);
      }
    }
    return Object.freeze(out);
  };

  const filterByTimeframe = (
    timeframe: StrategyTimeframeTag
  ): readonly StrategyDescriptor[] => {
    const out: StrategyDescriptor[] = [];
    for (let i = 0; i < descriptors.length; i += 1) {
      const d = descriptors[i];
      if (d.timeframes.indexOf(timeframe) !== -1) {
        out.push(d);
      }
    }
    return Object.freeze(out);
  };

  const withEnabled = (id: string, enabled: boolean): StrategyRegistry => {
    if (!Object.prototype.hasOwnProperty.call(indexById, id)) {
      return registry;
    }
    const nextMap = Object.create(null) as Record<string, boolean>;
    for (let i = 0; i < descriptors.length; i += 1) {
      const key = descriptors[i].id;
      nextMap[key] = key === id ? enabled : enabledMap[key] === true;
    }
    return buildRegistryFromFrozen(descriptors, Object.freeze(nextMap));
  };

  const withEnabledMap = (
    overrides: Readonly<Record<string, boolean>>
  ): StrategyRegistry => {
    const nextMap = buildEnabledMap(descriptors, overrides);
    return buildRegistryFromFrozen(descriptors, nextMap);
  };

  const toggleEnabled = (id: string): StrategyRegistry => {
    if (!Object.prototype.hasOwnProperty.call(indexById, id)) {
      return registry;
    }
    return withEnabled(id, enabledMap[id] !== true);
  };

  const getStats = (): StrategyRegistryStats => {
    let enabledCount = 0;
    let overlays = 0;
    let intraday = 0;
    let swing = 0;

    for (let i = 0; i < descriptors.length; i += 1) {
      const d = descriptors[i];
      if (enabledMap[d.id] === true) enabledCount += 1;
      if (d.category === "OVERLAY") overlays += 1;
      else if (d.category === "INTRADAY") intraday += 1;
      else if (d.category === "SWING") swing += 1;
    }

    return Object.freeze({
      total: descriptors.length,
      enabled: enabledCount,
      overlays,
      intraday,
      swing,
    });
  };

  const toSnapshot = (): StrategyRegistrySnapshot => {
    const enabledIds: string[] = [];
    const disabledIds: string[] = [];
    for (let i = 0; i < descriptors.length; i += 1) {
      const id = descriptors[i].id;
      if (enabledMap[id] === true) enabledIds.push(id);
      else disabledIds.push(id);
    }
    return Object.freeze({
      enabledIds: Object.freeze(enabledIds),
      disabledIds: Object.freeze(disabledIds),
      stats: getStats(),
    });
  };

  const registry: StrategyRegistry = Object.freeze({
    descriptors,
    enabledMap,
    getById,
    isEnabled,
    getEnabledDescriptors,
    getEnabledOverlays,
    getEnabledSignals,
    filterByCategory,
    filterByGroup,
    filterByTimeframe,
    withEnabled,
    withEnabledMap,
    toggleEnabled,
    getStats,
    toSnapshot,
  });

  return registry;
}

/**
 * Creates a validated, immutable-snapshot `StrategyRegistry` enforcing unique
 * descriptor IDs and strict overlay vs. signal group separation.
 */
export function createStrategyRegistry(
  descriptors: readonly StrategyDescriptor[],
  initialEnabledOverrides?: Readonly<Record<string, boolean>>
): StrategyRegistry {
  const frozen = validateDescriptors(descriptors);
  const enabledMap = buildEnabledMap(frozen, initialEnabledOverrides);
  return buildRegistryFromFrozen(frozen, enabledMap);
}
