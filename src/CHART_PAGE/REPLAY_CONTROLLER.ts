// src/CHART_PAGE/REPLAY_CONTROLLER.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/REPLAY_CONTROLLER.ts — STEP 09 (FILE 09/19)
 * PURE CANDLE / SESSION REPLAY STATE MACHINE (ZERO LOOKAHEAD)
 * ============================================================================
 *
 * Single Responsibility:
 *   Manage bar-by-bar replay cursor over real cached historical candles with
 *   Play/Pause, Step Forward/Back, Speed (`1x | 2x | 5x`), and scrubbing.
 *   Chart, overlays, SMC Scan, and Strategy Engine all slice up to
 *   `cursorIndex` so zero future candles ever leak during practice/review.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `ReplayState`, `ReplaySpeed` from `./CHART_TYPES`.
 *   - Exports: `createInitialReplayState`, `replayStepForward`,
 *              `replayStepBack`, `replaySetCursor`, `replaySetSpeed`,
 *              `replayIntervalMs`, `sliceCandlesForReplay`.
 *   - State:   Stateless pure reducers.
 *
 * Connected Modules:
 *   - Upstream:   `./CHART_TYPES`.
 *   - Downstream: `CHART_PAGE.tsx`.
 * ============================================================================
 */

import type { SpotCandle } from "../DATA_HUB";
import type { ReplaySpeed, ReplayState } from "./CHART_TYPES";

const MIN_REPLAY_START_BARS = 25;

export function createInitialReplayState(totalBars: number): ReplayState {
  const safeTotal = Math.max(0, Math.trunc(totalBars));
  const startIdx =
    safeTotal > MIN_REPLAY_START_BARS
      ? Math.max(MIN_REPLAY_START_BARS, Math.floor(safeTotal * 0.6))
      : Math.max(0, safeTotal - 1);

  return {
    enabled: false,
    playing: false,
    speed: 1,
    cursorIndex: startIdx,
    totalBars: safeTotal,
  };
}

export function replaySetCursor(state: ReplayState, nextIndex: number): ReplayState {
  const maxIdx = Math.max(0, state.totalBars - 1);
  const clamped = Math.max(0, Math.min(maxIdx, Math.trunc(nextIndex)));
  return {
    ...state,
    cursorIndex: clamped,
    playing: clamped >= maxIdx ? false : state.playing,
  };
}

export function replayStepForward(state: ReplayState): ReplayState {
  const maxIdx = Math.max(0, state.totalBars - 1);
  if (state.cursorIndex >= maxIdx) {
    return { ...state, playing: false };
  }
  const next = state.cursorIndex + 1;
  return {
    ...state,
    cursorIndex: next,
    playing: next >= maxIdx ? false : state.playing,
  };
}

export function replayStepBack(state: ReplayState): ReplayState {
  return {
    ...state,
    playing: false,
    cursorIndex: Math.max(0, state.cursorIndex - 1),
  };
}

export function replaySetSpeed(state: ReplayState, speed: ReplaySpeed): ReplayState {
  return { ...state, speed };
}

export function replayIntervalMs(speed: ReplaySpeed): number {
  if (speed === 5) return 220;
  if (speed === 2) return 520;
  return 1000;
}

/** Zero-lookahead slice helper shared by chart, overlays, SMC scan, and CVD. */
export function sliceCandlesForReplay(
  candles: readonly SpotCandle[],
  replay: ReplayState,
): readonly SpotCandle[] {
  if (!replay.enabled || candles.length === 0) return candles;
  const end = Math.max(1, Math.min(candles.length, replay.cursorIndex + 1));
  return candles.slice(0, end);
}
