// src/AI_AGENTS/AI_CONFIG.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/AI_CONFIG.ts — STEP 06 (FILE 02/16)
 * LOCKED DEFAULTS, THROTTLES & QUICK COPILOT PROMPTS
 * ============================================================================
 *
 * Single Responsibility:
 *   Centralize timing, cache, rate-safety, and UX defaults for `AI_AGENTS`:
 *     - Default language: `'hinglish'` (user preference).
 *     - Smart debounce (`2s`) + cache TTL (`3m`) so chart ticks never burn
 *       quota or lag mobile/PC.
 *     - Ultra-light health monitor cadence (`15s`) + toast dedupe (`60s`).
 * ============================================================================
 */

import type { AiLanguage } from "./AI_TYPES";

export const AI_CONFIG = Object.freeze({
  defaultLanguage: "hinglish" as AiLanguage,
  contextDebounceMs: 2_000,
  clientCacheTtlMs: 3 * 60_000,
  clientCacheMaxEntries: 40,
  newsCacheTtlMs: 2 * 60_000,
  maxChatHistory: 6,
  maxNewsItemsPerMatch: 6,
  healthCheckIntervalMs: 15_000,
  healthToastDedupeMs: 60_000,
  healthMaxLogEntries: 25,
  staleFeedWarnMs: 45_000,
  requestTimeoutMs: 15_000,
  snoozeStorageKey: "stock_pulse_health_snooze_v1",
  defaultPrimaryModel: "gemini-3.8-flash",
  defaultFallbackModel: "gemini-3.5-flash-lite",
} as const);

export const CORE_MONITORED_INDICES: readonly string[] = Object.freeze([
  "NIFTY",
  "BANKNIFTY",
  "SENSEX",
]);

export const QUICK_COPILOT_PROMPTS: readonly {
  readonly id: string;
  readonly label: string;
  readonly prompt: Record<AiLanguage, string>;
}[] = Object.freeze([
  {
    id: "verdict",
    label: "Chart Verdict",
    prompt: {
      hinglish: "Is chart ka clear bias, risk aur best plan short me batao.",
      english: "Give a crisp bias, risk, and plan for this chart.",
    },
  },
  {
    id: "smc",
    label: "SMC & MTF",
    prompt: {
      hinglish: "BOS/CHoCH/OB/FVG aur MTF alignment match kar raha hai ya conflict hai?",
      english: "Do BOS/CHoCH/OB/FVG and MTF alignment confirm or conflict?",
    },
  },
  {
    id: "news",
    label: "News Check",
    prompt: {
      hinglish: "Matching news chart ke favor me hai ya against? Caution batao.",
      english: "Does matching news support or contradict the chart? Note cautions.",
    },
  },
  {
    id: "oi",
    label: "OI / Levels",
    prompt: {
      hinglish: "Call/Put wall, Max Pain aur PCR ke hisaab se kahan trap ho sakta hai?",
      english: "Where are the key OI wall traps, Max Pain, and PCR signals?",
    },
  },
]);
