/**
 * Market data store & safe session snapshot cache (schema 1).
 *
 * Keeps the latest live quotes and ATM option premiums in memory for fast
 * API responses, and safely persists/restores a disk snapshot so server
 * restarts serve data immediately while the live Upstox feed reconnects.
 */
import fs from 'node:fs';
import path from 'node:path';

const IST_OFFSET_MS = 330 * 60_000;

const isFiniteNum = value => typeof value === 'number' && Number.isFinite(value);
const round2 = value => Math.round(value * 100) / 100;
const posOr = (value, fallback = 0) => (isFiniteNum(value) && value > 0 ? value : fallback);
const nonNegOr = (value, fallback) => (isFiniteNum(value) && value >= 0 ? value : fallback);

/** Current IST calendar date as YYYY-MM-DD. */
export function istDateKey(ms = Date.now()) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Normalize a single quote into the exact shape Market Pulse frontend expects
 * (src/store/useMarketStore.ts -> Quote), preserving prior OI/VWAP fields on
 * partial updates.
 */
export function normalizeQuote(symbol, raw, prev = null) {
  if (!raw || typeof raw !== 'object') return null;
  const sym = String(symbol || raw.symbol || '').toUpperCase().trim();
  if (!sym) return null;

  const ltp = posOr(Number(raw.ltp), prev?.ltp || 0);
  if (!(ltp > 0)) return null;

  const prevClose = posOr(Number(raw.prevClose), prev?.prevClose || ltp);
  const open = posOr(Number(raw.open), prev?.open || ltp);
  const high = posOr(Number(raw.high), prev?.high || ltp);
  const low = posOr(Number(raw.low), prev?.low || ltp);

  const changePct = isFiniteNum(Number(raw.changePct))
    ? round2(Number(raw.changePct))
    : prevClose > 0
      ? round2(((ltp - prevClose) / prevClose) * 100)
      : 0;

  const volume = nonNegOr(Number(raw.volume), prev?.volume ?? 0);
  const vwap = posOr(Number(raw.vwap), prev?.vwap || 0);
  const oi = posOr(Number(raw.oi), prev?.oi || 0);
  const prevOi = posOr(Number(raw.prevOi), prev?.prevOi || 0);
  const avgVolume = posOr(Number(raw.avgVolume), prev?.avgVolume || 0);

  let oiChangePct = isFiniteNum(Number(raw.oiChangePct))
    ? round2(Number(raw.oiChangePct))
    : prev?.oiChangePct;
  if (oiChangePct === undefined && oi > 0 && prevOi > 0) {
    oiChangePct = round2(((oi - prevOi) / prevOi) * 100);
  }

  const normalized = {
    symbol: sym,
    ltp: round2(ltp),
    open: round2(open),
    high: round2(high),
    low: round2(low),
    prevClose: round2(prevClose),
    changePct,
    volume: Math.round(volume),
  };

  if (vwap > 0) normalized.vwap = round2(vwap);
  if (oi > 0) normalized.oi = Math.round(oi);
  if (prevOi > 0) normalized.prevOi = Math.round(prevOi);
  if (isFiniteNum(oiChangePct)) normalized.oiChangePct = oiChangePct;
  if (avgVolume > 0) normalized.avgVolume = Math.round(avgVolume);

  return normalized;
}

/** Normalize one ATM option premium record (used by signalEngine). */
export function normalizeAtmPremium(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const strike = Number(raw.strike);
  if (!isFiniteNum(strike) || !(strike > 0)) return null;

  const ceLtp = nonNegOr(Number(raw.ceLtp), 0);
  const peLtp = nonNegOr(Number(raw.peLtp), 0);
  if (!(ceLtp > 0) && !(peLtp > 0)) return null;

  return {
    strike,
    expiry: Number(raw.expiry) || 0,
    ceKey: String(raw.ceKey || ''),
    peKey: String(raw.peKey || ''),
    ceLtp: round2(ceLtp),
    peLtp: round2(peLtp),
    updatedAt: isFiniteNum(Number(raw.updatedAt)) ? Math.round(Number(raw.updatedAt)) : Date.now(),
  };
}

/** Build the wire payload served by /api/quotes and written to latest.json. */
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
 * In-memory market cache with safe atomic disk persistence.
 * @param {{ dataDir?: string }} [options]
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
      const key = String(symbol || raw?.symbol || '').toUpperCase().trim();
      if (!key) continue;
      const next = normalizeQuote(key, raw, quotes.get(key) || null);
      if (!next) continue;
      quotes.set(key, next);
      changed += 1;
    }
    if (changed > 0) markDirty(at);
    return changed;
  }

  function setAtmPremiums(mapObj, at = Date.now()) {
    if (!mapObj || typeof mapObj !== 'object') return 0;
    let changed = 0;
    for (const [symbol, raw] of Object.entries(mapObj)) {
      const key = String(symbol || '').toUpperCase().trim();
      if (!key) continue;
      const next = normalizeAtmPremium(raw);
      if (!next) continue;
      atmPremiums.set(key, next);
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
    const key = String(symbol || '').toUpperCase().trim();
    return quotes.get(key) || null;
  }

  function getSummary() {
    return {
      at: updatedAt || null,
      date: sessionDate,
      quotesCount: quotes.size,
      atmPremiumsCount: atmPremiums.size,
    };
  }

  /** Atomic write to latest.json (safe on restart, ignores read-only FS errors). */
  function saveToDisk() {
    if (!latestPath || quotes.size === 0) return false;
    try {
      const json = getSnapshotJson();
      fs.mkdirSync(dataDir, { recursive: true });
      const tmpPath = `${latestPath}.tmp`;
      fs.writeFileSync(tmpPath, json, 'utf8');
      fs.renameSync(tmpPath, latestPath);
      return true;
    } catch (err) {
      console.warn('[marketFile] saveToDisk skipped:', err?.message || err);
      return false;
    }
  }

  /** Restore last saved snapshot on server startup if valid. */
  function loadFromDisk() {
    if (!latestPath || !fs.existsSync(latestPath)) return false;
    try {
      const parsed = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
      if (!parsed || parsed.schema !== 1 || typeof parsed.quotes !== 'object') return false;
      const at = isFiniteNum(parsed.at) ? parsed.at : Date.now();
      mergeQuotes(parsed.quotes, at);
      if (parsed.atmPremiums && typeof parsed.atmPremiums === 'object') {
        setAtmPremiums(parsed.atmPremiums, at);
      }
      if (typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) {
        sessionDate = parsed.date;
      }
      dirty = true;
      return quotes.size > 0;
    } catch (err) {
      console.warn('[marketFile] loadFromDisk ignored:', err?.message || err);
      return false;
    }
  }

  return {
    mergeQuotes,
    setAtmPremiums,
    getSnapshot,
    getSnapshotJson,
    getQuote,
    getSummary,
    saveToDisk,
    loadFromDisk,
  };
}
