// src/PROFILE_PAGE/DISCIPLINE_ENGINE.ts
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/DISCIPLINE_ENGINE.ts — STEP 05 (FILE 05/13)
 * PURE TRADING DISCIPLINE, RULE ADHERENCE, REVENGE & OVERTRADING ENGINE
 * ============================================================================
 *
 * Single Responsibility:
 *   Evaluate trader execution discipline purely from real `JournalTradeRecord`
 *   history, IST `DailyPnlBucket` summaries, and `TraderProfileSettings` with
 *   zero React, DOM, fabricated data, or financial advice:
 *     - `evaluateChecklistStatus()` & `suggestTradeGrade()`: pure pre-trade
 *       checklist completion and objective setup grading (`A | B | C | D`).
 *     - `detectRevengeTrades(trades, windowMinutes = 20)`: flags trades entered
 *       within `windowMinutes` after a realized loss with equal/higher risk or
 *       same-symbol re-entry, or carrying `REVENGE` / `REVENGE_TRADE` tags.
 *     - `detectOvertradingDays(dailyMap, maxTradesPerDay)`: flags IST sessions
 *       exceeding `maxTradesPerDay` OR exceeding `mean + 1.5 * stdDev` once at
 *       least 5 active trading sessions exist.
 *     - `computeDisciplineScore(trades, dailyMap, settings)`: 0–100 composite
 *       score across SL definition %, checklist completion %, daily loss cap
 *       adherence %, revenge/overtrading avoidance %, and grade completeness %
 *       (returns `overallScore: null` on empty journals).
 *     - `buildDisciplineAlerts()` & `buildDayDisciplineSummary()`: calm,
 *       observational alerts and per-day calendar drill-down summaries.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `toIstDateKey` from `../SHARED_LIB`; `DailyPnlBucket` from
 *              `./JOURNAL_ANALYTICS`; `ChecklistItem`, `formatTagLabel`,
 *              `JournalTradeRecord`, `MistakeTag`, `TradeGrade`,
 *              `TraderProfileSettings` from `./JOURNAL_TYPES`.
 *   - Exports: `DEFAULT_REVENGE_WINDOW_MINUTES`, `OVERTRADING_MIN_SAMPLE_DAYS`,
 *              `OVERTRADING_STD_MULTIPLIER`, `RevengeTradeReason`,
 *              `RevengeTradeFlag`, `OvertradingDayFlag`,
 *              `ChecklistEvaluation`, `DisciplineScoreBreakdown`,
 *              `DisciplineAlertSeverity`, `DisciplineAlertCode`,
 *              `DisciplineAlert`, `DayDisciplineSummary`,
 *              `evaluateChecklistStatus`, `suggestTradeGrade`,
 *              `detectRevengeTrades`, `detectOvertradingDays`,
 *              `computeDisciplineScore`, `buildDisciplineAlerts`,
 *              `buildDayDisciplineSummary`.
 *   - State:   Pure functions; zero mutable runtime state.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `JOURNAL_TYPES.ts` (01/13),
 *                 `JOURNAL_ANALYTICS.ts` (04/13).
 *   - Downstream: `PNL_CALENDAR.tsx` (07/13), `TRADE_FORM_MODAL.tsx` (08/13),
 *                 `TRADE_LOG_TABLE.tsx` (09/13), `PROFILE_PAGE.tsx` (11/13),
 *                 and `index.ts` (13/13).
 * ============================================================================
 */

import { toIstDateKey } from "../SHARED_LIB";
import type { DailyPnlBucket } from "./JOURNAL_ANALYTICS";
import {
  formatTagLabel,
  type ChecklistItem,
  type JournalTradeRecord,
  type MistakeTag,
  type TradeGrade,
  type TraderProfileSettings,
} from "./JOURNAL_TYPES";

export const DEFAULT_REVENGE_WINDOW_MINUTES = 20 as const;
export const OVERTRADING_MIN_SAMPLE_DAYS = 5 as const;
export const OVERTRADING_STD_MULTIPLIER = 1.5 as const;

export type RevengeTradeReason =
  | "EXPLICIT_REVENGE_TAG"
  | "RAPID_REENTRY_HIGHER_OR_EQUAL_RISK"
  | "RAPID_SAME_SYMBOL_REENTRY"
  | "RAPID_REENTRY_WITHOUT_SL";

export interface RevengeTradeFlag {
  readonly tradeId: string;
  readonly symbol: string;
  readonly entryTimeMs: number;
  readonly priorLossTradeId: string | null;
  readonly priorLossSymbol: string | null;
  readonly minutesAfterLoss: number | null;
  readonly reasons: readonly RevengeTradeReason[];
}

export interface OvertradingDayFlag {
  readonly dateKey: string;
  readonly tradeCount: number;
  readonly netPnl: number;
  readonly maxTradesLimit: number;
  readonly exceededUserLimit: boolean;
  readonly exceededStatisticalThreshold: boolean;
  readonly meanTradesPerDay: number | null;
  readonly statisticalThreshold: number | null;
}

export interface ChecklistEvaluation {
  readonly totalItems: number;
  readonly passedCount: number;
  readonly requiredTotal: number;
  readonly requiredPassedCount: number;
  readonly completionPct: number | null;
  readonly allRequiredPassed: boolean;
}

export interface DisciplineScoreBreakdown {
  readonly overallScore: number | null;
  readonly gradeLabel: TradeGrade | null;
  readonly evaluatedTradeCount: number;
  readonly evaluatedDayCount: number;
  readonly slDefinedPct: number | null;
  readonly checklistCompletionPct: number | null;
  readonly maxDailyLossRespectedPct: number | null;
  readonly noRevengeOrOvertradingPct: number | null;
  readonly gradeCompletenessPct: number | null;
  readonly revengeTradeCount: number;
  readonly overtradingDayCount: number;
  readonly dailyLossBreachCount: number;
}

export type DisciplineAlertSeverity = "info" | "warn" | "critical";

export type DisciplineAlertCode =
  | "REVENGE_PATTERN"
  | "OVERTRADING_DAYS"
  | "DAILY_LOSS_BREACH"
  | "MISSING_STOP_LOSS"
  | "LOW_CHECKLIST_ADHERENCE"
  | "RECURRING_MISTAKE"
  | "UNGRADED_TRADES"
  | "STRONG_DISCIPLINE";

export interface DisciplineAlert {
  readonly id: string;
  readonly code: DisciplineAlertCode;
  readonly severity: DisciplineAlertSeverity;
  readonly title: string;
  readonly message: string;
  readonly affectedCount: number;
}

export interface DayDisciplineSummary {
  readonly dateKey: string;
  readonly tradeCount: number;
  readonly netPnl: number;
  readonly breachedDailyLossLimit: boolean;
  readonly isOvertradingDay: boolean;
  readonly revengeTradeIds: readonly string[];
  readonly slDefinedCount: number;
  readonly checklistAvgPct: number | null;
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function hasValidStructuralSl(trade: JournalTradeRecord): boolean {
  if (
    !isFiniteNum(trade.entryPrice) ||
    trade.entryPrice <= 0 ||
    !isFiniteNum(trade.stopLoss) ||
    trade.stopLoss < 0
  ) {
    return false;
  }
  return trade.side === "LONG"
    ? trade.stopLoss < trade.entryPrice
    : trade.stopLoss > trade.entryPrice;
}

function estimateTradeRiskInr(trade: JournalTradeRecord): number | null {
  if (!isFiniteNum(trade.qty) || trade.qty <= 0) return null;
  if (hasValidStructuralSl(trade) && isFiniteNum(trade.stopLoss)) {
    return Math.abs(trade.entryPrice - trade.stopLoss) * trade.qty;
  }
  if (isFiniteNum(trade.entryPrice) && trade.entryPrice > 0) {
    return trade.entryPrice * trade.qty;
  }
  return null;
}

function resolveRealizedNetPnl(trade: JournalTradeRecord): number | null {
  if (trade.status !== "CLOSED") return null;
  if (isFiniteNum(trade.netPnl)) return trade.netPnl;
  if (isFiniteNum(trade.grossPnl)) {
    const charges = isFiniteNum(trade.charges?.totalCharges)
      ? Math.max(0, trade.charges.totalCharges)
      : 0;
    return trade.grossPnl - charges;
  }
  if (
    isFiniteNum(trade.exitPrice) &&
    isFiniteNum(trade.entryPrice) &&
    isFiniteNum(trade.qty) &&
    trade.qty > 0
  ) {
    const gross =
      trade.side === "LONG"
        ? (trade.exitPrice - trade.entryPrice) * trade.qty
        : (trade.entryPrice - trade.exitPrice) * trade.qty;
    const charges = isFiniteNum(trade.charges?.totalCharges)
      ? Math.max(0, trade.charges.totalCharges)
      : 0;
    return gross - charges;
  }
  return null;
}

function hasExplicitRevengeTag(trade: JournalTradeRecord): boolean {
  return (
    trade.emotionsBefore.includes("REVENGE") ||
    trade.emotionsAfter.includes("REVENGE") ||
    trade.mistakes.includes("REVENGE_TRADE")
  );
}

/**
 * Evaluates pre-trade checklist completion against the trader's configured
 * checklist items.
 */
export function evaluateChecklistStatus(
  passedIds: readonly string[],
  checklistItems: readonly ChecklistItem[],
): ChecklistEvaluation {
  const totalItems = checklistItems.length;
  if (totalItems === 0) {
    return {
      totalItems: 0,
      passedCount: 0,
      requiredTotal: 0,
      requiredPassedCount: 0,
      completionPct: null,
      allRequiredPassed: true,
    };
  }

  const passedSet = new Set(passedIds);
  let passedCount = 0;
  let requiredTotal = 0;
  let requiredPassedCount = 0;

  for (const item of checklistItems) {
    const isPassed = passedSet.has(item.id);
    if (isPassed) passedCount += 1;
    if (item.required) {
      requiredTotal += 1;
      if (isPassed) requiredPassedCount += 1;
    }
  }

  return {
    totalItems,
    passedCount,
    requiredTotal,
    requiredPassedCount,
    completionPct: roundTo((passedCount / totalItems) * 100, 1),
    allRequiredPassed: requiredPassedCount === requiredTotal,
  };
}

/**
 * Suggests an objective execution grade (`A | B | C | D`) from SL presence,
 * checklist completion, behavioral mistake tags, and revenge status.
 */
export function suggestTradeGrade(
  trade: Pick<
    JournalTradeRecord,
    "entryPrice" | "stopLoss" | "side" | "checklistPassedIds" | "mistakes"
  >,
  checklistItems: readonly ChecklistItem[],
  isRevengeFlagged: boolean = false,
): TradeGrade {
  let points = 100;

  const validSl = hasValidStructuralSl(trade as JournalTradeRecord);

  if (!validSl) points -= 30;

  const checklist = evaluateChecklistStatus(
    trade.checklistPassedIds,
    checklistItems,
  );
  if (checklist.completionPct !== null) {
    if (!checklist.allRequiredPassed) points -= 20;
    if (checklist.completionPct < 60) points -= 15;
    else if (checklist.completionPct < 80) points -= 8;
  }

  if (isRevengeFlagged) points -= 30;
  const uniqueMistakeCount = new Set(trade.mistakes).size;
  points -= Math.min(35, uniqueMistakeCount * 12);

  if (points >= 85) return "A";
  if (points >= 70) return "B";
  if (points >= 55) return "C";
  return "D";
}

/**
 * Detects potential revenge trades:
 *   1. Any non-cancelled trade tagged with `REVENGE` emotion or `REVENGE_TRADE`
 *      mistake.
 *   2. Any trade entered within `windowMinutes` after a realized losing trade
 *      with equal/larger estimated risk, missing stop loss, or same-symbol
 *      re-entry.
 */
export function detectRevengeTrades(
  trades: readonly JournalTradeRecord[],
  windowMinutes: number = DEFAULT_REVENGE_WINDOW_MINUTES,
): readonly RevengeTradeFlag[] {
  const safeWindowMin =
    isFiniteNum(windowMinutes) && windowMinutes > 0
      ? windowMinutes
      : DEFAULT_REVENGE_WINDOW_MINUTES;
  const windowMs = safeWindowMin * 60_000;

  const activeTrades = trades
    .filter(
      (t) =>
        t.status !== "CANCELLED" &&
        isFiniteNum(t.entryTimeMs) &&
        t.entryTimeMs > 0,
    )
    .sort((a, b) => {
      if (a.entryTimeMs !== b.entryTimeMs) return a.entryTimeMs - b.entryTimeMs;
      return a.id.localeCompare(b.id);
    });

  if (activeTrades.length === 0) return [];

  interface PriorLossRecord {
    readonly trade: JournalTradeRecord;
    readonly closedAtMs: number;
    readonly riskInr: number | null;
    readonly hadValidSl: boolean;
  }

  const priorLosses: PriorLossRecord[] = [];
  const flags: RevengeTradeFlag[] = [];

  for (const trade of activeTrades) {
    const reasons: RevengeTradeReason[] = [];
    const explicitTag = hasExplicitRevengeTag(trade);
    if (explicitTag) {
      reasons.push("EXPLICIT_REVENGE_TAG");
    }

    // Find the most recent realized loss that closed on or before this entry
    let matchedLoss: PriorLossRecord | null = null;
    let smallestDeltaMs = Number.POSITIVE_INFINITY;

    for (let i = priorLosses.length - 1; i >= 0; i -= 1) {
      const loss = priorLosses[i];
      if (!loss) continue;
      const deltaMs = trade.entryTimeMs - loss.closedAtMs;
      if (deltaMs < 0) continue;
      if (deltaMs <= windowMs && deltaMs < smallestDeltaMs) {
        smallestDeltaMs = deltaMs;
        matchedLoss = loss;
      }
    }

    if (matchedLoss) {
      const currentRisk = estimateTradeRiskInr(trade);
      const currentHasSl = hasValidStructuralSl(trade);
      const sameSymbol = trade.symbol === matchedLoss.trade.symbol;

      if (!currentHasSl) {
        reasons.push("RAPID_REENTRY_WITHOUT_SL");
      } else if (
        currentHasSl === matchedLoss.hadValidSl &&
        currentRisk !== null &&
        matchedLoss.riskInr !== null &&
        currentRisk >= matchedLoss.riskInr * 0.999
      ) {
        reasons.push("RAPID_REENTRY_HIGHER_OR_EQUAL_RISK");
      }

      if (sameSymbol) {
        reasons.push("RAPID_SAME_SYMBOL_REENTRY");
      }
    }

    if (reasons.length > 0) {
      flags.push({
        tradeId: trade.id,
        symbol: trade.symbol,
        entryTimeMs: trade.entryTimeMs,
        priorLossTradeId: matchedLoss ? matchedLoss.trade.id : null,
        priorLossSymbol: matchedLoss ? matchedLoss.trade.symbol : null,
        minutesAfterLoss: matchedLoss
          ? roundTo(smallestDeltaMs / 60_000, 1)
          : null,
        reasons,
      });
    }

    const netPnl = resolveRealizedNetPnl(trade);
    if (
      netPnl !== null &&
      netPnl < 0 &&
      isFiniteNum(trade.exitTimeMs) &&
      trade.exitTimeMs >= trade.entryTimeMs
    ) {
      priorLosses.push({
        trade,
        closedAtMs: trade.exitTimeMs,
        riskInr: estimateTradeRiskInr(trade),
        hadValidSl: hasValidStructuralSl(trade),
      });
    }
  }

  return flags;
}

/**
 * Flags IST trading days exceeding the trader's `maxTradesPerDay` cap OR
 * exceeding `mean + 1.5 * stdDev` once >= 5 active trading days exist.
 */
export function detectOvertradingDays(
  dailyMap: Readonly<Record<string, DailyPnlBucket>>,
  maxTradesPerDay: number,
): readonly OvertradingDayFlag[] {
  const days = Object.values(dailyMap)
    .filter((day) => day.trades > 0)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  if (days.length === 0) return [];

  const safeLimit =
    isFiniteNum(maxTradesPerDay) && maxTradesPerDay >= 1
      ? Math.floor(maxTradesPerDay)
      : 0;

  let meanTrades: number | null = null;
  let statThreshold: number | null = null;

  if (days.length >= OVERTRADING_MIN_SAMPLE_DAYS) {
    const n = days.length;
    const sum = days.reduce((acc, d) => acc + d.trades, 0);
    const mean = sum / n;
    const variance =
      days.reduce((acc, d) => acc + (d.trades - mean) ** 2, 0) / (n - 1);
    const stdDev = Math.sqrt(Math.max(0, variance));
    meanTrades = roundTo(mean, 2);
    statThreshold = roundTo(
      mean + OVERTRADING_STD_MULTIPLIER * stdDev,
      2,
    );
  }

  const flagged: OvertradingDayFlag[] = [];
  for (const day of days) {
    const exceededUserLimit = safeLimit > 0 && day.trades > safeLimit;
    const exceededStatisticalThreshold =
      statThreshold !== null &&
      statThreshold > 0 &&
      day.trades > statThreshold;

    if (exceededUserLimit || exceededStatisticalThreshold) {
      flagged.push({
        dateKey: day.dateKey,
        tradeCount: day.trades,
        netPnl: day.netPnl,
        maxTradesLimit: safeLimit,
        exceededUserLimit,
        exceededStatisticalThreshold,
        meanTradesPerDay: meanTrades,
        statisticalThreshold: statThreshold,
      });
    }
  }

  return flagged;
}

/**
 * Computes a normalized 0–100 Discipline Score across five behavioral pillars.
 * Returns `overallScore: null` when no non-cancelled trades exist.
 */
export function computeDisciplineScore(
  trades: readonly JournalTradeRecord[],
  dailyMap: Readonly<Record<string, DailyPnlBucket>>,
  settings: TraderProfileSettings,
): DisciplineScoreBreakdown {
  const activeTrades = trades.filter((t) => t.status !== "CANCELLED");
  const closedTrades = activeTrades.filter((t) => t.status === "CLOSED");
  const activeDays = Object.values(dailyMap).filter((d) => d.trades > 0);

  if (activeTrades.length === 0) {
    return {
      overallScore: null,
      gradeLabel: null,
      evaluatedTradeCount: 0,
      evaluatedDayCount: 0,
      slDefinedPct: null,
      checklistCompletionPct: null,
      maxDailyLossRespectedPct: null,
      noRevengeOrOvertradingPct: null,
      gradeCompletenessPct: null,
      revengeTradeCount: 0,
      overtradingDayCount: 0,
      dailyLossBreachCount: 0,
    };
  }

  const slCount = activeTrades.filter(hasValidStructuralSl).length;
  const slDefinedPct = roundTo((slCount / activeTrades.length) * 100, 1);

  let checklistCompletionPct: number | null = null;
  if (settings.defaultChecklistItems.length > 0) {
    let pctSum = 0;
    for (const trade of activeTrades) {
      const ev = evaluateChecklistStatus(
        trade.checklistPassedIds,
        settings.defaultChecklistItems,
      );
      pctSum += ev.completionPct ?? 0;
    }
    checklistCompletionPct = roundTo(pctSum / activeTrades.length, 1);
  }

  let maxDailyLossRespectedPct: number | null = null;
  let dailyLossBreachCount = 0;
  if (
    activeDays.length > 0 &&
    isFiniteNum(settings.maxDailyLossInr) &&
    settings.maxDailyLossInr > 0
  ) {
    for (const day of activeDays) {
      if (day.netPnl < -settings.maxDailyLossInr) {
        dailyLossBreachCount += 1;
      }
    }
    maxDailyLossRespectedPct = roundTo(
      ((activeDays.length - dailyLossBreachCount) / activeDays.length) * 100,
      1,
    );
  }

  const revengeFlags = detectRevengeTrades(activeTrades);
  const overtradingFlags = detectOvertradingDays(
    dailyMap,
    settings.maxTradesPerDay,
  );

  const cleanTradePct =
    ((activeTrades.length - revengeFlags.length) / activeTrades.length) * 100;
  const cleanDayPct =
    activeDays.length > 0
      ? ((activeDays.length - overtradingFlags.length) / activeDays.length) *
        100
      : 100;
  const noRevengeOrOvertradingPct = roundTo(
    activeDays.length > 0 ? (cleanTradePct + cleanDayPct) / 2 : cleanTradePct,
    1,
  );

  const gradeCompletenessPct =
    closedTrades.length > 0
      ? roundTo(
          (closedTrades.filter((t) => t.grade !== undefined).length /
            closedTrades.length) *
            100,
          1,
        )
      : null;

  // Dynamic weight normalization across available components
  const weightedComponents: readonly {
    readonly score: number | null;
    readonly weight: number;
  }[] = [
    { score: slDefinedPct, weight: 0.25 },
    { score: checklistCompletionPct, weight: 0.2 },
    { score: maxDailyLossRespectedPct, weight: 0.2 },
    { score: noRevengeOrOvertradingPct, weight: 0.25 },
    { score: gradeCompletenessPct, weight: 0.1 },
  ];

  let activeWeight = 0;
  let weightedSum = 0;
  for (const part of weightedComponents) {
    if (part.score === null) continue;
    activeWeight += part.weight;
    weightedSum += clampPct(part.score) * part.weight;
  }

  const overallScore =
    activeWeight > 0 ? Math.round(clampPct(weightedSum / activeWeight)) : null;

  const gradeLabel: TradeGrade | null =
    overallScore === null
      ? null
      : overallScore >= 85
        ? "A"
        : overallScore >= 70
          ? "B"
          : overallScore >= 55
            ? "C"
            : "D";

  return {
    overallScore,
    gradeLabel,
    evaluatedTradeCount: activeTrades.length,
    evaluatedDayCount: activeDays.length,
    slDefinedPct,
    checklistCompletionPct,
    maxDailyLossRespectedPct,
    noRevengeOrOvertradingPct,
    gradeCompletenessPct,
    revengeTradeCount: revengeFlags.length,
    overtradingDayCount: overtradingFlags.length,
    dailyLossBreachCount,
  };
}

/**
 * Generates calm, factual, observational discipline alerts from journal history
 * (strictly descriptive — zero trade recommendations or financial advice).
 */
export function buildDisciplineAlerts(
  trades: readonly JournalTradeRecord[],
  dailyMap: Readonly<Record<string, DailyPnlBucket>>,
  settings: TraderProfileSettings,
): readonly DisciplineAlert[] {
  const score = computeDisciplineScore(trades, dailyMap, settings);
  if (score.evaluatedTradeCount === 0) return [];

  const alerts: DisciplineAlert[] = [];
  const activeTrades = trades.filter((t) => t.status !== "CANCELLED");

  if (score.dailyLossBreachCount > 0) {
    alerts.push({
      id: "disc:daily_loss_breach",
      code: "DAILY_LOSS_BREACH",
      severity: "critical",
      title: "Daily Loss Limit Breached",
      message: `${score.dailyLossBreachCount} trading session(s) closed below your configured max daily loss cap of ₹${Math.round(settings.maxDailyLossInr).toLocaleString("en-IN")}.`,
      affectedCount: score.dailyLossBreachCount,
    });
  }

  if (score.revengeTradeCount > 0) {
    alerts.push({
      id: "disc:revenge_pattern",
      code: "REVENGE_PATTERN",
      severity: score.revengeTradeCount >= 3 ? "critical" : "warn",
      title: "Post-Loss Rapid Re-Entry Detected",
      message: `${score.revengeTradeCount} trade(s) were flagged for rapid re-entry within ${DEFAULT_REVENGE_WINDOW_MINUTES} min of a loss or tagged with revenge behavior.`,
      affectedCount: score.revengeTradeCount,
    });
  }

  if (score.overtradingDayCount > 0) {
    alerts.push({
      id: "disc:overtrading_days",
      code: "OVERTRADING_DAYS",
      severity: "warn",
      title: "High-Frequency Session Outlier",
      message: `${score.overtradingDayCount} session(s) exceeded your daily trade cap (${settings.maxTradesPerDay}) or normal volume baseline (mean + 1.5σ).`,
      affectedCount: score.overtradingDayCount,
    });
  }

  if (score.slDefinedPct !== null && score.slDefinedPct < 80) {
    const missingSlCount = activeTrades.filter(
      (t) => !hasValidStructuralSl(t),
    ).length;
    alerts.push({
      id: "disc:missing_sl",
      code: "MISSING_STOP_LOSS",
      severity: score.slDefinedPct < 50 ? "critical" : "warn",
      title: "Stop Loss Not Consistently Recorded",
      message: `Only ${score.slDefinedPct}% of logged trades include a valid structural stop loss (${missingSlCount} missing).`,
      affectedCount: missingSlCount,
    });
  }

  if (
    score.checklistCompletionPct !== null &&
    score.checklistCompletionPct < 65
  ) {
    alerts.push({
      id: "disc:low_checklist",
      code: "LOW_CHECKLIST_ADHERENCE",
      severity: "info",
      title: "Pre-Trade Checklist Adherence Low",
      message: `Average pre-trade checklist completion is ${score.checklistCompletionPct}% across ${score.evaluatedTradeCount} trade(s).`,
      affectedCount: score.evaluatedTradeCount,
    });
  }

  // Surface top recurring mistake if it appears at least twice (deduped per trade)
  const mistakeCounts = new Map<MistakeTag, number>();
  for (const trade of activeTrades) {
    for (const tag of new Set(trade.mistakes)) {
      mistakeCounts.set(tag, (mistakeCounts.get(tag) ?? 0) + 1);
    }
  }
  let topMistake: MistakeTag | null = null;
  let topMistakeCount = 0;
  for (const [tag, count] of mistakeCounts.entries()) {
    if (count > topMistakeCount) {
      topMistake = tag;
      topMistakeCount = count;
    }
  }
  if (topMistake && topMistakeCount >= 2) {
    alerts.push({
      id: `disc:mistake:${topMistake}`,
      code: "RECURRING_MISTAKE",
      severity: "info",
      title: `Recurring Tag: ${formatTagLabel(topMistake)}`,
      message: `"${formatTagLabel(topMistake)}" was logged on ${topMistakeCount} trade(s) in the current filter window.`,
      affectedCount: topMistakeCount,
    });
  }

  if (
    score.gradeCompletenessPct !== null &&
    score.gradeCompletenessPct < 70
  ) {
    const closedCount = activeTrades.filter(
      (t) => t.status === "CLOSED",
    ).length;
    const ungradedCount = activeTrades.filter(
      (t) => t.status === "CLOSED" && t.grade === undefined,
    ).length;
    if (ungradedCount > 0 && closedCount > 0) {
      alerts.push({
        id: "disc:ungraded_trades",
        code: "UNGRADED_TRADES",
        severity: "info",
        title: "Closed Trades Pending Review Grade",
        message: `${ungradedCount} of ${closedCount} closed trade(s) do not yet have an execution grade (A–D).`,
        affectedCount: ungradedCount,
      });
    }
  }

  if (
    alerts.length === 0 &&
    score.overallScore !== null &&
    score.overallScore >= 85
  ) {
    alerts.push({
      id: "disc:strong_adherence",
      code: "STRONG_DISCIPLINE",
      severity: "info",
      title: "Consistent Process Adherence",
      message: `Current discipline score is ${score.overallScore}/100 with zero daily loss breaches or revenge flags in this window.`,
      affectedCount: score.evaluatedTradeCount,
    });
  }

  return alerts;
}

/**
 * Summarizes discipline telemetry for a single IST trading date (`YYYY-MM-DD`)
 * for the `PNL_CALENDAR` selected-day drill-down panel.
 */
export function buildDayDisciplineSummary(
  dateKey: string,
  trades: readonly JournalTradeRecord[],
  dailyMap: Readonly<Record<string, DailyPnlBucket>>,
  settings: TraderProfileSettings,
): DayDisciplineSummary {
  const dayTrades = trades.filter((t) => {
    if (t.status === "CANCELLED") return false;
    const anchorMs =
      isFiniteNum(t.exitTimeMs) && t.exitTimeMs >= t.entryTimeMs
        ? t.exitTimeMs
        : t.entryTimeMs;
    return String(toIstDateKey(new Date(anchorMs))) === dateKey;
  });

  const bucket = dailyMap[dateKey];
  const netPnl = bucket ? bucket.netPnl : 0;
  const breachedDailyLossLimit =
    isFiniteNum(settings.maxDailyLossInr) &&
    settings.maxDailyLossInr > 0 &&
    netPnl < -settings.maxDailyLossInr;

  const overtradingDays = detectOvertradingDays(
    dailyMap,
    settings.maxTradesPerDay,
  );
  const isOvertradingDay = overtradingDays.some((d) => d.dateKey === dateKey);

  const dayTradeIdSet = new Set(dayTrades.map((t) => t.id));
  const revengeFlags = detectRevengeTrades(trades);
  const revengeTradeIds = revengeFlags
    .filter((flag) => dayTradeIdSet.has(flag.tradeId))
    .map((flag) => flag.tradeId);

  const slDefinedCount = dayTrades.filter(hasValidStructuralSl).length;
  let checklistAvgPct: number | null = null;
  if (dayTrades.length > 0 && settings.defaultChecklistItems.length > 0) {
    let pctSum = 0;
    for (const trade of dayTrades) {
      const ev = evaluateChecklistStatus(
        trade.checklistPassedIds,
        settings.defaultChecklistItems,
      );
      pctSum += ev.completionPct ?? 0;
    }
    checklistAvgPct = roundTo(pctSum / dayTrades.length, 1);
  }

  return {
    dateKey,
    tradeCount: dayTrades.length,
    netPnl,
    breachedDailyLossLimit,
    isOvertradingDay,
    revengeTradeIds,
    slDefinedCount,
    checklistAvgPct,
  };
}
