// src/AI_AGENTS/AI_TYPES.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/AI_TYPES.ts — STEP 06 (FILE 01/16)
 * SHARED CONTRACTS FOR AI_AGENTS, CHART COPILOT, NEWS MATCHER & HEALTH DOCTOR
 * ============================================================================
 *
 * Single Responsibility:
 *   Define strict, zero-fake-data TypeScript contracts shared across the
 *   16-file `src/AI_AGENTS/` module and the thin `CHART_PAGE` Copilot dock.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Type-only imports from `../DATA_HUB` and `../STRATEGIES_LIB`.
 *   - Exports: Provider status, language, active chart snapshot, matched news,
 *              health alerts, auto-heal logs, agent reports, and chat types.
 *   - State:   Zero runtime state (pure type module).
 * ============================================================================
 */

import type { MarketRegime, TradeSide } from "../STRATEGIES_LIB";

export type AiLanguage = "hinglish" | "english";

export type AiProviderKind = "gemini" | "groq" | "offline";

export type NewsSentiment = "BULLISH" | "BEARISH" | "NEUTRAL";

export type HealthSeverity = "INFO" | "WARN" | "ERROR" | "HEALED";

export type HealthCategory = "FEED" | "INDEX" | "API" | "RUNTIME" | "STORAGE";

export type AgentTone = "bull" | "bear" | "warn" | "neutral";

export interface AiProviderStatus {
  readonly ok: boolean;
  readonly geminiConfigured: boolean;
  readonly groqConfigured: boolean;
  readonly primaryModel: string;
  readonly fallbackModel: string;
  readonly groqModel: string;
  readonly activeProvider: AiProviderKind;
  readonly cacheEntries: number;
  readonly checkedAt: number;
}

export interface ChartSmcCompactSummary {
  readonly bosCount: number;
  readonly chochCount: number;
  readonly bullObCount: number;
  readonly bearObCount: number;
  readonly bullFvgCount: number;
  readonly bearFvgCount: number;
  readonly lastStructureLabel: string | null;
}

export interface ChartMtfCompactSummary {
  readonly bullCount: number;
  readonly bearCount: number;
  readonly totalCount: number;
  readonly rsi: number | null;
  readonly adx: number | null;
  readonly biasLabel: string | null;
}

export interface ChartSignalCompactSummary {
  readonly id: string;
  readonly name: string;
  readonly direction: TradeSide;
  readonly entry: number;
  readonly sl: number;
  readonly target1: number | null;
  readonly rr: number;
  readonly confidence: number;
}

export interface ChartOiCompactSummary {
  readonly callWall: number | null;
  readonly putWall: number | null;
  readonly maxPain: number | null;
  readonly pcrOi: number | null;
  readonly netGex: number | null;
}

/**
 * Compact verified snapshot published by `CHART_PAGE` (or any active view).
 * Kept small (~1–2KB) so Gemini calls stay fast, cheap, and lag-free.
 */
export interface ActiveChartContext {
  readonly symbol: string;
  readonly timeframe: string;
  readonly spotLtp: number | null;
  readonly changePct: number | null;
  readonly regime: MarketRegime | null;
  readonly mtf: ChartMtfCompactSummary | null;
  readonly smc: ChartSmcCompactSummary | null;
  readonly signal: ChartSignalCompactSummary | null;
  readonly oi: ChartOiCompactSummary | null;
  readonly updatedAt: number;
}

export interface MatchedNewsItem {
  readonly title: string;
  readonly source: string;
  readonly link: string;
  readonly time: number | null;
  readonly category: string;
  readonly matchedSymbols: readonly string[];
  readonly matchedSectors: readonly string[];
  readonly sentiment: NewsSentiment;
}

export interface HealthAlert {
  readonly id: string;
  readonly code: string;
  readonly severity: HealthSeverity;
  readonly category: HealthCategory;
  readonly title: string;
  readonly message: string;
  readonly actionTaken: string | null;
  readonly fixPrompt: string;
  readonly timestampMs: number;
  readonly canAutoHeal: boolean;
}

export interface HealthSnapshot {
  readonly score: number;
  readonly status: "HEALTHY" | "DEGRADED" | "HEALING";
  readonly lastCheckedAt: number;
  readonly liveQuotesCount: number;
  readonly missingCoreIndices: readonly string[];
  readonly autoHealsCount: number;
  readonly snoozed: boolean;
  readonly alerts: readonly HealthAlert[];
  readonly activeToast: HealthAlert | null;
}

export interface AgentCardReport {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly tone: AgentTone;
  readonly headline: string;
  readonly summary: string;
  readonly bullets: readonly string[];
  readonly confidence: number | null;
  readonly updatedAt: number;
}

export interface AiChatMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly provider: AiProviderKind;
  readonly model: string;
  readonly timestampMs: number;
  readonly cached?: boolean;
}

export interface AiAnalyzeResponse {
  readonly ok: boolean;
  readonly provider: AiProviderKind;
  readonly model: string;
  readonly text: string | null;
  readonly cached: boolean;
  readonly generatedAt: number;
  readonly fallbackUsed: boolean;
  readonly reason: string | null;
}
