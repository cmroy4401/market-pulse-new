// src/HEADER_SHELL/ALERT_STORE.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/ALERT_STORE.ts — STEP 04 (FILE 16/20)
 * PERSISTED ZUSTAND STORE FOR SHELL ALERT READ / DISMISS STATE & IST ROLLOVER
 * ============================================================================
 *
 * Single Responsibility:
 *   Track client-side alert acknowledgment state for `ALERT_NOTIFICATION_CENTER`
 *   using Zustand with safe `localStorage` persistence and monotonic IST
 *   day-rollover pruning:
 *     - Uses `todayKey > state.activeIstDayKey` so backward/stale clocks never
 *       wipe today's state.
 *     - Clears both `readIds` and `dismissedIds` on IST rollover across all
 *       mutators (including `clearDismissed`).
 *     - Trims alert IDs inside selectors as well as mutators.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `create` from `zustand`; `toIstDateKey` from `../SHARED_LIB`.
 *   - Exports: `AlertIdTimestampMap`, `AlertStoreState`, `useAlertStore`,
 *              `selectIsAlertRead`, `selectIsAlertDismissed`.
 *   - State:   Zustand store persisted under `stock-pulse:shell-alerts:v1`.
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
const STORAGE_KEY = "stock-pulse:shell-alerts:v1";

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

interface PersistedAlertSnapshot {
  activeIstDayKey: string;
  readIds: Record<string, number>;
  dismissedIds: Record<string, number>;
  lastClearedAt: number | null;
}

function sanitizeRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k.trim() && typeof v === "number" && Number.isFinite(v) && v > 0) {
      out[k.trim()] = v;
    }
  }
  return out;
}

function loadInitialSnapshot(): PersistedAlertSnapshot {
  const todayKey = resolveDayKey(Date.now());
  const empty: PersistedAlertSnapshot = {
    activeIstDayKey: todayKey,
    readIds: {},
    dismissedIds: {},
    lastClearedAt: null,
  };
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PersistedAlertSnapshot>;
    if (typeof parsed.activeIstDayKey !== "string" || parsed.activeIstDayKey < todayKey) {
      return empty;
    }
    return {
      activeIstDayKey: parsed.activeIstDayKey,
      readIds: sanitizeRecord(parsed.readIds),
      dismissedIds: sanitizeRecord(parsed.dismissedIds),
      lastClearedAt:
        typeof parsed.lastClearedAt === "number" && Number.isFinite(parsed.lastClearedAt)
          ? parsed.lastClearedAt
          : null,
    };
  } catch {
    return empty;
  }
}

function persistSnapshot(snapshot: PersistedAlertSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota/privacy-mode errors gracefully.
  }
}

const initial = loadInitialSnapshot();

/**
 * Zustand store managing read/dismiss state for shell alerts with automatic
 * IST trading-day rollover pruning and safe `localStorage` persistence.
 */
export const useAlertStore = create<AlertStoreState>((set, get) => {
  const commit = (next: PersistedAlertSnapshot) => {
    set(next);
    persistSnapshot(next);
  };

  return {
    activeIstDayKey: initial.activeIstDayKey,
    readIds: initial.readIds,
    dismissedIds: initial.dismissedIds,
    lastClearedAt: initial.lastClearedAt,

    syncDayRollover: (nowMs) => {
      const ts = resolveTimestamp(nowMs);
      const todayKey = resolveDayKey(ts);
      if (todayKey <= get().activeIstDayKey) return;

      commit({
        activeIstDayKey: todayKey,
        readIds: {},
        dismissedIds: {},
        lastClearedAt: ts,
      });
    },

    markRead: (rawId, nowMs) => {
      const id = normalizeId(rawId);
      if (!id) return;
      const ts = resolveTimestamp(nowMs);
      const todayKey = resolveDayKey(ts);
      const state = get();

      if (todayKey > state.activeIstDayKey) {
        commit({
          activeIstDayKey: todayKey,
          readIds: { [id]: ts },
          dismissedIds: {},
          lastClearedAt: ts,
        });
        return;
      }

      if (Object.prototype.hasOwnProperty.call(state.readIds, id)) return;
      commit({
        activeIstDayKey: state.activeIstDayKey,
        readIds: { ...state.readIds, [id]: ts },
        dismissedIds: { ...state.dismissedIds },
        lastClearedAt: state.lastClearedAt,
      });
    },

    dismiss: (rawId, nowMs) => {
      const id = normalizeId(rawId);
      if (!id) return;
      const ts = resolveTimestamp(nowMs);
      const todayKey = resolveDayKey(ts);
      const state = get();

      if (todayKey > state.activeIstDayKey) {
        commit({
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

      commit({
        activeIstDayKey: state.activeIstDayKey,
        readIds: alreadyRead ? { ...state.readIds } : { ...state.readIds, [id]: ts },
        dismissedIds: alreadyDismissed
          ? { ...state.dismissedIds }
          : { ...state.dismissedIds, [id]: ts },
        lastClearedAt: state.lastClearedAt,
      });
    },

    markAllRead: (ids, nowMs) => {
      const ts = resolveTimestamp(nowMs);
      const todayKey = resolveDayKey(ts);
      const state = get();
      const rolledOver = todayKey > state.activeIstDayKey;

      if (ids.length === 0 && !rolledOver) return;

      const baseRead: Record<string, number> = rolledOver ? {} : { ...state.readIds };
      const baseDismissed: Record<string, number> = rolledOver
        ? {}
        : { ...state.dismissedIds };

      let changed = rolledOver;
      for (const rawId of ids) {
        const id = normalizeId(rawId);
        if (!id) continue;
        if (!Object.prototype.hasOwnProperty.call(baseRead, id)) {
          baseRead[id] = ts;
          changed = true;
        }
      }

      if (!changed) return;
      commit({
        activeIstDayKey: rolledOver ? todayKey : state.activeIstDayKey,
        readIds: baseRead,
        dismissedIds: baseDismissed,
        lastClearedAt: rolledOver ? ts : state.lastClearedAt,
      });
    },

    clearDismissed: (nowMs) => {
      const ts = resolveTimestamp(nowMs);
      const todayKey = resolveDayKey(ts);
      const state = get();
      const rolledOver = todayKey > state.activeIstDayKey;

      commit({
        activeIstDayKey: rolledOver ? todayKey : state.activeIstDayKey,
        readIds: rolledOver ? {} : { ...state.readIds },
        dismissedIds: {},
        lastClearedAt: ts,
      });
    },
  };
});

/**
 * Pure selector helper returning true when the given alert ID is marked read.
 */
export function selectIsAlertRead(
  state: AlertStoreState,
  id: string,
): boolean {
  const normalized = normalizeId(id);
  return normalized ? Object.prototype.hasOwnProperty.call(state.readIds, normalized) : false;
}

/**
 * Pure selector helper returning true when the given alert ID is dismissed.
 */
export function selectIsAlertDismissed(
  state: AlertStoreState,
  id: string,
): boolean {
  const normalized = normalizeId(id);
  return normalized
    ? Object.prototype.hasOwnProperty.call(state.dismissedIds, normalized)
    : false;
}

// Keep unused reference guard clean.
void EMPTY_MAP;
