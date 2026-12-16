/**
 * ============================================================================
 * FILE: server/MARKET_FILE.mjs
 * STEP 03/16 — MARKET DATA CACHE & ATOMIC DISK SNAPSHOT PERSISTER
 * ============================================================================
 * Single Responsibility: In-memory quote & ATM option premium cache with
 * thread-safe, crash-resilient atomic disk persistence (tmp-file + rename).
 * Restores live state instantaneously on server boot while feeds reconnect.
 *
 * Benchmarked Patterns:
 *   1. LMAX Disruptor / LMDB: Atomic crash-safe file replacement (POSIX rename).
 *   2. SWR In-Memory Store: Garbage-free Map cache with O(1) reads & dirty flags.
 *
 * 100% Spot Price & Real Option Chain only. Zero Futures data. Zero fake data.
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveInstrumentSymbol } from './INSTRUMENTS_DATA.mjs';

const IST_OFFSET_MS = 330 * 60_000;

const isFiniteNum = (val) => typeof val === 'number' && Number.isFinite(val);
const round2 = (val) => Math.round(val * 100) / 100;
const posOr = (val, fallback = 0) => (isFiniteNum(val) && val > 0 ? val : fallback);
const nonNegOr = (val, fallback = 0) => (isFiniteNum(val) && val >= 0 ? val : fallback);

/**
 * Returns current Indian Standard Time (IST) calendar date key as YYYY-MM-DD.
 */
export function istDateKey(ms = Date.now()) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Normalizes a live Spot quote into the canonical shape expected by DATA_HUB/MARKET_STORE.
 * 100% Spot-only data: No Futures price/OI synthesization.
 */
export function normalizeQuote(symbol, raw, prev = null) {
  if (!raw || typeof raw !== 'object') return null;

  const rawSym = String(symbol || raw.symbol || '').trim();
  const sym = resolveInstrumentSymbol(rawSym) || rawSym.toUpperCase();
  if (!sym) return null;

  const ltp = posOr(Number(raw.ltp ?? raw.last_price), prev?.ltp || 0);
  if (!(ltp > 0)) return null;

  const rawPrevClose = posOr(Number(raw.prevClose ?? raw.prev_close_price ?? raw.cp), prev?.prevClose || 0);
  const prevClose = rawPrevClose > 0 ? rawPrevClose : ltp;

  const open = posOr(Number(raw.open ?? raw.ohlc?.open), prev?.open || ltp);
  const high = posOr(Number(raw.high ?? raw.ohlc?.high), prev?.high || Math.max(open, ltp));
  const low = posOr(Number(raw.low ?? raw.ohlc?.low), prev?.low || Math.min(open, ltp));

  let changePct = 0;
  if (isFiniteNum(Number(raw.changePct))) {
    changePct = round2(Number(raw.changePct));
  } else if (prevClose > 0) {
    changePct = round2(((ltp - prevClose) / prevClose) * 100);
  }

  const changePts = prevClose > 0 ? round2(ltp - prevClose) : 0;
  const volume = nonNegOr(Number(raw.volume ?? raw.ohlc?.volume), prev?.volume ?? 0);
  const vwap = posOr(Number(raw.vwap ?? raw.average_price), prev?.vwap || 0);
  const avgVolume = posOr(Number(raw.avgVolume ?? raw.average_volume), prev?.avgVolume || 0);

  const lastTradeAt = isFiniteNum(Number(raw.lastTradeAt ?? raw.last_trade_time))
    ? Math.round(Number(raw.lastTradeAt ?? raw.last_trade_time))
    : prev?.lastTradeAt || null;

  const normalized = {
    symbol: sym,
    ltp: round2(ltp),
    open: round2(open),
    high: round2(Math.max(high, ltp)),
    low: round2(Math.min(low, ltp)),
    prevClose: round2(prevClose),
    changePct,
    changePts,
    volume: Math.round(volume),
  };

  if (vwap > 0) normalized.vwap = round2(vwap);
  if (avgVolume > 0) normalized.avgVolume = Math.round(avgVolume);
  if (lastTradeAt) normalized.lastTradeAt = lastTradeAt;

  return normalized;
}

/**
 * Normalizes an ATM & 1-Step ITM real Option Chain premium record.
 * Supports exact real bids, asks, open interest, and ITM strikes without guessing.
 */
export function normalizeAtmPremium(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const strike = Number(raw.strike);
  if (!isFiniteNum(strike) || !(strike > 0)) return null;

  const ceLtp = nonNegOr(Number(raw.ceLtp), 0);
  const peLtp = nonNegOr(Number(raw.peLtp), 0);
  const itmCeLtp = nonNegOr(Number(raw.itmCeLtp), 0);
  const itmPeLtp = nonNegOr(Number(raw.itmPeLtp), 0);

  // Must have at least one valid quoted option leg
  if (!(ceLtp > 0) && !(peLtp > 0) && !(itmCeLtp > 0) && !(itmPeLtp > 0)) {
    return null;
  }

  return {
    strike: Math.round(strike),
    expiry: Number(raw.expiry) || 0,
    ceKey: String(raw.ceKey || ''),
    peKey: String(raw.peKey || ''),
    ceLtp: round2(ceLtp),
    peLtp: round2(peLtp),
    ceBid: nonNegOr(Number(raw.ceBid), 0),
    ceAsk: nonNegOr(Number(raw.ceAsk), 0),
    ceOi: nonNegOr(Number(raw.ceOi), 0),
    peBid: nonNegOr(Number(raw.peBid), 0),
    peAsk: nonNegOr(Number(raw.peAsk), 0),
    peOi: nonNegOr(Number(raw.peOi), 0),
    itmCeStrike: posOr(Number(raw.itmCeStrike), 0),
    itmCeKey: String(raw.itmCeKey || ''),
    itmCeLtp: round2(itmCeLtp),
    itmCeBid: nonNegOr(Number(raw.itmCeBid), 0),
    itmCeAsk: nonNegOr(Number(raw.itmCeAsk), 0),
    itmCeOi: nonNegOr(Number(raw.itmCeOi), 0),
    itmPeStrike: posOr(Number(raw.itmPeStrike), 0),
    itmPeKey: String(raw.itmPeKey || ''),
    itmPeLtp: round2(itmPeLtp),
    itmPeBid: nonNegOr(Number(raw.itmPeBid), 0),
    itmPeAsk: nonNegOr(Number(raw.itmPeAsk), 0),
    itmPeOi: nonNegOr(Number(raw.itmPeOi), 0),
    updatedAt: isFiniteNum(Number(raw.updatedAt)) ? Math.round(Number(raw.updatedAt)) : Date.now(),
  };
}

/**
 * Builds the canonical wire snapshot payload served by /api/quotes.
 */
export function marketSnapshot({ at, date, quotes, atmPremiums }) {
  return {
    schema: 1,
    at: Math.round(at),
    date,
    quotes,
    atmPremiums,
  };
}

/**
 * Creates the high-performance in-memory market cache with atomic disk persistence.
 */
export function createMarketCache({ dataDir = '' } = {}) {
  const quotes = new Map();
  const atmPremiums = new Map();

  let updatedAt = 0;
  let sessionDate = istDateKey();
  let dirty = true;
  let cachedPayload = null;
  let cachedJson = '';

  const latestPath = dataDir ? path.join(dataDir, 'latest.json') : '';

  function markDirty(at = Date.now()) {
    updatedAt = at;
    sessionDate = istDateKey(at);
    dirty = true;
  }

  function mergeQuotes(batch, at = Date.now()) {
    if (!batch || typeof batch !== 'object') return 0;
    let changed = 0;

    for (const [symbol, raw] of Object.entries(batch)) {
      const canonical = resolveInstrumentSymbol(symbol) || String(symbol || '').toUpperCase().trim();
      if (!canonical) continue;

      const next = normalizeQuote(canonical, raw, quotes.get(canonical) || null);
      if (!next) continue;

      quotes.set(canonical, next);
      changed += 1;
    }

    if (changed > 0) markDirty(at);
    return changed;
  }

  function setAtmPremiums(mapObj, at = Date.now()) {
    if (!mapObj || typeof mapObj !== 'object') return 0;
    let changed = 0;

    for (const [symbol, raw] of Object.entries(mapObj)) {
      const canonical = resolveInstrumentSymbol(symbol) || String(symbol || '').toUpperCase().trim();
      if (!canonical) continue;

      const next = normalizeAtmPremium(raw);
      if (!next) continue;

      atmPremiums.set(canonical, next);
      changed += 1;
    }

    if (changed > 0) markDirty(at);
    return changed;
  }

  function rebuildIfDirty() {
    if (!dirty && cachedPayload) return;

    cachedPayload = marketSnapshot({
      at: updatedAt || Date.now(),
      date: sessionDate,
      quotes: Object.fromEntries(quotes),
      atmPremiums: Object.fromEntries(atmPremiums),
    });

    cachedJson = JSON.stringify(cachedPayload);
    dirty = false;
  }

  function getSnapshot() {
    rebuildIfDirty();
    return cachedPayload;
  }

  function getSnapshotJson() {
    rebuildIfDirty();
    return cachedJson;
  }

  function getQuote(symbol) {
    const canonical = resolveInstrumentSymbol(symbol) || String(symbol || '').toUpperCase().trim();
    return quotes.get(canonical) || null;
  }

  function getQuotesMap() {
    return quotes;
  }

  function getAtmPremiumsMap() {
    return atmPremiums;
  }

  function getSummary() {
    return {
      at: updatedAt || null,
      date: sessionDate,
      quotesCount: quotes.size,
      atmPremiumsCount: atmPremiums.size,
    };
  }

  /**
   * Atomic crash-proof disk write: writes to `.tmp` file and replaces via POSIX atomic rename.
   */
  function saveToDisk() {
    if (!latestPath || quotes.size === 0) return false;

    try {
      const json = getSnapshotJson();
      fs.mkdirSync(dataDir, { recursive: true });

      const tmpPath = `${latestPath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
      fs.writeFileSync(tmpPath, json, 'utf8');
      fs.renameSync(tmpPath, latestPath);
      return true;
    } catch (err) {
      console.warn('[MarketFile] saveToDisk skipped:', err?.message || err);
      return false;
    }
  }

  /**
   * Restores latest saved state from disk on server boot.
   */
  function loadFromDisk() {
    if (!latestPath || !fs.existsSync(latestPath)) return false;

    try {
      const raw = fs.readFileSync(latestPath, 'utf8');
      const parsed = JSON.parse(raw);

      if (!parsed || parsed.schema !== 1 || typeof parsed.quotes !== 'object') {
        return false;
      }

      const at = isFiniteNum(parsed.at) ? parsed.at : Date.now();
      mergeQuotes(parsed.quotes, at);

      if (parsed.atmPremiums && typeof parsed.atmPremiums === 'object') {
        setAtmPremiums(parsed.atmPremiums, at);
      }

      if (typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) {
        sessionDate = parsed.date;
      }

      dirty = true;
      console.log(`[MarketFile] Restored ${quotes.size} quotes and ${atmPremiums.size} ATM premiums from snapshot.`);
      return quotes.size > 0;
    } catch (err) {
      console.warn('[MarketFile] loadFromDisk ignored corrupted snapshot:', err?.message || err);
      return false;
    }
  }

  return {
    mergeQuotes,
    setAtmPremiums,
    getSnapshot,
    getSnapshotJson,
    getQuote,
    getQuotesMap,
    getAtmPremiumsMap,
    getSummary,
    saveToDisk,
    loadFromDisk,
  };
}