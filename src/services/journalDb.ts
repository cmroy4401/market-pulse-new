// src/services/journalDb.ts
import { ActionableTradeSetup } from '../types/signal.types';

const JOURNAL_STORAGE_KEY = 'market_pulse_stock_journal_records';
const SIGNAL_PREFIX = 'intraday_signal_time_';
const ORB_PREFIX = 'intraday_orb_range_';

let memoryCache: ActionableTradeSetup[] | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function isLegacyCorruptRecord(r: any): boolean {
  if (!r || typeof r !== 'object') return true;
  const tag = String(r.setupTag || '');
  // Purge old 7-rule background spam records ("Retest watch ATM ...", "Premium CE ATM ...")
  if (
    tag.startsWith('Retest watch ATM') ||
    tag.startsWith('Premium CE ATM') ||
    tag.startsWith('Premium PE ATM')
  ) {
    return true;
  }
  return false;
}

function flushToStorage() {
  flushTimer = null;
  if (typeof window === 'undefined' || !memoryCache) return;
  try {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(memoryCache.slice(0, 200)));
  } catch (e) {
    console.warn('[JournalDB] localStorage write failed:', e);
  }
}

export function getStoredJournal(): ActionableTradeSetup[] {
  if (memoryCache !== null) return memoryCache;
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const cleaned = Array.isArray(parsed)
      ? parsed.filter((r) => !isLegacyCorruptRecord(r))
      : [];
    memoryCache = cleaned;
    if (Array.isArray(parsed) && cleaned.length !== parsed.length) {
      localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(cleaned));
    }
    return memoryCache!;
  } catch {
    memoryCache = [];
    return [];
  }
}

/** In-memory turant update + disk par async write (UI bilkul block nahi hoga) */
export function saveJournalRecord(entry: ActionableTradeSetup) {
  if (isLegacyCorruptRecord(entry)) return;
  const records = [...getStoredJournal()];
  const existingIndex = records.findIndex((r) => r.id === entry.id);

  if (existingIndex >= 0) {
    const prev = records[existingIndex];
    if (
      prev.stage === entry.stage &&
      prev.currentLtp === entry.currentLtp &&
      prev.rank === entry.rank &&
      prev.highestRR === entry.highestRR
    ) {
      return;
    }
    records[existingIndex] = { ...prev, ...entry };
  } else {
    records.unshift(entry);
  }

  memoryCache = records.slice(0, 200);

  if (!flushTimer && typeof window !== 'undefined') {
    flushTimer = setTimeout(flushToStorage, 800);
  }
}

export function clearStoredJournal() {
  memoryCache = [];
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(JOURNAL_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** Purane dino ke ORB / Signal keys + known bloated leftovers auto-clean */
export function cleanupOldDailyKeys(todayDateStr: string) {
  if (typeof window === 'undefined') return;
  try {
    const keepSignal = `${SIGNAL_PREFIX}${todayDateStr}`;
    const keepOrb = `${ORB_PREFIX}${todayDateStr}`;
    const keysToRemove: string[] = [];

    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.startsWith(SIGNAL_PREFIX) && k !== keepSignal) keysToRemove.push(k);
      if (k.startsWith(ORB_PREFIX) && k !== keepOrb) keysToRemove.push(k);
      if (k === 'sp_quotes_cache' || k === 'market_pulse_quotes_v1') keysToRemove.push(k);
    }

    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}