// src/PROFILE_PAGE/JOURNAL_DB.ts
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/JOURNAL_DB.ts — STEP 05 (FILE 03/13)
 * INDEXEDDB ASYNC JOURNAL STORAGE, DAILY NOTES, JSON BACKUP & BROKER CSV ENGINE
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide 100% client-side, schema-versioned local persistence and portable
 *   import/export for the Stock Pulse Trading Journal with zero backend,
 *   zero legacy imports, and zero silent data loss:
 *     - IndexedDB database `stock_pulse_journal_v1` (version 1) with 3 stores:
 *         1) `trades`     (keyPath: `id`, indexes: `entryTimeMs`, `symbol`,
 *                          `strategyId`, `status`)
 *         2) `settings`   (keyPath: `key` -> `"profile"`)
 *         3) `dailyNotes` (keyPath: `dateKey`, IST `YYYY-MM-DD`)
 *     - Graceful in-memory Map fallback with explicit `JournalStorageStatus`
 *       warning flag whenever IndexedDB is unavailable or blocked.
 *     - Full CRUD for trades, profile settings, and daily journal notes,
 *       including idempotent `upsertTradesBulk()` deduplicating by `id` and
 *       deterministic `importHash`.
 *     - Schema-validated JSON backup/restore (`trades + settings + dailyNotes`)
 *       and RFC-4180 CSV export + flexible broker CSV parser (auto column
 *       detection, FIFO fill pairing, unmatched open-position reporting,
 *       Futures rejection with warning, and deterministic duplicate detection).
 *     - Read-only `getLegacyLocalStorageCount()` (never deletes legacy keys).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Contracts & guards from `./JOURNAL_TYPES`; `calculateTradeCharges`
 *              and `computeTradeRMultiple` from `./INDIA_CHARGES_CALC`.
 *   - Exports: `JOURNAL_DB_NAME`, `JOURNAL_DB_VERSION`, `JournalStorageStatus`,
 *              `BulkUpsertResult`, `JsonImportResult`, `CsvColumnField`,
 *              `CsvColumnMapping`, `CsvUnmatchedPosition`, `CsvParsedTradeRow`,
 *              `CsvParseResult`, `DEFAULT_CSV_COLUMN_MAP`,
 *              `getJournalStorageStatus`, `generateTradeId`,
 *              `computeTradeImportHash`, `listTrades`, `upsertTrade`,
 *              `upsertTradesBulk`, `deleteTrade`, `deleteTradesBulk`,
 *              `clearAllTrades`, `loadProfileSettings`, `saveProfileSettings`,
 *              `getDailyNote`, `upsertDailyNote`, `listDailyNotes`,
 *              `deleteDailyNote`, `exportTradesJson`, `importTradesJson`,
 *              `exportTradesCsv`, `parseCsvRows`, `detectCsvColumnMapping`,
 *              `parseBrokerCsv`, `getLegacyLocalStorageCount`.
 *   - State:   Cached `IDBDatabase` promise, in-memory fallback Maps (only
 *              active when IndexedDB fails), and `storageStatus` snapshot.
 *
 * Connected Modules:
 *   - Upstream:   `JOURNAL_TYPES.ts` (01/13), `INDIA_CHARGES_CALC.ts` (02/13).
 *   - Downstream: `PNL_CALENDAR.tsx` (07/13), `IMPORT_PREVIEW_MODAL.tsx` (10/13),
 *                 `PROFILE_PAGE.tsx` (11/13), and `index.ts` (13/13).
 * ============================================================================
 */

import { calculateTradeCharges } from "./INDIA_CHARGES_CALC";
import {
  createDefaultTraderProfileSettings,
  createZeroChargesBreakdown,
  isDailyBias,
  isEmotionTag,
  isInstrumentType,
  isMistakeTag,
  isTradeGrade,
  isTradeSide,
  isTradeStatus,
  isTradingStyle,
  isValidIstDateKey,
  isValidMoodRating,
  JOURNAL_SCHEMA_VERSION,
  normalizeCanonicalSymbol,
  type ChecklistItem,
  type DailyJournalNote,
  type EmotionTag,
  type InstrumentType,
  type JournalBackupPayload,
  type JournalTradeRecord,
  type MistakeTag,
  type TradeChargesBreakdown,
  type TraderProfileSettings,
  type TradeSide,
  type TradeStatus,
} from "./JOURNAL_TYPES";

export const JOURNAL_DB_NAME = "stock_pulse_journal_v1" as const;
export const JOURNAL_DB_VERSION = 1 as const;

const STORE_TRADES = "trades" as const;
const STORE_SETTINGS = "settings" as const;
const STORE_DAILY_NOTES = "dailyNotes" as const;
const PROFILE_SETTINGS_KEY = "profile" as const;

const LEGACY_LOCALSTORAGE_KEYS: readonly string[] = Object.freeze([
  "stock_pulse_journal",
  "sp_journal_trades",
  "stockJournal",
  "trade_journal",
  "journal_trades",
]);

export interface JournalStorageStatus {
  readonly backend: "indexeddb" | "memory-fallback";
  readonly available: boolean;
  readonly warningMessage: string | null;
}

export interface BulkUpsertResult {
  readonly inserted: number;
  readonly updated: number;
  readonly skippedDuplicates: number;
  readonly totalProcessed: number;
}

export interface JsonImportResult {
  readonly tradesInserted: number;
  readonly tradesUpdated: number;
  readonly tradesSkipped: number;
  readonly notesImported: number;
  readonly settingsImported: boolean;
  readonly warnings: readonly string[];
}

export type CsvColumnField =
  | "date"
  | "symbol"
  | "side"
  | "qty"
  | "price"
  | "charges"
  | "orderType";

export interface CsvColumnMapping {
  readonly date: string;
  readonly symbol: string;
  readonly side: string;
  readonly qty: string;
  readonly price: string;
  readonly charges: string;
  readonly orderType: string;
}

export interface CsvUnmatchedPosition {
  readonly symbol: string;
  readonly instrumentType: InstrumentType;
  readonly side: TradeSide;
  readonly remainingQty: number;
  readonly avgPrice: number;
  readonly firstEntryTimeMs: number;
}

export interface CsvParsedTradeRow {
  readonly trade: JournalTradeRecord;
  readonly isDuplicate: boolean;
  readonly sourceRowNumbers: readonly number[];
}

export interface CsvParseResult {
  readonly headers: readonly string[];
  readonly appliedMapping: CsvColumnMapping;
  readonly rows: readonly CsvParsedTradeRow[];
  readonly duplicateCount: number;
  readonly skippedFuturesCount: number;
  readonly warnings: readonly string[];
  readonly unmatchedOpenPositions: readonly CsvUnmatchedPosition[];
}

export const DEFAULT_CSV_COLUMN_MAP: CsvColumnMapping = Object.freeze({
  date: "Date",
  symbol: "Symbol",
  side: "Side",
  qty: "Qty",
  price: "Price",
  charges: "Charges",
  orderType: "OrderType",
});

interface StoredSettingsEntry {
  readonly key: string;
  readonly value: TraderProfileSettings;
}

let dbOpenPromise: Promise<IDBDatabase | null> | null = null;
let storageStatus: JournalStorageStatus = {
  backend: "indexeddb",
  available: true,
  warningMessage: null,
};

const memoryTrades = new Map<string, JournalTradeRecord>();
const memoryDailyNotes = new Map<string, DailyJournalNote>();
let memorySettings: TraderProfileSettings | null = null;

/** Returns current storage backend health and fallback warning if any. */
export function getJournalStorageStatus(): JournalStorageStatus {
  return { ...storageStatus };
}

function setFallbackStatus(reason: string): void {
  storageStatus = {
    backend: "memory-fallback",
    available: false,
    warningMessage: `IndexedDB unavailable (${reason}). Journal changes are kept in session memory only — export JSON backup before closing this tab.`,
  };
}

function openJournalDatabase(): Promise<IDBDatabase | null> {
  if (dbOpenPromise) return dbOpenPromise;

  const idbFactory =
    typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined;

  if (!idbFactory) {
    setFallbackStatus("browser does not expose IndexedDB");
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
      const request = idbFactory.open(JOURNAL_DB_NAME, JOURNAL_DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_TRADES)) {
          const tradeStore = db.createObjectStore(STORE_TRADES, {
            keyPath: "id",
          });
          tradeStore.createIndex("entryTimeMs", "entryTimeMs", {
            unique: false,
          });
          tradeStore.createIndex("symbol", "symbol", { unique: false });
          tradeStore.createIndex("strategyId", "strategyId", { unique: false });
          tradeStore.createIndex("status", "status", { unique: false });
        }

        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
        }

        if (!db.objectStoreNames.contains(STORE_DAILY_NOTES)) {
          db.createObjectStore(STORE_DAILY_NOTES, { keyPath: "dateKey" });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          // Close late connection opened after onblocked/error fallback so we never leak handles.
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
        const errMsg = request.error?.message || "open request failed";
        setFallbackStatus(errMsg);
        settle(null, true);
      };

      request.onblocked = () => {
        setFallbackStatus("database open blocked by another tab");
        settle(null, true);
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : "unknown error";
      setFallbackStatus(msg);
      settle(null, true);
    }
  });

  dbOpenPromise = openPromise;
  return openPromise;
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/** Generates a collision-resistant client-side trade identifier. */
export function generateTradeId(): string {
  if (
    typeof globalThis !== "undefined" &&
    globalThis.crypto &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return `trd_${globalThis.crypto.randomUUID()}`;
  }
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `trd_${ts}_${rand}`;
}

/** Deterministic FNV-1a 32-bit hex hash (safe in non-HTTPS/mobile contexts). */
function fnv1aHex(payload: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Computes a deterministic import fingerprint for idempotent CSV/JSON dedupe.
 */
export function computeTradeImportHash(parts: {
  readonly symbol: string;
  readonly instrumentType: InstrumentType;
  readonly side: TradeSide;
  readonly entryTimeMs: number;
  readonly exitTimeMs?: number;
  readonly entryPrice: number;
  readonly exitPrice?: number;
  readonly qty: number;
  readonly occurrenceIndex?: number;
}): string {
  const canonical = [
    normalizeCanonicalSymbol(parts.symbol),
    parts.instrumentType,
    parts.side,
    Math.round(parts.entryTimeMs),
    parts.exitTimeMs !== undefined ? Math.round(parts.exitTimeMs) : "OPEN",
    parts.entryPrice.toFixed(4),
    parts.exitPrice !== undefined ? parts.exitPrice.toFixed(4) : "NONE",
    parts.qty.toFixed(4),
    ...(parts.occurrenceIndex !== undefined && parts.occurrenceIndex > 0
      ? [`occ:${parts.occurrenceIndex}`]
      : []),
  ].join("|");
  return `h_${fnv1aHex(canonical)}_${fnv1aHex(canonical.split("").reverse().join(""))}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readFinite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function sanitizeCharges(raw: unknown): TradeChargesBreakdown {
  if (!isRecord(raw)) return createZeroChargesBreakdown();
  const brokerage = Math.max(0, readFinite(raw.brokerage) ?? 0);
  const stt = Math.max(0, readFinite(raw.stt) ?? 0);
  const exchangeTxn = Math.max(0, readFinite(raw.exchangeTxn) ?? 0);
  const sebiFee = Math.max(0, readFinite(raw.sebiFee) ?? 0);
  const stampDuty = Math.max(0, readFinite(raw.stampDuty) ?? 0);
  const gst = Math.max(0, readFinite(raw.gst) ?? 0);
  const componentSum =
    Math.round((brokerage + stt + exchangeTxn + sebiFee + stampDuty + gst) * 100) /
    100;
  const rawTotal = readFinite(raw.totalCharges);
  const totalCharges = Math.max(
    componentSum,
    rawTotal !== undefined && rawTotal >= 0 ? rawTotal : componentSum,
  );
  return {
    brokerage,
    stt,
    exchangeTxn,
    sebiFee,
    stampDuty,
    gst,
    totalCharges,
  };
}

function sanitizeTradeRecord(raw: unknown): JournalTradeRecord | null {
  if (!isRecord(raw)) return null;
  const symbol =
    typeof raw.symbol === "string" ? normalizeCanonicalSymbol(raw.symbol) : "";
  if (!symbol) return null;
  if (!isInstrumentType(raw.instrumentType)) return null;
  if (!isTradeSide(raw.side)) return null;
  if (!isTradeStatus(raw.status)) return null;

  const entryTimeMs = readFinite(raw.entryTimeMs);
  const entryPrice = readFinite(raw.entryPrice);
  const qty = readFinite(raw.qty);
  if (
    entryTimeMs === undefined ||
    entryTimeMs <= 0 ||
    entryPrice === undefined ||
    entryPrice < 0 ||
    qty === undefined ||
    qty <= 0
  ) {
    return null;
  }

  const now = Date.now();
  const id =
    typeof raw.id === "string" && raw.id.trim().length > 0
      ? raw.id.trim()
      : generateTradeId();
  const exitTimeMs = readFinite(raw.exitTimeMs);
  const exitPrice = readFinite(raw.exitPrice);
  const stopLoss = readFinite(raw.stopLoss);
  const target = readFinite(raw.target);
  const optionStrike = readFinite(raw.optionStrike);
  const optionExpiry =
    typeof raw.optionExpiry === "string" && raw.optionExpiry.trim().length > 0
      ? raw.optionExpiry.trim()
      : undefined;

  const charges = sanitizeCharges(raw.charges);
  const grossPnl = readFinite(raw.grossPnl);
  const netPnl = readFinite(raw.netPnl);
  const rMultiple = readFinite(raw.rMultiple);
  const mae = readFinite(raw.mae);
  const mfe = readFinite(raw.mfe);

  const emotionsBefore: EmotionTag[] = Array.isArray(raw.emotionsBefore)
    ? Array.from(new Set(raw.emotionsBefore.filter(isEmotionTag)))
    : [];
  const emotionsAfter: EmotionTag[] = Array.isArray(raw.emotionsAfter)
    ? Array.from(new Set(raw.emotionsAfter.filter(isEmotionTag)))
    : [];
  const mistakes: MistakeTag[] = Array.isArray(raw.mistakes)
    ? Array.from(new Set(raw.mistakes.filter(isMistakeTag)))
    : [];
  const checklistPassedIds: string[] = Array.isArray(raw.checklistPassedIds)
    ? Array.from(
        new Set(
          raw.checklistPassedIds
            .filter(
              (item): item is string =>
                typeof item === "string" && item.trim().length > 0,
            )
            .map((item) => item.trim()),
        ),
      )
    : [];

  const createdAtMs = readFinite(raw.createdAtMs) ?? now;
  const updatedAtMs = readFinite(raw.updatedAtMs) ?? now;

  const base: JournalTradeRecord = {
    id,
    symbol,
    instrumentType: raw.instrumentType,
    side: raw.side,
    status: raw.status,
    entryTimeMs,
    entryPrice,
    qty,
    charges,
    emotionsBefore,
    emotionsAfter,
    mistakes,
    checklistPassedIds,
    notes: typeof raw.notes === "string" ? raw.notes : "",
    lessonLearned: typeof raw.lessonLearned === "string" ? raw.lessonLearned : "",
    createdAtMs,
    updatedAtMs,
    ...(optionStrike !== undefined && optionStrike > 0 ? { optionStrike } : {}),
    ...(optionExpiry ? { optionExpiry } : {}),
    ...(exitTimeMs !== undefined && exitTimeMs >= entryTimeMs ? { exitTimeMs } : {}),
    ...(exitPrice !== undefined && exitPrice >= 0 ? { exitPrice } : {}),
    ...(stopLoss !== undefined && stopLoss >= 0 ? { stopLoss } : {}),
    ...(target !== undefined && target >= 0 ? { target } : {}),
    ...(grossPnl !== undefined ? { grossPnl } : {}),
    ...(netPnl !== undefined ? { netPnl } : {}),
    ...(rMultiple !== undefined ? { rMultiple } : {}),
    ...(mae !== undefined ? { mae } : {}),
    ...(mfe !== undefined ? { mfe } : {}),
    ...(typeof raw.strategyId === "string" && raw.strategyId.trim().length > 0
      ? { strategyId: raw.strategyId.trim() }
      : {}),
    ...(typeof raw.customSetupTag === "string" && raw.customSetupTag.trim().length > 0
      ? { customSetupTag: raw.customSetupTag.trim() }
      : {}),
    ...(isTradeGrade(raw.grade) ? { grade: raw.grade } : {}),
    ...(typeof raw.importHash === "string" && raw.importHash.trim().length > 0
      ? { importHash: raw.importHash.trim() }
      : {}),
  };

  return base;
}

function sanitizeSettings(raw: unknown): TraderProfileSettings {
  const defaults = createDefaultTraderProfileSettings();
  if (!isRecord(raw)) return defaults;

  const checklist: ChecklistItem[] = Array.isArray(raw.defaultChecklistItems)
    ? raw.defaultChecklistItems
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .map((item, idx) => ({
          id:
            typeof item.id === "string" && item.id.trim()
              ? item.id.trim()
              : `chk_custom_${idx + 1}`,
          label: typeof item.label === "string" ? item.label.trim() : "",
          required: Boolean(item.required),
        }))
        .filter((item) => item.label.length > 0)
    : [...defaults.defaultChecklistItems];

  const startingCapitalInr = readFinite(raw.startingCapitalInr);
  const maxDailyLossInr = readFinite(raw.maxDailyLossInr);
  const maxTradesPerDay = readFinite(raw.maxTradesPerDay);
  const defaultRiskPct = readFinite(raw.defaultRiskPct);
  const brokeragePerOrderInr = readFinite(raw.brokeragePerOrderInr);

  return {
    displayName: typeof raw.displayName === "string" ? raw.displayName.trim() : "",
    tradingStyle: isTradingStyle(raw.tradingStyle)
      ? raw.tradingStyle
      : defaults.tradingStyle,
    startingCapitalInr:
      startingCapitalInr !== undefined && startingCapitalInr > 0
        ? startingCapitalInr
        : defaults.startingCapitalInr,
    maxDailyLossInr:
      maxDailyLossInr !== undefined && maxDailyLossInr >= 0
        ? maxDailyLossInr
        : defaults.maxDailyLossInr,
    maxTradesPerDay:
      maxTradesPerDay !== undefined && maxTradesPerDay >= 1
        ? Math.floor(maxTradesPerDay)
        : defaults.maxTradesPerDay,
    defaultRiskPct:
      defaultRiskPct !== undefined && defaultRiskPct > 0 && defaultRiskPct <= 100
        ? defaultRiskPct
        : defaults.defaultRiskPct,
    brokeragePerOrderInr:
      brokeragePerOrderInr !== undefined && brokeragePerOrderInr >= 0
        ? brokeragePerOrderInr
        : defaults.brokeragePerOrderInr,
    defaultChecklistItems: checklist,
    updatedAtMs: readFinite(raw.updatedAtMs) ?? Date.now(),
  };
}

function sanitizeDailyNote(raw: unknown): DailyJournalNote | null {
  if (!isRecord(raw) || !isValidIstDateKey(raw.dateKey)) return null;
  return {
    dateKey: raw.dateKey,
    preMarketBias: isDailyBias(raw.preMarketBias) ? raw.preMarketBias : "NEUTRAL",
    marketSummary: typeof raw.marketSummary === "string" ? raw.marketSummary : "",
    endOfDayLesson: typeof raw.endOfDayLesson === "string" ? raw.endOfDayLesson : "",
    moodRating: isValidMoodRating(raw.moodRating) ? raw.moodRating : 3,
    updatedAtMs: readFinite(raw.updatedAtMs) ?? Date.now(),
  };
}

function sortTradesDesc(
  trades: readonly JournalTradeRecord[],
): JournalTradeRecord[] {
  return [...trades].sort((a, b) => {
    if (b.entryTimeMs !== a.entryTimeMs) return b.entryTimeMs - a.entryTimeMs;
    return b.updatedAtMs - a.updatedAtMs;
  });
}

/** Lists all saved trades ordered newest-first by `entryTimeMs`. */
export async function listTrades(): Promise<JournalTradeRecord[]> {
  const db = await openJournalDatabase();
  if (!db) {
    return sortTradesDesc(Array.from(memoryTrades.values()));
  }

  try {
    const tx = db.transaction(STORE_TRADES, "readonly");
    const store = tx.objectStore(STORE_TRADES);
    const allRaw = await idbRequestToPromise(store.getAll());
    const valid: JournalTradeRecord[] = [];
    for (const item of allRaw) {
      const sanitized = sanitizeTradeRecord(item);
      if (sanitized) valid.push(sanitized);
    }
    return sortTradesDesc(valid);
  } catch (error) {
    dbOpenPromise = null;
    setFallbackStatus(error instanceof Error ? error.message : "read failed");
    return sortTradesDesc(Array.from(memoryTrades.values()));
  }
}

/** Inserts or updates a single trade record. */
export async function upsertTrade(
  trade: JournalTradeRecord,
): Promise<JournalTradeRecord> {
  const sanitized = sanitizeTradeRecord({
    ...trade,
    updatedAtMs: Date.now(),
  });
  if (!sanitized) {
    throw new Error("Invalid journal trade record.");
  }

  const db = await openJournalDatabase();
  if (!db) {
    memoryTrades.set(sanitized.id, sanitized);
    return sanitized;
  }

  try {
    const tx = db.transaction(STORE_TRADES, "readwrite");
    tx.objectStore(STORE_TRADES).put(sanitized);
    await waitForTransaction(tx);
    return sanitized;
  } catch (error) {
    dbOpenPromise = null;
    throw error;
  }
}

/**
 * Bulk upserts trades atomically with deterministic deduplication by `id` and
 * `importHash` (or canonical fingerprint for manual trades).
 */
export async function upsertTradesBulk(
  trades: readonly JournalTradeRecord[],
): Promise<BulkUpsertResult> {
  const db = await openJournalDatabase();
  if (!db) {
    const existingIds = new Set<string>(memoryTrades.keys());
    const existingHashes = new Set<string>();
    for (const t of memoryTrades.values()) {
      if (t.importHash) existingHashes.add(t.importHash);
      existingHashes.add(
        computeTradeImportHash({
          symbol: t.symbol,
          instrumentType: t.instrumentType,
          side: t.side,
          entryTimeMs: t.entryTimeMs,
          exitTimeMs: t.exitTimeMs,
          entryPrice: t.entryPrice,
          exitPrice: t.exitPrice,
          qty: t.qty,
        }),
      );
    }
    let inserted = 0;
    let updated = 0;
    let skippedDuplicates = 0;
    for (const candidate of trades) {
      const sanitized = sanitizeTradeRecord(candidate);
      if (!sanitized) {
        skippedDuplicates += 1;
        continue;
      }
      const hash = sanitized.importHash;
      const isExistingId = existingIds.has(sanitized.id);
      if (!isExistingId && hash && existingHashes.has(hash)) {
        skippedDuplicates += 1;
        continue;
      }
      if (isExistingId) updated += 1;
      else {
        inserted += 1;
        existingIds.add(sanitized.id);
      }
      if (hash) existingHashes.add(hash);
      memoryTrades.set(sanitized.id, sanitized);
    }
    return { inserted, updated, skippedDuplicates, totalProcessed: trades.length };
  }

  try {
    const tx = db.transaction(STORE_TRADES, "readwrite");
    const store = tx.objectStore(STORE_TRADES);
    const allRaw = await idbRequestToPromise(store.getAll());

    const existingIds = new Set<string>();
    const existingHashes = new Set<string>();
    for (const rawItem of allRaw) {
      const existing = sanitizeTradeRecord(rawItem);
      if (!existing) continue;
      existingIds.add(existing.id);
      if (existing.importHash) existingHashes.add(existing.importHash);
      existingHashes.add(
        computeTradeImportHash({
          symbol: existing.symbol,
          instrumentType: existing.instrumentType,
          side: existing.side,
          entryTimeMs: existing.entryTimeMs,
          exitTimeMs: existing.exitTimeMs,
          entryPrice: existing.entryPrice,
          exitPrice: existing.exitPrice,
          qty: existing.qty,
        }),
      );
    }

    const batchHashes = new Set<string>();
    let inserted = 0;
    let updated = 0;
    let skippedDuplicates = 0;

    for (const candidate of trades) {
      const sanitized = sanitizeTradeRecord(candidate);
      if (!sanitized) {
        skippedDuplicates += 1;
        continue;
      }
      const hash = sanitized.importHash;
      const isExistingId = existingIds.has(sanitized.id);
      if (
        !isExistingId &&
        hash &&
        (existingHashes.has(hash) || batchHashes.has(hash))
      ) {
        skippedDuplicates += 1;
        continue;
      }
      if (isExistingId) {
        updated += 1;
      } else {
        inserted += 1;
        existingIds.add(sanitized.id);
      }
      if (hash) {
        batchHashes.add(hash);
        existingHashes.add(hash);
      }
      store.put(sanitized);
    }

    await waitForTransaction(tx);
    return {
      inserted,
      updated,
      skippedDuplicates,
      totalProcessed: trades.length,
    };
  } catch (error) {
    dbOpenPromise = null;
    throw error;
  }
}

/** Deletes a single trade by `id`. */
export async function deleteTrade(id: string): Promise<void> {
  const trimmed = id.trim();
  if (!trimmed) return;

  const db = await openJournalDatabase();
  if (!db) {
    memoryTrades.delete(trimmed);
    return;
  }

  try {
    const tx = db.transaction(STORE_TRADES, "readwrite");
    tx.objectStore(STORE_TRADES).delete(trimmed);
    await waitForTransaction(tx);
  } catch (error) {
    dbOpenPromise = null;
    throw error;
  }
}

/** Deletes multiple trades in a single IndexedDB transaction. */
export async function deleteTradesBulk(ids: readonly string[]): Promise<number> {
  const uniqueIds = Array.from(
    new Set(ids.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) return 0;

  const db = await openJournalDatabase();
  if (!db) {
    for (const id of uniqueIds) memoryTrades.delete(id);
    return uniqueIds.length;
  }

  try {
    const tx = db.transaction(STORE_TRADES, "readwrite");
    const store = tx.objectStore(STORE_TRADES);
    for (const id of uniqueIds) store.delete(id);
    await waitForTransaction(tx);
    return uniqueIds.length;
  } catch (error) {
    dbOpenPromise = null;
    throw error;
  }
}

/** Clears all trades from the `trades` store (preserves profile settings and daily notes). */
export async function clearAllTrades(): Promise<void> {
  const db = await openJournalDatabase();
  if (!db) {
    memoryTrades.clear();
    return;
  }

  try {
    const tx = db.transaction(STORE_TRADES, "readwrite");
    tx.objectStore(STORE_TRADES).clear();
    await waitForTransaction(tx);
  } catch (error) {
    dbOpenPromise = null;
    throw error;
  }
}

/** Loads trader profile settings or returns clean empty-name defaults. */
export async function loadProfileSettings(): Promise<TraderProfileSettings> {
  const db = await openJournalDatabase();
  if (!db) {
    return memorySettings ?? createDefaultTraderProfileSettings();
  }

  try {
    const tx = db.transaction(STORE_SETTINGS, "readonly");
    const entry = (await idbRequestToPromise(
      tx.objectStore(STORE_SETTINGS).get(PROFILE_SETTINGS_KEY),
    )) as StoredSettingsEntry | undefined;
    if (!entry) return createDefaultTraderProfileSettings();
    return sanitizeSettings(entry.value);
  } catch (error) {
    dbOpenPromise = null;
    setFallbackStatus(error instanceof Error ? error.message : "settings read failed");
    return memorySettings ?? createDefaultTraderProfileSettings();
  }
}

/** Persists trader profile settings. */
export async function saveProfileSettings(
  settings: TraderProfileSettings,
): Promise<TraderProfileSettings> {
  const sanitized = sanitizeSettings({
    ...settings,
    updatedAtMs: Date.now(),
  });

  const db = await openJournalDatabase();
  if (!db) {
    memorySettings = sanitized;
    return sanitized;
  }

  try {
    const tx = db.transaction(STORE_SETTINGS, "readwrite");
    const entry: StoredSettingsEntry = {
      key: PROFILE_SETTINGS_KEY,
      value: sanitized,
    };
    tx.objectStore(STORE_SETTINGS).put(entry);
    await waitForTransaction(tx);
    return sanitized;
  } catch (error) {
    dbOpenPromise = null;
    throw error;
  }
}

/** Retrieves a daily journal review note for an IST date key (`YYYY-MM-DD`). */
export async function getDailyNote(
  dateKey: string,
): Promise<DailyJournalNote | null> {
  if (!isValidIstDateKey(dateKey)) return null;

  const db = await openJournalDatabase();
  if (!db) {
    return memoryDailyNotes.get(dateKey) ?? null;
  }

  try {
    const tx = db.transaction(STORE_DAILY_NOTES, "readonly");
    const raw = await idbRequestToPromise(
      tx.objectStore(STORE_DAILY_NOTES).get(dateKey),
    );
    return sanitizeDailyNote(raw);
  } catch (error) {
    dbOpenPromise = null;
    setFallbackStatus(error instanceof Error ? error.message : "note read failed");
    return memoryDailyNotes.get(dateKey) ?? null;
  }
}

/** Inserts or updates a daily journal review note. */
export async function upsertDailyNote(
  note: DailyJournalNote,
): Promise<DailyJournalNote> {
  const sanitized = sanitizeDailyNote({
    ...note,
    updatedAtMs: Date.now(),
  });
  if (!sanitized) {
    throw new Error("Invalid daily journal note or IST dateKey.");
  }

  const db = await openJournalDatabase();
  if (!db) {
    memoryDailyNotes.set(sanitized.dateKey, sanitized);
    return sanitized;
  }

  try {
    const tx = db.transaction(STORE_DAILY_NOTES, "readwrite");
    tx.objectStore(STORE_DAILY_NOTES).put(sanitized);
    await waitForTransaction(tx);
    return sanitized;
  } catch (error) {
    dbOpenPromise = null;
    throw error;
  }
}

/** Lists all saved daily journal review notes ordered newest-first. */
export async function listDailyNotes(): Promise<DailyJournalNote[]> {
  const db = await openJournalDatabase();
  if (!db) {
    return Array.from(memoryDailyNotes.values()).sort((a, b) =>
      b.dateKey.localeCompare(a.dateKey),
    );
  }

  try {
    const tx = db.transaction(STORE_DAILY_NOTES, "readonly");
    const rawNotes = await idbRequestToPromise(
      tx.objectStore(STORE_DAILY_NOTES).getAll(),
    );
    const notes: DailyJournalNote[] = [];
    for (const raw of rawNotes) {
      const sanitized = sanitizeDailyNote(raw);
      if (sanitized) notes.push(sanitized);
    }
    return notes.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  } catch (error) {
    dbOpenPromise = null;
    setFallbackStatus(error instanceof Error ? error.message : "notes read failed");
    return Array.from(memoryDailyNotes.values()).sort((a, b) =>
      b.dateKey.localeCompare(a.dateKey),
    );
  }
}

/** Deletes a daily journal review note by IST date key. */
export async function deleteDailyNote(dateKey: string): Promise<void> {
  if (!isValidIstDateKey(dateKey)) return;

  const db = await openJournalDatabase();
  if (!db) {
    memoryDailyNotes.delete(dateKey);
    return;
  }

  try {
    const tx = db.transaction(STORE_DAILY_NOTES, "readwrite");
    tx.objectStore(STORE_DAILY_NOTES).delete(dateKey);
    await waitForTransaction(tx);
  } catch (error) {
    dbOpenPromise = null;
    throw error;
  }
}
/**
 * Exports full journal snapshot (settings, trades, and dailyNotes) as formatted
 * JSON backup string.
 */
export async function exportTradesJson(): Promise<string> {
  const [settings, trades, dailyNotes] = await Promise.all([
    loadProfileSettings(),
    listTrades(),
    listDailyNotes(),
  ]);

  const payload: JournalBackupPayload = {
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    exportedAtMs: Date.now(),
    settings,
    trades,
    dailyNotes,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Validates and imports a JSON journal backup (full payload or bare trade
 * array), deduplicating trades by `id` / `importHash` and restoring `dailyNotes`
 * and `settings` when present.
 */
export async function importTradesJson(raw: string): Promise<JsonImportResult> {
  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON file: unable to parse backup payload.");
  }

  let rawTrades: unknown[] = [];
  let rawNotes: unknown[] = [];
  let pendingSettings: TraderProfileSettings | null = null;

  if (Array.isArray(parsed)) {
    rawTrades = parsed;
  } else if (isRecord(parsed)) {
    const hasKnownKey =
      Array.isArray(parsed.trades) ||
      Array.isArray(parsed.dailyNotes) ||
      isRecord(parsed.settings);
    if (!hasKnownKey) {
      throw new Error(
        "Unrecognized backup JSON format: expected trades, dailyNotes, or settings.",
      );
    }
    if (
      parsed.schemaVersion !== undefined &&
      parsed.schemaVersion !== JOURNAL_SCHEMA_VERSION
    ) {
      throw new Error(
        `Unsupported backup schemaVersion (${String(parsed.schemaVersion)}). Expected ${JOURNAL_SCHEMA_VERSION}.`,
      );
    }
    if (Array.isArray(parsed.trades)) {
      rawTrades = parsed.trades;
    }
    if (Array.isArray(parsed.dailyNotes)) {
      rawNotes = parsed.dailyNotes;
    }
    if (isRecord(parsed.settings)) {
      pendingSettings = sanitizeSettings(parsed.settings);
    }
  } else {
    throw new Error("Backup JSON must be an object or trade array.");
  }

  const validTrades: JournalTradeRecord[] = [];
  let invalidTradeCount = 0;

  for (const item of rawTrades) {
    const sanitized = sanitizeTradeRecord(item);
    if (!sanitized) {
      invalidTradeCount += 1;
      continue;
    }
    validTrades.push(sanitized);
  }

  if (invalidTradeCount > 0) {
    warnings.push(
      `Skipped ${invalidTradeCount} invalid or unsupported (e.g. Futures) trade row(s).`,
    );
  }

  const validNotes: DailyJournalNote[] = [];
  let invalidNoteCount = 0;
  for (const item of rawNotes) {
    const note = sanitizeDailyNote(item);
    if (!note) {
      invalidNoteCount += 1;
      continue;
    }
    validNotes.push(note);
  }
  if (invalidNoteCount > 0) {
    warnings.push(`Skipped ${invalidNoteCount} invalid daily note row(s).`);
  }

  const bulkResult = await upsertTradesBulk(validTrades);

  let notesImported = 0;
  for (const note of validNotes) {
    await upsertDailyNote(note);
    notesImported += 1;
  }

  let settingsImported = false;
  if (pendingSettings) {
    await saveProfileSettings(pendingSettings);
    settingsImported = true;
  }

  return {
    tradesInserted: bulkResult.inserted,
    tradesUpdated: bulkResult.updated,
    tradesSkipped: bulkResult.skippedDuplicates + invalidTradeCount,
    notesImported,
    settingsImported,
    warnings,
  };
}

function escapeCsvCell(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return "";
  let str = String(value);
  // Neutralize spreadsheet formula injection on string cells only (keep numeric P&L/R untouched).
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function safeIsoString(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  try {
    return new Date(ms).toISOString();
  } catch {
    return "";
  }
}

/**
 * Exports journal trades to an RFC-4180 CSV string suitable for spreadsheets
 * or re-import.
 */
export async function exportTradesCsv(
  trades?: readonly JournalTradeRecord[],
): Promise<string> {
  const rows = trades ? [...trades] : await listTrades();
  const header = [
    "id",
    "entryTimeIso",
    "exitTimeIso",
    "symbol",
    "instrumentType",
    "side",
    "status",
    "qty",
    "entryPrice",
    "exitPrice",
    "stopLoss",
    "target",
    "grossPnl",
    "totalCharges",
    "netPnl",
    "rMultiple",
    "strategyId",
    "customSetupTag",
    "grade",
    "emotionsBefore",
    "emotionsAfter",
    "mistakes",
    "notes",
    "lessonLearned",
  ];

  const lines: string[] = [header.join(",")];
  for (const t of rows) {
    lines.push(
      [
        t.id,
        safeIsoString(t.entryTimeMs),
        safeIsoString(t.exitTimeMs),
        t.symbol,
        t.instrumentType,
        t.side,
        t.status,
        t.qty,
        t.entryPrice,
        t.exitPrice ?? "",
        t.stopLoss ?? "",
        t.target ?? "",
        t.grossPnl ?? "",
        t.charges.totalCharges,
        t.netPnl ?? "",
        t.rMultiple ?? "",
        t.strategyId ?? "",
        t.customSetupTag ?? "",
        t.grade ?? "",
        t.emotionsBefore.join("|"),
        t.emotionsAfter.join("|"),
        t.mistakes.join("|"),
        t.notes,
        t.lessonLearned,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}

/**
 * RFC-4180 compliant CSV parser handling quoted fields, embedded commas,
 * escaped quotes (`""`), and CRLF/LF line endings.
 */
export function parseCsvRows(csvText: string): {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
} {
  const cleaned = csvText.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === undefined) continue;

    if (inQuotes) {
      if (ch === '"') {
        const next = cleaned[i + 1];
        if (next === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"' && currentField.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField.trim());
      currentField = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleaned[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        records.push(currentRow);
      }
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
      records.push(currentRow);
    }
  }

  const firstRow = records[0] ?? [];
  const dataRows = records.slice(1);
  return {
    headers: firstRow,
    rows: dataRows,
  };
}

function normalizeHeaderToken(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchHeaderCandidate(
  headers: readonly string[],
  patterns: readonly string[],
  claimed: Set<string>,
): string {
  const normalizedMap = headers
    .filter((raw) => !claimed.has(raw))
    .map((raw) => ({
      raw,
      norm: normalizeHeaderToken(raw),
    }));

  for (const pat of patterns) {
    const exact = normalizedMap.find((h) => h.norm === pat);
    if (exact) {
      claimed.add(exact.raw);
      return exact.raw;
    }
  }
  for (const pat of patterns) {
    const partial = normalizedMap.find((h) => h.norm.includes(pat));
    if (partial) {
      claimed.add(partial.raw);
      return partial.raw;
    }
  }
  return "";
}

/**
 * Auto-detects column mapping for Upstox tradebooks and generic broker CSVs.
 */
export function detectCsvColumnMapping(
  headers: readonly string[],
): CsvColumnMapping {
  const claimed = new Set<string>();
  const orderType = matchHeaderCandidate(
    headers,
    ["instrumenttype", "ordertype", "product", "segment", "series", "category"],
    claimed,
  );
  const symbol = matchHeaderCandidate(
    headers,
    ["tradingsymbol", "symbol", "scripname", "scrip", "instrument", "stock"],
    claimed,
  );
  const side = matchHeaderCandidate(
    headers,
    ["transactiontype", "tradetype", "buysell", "side", "action"],
    claimed,
  );
  const qty = matchHeaderCandidate(
    headers,
    ["quantity", "qty", "filledqty", "filledquantity", "shares", "lots"],
    claimed,
  );
  const price = matchHeaderCandidate(
    headers,
    [
      "entryprice",
      "tradeprice",
      "averageprice",
      "avgprice",
      "executionprice",
      "price",
    ],
    claimed,
  );
  const charges = matchHeaderCandidate(
    headers,
    ["totalcharges", "charges", "brokerage", "fees", "taxes"],
    claimed,
  );
  const date = matchHeaderCandidate(
    headers,
    [
      "entrytimeiso",
      "executiontime",
      "orderexecutiontime",
      "tradedate",
      "tradetime",
      "timestamp",
      "datetime",
      "date",
      "time",
    ],
    claimed,
  );
  return { date, symbol, side, qty, price, charges, orderType };
}

function parseNumericCell(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[₹,\s]/g, "").trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildValidatedIstMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  min: number,
  sec: number,
): number | null {
  const dateKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (!isValidIstDateKey(dateKey)) return null;
  if (hour < 0 || hour > 23 || min < 0 || min > 59 || sec < 0 || sec > 59) {
    return null;
  }
  const iso = `${dateKey}T${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}+05:30`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function parseBrokerDateMs(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Handle DD-MM-YYYY or DD/MM/YYYY with optional HH:MM(:SS) in IST (+05:30).
  const dmyMatch =
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
      trimmed,
    );
  if (dmyMatch) {
    return buildValidatedIstMs(
      Number(dmyMatch[3]),
      Number(dmyMatch[2]),
      Number(dmyMatch[1]),
      dmyMatch[4] ? Number(dmyMatch[4]) : 9,
      dmyMatch[5] ? Number(dmyMatch[5]) : 15,
      dmyMatch[6] ? Number(dmyMatch[6]) : 0,
    );
  }

  // Handle YYYY-MM-DD (optional wall-clock time without explicit timezone) in IST (+05:30).
  const ymdMatch =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
      trimmed,
    );
  if (ymdMatch) {
    return buildValidatedIstMs(
      Number(ymdMatch[1]),
      Number(ymdMatch[2]),
      Number(ymdMatch[3]),
      ymdMatch[4] ? Number(ymdMatch[4]) : 9,
      ymdMatch[5] ? Number(ymdMatch[5]) : 15,
      ymdMatch[6] ? Number(ymdMatch[6]) : 0,
    );
  }

  const direct = Date.parse(trimmed);
  return Number.isFinite(direct) ? direct : null;
}

function classifyInstrumentFromCsv(
  symbol: string,
  orderTypeRaw: string,
): InstrumentType | "FUTURES_UNSUPPORTED" {
  const symUpper = symbol.toUpperCase();
  const typeUpper = orderTypeRaw.toUpperCase();
  const combined = `${symUpper} ${typeUpper}`;

  if (
    /\bFUT(IDX|STK|CUR|COM)?\b/.test(combined) ||
    symUpper.endsWith("FUT") ||
    typeUpper.includes("FUTURE")
  ) {
    return "FUTURES_UNSUPPORTED";
  }

  if (typeUpper === "OPTION_CE" || /\bCE\b/.test(symUpper) || /\d+CE$/.test(symUpper)) {
    return "OPTION_CE";
  }
  if (typeUpper === "OPTION_PE" || /\bPE\b/.test(symUpper) || /\d+PE$/.test(symUpper)) {
    return "OPTION_PE";
  }
  if (
    typeUpper === "EQUITY_DELIVERY" ||
    typeUpper.includes("CNC") ||
    typeUpper.includes("DELIVERY") ||
    typeUpper === "D"
  ) {
    return "EQUITY_DELIVERY";
  }
  return "EQUITY_INTRADAY";
}

function parseSideFromCsv(raw: string | undefined): TradeSide | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "B" || upper === "BUY" || upper === "LONG") return "LONG";
  if (upper === "S" || upper === "SELL" || upper === "SHORT") return "SHORT";
  return null;
}

interface ParsedExecutionFill {
  readonly rowNumber: number;
  readonly timeMs: number;
  readonly symbol: string;
  readonly instrumentType: InstrumentType;
  readonly side: TradeSide;
  readonly qty: number;
  readonly price: number;
  readonly explicitCharges: number | null;
}

interface OpenFillLot {
  readonly rowNumber: number;
  readonly timeMs: number;
  readonly symbol: string;
  readonly instrumentType: InstrumentType;
  readonly side: TradeSide;
  remainingQty: number;
  readonly price: number;
  readonly explicitChargesPerUnit: number | null;
}

/**
 * Parses generic or Upstox-style broker tradebook CSV into previewable
 * `JournalTradeRecord` rows using FIFO execution pairing, deterministic
 * `importHash` duplicate detection, Futures filtering, and unmatched
 * open-position reporting.
 */
export function parseBrokerCsv(
  csvText: string,
  columnMap?: Partial<CsvColumnMapping>,
  existingTrades: readonly JournalTradeRecord[] = [],
  brokeragePerOrderInr: number = 20,
): CsvParseResult {
  const { headers, rows } = parseCsvRows(csvText);
  const detected = detectCsvColumnMapping(headers);
  const appliedMapping: CsvColumnMapping = {
    date: columnMap?.date ?? detected.date,
    symbol: columnMap?.symbol ?? detected.symbol,
    side: columnMap?.side ?? detected.side,
    qty: columnMap?.qty ?? detected.qty,
    price: columnMap?.price ?? detected.price,
    charges: columnMap?.charges ?? detected.charges,
    orderType: columnMap?.orderType ?? detected.orderType,
  };

  const warnings: string[] = [];
  const headerIndex = new Map<string, number>();
  headers.forEach((h, idx) => {
    if (!headerIndex.has(h)) {
      headerIndex.set(h, idx);
    }
  });

  const colIdx = (colName: string): number =>
    colName ? (headerIndex.get(colName) ?? -1) : -1;

  const dateIdx = colIdx(appliedMapping.date);
  const symbolIdx = colIdx(appliedMapping.symbol);
  const sideIdx = colIdx(appliedMapping.side);
  const qtyIdx = colIdx(appliedMapping.qty);
  const priceIdx = colIdx(appliedMapping.price);
  const chargesIdx = colIdx(appliedMapping.charges);
  const orderTypeIdx = colIdx(appliedMapping.orderType);

  if (symbolIdx < 0 || qtyIdx < 0 || priceIdx < 0) {
    warnings.push(
      "Required columns (Symbol, Qty, Price) could not be resolved. Adjust the column mapping dropdowns.",
    );
    return {
      headers,
      appliedMapping,
      rows: [],
      duplicateCount: 0,
      skippedFuturesCount: 0,
      warnings,
      unmatchedOpenPositions: [],
    };
  }

  if (sideIdx < 0) {
    warnings.push(
      "Side/Buy-Sell column was not mapped; rows defaulted to LONG (verify column mapping before importing).",
    );
  }
  const fallbackTimeMs = Date.now();
  if (dateIdx < 0) {
    warnings.push(
      "Date/Time column was not mapped; rows defaulted to the current timestamp for preview ordering.",
    );
  }

  const fills: ParsedExecutionFill[] = [];
  let skippedFuturesCount = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row) continue;
    const rowNumber = i + 2; // 1-indexed including header

    const rawSymbol = row[symbolIdx] ?? "";
    const symbol = normalizeCanonicalSymbol(rawSymbol);
    if (!symbol) {
      warnings.push(`Row ${rowNumber}: missing symbol — skipped.`);
      continue;
    }

    const rawOrderType = orderTypeIdx >= 0 ? (row[orderTypeIdx] ?? "") : "";
    const instrument = classifyInstrumentFromCsv(symbol, rawOrderType);
    if (instrument === "FUTURES_UNSUPPORTED") {
      skippedFuturesCount += 1;
      continue;
    }

    const side =
      sideIdx >= 0 ? parseSideFromCsv(row[sideIdx]) : "LONG";
    if (!side) {
      warnings.push(`Row ${rowNumber}: unrecognized side "${row[sideIdx] ?? ""}" — skipped.`);
      continue;
    }

    const qty = parseNumericCell(row[qtyIdx]);
    const price = parseNumericCell(row[priceIdx]);
    if (qty === null || qty <= 0 || price === null || price < 0) {
      warnings.push(`Row ${rowNumber}: invalid quantity or price — skipped.`);
      continue;
    }

    const parsedTime = dateIdx >= 0 ? parseBrokerDateMs(row[dateIdx]) : null;
    if (dateIdx >= 0 && parsedTime === null) {
      warnings.push(`Row ${rowNumber}: unparseable date "${row[dateIdx] ?? ""}" — skipped.`);
      continue;
    }

    const explicitCharges =
      chargesIdx >= 0 ? parseNumericCell(row[chargesIdx]) : null;

    fills.push({
      rowNumber,
      timeMs: parsedTime ?? fallbackTimeMs,
      symbol,
      instrumentType: instrument,
      side,
      qty,
      price,
      explicitCharges:
        explicitCharges !== null && explicitCharges >= 0 ? explicitCharges : null,
    });
  }

  if (skippedFuturesCount > 0) {
    warnings.push(
      `Skipped ${skippedFuturesCount} Futures row(s) (only Equity & Options CE/PE are supported).`,
    );
  }

  // Chronological FIFO matching per (symbol + instrumentType)
  const orderedFills = [...fills].sort((a, b) => {
    if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
    return a.rowNumber - b.rowNumber;
  });

  const existingHashes = new Set<string>();
  for (const existing of existingTrades) {
    if (existing.importHash) existingHashes.add(existing.importHash);
    existingHashes.add(
      computeTradeImportHash({
        symbol: existing.symbol,
        instrumentType: existing.instrumentType,
        side: existing.side,
        entryTimeMs: existing.entryTimeMs,
        exitTimeMs: existing.exitTimeMs,
        entryPrice: existing.entryPrice,
        exitPrice: existing.exitPrice,
        qty: existing.qty,
      }),
    );
  }

  const openQueues = new Map<string, OpenFillLot[]>();
  const parsedRows: CsvParsedTradeRow[] = [];
  const batchOccurrenceCounts = new Map<string, number>();
  let duplicateCount = 0;

  for (const fill of orderedFills) {
    const key = `${fill.symbol}::${fill.instrumentType}`;
    const queue = openQueues.get(key) ?? [];
    let remaining = fill.qty;

    while (remaining > 0 && queue.length > 0) {
      const head = queue[0];
      if (!head || head.side === fill.side) break;

      const matchedQty = Math.min(head.remainingQty, remaining);
      const calc = calculateTradeCharges({
        instrumentType: head.instrumentType,
        side: head.side,
        entryPrice: head.price,
        exitPrice: fill.price,
        qty: matchedQty,
        brokeragePerOrderInr,
      });

      const explicitCombined =
        head.explicitChargesPerUnit !== null || fill.explicitCharges !== null
          ? (head.explicitChargesPerUnit ?? 0) * matchedQty +
            (fill.explicitCharges !== null
              ? (fill.explicitCharges / fill.qty) * matchedQty
              : 0)
          : null;

      const charges: TradeChargesBreakdown =
        explicitCombined !== null && explicitCombined >= 0
          ? {
              brokerage: Math.round(explicitCombined * 100) / 100,
              stt: 0,
              exchangeTxn: 0,
              sebiFee: 0,
              stampDuty: 0,
              gst: 0,
              totalCharges: Math.round(explicitCombined * 100) / 100,
            }
          : {
              brokerage: calc.brokerage,
              stt: calc.stt,
              exchangeTxn: calc.exchangeTxn,
              sebiFee: calc.sebiFee,
              stampDuty: calc.stampDuty,
              gst: calc.gst,
              totalCharges: calc.totalCharges,
            };

      const netPnl =
        Math.round((calc.grossPnl - charges.totalCharges) * 100) / 100;
      const baseHash = computeTradeImportHash({
        symbol: head.symbol,
        instrumentType: head.instrumentType,
        side: head.side,
        entryTimeMs: head.timeMs,
        exitTimeMs: fill.timeMs,
        entryPrice: head.price,
        exitPrice: fill.price,
        qty: matchedQty,
      });
      const occ = batchOccurrenceCounts.get(baseHash) ?? 0;
      batchOccurrenceCounts.set(baseHash, occ + 1);
      const importHash =
        occ === 0
          ? baseHash
          : computeTradeImportHash({
              symbol: head.symbol,
              instrumentType: head.instrumentType,
              side: head.side,
              entryTimeMs: head.timeMs,
              exitTimeMs: fill.timeMs,
              entryPrice: head.price,
              exitPrice: fill.price,
              qty: matchedQty,
              occurrenceIndex: occ,
            });

      const isDuplicate = existingHashes.has(importHash);
      if (isDuplicate) duplicateCount += 1;

      const now = Date.now();
      const trade: JournalTradeRecord = {
        id: generateTradeId(),
        symbol: head.symbol,
        instrumentType: head.instrumentType,
        side: head.side,
        status: "CLOSED",
        entryTimeMs: head.timeMs,
        exitTimeMs: fill.timeMs,
        entryPrice: head.price,
        exitPrice: fill.price,
        qty: matchedQty,
        charges,
        grossPnl: calc.grossPnl,
        netPnl,
        emotionsBefore: [],
        emotionsAfter: [],
        mistakes: [],
        checklistPassedIds: [],
        notes: "",
        lessonLearned: "",
        importHash,
        createdAtMs: now,
        updatedAtMs: now,
      };

      parsedRows.push({
        trade,
        isDuplicate,
        sourceRowNumbers: [head.rowNumber, fill.rowNumber],
      });

      head.remainingQty -= matchedQty;
      remaining -= matchedQty;
      if (head.remainingQty <= 1e-9) {
        queue.shift();
      }
    }

    if (remaining > 1e-9) {
      queue.push({
        rowNumber: fill.rowNumber,
        timeMs: fill.timeMs,
        symbol: fill.symbol,
        instrumentType: fill.instrumentType,
        side: fill.side,
        remainingQty: remaining,
        price: fill.price,
        explicitChargesPerUnit:
          fill.explicitCharges !== null ? fill.explicitCharges / fill.qty : null,
      });
    }

    if (queue.length > 0) {
      openQueues.set(key, queue);
    } else {
      openQueues.delete(key);
    }
  }

  const unmatchedOpenPositions: CsvUnmatchedPosition[] = [];
  for (const queue of openQueues.values()) {
    if (queue.length === 0) continue;
    const first = queue[0];
    if (!first) continue;
    let totalQty = 0;
    let weightedValue = 0;
    let earliestMs = first.timeMs;

    for (const lot of queue) {
      totalQty += lot.remainingQty;
      weightedValue += lot.remainingQty * lot.price;
      if (lot.timeMs < earliestMs) earliestMs = lot.timeMs;
    }

    if (totalQty > 0) {
      unmatchedOpenPositions.push({
        symbol: first.symbol,
        instrumentType: first.instrumentType,
        side: first.side,
        remainingQty: Math.round(totalQty * 1000) / 1000,
        avgPrice: Math.round((weightedValue / totalQty) * 100) / 100,
        firstEntryTimeMs: earliestMs,
      });
    }
  }

  if (unmatchedOpenPositions.length > 0) {
    warnings.push(
      `${unmatchedOpenPositions.length} open/unmatched position(s) had no closing leg in this CSV.`,
    );
  }

  return {
    headers,
    appliedMapping,
    rows: parsedRows,
    duplicateCount,
    skippedFuturesCount,
    warnings,
    unmatchedOpenPositions,
  };
}

/**
 * Read-only probe counting entries in legacy `localStorage` journal keys.
 * Never modifies or deletes legacy storage automatically.
 */
export function getLegacyLocalStorageCount(): number {
  if (typeof globalThis === "undefined") return 0;
  try {
    const storage = globalThis.localStorage;
    if (!storage) return 0;

    let count = 0;
    for (const key of LEGACY_LOCALSTORAGE_KEYS) {
      try {
        const raw = storage.getItem(key);
        if (!raw) continue;
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          count += parsed.length;
        } else if (isRecord(parsed) && Array.isArray(parsed.trades)) {
          count += parsed.trades.length;
        }
      } catch {
        // Skip malformed legacy entry and keep inspecting remaining keys.
      }
    }
    return count;
  } catch {
    return 0;
  }
}
