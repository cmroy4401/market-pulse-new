/**
 * FILE: server/MARKET_FILE.mjs — Step 03/16
 *
 * Spot quote and real option-premium cache with disk snapshots.
 * Missing market values remain null; this module does not create prices.
 *
 * Daily universe refresh and live-feed verification belong to other modules.
 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveInstrumentSymbol } from './INSTRUMENTS_DATA.mjs';

const IST_OFFSET_MS = 330 * 60_000;

const round2 = n => Math.round(n * 100) / 100;

const number = value => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const positive = value => {
  const n = number(value);
  return n !== null && n > 0 ? n : null;
};

const nonNegative = value => {
  const n = number(value);
  return n !== null && n >= 0 ? n : null;
};

const rounded = value => {
  return value === null ? null : round2(value);
};

const canonical = symbol => {
  return resolveInstrumentSymbol(symbol) || String(symbol || '').trim().toUpperCase();
};

/**
 * Returns Indian calendar date independently of server timezone.
 */
export function istDateKey(ms = Date.now()) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Normalize one spot quote.
 *
 * Previous cached values may be reused only within the same session.
 * The cache clears previous-session values when the IST date changes.
 */
export function normalizeQuote(symbol, raw, prev = null) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const sym = canonical(symbol || raw.symbol);

  if (!sym) {
    return null;
  }

  const ltp = positive(raw.ltp ?? raw.last_price) ?? positive(prev?.ltp);

  if (ltp === null) {
    return null;
  }

  const prevClose = positive(raw.prevClose ?? raw.prev_close_price ?? raw.cp) ?? positive(prev?.prevClose);
  const open = positive(raw.open ?? raw.ohlc?.open) ?? positive(prev?.open);
  const high = positive(raw.high ?? raw.ohlc?.high) ?? positive(prev?.high);
  const low = positive(raw.low ?? raw.ohlc?.low) ?? positive(prev?.low);
  const volume = nonNegative(raw.volume ?? raw.ohlc?.volume) ?? nonNegative(prev?.volume);
  const vwap = positive(raw.vwap ?? raw.average_price) ?? positive(prev?.vwap);
  const avgVolume = positive(raw.avgVolume ?? raw.average_volume) ?? positive(prev?.avgVolume);
  const tradeAt = positive(raw.lastTradeAt ?? raw.last_trade_time) ?? positive(prev?.lastTradeAt);

  /*
   * Do not infer previous close or OHLC from LTP.
   *
   * Percentage is calculated only when a real previous close
   * is available, using unrounded input values.
   */
  const result = {
    symbol: sym,
    ltp: round2(ltp),
    open: rounded(open),
    high: rounded(high),
    low: rounded(low),
    prevClose: rounded(prevClose),
    changePct: prevClose === null ? null : round2((ltp - prevClose) / prevClose * 100),
    changePts: prevClose === null ? null : round2(ltp - prevClose),
    volume: volume === null ? null : Math.round(volume)
  };

  if (vwap !== null) {
    result.vwap = round2(vwap);
  }

  if (avgVolume !== null) {
    result.avgVolume = Math.round(avgVolume);
  }

  if (tradeAt !== null) {
    result.lastTradeAt = Math.round(tradeAt);
  }

  return result;
}

/**
 * Normalize actual option-chain fields without inventing missing legs.
 *
 * Decimal strikes are preserved exactly as supplied.
 */
export function normalizeAtmPremium(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const strike = positive(raw.strike);

  if (strike === null) {
    return null;
  }

  const ceLtp = nonNegative(raw.ceLtp);
  const peLtp = nonNegative(raw.peLtp);
  const itmCeLtp = nonNegative(raw.itmCeLtp);
  const itmPeLtp = nonNegative(raw.itmPeLtp);

  const hasQuotedLeg = [ceLtp, peLtp, itmCeLtp, itmPeLtp].some(
    n => n !== null && n > 0
  );

  if (!hasQuotedLeg) {
    return null;
  }

  return {
    // Preserve decimal strikes such as 152.5.
    strike,
    expiry: positive(raw.expiry),
    ceKey: String(raw.ceKey || ''),
    peKey: String(raw.peKey || ''),
    ceLtp: rounded(ceLtp),
    peLtp: rounded(peLtp),
    ceBid: nonNegative(raw.ceBid),
    ceAsk: nonNegative(raw.ceAsk),
    ceOi: nonNegative(raw.ceOi),
    peBid: nonNegative(raw.peBid),
    peAsk: nonNegative(raw.peAsk),
    peOi: nonNegative(raw.peOi),
    itmCeStrike: positive(raw.itmCeStrike),
    itmCeKey: String(raw.itmCeKey || ''),
    itmCeLtp: rounded(itmCeLtp),
    itmCeBid: nonNegative(raw.itmCeBid),
    itmCeAsk: nonNegative(raw.itmCeAsk),
    itmCeOi: nonNegative(raw.itmCeOi),
    itmPeStrike: positive(raw.itmPeStrike),
    itmPeKey: String(raw.itmPeKey || ''),
    itmPeLtp: rounded(itmPeLtp),
    itmPeBid: nonNegative(raw.itmPeBid),
    itmPeAsk: nonNegative(raw.itmPeAsk),
    itmPeOi: nonNegative(raw.itmPeOi),
    updatedAt: positive(raw.updatedAt)
  };
}

/**
 * Existing schema-1 wire snapshot.
 *
 * `at` means last cache update. It is not proof that every
 * individual quote is live or equally fresh.
 */
export function marketSnapshot({
  at,
  date,
  quotes,
  atmPremiums
}) {
  return {
    schema: 1,
    at: Math.round(at || 0),
    date,
    quotes,
    atmPremiums
  };
}

/**
 * Create one in-memory market cache per server process.
 */
export function createMarketCache({
  dataDir = ''
} = {}) {
  const quotes = new Map();
  const atmPremiums = new Map();

  // null means no coordinator-supplied restriction yet.
  let allowedSymbols = null;

  const latestPath = dataDir ? path.join(dataDir, 'latest.json') : '';

  let updatedAt = 0;
  let sessionDate = istDateKey();

  let dirty = true;
  let cachedPayload = null;
  let cachedJson = '';

  /**
   * Clear cached values when the IST calendar date changes.
   *
   * This prevents previous-day values from being treated as
   * current-session values.
   */
  function rollSession(at) {
    const day = istDateKey(at);

    if (day !== sessionDate) {
      quotes.clear();
      atmPremiums.clear();
      sessionDate = day;
      updatedAt = 0;
      dirty = true;
    }
  }

  function markDirty(at) {
    updatedAt = at;
    dirty = true;
  }

  /**
   * Merge a batch of spot quotes into the current-session cache.
   */
  function mergeQuotes(batch, at = Date.now()) {
    if (!batch || typeof batch !== 'object' || !Number.isFinite(at) || at <= 0) {
      return 0;
    }

    rollSession(at);

    let changed = 0;

    for (const [symbol, raw] of Object.entries(batch)) {
      const sym = canonical(symbol);

      if (!sym || allowedSymbols && !allowedSymbols.has(sym)) {
        continue;
      }

      const next = normalizeQuote(sym, raw, quotes.get(sym));

      if (next) {
        quotes.set(sym, next);
        changed += 1;
      }
    }

    if (changed > 0) {
      markDirty(at);
    }

    return changed;
  }

  /**
   * Merge available real ATM / ITM premium records.
   *
   * A partial batch does not delete symbols missing from that batch.
   * Individual premium freshness must be handled by the provider
   * and consuming route.
   */
  function setAtmPremiums(batch, at = Date.now()) {
    if (!batch || typeof batch !== 'object' || !Number.isFinite(at) || at <= 0) {
      return 0;
    }

    rollSession(at);

    let changed = 0;

    for (const [symbol, raw] of Object.entries(batch)) {
      const sym = canonical(symbol);

      const next = sym && (!allowedSymbols || allowedSymbols.has(sym))
        ? normalizeAtmPremium(raw)
        : null;

      if (next) {
        atmPremiums.set(sym, next);
        changed += 1;
      }
    }

    if (changed > 0) {
      markDirty(at);
    }

    return changed;
  }

  /**
   * Install a coordinator-validated current catalogue and prune removed
   * symbols. Reject invalid input before changing cache state. The coordinator
   * must call this after publishing the matching catalogue and persist as needed.
   * This does not advance the timestamp of the remaining market data.
   */
  function setUniverse(items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('[MarketFile] A non-empty universe is required.');
    }

    const next = new Set();

    for (const item of items) {
      if (!item || typeof item.symbol !== 'string' || !item.symbol.trim()) {
        throw new Error('[MarketFile] Invalid universe symbol.');
      }

      const symbol = canonical(item.symbol);

      if (!symbol) {
        throw new Error('[MarketFile] Invalid universe symbol.');
      }

      next.add(symbol);
    }

    rollSession(Date.now());

    allowedSymbols = next;

    let removedQuotes = 0;
    let removedPremiums = 0;

    for (const symbol of quotes.keys()) {
      if (!next.has(symbol)) {
        quotes.delete(symbol);
        removedQuotes++;
      }
    }

    for (const symbol of atmPremiums.keys()) {
      if (!next.has(symbol)) {
        atmPremiums.delete(symbol);
        removedPremiums++;
      }
    }

    if (removedQuotes || removedPremiums) {
      dirty = true;
    }

    return {
      removedQuotes,
      removedPremiums
    };
  }

  /**
   * Rebuild cached JSON only when data changes.
   */
  function rebuild() {
    // Clear yesterday's data even if no new update has arrived.
    rollSession(Date.now());

    if (!dirty && cachedPayload) {
      return;
    }

    cachedPayload = marketSnapshot({
      at: updatedAt,
      date: sessionDate,
      quotes: Object.fromEntries(quotes),
      atmPremiums: Object.fromEntries(atmPremiums)
    });

    cachedJson = JSON.stringify(cachedPayload);
    dirty = false;
  }

  function getSnapshot() {
    rebuild();
    return cachedPayload;
  }

  function getSnapshotJson() {
    rebuild();
    return cachedJson;
  }

  function getQuote(symbol) {
    rollSession(Date.now());
    return quotes.get(canonical(symbol)) || null;
  }

  /*
   * Existing routes expect Map objects.
   * Treat these maps as read-only outside this module.
   */
  function getQuotesMap() {
    rollSession(Date.now());
    return quotes;
  }

  function getAtmPremiumsMap() {
    rollSession(Date.now());
    return atmPremiums;
  }

  function getSummary() {
    rollSession(Date.now());

    return {
      at: updatedAt || null,
      date: sessionDate,
      quotesCount: quotes.size,
      atmPremiumsCount: atmPremiums.size
    };
  }

  /**
   * Save snapshot using a temporary file in the same directory
   * followed by rename.
   *
   * This helps prevent readers from seeing a partially written file.
   * It does not guarantee survival of every power-loss scenario.
   */
  function saveToDisk() {
    rollSession(Date.now());

    if (!latestPath || quotes.size === 0 && !allowedSymbols) {
      return false;
    }

    let tmp = '';

    try {
      fs.mkdirSync(dataDir, {
        recursive: true
      });

      tmp =
        `${latestPath}.` +
        `${process.pid}.` +
        `${Date.now()}.` +
        `${Math.random().toString(36).slice(2)}.tmp`;

      /*
       * Marker prevents restoring older snapshots that may
       * contain fabricated previous-close or OHLC values.
       */
      const payload = {
        ...getSnapshot(),
        cacheFormat: 'market-file-v2'
      };

      fs.writeFileSync(tmp, JSON.stringify(payload), {
        encoding: 'utf8',
        flag: 'wx'
      });

      fs.renameSync(tmp, latestPath);

      return true;
    } catch (err) {
      if (tmp) {
        try {
          fs.unlinkSync(tmp);
        } catch {
          // Ignore temporary-file cleanup errors.
        }
      }

      console.warn('[MarketFile] saveToDisk failed:', err?.message || err);
      return false;
    }
  }

  /**
   * Restore only a current-day snapshot written by this version.
   *
   * Old snapshots are deliberately rejected because the previous
   * implementation could fabricate missing market values.
   */
  function loadFromDisk() {
    if (!latestPath) {
      return false;
    }

    try {
      const content = fs.readFileSync(latestPath, 'utf8');
      const parsed = JSON.parse(content);

      if (
        !parsed ||
        parsed.schema !== 1 ||
        parsed.cacheFormat !== 'market-file-v2' ||
        parsed.date !== istDateKey() ||
        !Number.isFinite(parsed.at) ||
        parsed.at <= 0 ||
        istDateKey(parsed.at) !== parsed.date ||
        !parsed.quotes ||
        typeof parsed.quotes !== 'object' ||
        Array.isArray(parsed.quotes)
      ) {
        return false;
      }

      /*
       * Build temporary maps first.
       * Invalid or empty snapshots must not erase current state.
       */
      const nextQuotes = new Map();
      const nextPremiums = new Map();

      for (const [symbol, raw] of Object.entries(parsed.quotes)) {
        const sym = canonical(symbol);

        const next = sym && (!allowedSymbols || allowedSymbols.has(sym))
          ? normalizeQuote(sym, raw)
          : null;

        if (next) {
          nextQuotes.set(sym, next);
        }
      }

      if (nextQuotes.size === 0) {
        return false;
      }

      if (parsed.atmPremiums && typeof parsed.atmPremiums === 'object') {
        for (const [symbol, raw] of Object.entries(parsed.atmPremiums)) {
          const sym = canonical(symbol);

          const next = sym && (!allowedSymbols || allowedSymbols.has(sym))
            ? normalizeAtmPremium(raw)
            : null;

          if (next) {
            nextPremiums.set(sym, next);
          }
        }
      }

      quotes.clear();
      atmPremiums.clear();

      for (const entry of nextQuotes) {
        quotes.set(...entry);
      }

      for (const entry of nextPremiums) {
        atmPremiums.set(...entry);
      }

      sessionDate = parsed.date;
      updatedAt = parsed.at;
      dirty = true;

      return true;
    } catch (err) {
      // Missing snapshot on first boot is expected.
      if (err?.code !== 'ENOENT') {
        console.warn('[MarketFile] loadFromDisk failed:', err?.message || err);
      }

      return false;
    }
  }

  return {
    mergeQuotes,
    setAtmPremiums,
    setUniverse,
    getSnapshot,
    getSnapshotJson,
    getQuote,
    getQuotesMap,
    getAtmPremiumsMap,
    getSummary,
    saveToDisk,
    loadFromDisk
  };
}