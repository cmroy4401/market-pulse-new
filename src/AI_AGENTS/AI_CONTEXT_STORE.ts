// src/AI_AGENTS/AI_CONTEXT_STORE.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/AI_CONTEXT_STORE.ts — STEP 06 (FILE 03/16)
 * LIGHTWEIGHT PUB/SUB STORE FOR ACTIVE CHART FOCUS
 * ============================================================================
 *
 * Single Responsibility:
 *   Hold the currently focused chart context (`symbol`, `timeframe`, `spot`,
 *   `MTF`, `SMC`, `signal`, `OI`) so the right-side Copilot panel, mobile
 *   drawer, and `AI_AGENTS` tab stay live-synced with ZERO rerenders for
 *   unrelated pages.
 * ============================================================================
 */

import { useSyncExternalStore } from "react";
import type { ActiveChartContext } from "./AI_TYPES";

type Listener = () => void;

let currentContext: ActiveChartContext | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Never break sibling subscribers.
    }
  }
}

export function getActiveChartContext(): ActiveChartContext | null {
  return currentContext;
}

export function setActiveChartContext(next: ActiveChartContext | null): void {
  if (next === null && currentContext === null) return;
  if (
    next &&
    currentContext &&
    next.symbol === currentContext.symbol &&
    next.timeframe === currentContext.timeframe &&
    next.spotLtp === currentContext.spotLtp &&
    next.changePct === currentContext.changePct &&
    next.regime === currentContext.regime &&
    next.signal?.id === currentContext.signal?.id &&
    next.smc?.lastStructureLabel === currentContext.smc?.lastStructureLabel &&
    next.mtf?.bullCount === currentContext.mtf?.bullCount &&
    next.mtf?.bearCount === currentContext.mtf?.bearCount &&
    next.oi?.maxPain === currentContext.oi?.maxPain
  ) {
    return;
  }
  currentContext = next;
  emit();
}

export function clearActiveChartContext(symbol?: string): void {
  if (!currentContext) return;
  if (symbol && currentContext.symbol !== symbol.toUpperCase()) return;
  currentContext = null;
  emit();
}

export function subscribeActiveChartContext(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useActiveChartContext(): ActiveChartContext | null {
  return useSyncExternalStore(
    subscribeActiveChartContext,
    getActiveChartContext,
    () => null,
  );
}
