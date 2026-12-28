// src/STRATEGIES_LIB/CORE/RESEARCH_NOTE.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/RESEARCH_NOTE.ts — STEP 03 (FILE 06/90)
 * ============================================================================
 * SINGLE RESPONSIBILITY:
 *   Deterministic, zero-side-effect trade rationale and overlay-confluence
 *   formatter for `BoxEligibleSignal` and `StructuralOverlayPayload` items.
 *   No LLM calls, no network I/O, no invented probabilities or fake news.
 *
 * INPUTS:
 *   - `BoxEligibleSignal`, `StructuralOverlayPayload`, `MarketRegime`,
 *     `TargetLevel`, `hasValidStructuralRR` (from `CORE/FEATURE_BUILDER.ts` #01)
 *   - Optional `BacktestMetrics` (from `CORE/BACKTESTER.ts` #04)
 *   - Optional `OptionPositionPlan` (from `CORE/OPTION_CALC.ts` #05)
 *
 * EXPORTS:
 *   - Types: ResearchWarningCode, ResearchWarning, ResearchNoteSection,
 *     OverlaySummaryItem, ResearchNoteInput, ResearchNote
 *   - Functions: formatOverlaySummary, buildResearchNote, formatResearchNoteText
 *
 * IN-MEMORY STATE:
 *   None (100% pure, deterministic formatting module).
 *
 * CONNECTED MODULES:
 *   - Upstream: `CORE/FEATURE_BUILDER.ts` (#01), `CORE/BACKTESTER.ts` (#04),
 *     `CORE/OPTION_CALC.ts` (#05)
 *   - Downstream: `CORE/STRATEGY_SELECTOR.ts` (#08),
 *     `INTRADAY_BOOSTER/INSPECTOR_MODAL/INSPECTOR_RESEARCH_TAB_UI.tsx`,
 *     `CHART_PAGE/UI/CHART_RESEARCH_MODAL.tsx`
 * ============================================================================
 */

import type { BacktestMetrics } from "./BACKTESTER";
import type {
  BoxEligibleSignal,
  MarketRegime,
  StructuralOverlayPayload,
  TargetLevel,
} from "./FEATURE_BUILDER";
import { DEFAULT_FEATURE_CONFIG, hasValidStructuralRR } from "./FEATURE_BUILDER";
import type { OptionPositionPlan } from "./OPTION_CALC";

/** Explicit audit warning codes for missing data or structural gates. */
export type ResearchWarningCode =
  | "MISSING_TARGETS"
  | "RR_BELOW_THRESHOLD"
  | "NON_FINITE_LEVELS"
  | "BACKTEST_INSUFFICIENT_DATA"
  | "BACKTEST_UNAVAILABLE"
  | "OPTION_PLAN_UNAVAILABLE"
  | "OPTION_GREEKS_UNAVAILABLE";

/** Single non-fabricated risk or data-completeness warning. */
export interface ResearchWarning {
  readonly code: ResearchWarningCode;
  readonly message: string;
}

/** Structured key-value section inside a deterministic research note. */
export interface ResearchNoteSection {
  readonly title: string;
  readonly lines: readonly string[];
}

/** Overlay-only confluence entry (zero entry/SL/target/RR fields ever). */
export interface OverlaySummaryItem {
  readonly id: string;
  readonly name: string;
  readonly overlayType: StructuralOverlayPayload["overlayType"];
  readonly metricCount: number;
  readonly highlights: readonly string[];
}

/** Input envelope to assemble an auditable `ResearchNote`. */
export interface ResearchNoteInput {
  readonly signal: BoxEligibleSignal;
  readonly regime: MarketRegime;
  readonly overlays?: readonly StructuralOverlayPayload[];
  readonly backtestMetrics?: BacktestMetrics | null;
  readonly optionPlan?: OptionPositionPlan | null;
  readonly minStructuralRR?: number;
}

/** Immutable structured rationale returned by `buildResearchNote`. */
export interface ResearchNote {
  readonly id: string;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly category: BoxEligibleSignal["category"];
  readonly symbol: string;
  readonly timeframe: string;
  readonly direction: BoxEligibleSignal["direction"];
  readonly regime: MarketRegime;
  readonly asOfMs: number;
  readonly entry: number;
  readonly protectedSl: number;
  readonly riskPerUnit: number;
  readonly firstTarget: number;
  readonly plannedRR: number;
  readonly rrGatePassed: boolean;
  readonly confidence: number;
  readonly reasons: readonly string[];
  readonly overlaySummaries: readonly OverlaySummaryItem[];
  readonly warnings: readonly ResearchWarning[];
  readonly sections: readonly ResearchNoteSection[];
}

function isPosFinite(v: number): boolean {
  return Number.isFinite(v) && v > 0;
}

function fmtNum(v: number, decimals: number = 2): string {
  if (!Number.isFinite(v)) return "N/A";
  return v.toFixed(decimals);
}

function collectOverlayHighlights(overlay: StructuralOverlayPayload): string[] {
  const highlights: string[] = [];
  const entries = Object.entries(overlay.data);
  const limit = Math.min(entries.length, 4);

  for (let i = 0; i < limit; i += 1) {
    const [key, val] = entries[i];
    if (val === null || val === undefined) continue;
    if (typeof val === "number") {
      highlights.push(`${key}: ${Number.isFinite(val) ? fmtNum(val, 2) : "N/A"}`);
    } else {
      highlights.push(`${key}: ${String(val)}`);
    }
  }

  return highlights;
}

/**
 * Summarizes and deduplicates `StructuralOverlayPayload` items strictly as
 * confluence levels/regimes. Never attaches or reads `entry`/`sl`/`target`/`rr`.
 */
export function formatOverlaySummary(
  overlays: readonly StructuralOverlayPayload[] | undefined
): readonly OverlaySummaryItem[] {
  if (!overlays || overlays.length === 0) {
    return [];
  }

  const seenIds: string[] = [];
  const out: OverlaySummaryItem[] = [];

  for (let i = 0; i < overlays.length; i += 1) {
    const item = overlays[i];
    if (item.kind !== "OVERLAY") continue;
    if (seenIds.indexOf(item.id) !== -1) continue;
    seenIds.push(item.id);

    let metricCount = 0;
    const entries = Object.entries(item.data);
    for (let k = 0; k < entries.length; k += 1) {
      const val = entries[k][1];
      if (val !== null && val !== undefined) metricCount += 1;
    }
    out.push({
      id: item.id,
      name: item.name,
      overlayType: item.overlayType,
      metricCount,
      highlights: collectOverlayHighlights(item),
    });
  }

  return out;
}
function pickFirstTarget(
  direction: BoxEligibleSignal["direction"],
  entry: number,
  targets: readonly TargetLevel[]
): number {
  for (let i = 0; i < targets.length; i += 1) {
    const px = targets[i].price;
    if (!isPosFinite(px)) continue;
    if (direction === "LONG" && px > entry) return px;
    if (direction === "SHORT" && px < entry) return px;
  }
  return NaN;
}

function formatTargetsLines(
  direction: BoxEligibleSignal["direction"],
  entry: number,
  targets: readonly TargetLevel[]
): string[] {
  if (targets.length === 0) {
    return ["No structured targets provided."];
  }
  const lines: string[] = [];
  for (let i = 0; i < targets.length; i += 1) {
    const t = targets[i];
    const dirOk =
      isPosFinite(entry) &&
      isPosFinite(t.price) &&
      ((direction === "LONG" && t.price > entry) ||
        (direction === "SHORT" && t.price < entry));
    const alloc =
      t.allocationPct !== undefined && Number.isFinite(t.allocationPct)
        ? ` (${fmtNum(t.allocationPct, 0)}%)`
        : "";
    lines.push(
      `${t.label}: ${fmtNum(t.price, 2)} | Planned R:R ${fmtNum(t.rr, 2)}${alloc}${
        dirOk ? "" : " [INVALID SIDE]"
      }`
    );
  }
  return lines;
}

/**
 * Builds a deterministic, auditable `ResearchNote` from a `BoxEligibleSignal`
 * plus optional overlays, backtest metrics, and option plan.
 */
export function buildResearchNote(input: ResearchNoteInput): ResearchNote {
  const { signal, regime } = input;
  const minRR =
    input.minStructuralRR !== undefined && isPosFinite(input.minStructuralRR)
      ? input.minStructuralRR
      : DEFAULT_FEATURE_CONFIG.minStructuralRR;

  const warnings: ResearchWarning[] = [];
  const levelsFinite = isPosFinite(signal.entry) && isPosFinite(signal.protectedSl);
  const slSideValid =
    levelsFinite &&
    ((signal.direction === "LONG" && signal.protectedSl < signal.entry) ||
      (signal.direction === "SHORT" && signal.protectedSl > signal.entry));

  if (!levelsFinite) {
    warnings.push({
      code: "NON_FINITE_LEVELS",
      message: "Entry or protected SL is missing or non-positive.",
    });
  } else if (!slSideValid) {
    warnings.push({
      code: "NON_FINITE_LEVELS",
      message: "Protected SL is placed on the wrong side of entry.",
    });
  }

  const firstTarget = levelsFinite
    ? pickFirstTarget(signal.direction, signal.entry, signal.targets)
    : NaN;

  if (!Number.isFinite(firstTarget)) {
    warnings.push({
      code: "MISSING_TARGETS",
      message: "No valid directional target found above/below entry.",
    });
  }

  const rrGatePassed =
    slSideValid && Number.isFinite(firstTarget)
      ? hasValidStructuralRR(
          signal.direction,
          signal.entry,
          signal.protectedSl,
          firstTarget,
          minRR
        )
      : false;

  if (slSideValid && Number.isFinite(firstTarget) && !rrGatePassed) {
    warnings.push({
      code: "RR_BELOW_THRESHOLD",
      message: `Structural R:R is below minimum threshold (${fmtNum(minRR, 2)}R).`,
    });
  }

  const riskPerUnit = slSideValid
    ? signal.direction === "LONG"
      ? signal.entry - signal.protectedSl
      : signal.protectedSl - signal.entry
    : NaN;
  const plannedRR =
    Number.isFinite(riskPerUnit) && riskPerUnit > 0 && Number.isFinite(firstTarget)
      ? (signal.direction === "LONG"
          ? firstTarget - signal.entry
          : signal.entry - firstTarget) / riskPerUnit
      : NaN;

  const cleanReasons: string[] = [];
  for (let i = 0; i < signal.reasons.length; i += 1) {
    const r = signal.reasons[i].trim();
    if (r.length > 0 && cleanReasons.indexOf(r) === -1) {
      cleanReasons.push(r);
    }
  }

  const overlaySummaries = formatOverlaySummary(input.overlays);

  const setupLines: string[] = [
    `Side: ${signal.direction} (${signal.category}) | Regime: ${regime}`,
    `Entry: ${fmtNum(signal.entry, 2)} | Protected SL: ${fmtNum(signal.protectedSl, 2)} | Risk/Unit: ${fmtNum(riskPerUnit, 2)}`,
    `Primary R:R: ${fmtNum(plannedRR, 2)} (Gate >= ${fmtNum(minRR, 2)}: ${rrGatePassed ? "PASS" : "FAIL"})`,
    `Signal Confidence: ${fmtNum(signal.confidence, 2)}`,
    ...formatTargetsLines(signal.direction, signal.entry, signal.targets),
  ];

  const rationaleLines =
    cleanReasons.length > 0
      ? cleanReasons
      : ["No explicit strategy rationale lines recorded."];

  const confluenceLines: string[] =
    overlaySummaries.length > 0
      ? overlaySummaries.map(
          (ov) =>
            `[${ov.overlayType}] ${ov.name} (${ov.metricCount} metrics)${
              ov.highlights.length > 0 ? ` — ${ov.highlights.join(", ")}` : ""
            }`
        )
      : ["No structural overlays attached."];

  const backtestLines: string[] = [];
  const bt = input.backtestMetrics;
  if (bt) {
    const pfLabel =
      bt.profitFactor === Infinity
        ? "∞ (0 loss)"
        : Number.isFinite(bt.profitFactor)
          ? fmtNum(bt.profitFactor, 2)
          : "N/A";
    backtestLines.push(
      `Trades: ${bt.trades} | Win Rate: ${fmtNum(bt.winRate * 100, 1)}% | PF: ${pfLabel}`,
      `Expectancy: ${fmtNum(bt.expectancyR, 2)}R | Max DD: ${fmtNum(bt.maxDrawdown * 100, 1)}% | Net Return: ${fmtNum(bt.netReturn * 100, 2)}%`
    );
    if (bt.insufficientData) {
      warnings.push({
        code: "BACKTEST_INSUFFICIENT_DATA",
        message: "Walk-forward/backtest sample size is below minimum threshold.",
      });
    }
  } else {
    backtestLines.push("Backtest metrics not attached.");
    warnings.push({
      code: "BACKTEST_UNAVAILABLE",
      message: "No backtest validation metrics provided.",
    });
  }

  const optionLines: string[] = [];
  const plan = input.optionPlan;
  if (plan) {
    const strikeText = Number.isInteger(plan.strike)
      ? fmtNum(plan.strike, 0)
      : fmtNum(plan.strike, 2);
    optionLines.push(
      `${plan.right} Strike ${strikeText} | Lots: ${plan.lots} (Qty ${plan.totalQty})`,
      `LTP: ${fmtNum(plan.entryLtp, 2)} | SL: ${fmtNum(plan.slLtp, 2)} | Risk/Lot: INR ${fmtNum(plan.riskPerLotInr, 0)} | Cap: INR ${fmtNum(plan.capitalRequiredInr, 0)}`
    );
    if (plan.greeks) {
      optionLines.push(
        `Delta: ${fmtNum(plan.greeks.delta, 3)} | Gamma: ${fmtNum(plan.greeks.gamma, 4)} | Theta/d: ${fmtNum(plan.greeks.thetaPerDay, 2)} | Vega: ${fmtNum(plan.greeks.vegaPerVolPoint, 2)}`
      );
    } else {
      optionLines.push("Greeks not computed (missing DTE or IV).");
      warnings.push({
        code: "OPTION_GREEKS_UNAVAILABLE",
        message: "Option Greeks unavailable without DTE and implied volatility.",
      });
    }
  } else {
    optionLines.push("Option execution plan not attached.");
    warnings.push({
      code: "OPTION_PLAN_UNAVAILABLE",
      message: "No real-LTP option plan attached.",
    });
  }

  const warningLines =
    warnings.length > 0
      ? warnings.map((w) => `[${w.code}] ${w.message}`)
      : ["All structural and data-completeness checks passed."];

  const sections: ResearchNoteSection[] = [
    { title: "SETUP & R:R", lines: Object.freeze(setupLines) },
    { title: "RATIONALE", lines: Object.freeze(rationaleLines) },
    { title: "STRUCTURAL CONFLUENCE", lines: Object.freeze(confluenceLines) },
    { title: "BACKTEST TELEMETRY", lines: Object.freeze(backtestLines) },
    { title: "OPTION PLAN", lines: Object.freeze(optionLines) },
    { title: "WARNINGS & GATES", lines: Object.freeze(warningLines) },
  ];

  return Object.freeze({
    id: `${signal.symbol}:${signal.timeframe}:${signal.id}:${signal.asOfMs}`,
    strategyId: signal.id,
    strategyName: signal.name,
    category: signal.category,
    symbol: signal.symbol,
    timeframe: signal.timeframe,
    direction: signal.direction,
    regime,
    asOfMs: signal.asOfMs,
    entry: signal.entry,
    protectedSl: signal.protectedSl,
    riskPerUnit,
    firstTarget,
    plannedRR,
    rrGatePassed,
    confidence: signal.confidence,
    reasons: Object.freeze(cleanReasons),
    overlaySummaries: Object.freeze(overlaySummaries),
    warnings: Object.freeze(warnings),
    sections: Object.freeze(sections),
  });
}

/** Renders a `ResearchNote` into deterministic plain text (no React/HTML). */
export function formatResearchNoteText(note: ResearchNote): string {
  const header = `${note.symbol} [${note.timeframe}] — ${note.strategyName} (${note.direction})`;
  const blocks: string[] = [header];

  for (let i = 0; i < note.sections.length; i += 1) {
    const sec = note.sections[i];
    blocks.push(`\n--- ${sec.title} ---`);
    for (let j = 0; j < sec.lines.length; j += 1) {
      blocks.push(`• ${sec.lines[j]}`);
    }
  }

  return blocks.join("\n");
}
