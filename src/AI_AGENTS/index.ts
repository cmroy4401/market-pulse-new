// src/AI_AGENTS/index.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/index.ts — STEP 06 (FILE 16/16)
 * PUBLIC BARREL FOR `src/AI_AGENTS/`
 * ============================================================================
 */

import "./AI_AGENTS.css";

export {
  AI_CONFIG,
  CORE_MONITORED_INDICES,
  QUICK_COPILOT_PROMPTS,
} from "./AI_CONFIG";

export type {
  ActiveChartContext,
  AgentCardReport,
  AgentTone,
  AiAnalyzeResponse,
  AiChatMessage,
  AiLanguage,
  AiProviderKind,
  AiProviderStatus,
  ChartMtfCompactSummary,
  ChartOiCompactSummary,
  ChartSignalCompactSummary,
  ChartSmcCompactSummary,
  HealthAlert,
  HealthCategory,
  HealthSeverity,
  HealthSnapshot,
  MatchedNewsItem,
  NewsSentiment,
} from "./AI_TYPES";

export {
  clearActiveChartContext,
  getActiveChartContext,
  setActiveChartContext,
  subscribeActiveChartContext,
  useActiveChartContext,
} from "./AI_CONTEXT_STORE";

export {
  clearNewsMatcherCache,
  fetchMatchedNews,
  parseNewsPayload,
} from "./NEWS_MATCHER";

export {
  clearAiClientCache,
  fetchAiStatus,
  requestAiAnalyze,
  requestAiChat,
} from "./AI_API_CLIENT";

export {
  buildDeterministicReports,
  buildDeterministicSummaryText,
} from "./DETERMINISTIC_DESK";

export {
  dismissHealthToast,
  getHealthSnapshot,
  reportHealthIssue,
  runAutoHeal,
  runHealthCheck,
  setHealthSnoozed,
  startHealthMonitor,
  subscribeHealth,
  useHealthSnapshot,
} from "./HEALTH_MONITOR";

export { useAiCopilot } from "./AI_COPILOT_HOOK";
export type { UseAiCopilotResult } from "./AI_COPILOT_HOOK";

export { HEALTH_TOAST } from "./HEALTH_TOAST";
export { COPILOT_PANEL } from "./COPILOT_PANEL";
export type { CopilotPanelProps } from "./COPILOT_PANEL";

export { CHART_COPILOT_DOCK } from "./CHART_COPILOT_DOCK";
export type { ChartCopilotDockProps } from "./CHART_COPILOT_DOCK";

export { AGENT_CARD } from "./AGENT_CARD";
export type { AgentCardProps } from "./AGENT_CARD";

export { AI_STATUS_BAR } from "./AI_STATUS_BAR";
export type { AiStatusBarProps } from "./AI_STATUS_BAR";

export { AI_AGENTS_PAGE, default } from "./AI_AGENTS_PAGE";
export type { AiAgentsPageProps } from "./AI_AGENTS_PAGE";
