// src/AI_AGENTS/AI_COPILOT_HOOK.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/AI_COPILOT_HOOK.ts — STEP 06 (FILE 08/16)
 * REACTIVE COPILOT HOOK (LIVE CONTEXT + NEWS + GEMINI + OFFLINE FALLBACK)
 * ============================================================================
 *
 * Single Responsibility:
 *   Coordinate `activeChartContext`, live `/api/news` cross-matching,
 *   backend AI status check, debounced `analyze` calls, bounded chat history,
 *   and instant offline deterministic fallback — zero lag, zero tick spam.
 * ============================================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchAiStatus,
  requestAiAnalyze,
  requestAiChat,
} from "./AI_API_CLIENT";
import { AI_CONFIG } from "./AI_CONFIG";
import { useActiveChartContext } from "./AI_CONTEXT_STORE";
import type {
  ActiveChartContext,
  AiChatMessage,
  AiLanguage,
  AiProviderKind,
  AiProviderStatus,
  MatchedNewsItem,
} from "./AI_TYPES";
import { buildDeterministicSummaryText } from "./DETERMINISTIC_DESK";
import { fetchMatchedNews } from "./NEWS_MATCHER";

function buildContextPayload(
  chart: ActiveChartContext | null,
  news: readonly MatchedNewsItem[],
): Record<string, unknown> {
  return {
    chart: chart
      ? {
          symbol: chart.symbol,
          timeframe: chart.timeframe,
          spotLtp: chart.spotLtp,
          changePct: chart.changePct,
          regime: chart.regime,
          mtf: chart.mtf,
          smc: chart.smc,
          signal: chart.signal,
          oi: chart.oi,
        }
      : null,
    news: news.slice(0, AI_CONFIG.maxNewsItemsPerMatch).map((n) => ({
      title: n.title,
      source: n.source,
      sentiment: n.sentiment,
      symbols: n.matchedSymbols,
    })),
  };
}

export interface UseAiCopilotResult {
  readonly language: AiLanguage;
  readonly setLanguage: (lang: AiLanguage) => void;
  readonly status: AiProviderStatus | null;
  readonly chart: ActiveChartContext | null;
  readonly news: readonly MatchedNewsItem[];
  readonly verdictText: string;
  readonly verdictProvider: AiProviderKind;
  readonly verdictModel: string;
  readonly verdictCached: boolean;
  readonly analyzing: boolean;
  readonly messages: readonly AiChatMessage[];
  readonly sending: boolean;
  readonly refreshAnalysis: (force?: boolean) => void;
  readonly sendQuestion: (question: string) => void;
  readonly clearChat: () => void;
}

export function useAiCopilot(options?: {
  readonly active?: boolean;
  readonly overrideChart?: ActiveChartContext | null;
}): UseAiCopilotResult {
  const active = options?.active ?? true;
  const storeChart = useActiveChartContext();
  const chart = options?.overrideChart !== undefined ? options.overrideChart : storeChart;

  const [language, setLanguage] = useState<AiLanguage>(AI_CONFIG.defaultLanguage);
  const [status, setStatus] = useState<AiProviderStatus | null>(null);
  const [news, setNews] = useState<readonly MatchedNewsItem[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [verdictText, setVerdictText] = useState("");
  const [verdictProvider, setVerdictProvider] = useState<AiProviderKind>("offline");
  const [verdictModel, setVerdictModel] = useState("deterministic-local");
  const [verdictCached, setVerdictCached] = useState(false);
  const [messages, setMessages] = useState<readonly AiChatMessage[]>([]);
  const [sending, setSending] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load provider availability once when active
  useEffect(() => {
    if (!active) return;
    const ac = new AbortController();
    void fetchAiStatus(ac.signal).then((st) => {
      if (mountedRef.current) setStatus(st);
    });
    return () => ac.abort();
  }, [active]);

  // Fetch matching real headlines when focused symbol changes
  const focusedSymbol = chart?.symbol ?? null;
  useEffect(() => {
    if (!active) return;
    const ac = new AbortController();
    void fetchMatchedNews(focusedSymbol, ac.signal).then((items) => {
      if (mountedRef.current) setNews(items);
    });
    return () => ac.abort();
  }, [active, focusedSymbol]);

  const contextPayload = useMemo(
    () => buildContextPayload(chart, news),
    [chart, news],
  );

  const cacheKey = useMemo(() => {
    if (!chart) return `none:${language}`;
    return `${language}:${chart.symbol}:${chart.timeframe}:${chart.signal?.id ?? "none"}:${chart.smc?.lastStructureLabel ?? "none"}:${chart.mtf?.bullCount ?? 0}-${chart.mtf?.bearCount ?? 0}:${news.length}`;
  }, [chart, language, news.length]);

  const runAnalyze = useCallback(
    async (forceRefresh = false) => {
      if (!chart) {
        setVerdictText(
          buildDeterministicSummaryText({ chart: null, news, language }),
        );
        setVerdictProvider("offline");
        setVerdictModel("deterministic-local");
        setVerdictCached(false);
        return;
      }

      setAnalyzing(true);
      const res = await requestAiAnalyze({
        mode: "chart",
        language,
        context: contextPayload,
        cacheKey,
        forceRefresh,
      });
      if (!mountedRef.current) return;

      if (res.text) {
        setVerdictText(res.text);
        setVerdictProvider(res.provider);
        setVerdictModel(res.model);
        setVerdictCached(res.cached);
      } else {
        setVerdictText(
          buildDeterministicSummaryText({
            chart,
            news,
            language,
            reason: res.reason,
          }),
        );
        setVerdictProvider("offline");
        setVerdictModel("deterministic-local");
        setVerdictCached(false);
      }
      setAnalyzing(false);
    },
    [cacheKey, chart, contextPayload, language, news],
  );

  // Instant deterministic preview + debounced LLM call when user keeps panel open
  useEffect(() => {
    if (!active) return;
    if (!verdictText && chart) {
      setVerdictText(
        buildDeterministicSummaryText({ chart, news, language }),
      );
    }
    if (!chart) {
      setVerdictText(
        buildDeterministicSummaryText({ chart: null, news, language }),
      );
      return;
    }
    const id = setTimeout(() => {
      void runAnalyze(false);
    }, AI_CONFIG.contextDebounceMs);
    return () => clearTimeout(id);
  }, [active, cacheKey]);

  const sendQuestion = useCallback(
    async (rawQuestion: string) => {
      const q = rawQuestion.trim();
      if (!q || sending) return;

      const userMsg: AiChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        text: q,
        provider: "offline",
        model: "user",
        timestampMs: Date.now(),
      };
      const nextHistory = [...messages, userMsg].slice(-AI_CONFIG.maxChatHistory * 2);
      setMessages(nextHistory);
      setSending(true);

      const res = await requestAiChat({
        question: q,
        language,
        context: contextPayload,
        history: nextHistory,
      });
      if (!mountedRef.current) return;

      const replyText =
        res.text ??
        buildDeterministicSummaryText({
          chart,
          news,
          language,
          reason: res.reason ?? "Offline mode",
        });

      const assistantMsg: AiChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        text: replyText,
        provider: res.text ? res.provider : "offline",
        model: res.text ? res.model : "deterministic-local",
        timestampMs: Date.now(),
      };
      setMessages((prev) =>
        [...prev, assistantMsg].slice(-AI_CONFIG.maxChatHistory * 2),
      );
      setSending(false);
    },
    [chart, contextPayload, language, messages, news, sending],
  );

  const clearChat = useCallback(() => {
    setMessages([]);
  }, []);

  const refreshAnalysis = useCallback(
    (force = true) => {
      void runAnalyze(force);
    },
    [runAnalyze],
  );

  return {
    language,
    setLanguage,
    status,
    chart,
    news,
    verdictText,
    verdictProvider,
    verdictModel,
    verdictCached,
    analyzing,
    messages,
    sending,
    refreshAnalysis,
    sendQuestion,
    clearChat,
  };
}
