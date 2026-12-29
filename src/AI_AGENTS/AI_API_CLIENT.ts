// src/AI_AGENTS/AI_API_CLIENT.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/AI_API_CLIENT.ts — STEP 06 (FILE 05/16)
 * THIN CLIENT FOR BACKEND /api/ai/* PROXY (WITH 3M CLIENT CACHE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Call `GET /api/ai/status`, `POST /api/ai/analyze`, and `POST /api/ai/chat`
 *   through `DATA_HUB` `buildApiUrl()` with timeout protection, bounded 3m
 *   cache, and graceful offline fallback (never throws unhandled errors).
 * ============================================================================
 */

import { buildApiUrl } from "../DATA_HUB";
import { AI_CONFIG } from "./AI_CONFIG";
import type {
  AiAnalyzeResponse,
  AiChatMessage,
  AiLanguage,
  AiProviderStatus,
} from "./AI_TYPES";

const analyzeCache = new Map<string, { at: number; value: AiAnalyzeResponse }>();

function makeOfflineStatus(): AiProviderStatus {
  return {
    ok: false,
    geminiConfigured: false,
    groqConfigured: false,
    primaryModel: AI_CONFIG.defaultPrimaryModel,
    fallbackModel: AI_CONFIG.defaultFallbackModel,
    groqModel: "llama-3.3-70b-versatile",
    activeProvider: "offline",
    cacheEntries: 0,
    checkedAt: Date.now(),
  };
}

function makeOfflineResponse(reason: string): AiAnalyzeResponse {
  return {
    ok: false,
    provider: "offline",
    model: "deterministic-local",
    text: null,
    cached: false,
    generatedAt: Date.now(),
    fallbackUsed: true,
    reason,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  externalSignal?: AbortSignal,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_CONFIG.requestTimeoutMs);
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onAbort, { once: true });

  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const data: unknown = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onAbort);
  }
}

export async function fetchAiStatus(
  signal?: AbortSignal,
): Promise<AiProviderStatus> {
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      buildApiUrl("/api/ai/status"),
      { method: "GET", headers: { Accept: "application/json" } },
      signal,
    );
    if (!ok || !data || typeof data !== "object") {
      return makeOfflineStatus();
    }
    const r = data as Record<string, unknown>;
    return {
      ok: Boolean(r.ok),
      geminiConfigured: Boolean(r.geminiConfigured),
      groqConfigured: Boolean(r.groqConfigured),
      primaryModel:
        typeof r.primaryModel === "string"
          ? r.primaryModel
          : AI_CONFIG.defaultPrimaryModel,
      fallbackModel:
        typeof r.fallbackModel === "string"
          ? r.fallbackModel
          : AI_CONFIG.defaultFallbackModel,
      groqModel:
        typeof r.groqModel === "string" ? r.groqModel : "llama-3.3-70b-versatile",
      activeProvider:
        r.activeProvider === "gemini" || r.activeProvider === "groq"
          ? r.activeProvider
          : "offline",
      cacheEntries:
        typeof r.cacheEntries === "number" ? r.cacheEntries : 0,
      checkedAt: Date.now(),
    };
  } catch {
    return makeOfflineStatus();
  }
}

export async function requestAiAnalyze(params: {
  readonly mode: string;
  readonly language: AiLanguage;
  readonly context: Record<string, unknown>;
  readonly cacheKey: string;
  readonly forceRefresh?: boolean;
  readonly signal?: AbortSignal;
}): Promise<AiAnalyzeResponse> {
  if (!params.forceRefresh) {
    const hit = analyzeCache.get(params.cacheKey);
    if (hit && Date.now() - hit.at < AI_CONFIG.clientCacheTtlMs) {
      return { ...hit.value, cached: true };
    }
  }

  try {
    const { ok, status, data } = await fetchJsonWithTimeout(
      buildApiUrl("/api/ai/analyze"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          mode: params.mode,
          language: params.language,
          context: params.context,
        }),
      },
      params.signal,
    );

    if (!ok || !data || typeof data !== "object") {
      return makeOfflineResponse(`AI proxy returned HTTP ${status}.`);
    }

    const r = data as Record<string, unknown>;
    const resp: AiAnalyzeResponse = {
      ok: Boolean(r.ok),
      provider:
        r.provider === "gemini" || r.provider === "groq"
          ? r.provider
          : "offline",
      model: typeof r.model === "string" ? r.model : "deterministic-local",
      text: typeof r.text === "string" && r.text.trim() ? r.text.trim() : null,
      cached: Boolean(r.cached),
      generatedAt:
        typeof r.generatedAt === "number" ? r.generatedAt : Date.now(),
      fallbackUsed: Boolean(r.fallbackUsed),
      reason: typeof r.reason === "string" ? r.reason : null,
    };

    if (resp.text) {
      if (analyzeCache.size >= AI_CONFIG.clientCacheMaxEntries) {
        const oldest = analyzeCache.keys().next().value;
        if (oldest) analyzeCache.delete(oldest);
      }
      analyzeCache.set(params.cacheKey, { at: Date.now(), value: resp });
    }
    return resp;
  } catch {
    return makeOfflineResponse("Backend AI endpoint unreachable — using offline quant desk.");
  }
}

export async function requestAiChat(params: {
  readonly question: string;
  readonly language: AiLanguage;
  readonly context: Record<string, unknown>;
  readonly history: readonly AiChatMessage[];
  readonly signal?: AbortSignal;
}): Promise<AiAnalyzeResponse> {
  try {
    const compactHistory = params.history
      .slice(-AI_CONFIG.maxChatHistory)
      .map((m) => ({ role: m.role, text: m.text }));

    const { ok, status, data } = await fetchJsonWithTimeout(
      buildApiUrl("/api/ai/chat"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          question: params.question,
          language: params.language,
          context: params.context,
          history: compactHistory,
        }),
      },
      params.signal,
    );

    if (!ok || !data || typeof data !== "object") {
      return makeOfflineResponse(`AI chat HTTP ${status}.`);
    }

    const r = data as Record<string, unknown>;
    return {
      ok: Boolean(r.ok),
      provider:
        r.provider === "gemini" || r.provider === "groq"
          ? r.provider
          : "offline",
      model: typeof r.model === "string" ? r.model : "deterministic-local",
      text: typeof r.text === "string" && r.text.trim() ? r.text.trim() : null,
      cached: false,
      generatedAt:
        typeof r.generatedAt === "number" ? r.generatedAt : Date.now(),
      fallbackUsed: Boolean(r.fallbackUsed),
      reason: typeof r.reason === "string" ? r.reason : null,
    };
  } catch {
    return makeOfflineResponse("Backend AI chat unreachable — using offline quant summary.");
  }
}

export function clearAiClientCache(): void {
  analyzeCache.clear();
}
