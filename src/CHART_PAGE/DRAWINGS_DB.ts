// src/CHART_PAGE/DRAWINGS_DB.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/DRAWINGS_DB.ts — STEP 09 (FILE 04/19)
 * PERSISTENT PER-SYMBOL INDEXEDDB DRAWING STORE
 * ============================================================================
 *
 * Single Responsibility:
 *   Persist every user-created KLineChart drawing tool (trendline, horizontal
 *   line, ray, Fibonacci retracement, channel, brush, annotation, etc.)
 *   PER CANONICAL SYMBOL in IndexedDB (`stock_pulse_drawings_v1`).
 *   Drawings stay permanently attached to that stock/index across page
 *   reloads, symbol switches, and browser restarts until the user explicitly
 *   deletes them or clears drawings for that symbol.
 *
 *   Reliability:
 *     - Resets cached `dbOpenPromise` on transient open/tx failure and closes
 *       late `onblocked` connections (zero handle leaks).
 *     - Graceful in-memory fallback with warning flag when IndexedDB is
 *       unavailable (e.g. restricted private browsing).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Browser `globalThis.indexedDB`; types from `./CHART_TYPES`.
 *   - Exports: `getDrawingsStorageStatus`, `listDrawingsForSymbol`,
 *              `upsertDrawing`, `deleteDrawingById`,
 *              `clearDrawingsForSymbol`, `countAllSavedDrawings`.
 *   - State:   Cached `IDBDatabase` promise + `memoryDrawings` fallback Map.
 *
 * Connected Modules:
 *   - Upstream:   `./CHART_TYPES`.
 *   - Downstream: `KLINE_CANVAS.tsx`, `DRAWING_TOOLBAR.tsx`, `CHART_PAGE.tsx`.
 * ============================================================================
 */

import type {
  DrawingsStorageStatus,
  SavedDrawingPoint,
  SavedDrawingRecord,
} from "./CHART_TYPES";

const DRAWINGS_DB_NAME = "stock_pulse_drawings_v1";
const DRAWINGS_DB_VERSION = 1;
const STORE_DRAWINGS = "drawings";

let dbOpenPromise: Promise<IDBDatabase | null> | null = null;
const memoryDrawings = new Map<string, SavedDrawingRecord>();
let storageStatus: DrawingsStorageStatus = {
  backend: "indexeddb",
  available: true,
  warningMessage: null,
};

function setFallbackStatus(reason: string): void {
  storageStatus = {
    backend: "memory-fallback",
    available: false,
    warningMessage: `Drawing storage unavailable (${reason}). Drawings stay in memory for this tab only.`,
  };
}

/** Returns current persistence status for UI warnings. */
export function getDrawingsStorageStatus(): DrawingsStorageStatus {
  return storageStatus;
}

function normalizeSymbolKey(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function openDrawingsDatabase(): Promise<IDBDatabase | null> {
  if (dbOpenPromise) return dbOpenPromise;

  const idbFactory =
    typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined;
  if (!idbFactory) {
    setFallbackStatus("IndexedDB not supported");
    return Promise.resolve(null);
  }

  let openPromise: Promise<IDBDatabase | null> | null = null;
  openPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const settle = (db: IDBDatabase | null, resetCache: boolean): void => {
      if (settled) return;
      settled = true;
      if (resetCache && openPromise && dbOpenPromise === openPromise) {
        dbOpenPromise = null;
      }
      resolve(db);
    };

    try {
      const request = idbFactory.open(DRAWINGS_DB_NAME, DRAWINGS_DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_DRAWINGS)) {
          const store = db.createObjectStore(STORE_DRAWINGS, { keyPath: "id" });
          store.createIndex("symbol", "symbol", { unique: false });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          if (dbOpenPromise === openPromise) dbOpenPromise = null;
        };
        db.onclose = () => {
          if (dbOpenPromise === openPromise) dbOpenPromise = null;
        };
        storageStatus = {
          backend: "indexeddb",
          available: true,
          warningMessage: null,
        };
        settle(db, false);
      };

      request.onerror = () => {
        setFallbackStatus(request.error?.message || "open failed");
        settle(null, true);
      };

      request.onblocked = () => {
        setFallbackStatus("database open blocked by another tab");
        settle(null, true);
      };
    } catch (error) {
      setFallbackStatus(
        error instanceof Error ? error.message : "unknown open error",
      );
      settle(null, true);
    }
  });

  dbOpenPromise = openPromise;
  return openPromise;
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function sanitizeDrawingRecord(raw: unknown): SavedDrawingRecord | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  const symbol =
    typeof r.symbol === "string" ? normalizeSymbolKey(r.symbol) : "";
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!id || !symbol || !name || !Array.isArray(r.points)) return null;

  const points: SavedDrawingPoint[] = [];
  for (const pt of r.points) {
    if (typeof pt !== "object" || pt === null || Array.isArray(pt)) continue;
    const p = pt as Record<string, unknown>;
    const timestamp =
      typeof p.timestamp === "number" && Number.isFinite(p.timestamp)
        ? p.timestamp
        : undefined;
    const dataIndex =
      typeof p.dataIndex === "number" && Number.isFinite(p.dataIndex)
        ? p.dataIndex
        : undefined;
    const value =
      typeof p.value === "number" && Number.isFinite(p.value)
        ? p.value
        : undefined;
    if (timestamp === undefined && value === undefined && dataIndex === undefined) {
      continue;
    }
    points.push({
      ...(timestamp !== undefined ? { timestamp } : {}),
      ...(dataIndex !== undefined ? { dataIndex } : {}),
      ...(value !== undefined ? { value } : {}),
    });
  }
  if (points.length === 0) return null;

  const mode =
    r.mode === "weak_magnet" || r.mode === "strong_magnet" ? r.mode : "normal";
  const now = Date.now();
  return {
    id,
    symbol,
    name,
    mode,
    points,
    lock: Boolean(r.lock),
    visible: r.visible !== false,
    ...(typeof r.extendData === "string" ? { extendData: r.extendData } : {}),
    createdAtMs:
      typeof r.createdAtMs === "number" && Number.isFinite(r.createdAtMs)
        ? r.createdAtMs
        : now,
    updatedAtMs:
      typeof r.updatedAtMs === "number" && Number.isFinite(r.updatedAtMs)
        ? r.updatedAtMs
        : now,
  };
}

/** Lists all saved drawings belonging to a single canonical symbol. */
export async function listDrawingsForSymbol(
  symbol: string,
): Promise<SavedDrawingRecord[]> {
  const key = normalizeSymbolKey(symbol);
  if (!key) return [];

  const db = await openDrawingsDatabase();
  if (!db) {
    return Array.from(memoryDrawings.values())
      .filter((d) => d.symbol === key)
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  }

  try {
    const tx = db.transaction(STORE_DRAWINGS, "readonly");
    const index = tx.objectStore(STORE_DRAWINGS).index("symbol");
    const rawItems = await idbReq(index.getAll(key));
    const out: SavedDrawingRecord[] = [];
    for (const item of rawItems) {
      const sanitized = sanitizeDrawingRecord(item);
      if (sanitized) out.push(sanitized);
    }
    return out.sort((a, b) => a.createdAtMs - b.createdAtMs);
  } catch (error) {
    dbOpenPromise = null;
    setFallbackStatus(error instanceof Error ? error.message : "read failed");
    return Array.from(memoryDrawings.values())
      .filter((d) => d.symbol === key)
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  }
}

/** Inserts or updates a drawing permanently for its symbol. */
export async function upsertDrawing(
  record: SavedDrawingRecord,
): Promise<SavedDrawingRecord | null> {
  const sanitized = sanitizeDrawingRecord({
    ...record,
    symbol: normalizeSymbolKey(record.symbol),
    updatedAtMs: Date.now(),
  });
  if (!sanitized) return null;

  const db = await openDrawingsDatabase();
  if (!db) {
    memoryDrawings.set(sanitized.id, sanitized);
    return sanitized;
  }

  try {
    const tx = db.transaction(STORE_DRAWINGS, "readwrite");
    tx.objectStore(STORE_DRAWINGS).put(sanitized);
    await waitTx(tx);
    return sanitized;
  } catch (error) {
    dbOpenPromise = null;
    setFallbackStatus(error instanceof Error ? error.message : "write failed");
    memoryDrawings.set(sanitized.id, sanitized);
    return sanitized;
  }
}

/** Permanently deletes one saved drawing by its ID. */
export async function deleteDrawingById(id: string): Promise<void> {
  const trimmed = id.trim();
  if (!trimmed) return;

  memoryDrawings.delete(trimmed);
  const db = await openDrawingsDatabase();
  if (!db) return;

  try {
    const tx = db.transaction(STORE_DRAWINGS, "readwrite");
    tx.objectStore(STORE_DRAWINGS).delete(trimmed);
    await waitTx(tx);
  } catch (error) {
    dbOpenPromise = null;
    setFallbackStatus(error instanceof Error ? error.message : "delete failed");
  }
}

/** Deletes all saved drawings for a single symbol (other symbols untouched!). */
export async function clearDrawingsForSymbol(symbol: string): Promise<number> {
  const key = normalizeSymbolKey(symbol);
  if (!key) return 0;

  let removed = 0;
  for (const [id, rec] of memoryDrawings.entries()) {
    if (rec.symbol === key) {
      memoryDrawings.delete(id);
      removed += 1;
    }
  }

  const db = await openDrawingsDatabase();
  if (!db) return removed;

  try {
    const tx = db.transaction(STORE_DRAWINGS, "readwrite");
    const store = tx.objectStore(STORE_DRAWINGS);
    const index = store.index("symbol");
    const keys = await idbReq(index.getAllKeys(key));
    for (const k of keys) {
      store.delete(k);
    }
    await waitTx(tx);
    return Math.max(removed, keys.length);
  } catch (error) {
    dbOpenPromise = null;
    setFallbackStatus(error instanceof Error ? error.message : "clear failed");
    return removed;
  }
}

/** Returns total count of saved drawings across all symbols. */
export async function countAllSavedDrawings(): Promise<number> {
  const db = await openDrawingsDatabase();
  if (!db) return memoryDrawings.size;
  try {
    const tx = db.transaction(STORE_DRAWINGS, "readonly");
    return await idbReq(tx.objectStore(STORE_DRAWINGS).count());
  } catch {
    return memoryDrawings.size;
  }
}
