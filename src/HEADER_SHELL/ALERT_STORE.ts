// src/HEADER_SHELL/ALERT_STORE.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/ALERT_STORE.ts — STEP 04 (FILE 16/20)
 * LIGHTWEIGHT ZUSTAND STORE FOR SHELL ALERT READ / DISMISS STATE & IST ROLLOVER
 * ============================================================================
 *
 * Single Responsibility:
 *   Track client-side alert acknowledgment state for `ALERT_NOTIFICATION_CENTER`
 *   using Zustand without mixing React component state or live quote data:
 *     - Stores `readIds` and `dismissedIds` as immutable timestamp records
 *       (`Record<string, number>`) for stable serialization and O(1) lookups.
 *     - Tracks `lastClearedAt` and `activeIstDayKey` via `toIstDateKey()` from
 *       `../SHARED_LIB`.
 *     - Automatically prunes stale `readIds` and `dismissedIds` on IST day
 *       rollover so previous-session alerts never permanently suppress today's
 *       signals.
 *     - Exposes deterministic actions: `markRead`, `dismiss`, `markAllRead`,
 *       `clearDismissed`, and `syncDayRollover`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `create` from `zustand`; `toIstDateKey` from `../SHARED_LIB`.
 *   - Exports: `AlertIdTimestampMap`, `AlertStoreState`, `useAlertStore`,
 *              `selectIsAlertRead`, `selectIsAlertDismissed`.
 *   - State:   In-memory Zustand store (`activeIstDayKey`, `readIds`,
 *              `dismissedIds`, `lastClearedAt`).
 *
 * Connected Modules:
 *   - Consumed by: `ALERT_NOTIFICATION_CENTER.tsx` (17/20) and `index.ts` (20/20).
 *   - Paired with: `ALERT_RULES.ts` (15/20).
 * ============================================================================
 */

import { create } from "zustand";
import { toIstDateKey } from "../SHARED_LIB";

export type AlertIdTimestampMap = Readonly<Record<string, number>>;

export interface AlertStoreState {
  readonly activeIstDayKey: string;
  readonly readIds: AlertIdTimestampMap;
  readonly dismissedIds: AlertIdTimestampMap;
  readonly lastClearedAt: number | null;
  readonly syncDayRollover: (nowMs?: number) => void;
  readonly markRead: (id: string, nowMs?: number) => void;
  readonly dismiss: (id: string, nowMs?: number) => void;
  readonly markAllRead: (ids: readonly string[], nowMs?: number) => void;
  readonly clearDismissed: (nowMs?: number) => void;
}

const EMPTY_MAP: AlertIdTimestampMap = Object.freeze({});

function resolveTimestamp(nowMs?: number): number {
  return typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs > 0
    ? nowMs
    : Date.now();
}

function resolveDayKey(ts: number): string {
  return String(toIstDateKey(new Date(ts)));
}

function normalizeId(rawId: string): string {
  return rawId.trim();
}

/**
 * Zustand store managing read/dismiss state for shell alerts with automatic
 * IST trading-day rollover pruning.
 */
export const useAlertStore = create<AlertStoreState>((set, get) => ({
  activeIstDayKey: resolveDayKey(Date.now()),
  readIds: EMPTY_MAP,
  dismissedIds: EMPTY_MAP,
  lastClearedAt: null,

  syncDayRollover: (nowMs) => {
    const ts = resolveTimestamp(nowMs);
    const todayKey = resolveDayKey(ts);
    if (get().activeIstDayKey === todayKey) return;

    set({
      activeIstDayKey: todayKey,
      readIds: EMPTY_MAP,
      dismissedIds: EMPTY_MAP,
      lastClearedAt: ts,
    });
  },

  markRead: (rawId, nowMs) => {
    const id = normalizeId(rawId);
    if (!id) return;
    const ts = resolveTimestamp(nowMs);
    const todayKey = resolveDayKey(ts);
    const state = get();

    if (state.activeIstDayKey !== todayKey) {
      set({
        activeIstDayKey: todayKey,
        readIds: { [id]: ts },
        dismissedIds: EMPTY_MAP,
        lastClearedAt: ts,
      });
      return;
    }

    if (Object.prototype.hasOwnProperty.call(state.readIds, id)) return;
    set({
      readIds: {
        ...state.readIds,
        [id]: ts,
      },
    });
  },

  dismiss: (rawId, nowMs) => {
    const id = normalizeId(rawId);
    if (!id) return;
    const ts = resolveTimestamp(nowMs);
    const todayKey = resolveDayKey(ts);
    const state = get();

    if (state.activeIstDayKey !== todayKey) {
      set({
        activeIstDayKey: todayKey,
        readIds: { [id]: ts },
        dismissedIds: { [id]: ts },
        lastClearedAt: ts,
      });
      return;
    }

    const alreadyDismissed = Object.prototype.hasOwnProperty.call(
      state.dismissedIds,
      id,
    );
    const alreadyRead = Object.prototype.hasOwnProperty.call(state.readIds, id);
    if (alreadyDismissed && alreadyRead) return;

    set({
      readIds: alreadyRead ? state.readIds : { ...state.readIds, [id]: ts },
      dismissedIds: alreadyDismissed
        ? state.dismissedIds
        : { ...state.dismissedIds, [id]: ts },
    });
  },

  markAllRead: (ids, nowMs) => {
    if (ids.length === 0) return;
    const ts = resolveTimestamp(nowMs);
    const todayKey = resolveDayKey(ts);
    const state = get();

    const baseRead: Record<string, number> =
      state.activeIstDayKey === todayKey ? { ...state.readIds } : {};
    const baseDismissed: AlertIdTimestampMap =
      state.activeIstDayKey === todayKey ? state.dismissedIds : EMPTY_MAP;

    let changed = state.activeIstDayKey !== todayKey;
    for (const rawId of ids) {
      const id = normalizeId(rawId);
      if (!id) continue;
      if (!Object.prototype.hasOwnProperty.call(baseRead, id)) {
        baseRead[id] = ts;
        changed = true;
      }
    }

    if (!changed) return;
    set({
      activeIstDayKey: todayKey,
      readIds: baseRead,
      dismissedIds: baseDismissed,
    });
  },

  clearDismissed: (nowMs) => {
    const ts = resolveTimestamp(nowMs);
    const todayKey = resolveDayKey(ts);
    set({
      activeIstDayKey: todayKey,
      dismissedIds: EMPTY_MAP,
      lastClearedAt: ts,
    });
  },
}));

/**
 * Pure selector helper returning true when the given alert ID is marked read.
 */
export function selectIsAlertRead(
  state: AlertStoreState,
  id: string,
): boolean {
  return Object.prototype.hasOwnProperty.call(state.readIds, id);
}

/**
 * Pure selector helper returning true when the given alert ID is dismissed.
 */
export function selectIsAlertDismissed(
  state: AlertStoreState,
  id: string,
): boolean {
  return Object.prototype.hasOwnProperty.call(state.dismissedIds, id);
}
