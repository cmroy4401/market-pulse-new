// src/DATA_HUB/OPTION_CHAIN_PARSER.ts

/**
 * PURE OPTION CHAIN SCHEMA-1 PARSER & STRIKE MATRIX GENERATOR
 * Single Responsibility: Raw Backend JSON -> Sanitized, Strongly-Typed, O(1) Indexed Model.
 * Zero UI, Zero Network Calls, Zero Fake Data.
 */

export type ContractSide = 'CE' | 'PE';

/**
 * Sanitized Contract Quote representing a single listed strike & side.
 */
export interface ParsedContractQuote {
  strike: number;
  side: ContractSide;
  ltp: number;
  prevClose: number | null;
  oi: number;
  prevOi: number | null;
  volume: number;
  prevVolumeLots: number | null;
  avgPrice: number;
  iv: number | null;
  bid: number;
  ask: number;
  bidQty: number;
  askQty: number;
  spreadPct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  lastTradeAt: number | null;
  delta: number | null;
  isTradeable: boolean;
}

/**
 * O(1) Strike Matrix Map Node: Instant lookup for both CE and PE at any strike.
 */
export interface StrikeMatrixEntry {
  strike: number;
  ce: ParsedContractQuote | null;
  pe: ParsedContractQuote | null;
}

/**
 * Parsed Option Series for a single expiry & underlying.
 */
export interface ParsedContractSeries {
  symbol: string;
  kind: 'index' | 'stock';
  expiry: string;
  lot: number;
  lotSource: 'catalogue' | 'api';
  at: number;
  spot: number;
  spotPrevClose: number | null;
  atm: number | null;
  isLive: boolean;
  quotes: ParsedContractQuote[];
  idleQuotes: ParsedContractQuote[];
  strikeMap: Map<number, StrikeMatrixEntry>;
  strikes: number[];
  tapeTime: number | null;
}

/**
 * Parsed Market File Schema-1 Root.
 */
export interface ParsedMarketFile {
  at: number;
  date: string;
  series: ParsedContractSeries[];
  minutes: Array<[string, number]>;
  ladders?: Record<string, string[]>;
}

// ---------------------------------------------------------------------------
// 1. HELPERS & VALIDATION GUARDS
// ---------------------------------------------------------------------------

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const EXPIRY_CUTOFF_MINUTES = 15 * 60 + 30; // 15:30 IST

const isFiniteNum = (val: unknown): val is number =>
  typeof val === 'number' && Number.isFinite(val);

const toNumOrNull = (val: unknown): number | null =>
  isFiniteNum(val) ? val : null;

/**
 * Pure IST time parts helper.
 */
function getIstMinutesOfDay(ms: number): number {
  const istOffset = 330 * 60_000;
  const istDate = new Date(ms + istOffset);
  return istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
}

/**
 * Expiry Settlement Guard: Checks if contract expired today and has already settled past 15:30 IST.
 */
export function isLiveExpiry(marketDate: string, expiry: string, atMs: number): boolean {
  if (expiry < marketDate) return false;
  if (expiry > marketDate) return true;
  return getIstMinutesOfDay(atMs) < EXPIRY_CUTOFF_MINUTES;
}

/**
 * Calculates bid-ask spread percentage. Discards inverted books (ask < bid).
 */
function computeSpreadPct(bid: number, ask: number): number | null {
  if (!(bid > 0) || !(ask > 0) || ask < bid) return null;
  const mid = (bid + ask) / 2;
  return mid > 0 ? Number((((ask - bid) / mid) * 100).toFixed(2)) : null;
}

// ---------------------------------------------------------------------------
// 2. SCHEMA-1 TUPLE DECOMPRESSOR (Handles 17 & 18 Element Arrays Safely)
// ---------------------------------------------------------------------------

/**
 * Tuple Definition:
 * [0] strike, [1] side (0=CE, 1=PE), [2] ltp, [3] prevClose, [4] oi, [5] prevOi,
 * [6] volume, [7] prevVolumeLots, [8] avgPrice, [9] iv, [10] bid, [11] ask,
 * [12] bidQty, [13] askQty, [14] dayHigh, [15] dayLow, [16] lastTradeAt, [17] delta (optional)
 */
export function parseContractTuple(row: unknown): ParsedContractQuote | null {
  if (!Array.isArray(row) || row.length < 17) return null;

  const strike = row[0];
  const sideFlag = row[1];
  const ltp = row[2];
  const prevClose = row[3];
  const oi = row[4];
  const prevOi = row[5];
  const volume = row[6];
  const prevVolumeLots = row[7];
  const avgPrice = row[8];
  const iv = row[9];
  const bid = row[10];
  const ask = row[11];
  const bidQty = row[12];
  const askQty = row[13];
  const dayHigh = row[14];
  const dayLow = row[15];
  const lastTradeAt = row[16];
  const delta = row.length > 17 ? row[17] : null;

  // Strict Numerical Guards
  if (!isFiniteNum(strike) || strike <= 0) return null;
  if (sideFlag !== 0 && sideFlag !== 1) return null;
  if (!isFiniteNum(ltp) || !isFiniteNum(oi) || !isFiniteNum(volume)) return null;

  const validBid = isFiniteNum(bid) && bid >= 0 ? bid : 0;
  const validAsk = isFiniteNum(ask) && ask >= 0 ? ask : 0;
  const validBidQty = isFiniteNum(bidQty) && bidQty >= 0 ? bidQty : 0;
  const validAskQty = isFiniteNum(askQty) && askQty >= 0 ? askQty : 0;

  const realDelta =
    isFiniteNum(delta) && Math.abs(delta) <= 1.05
      ? Number(Math.abs(delta).toFixed(3))
      : null;

  const realIv =
    isFiniteNum(iv) && iv > 0
      ? Number(iv.toFixed(2))
      : null;

  return {
    strike,
    side: sideFlag === 0 ? 'CE' : 'PE',
    ltp: Math.max(0, ltp),
    prevClose: toNumOrNull(prevClose),
    oi: Math.max(0, oi),
    prevOi: toNumOrNull(prevOi),
    volume: Math.max(0, volume),
    prevVolumeLots: toNumOrNull(prevVolumeLots),
    avgPrice: isFiniteNum(avgPrice) && avgPrice >= 0 ? avgPrice : 0,
    iv: realIv,
    bid: validBid,
    ask: validAsk,
    bidQty: validBidQty,
    askQty: validAskQty,
    spreadPct: computeSpreadPct(validBid, validAsk),
    dayHigh: toNumOrNull(dayHigh),
    dayLow: toNumOrNull(dayLow),
    lastTradeAt: toNumOrNull(lastTradeAt),
    delta: realDelta,
    isTradeable: volume > 0 && ltp > 0,
  };
}

// ---------------------------------------------------------------------------
// 3. ZERO-ALLOCATION STRIKE MATRIX INDEXER (O(1) Map Generator)
// ---------------------------------------------------------------------------

export function generateStrikeMatrix(
  quotes: ParsedContractQuote[],
  idleQuotes: ParsedContractQuote[] = []
): { matrix: Map<number, StrikeMatrixEntry>; strikes: number[] } {
  const matrix = new Map<number, StrikeMatrixEntry>();
  const strikeSet = new Set<number>();

  const processQuote = (q: ParsedContractQuote) => {
    strikeSet.add(q.strike);
    let entry = matrix.get(q.strike);
    if (!entry) {
      entry = { strike: q.strike, ce: null, pe: null };
      matrix.set(q.strike, entry);
    }
    if (q.side === 'CE') {
      if (!entry.ce || (q.volume > 0 && entry.ce.volume === 0)) {
        entry.ce = q;
      }
    } else {
      if (!entry.pe || (q.volume > 0 && entry.pe.volume === 0)) {
        entry.pe = q;
      }
    }
  };

  // Active quotes take precedence
  for (let i = 0; i < quotes.length; i++) {
    processQuote(quotes[i]);
  }
  // Fill remaining gaps with idle (zero-volume/zero-oi) quotes if any
  for (let i = 0; i < idleQuotes.length; i++) {
    processQuote(idleQuotes[i]);
  }

  const sortedStrikes = Array.from(strikeSet).sort((a, b) => a - b);
  return { matrix, strikes: sortedStrikes };
}

// ---------------------------------------------------------------------------
// 4. MAIN OPTION CHAIN MARKET PARSER
// ---------------------------------------------------------------------------

export function parseOptionChainMarket(body: unknown): ParsedMarketFile | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;

  // Schema & Root Time Validation
  if (raw.schema !== 1 || !isFiniteNum(raw.t) || typeof raw.date !== 'string') return null;
  if (!DATE_REGEX.test(raw.date) || !Array.isArray(raw.series)) return null;

  const parsedSeriesList: ParsedContractSeries[] = [];

  for (const item of raw.series) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;

    if (typeof s.s !== 'string' || (s.k !== 'index' && s.k !== 'stock')) continue;
    if (typeof s.e !== 'string' || !DATE_REGEX.test(s.e)) continue;
    if (!isFiniteNum(s.lot) || !isFiniteNum(s.t) || !isFiniteNum(s.sp) || s.sp <= 0) continue;
    if (!Array.isArray(s.r)) continue;

    const activeQuotes: ParsedContractQuote[] = [];
    for (let i = 0; i < s.r.length; i++) {
      const q = parseContractTuple(s.r[i]);
      if (q) activeQuotes.push(q);
    }

    const idleQuotes: ParsedContractQuote[] = [];
    if (Array.isArray(s.z)) {
      for (let i = 0; i < s.z.length; i++) {
        const q = parseContractTuple(s.z[i]);
        if (q) idleQuotes.push(q);
      }
    }

    const { matrix, strikes } = generateStrikeMatrix(activeQuotes, idleQuotes);
    const isLive = isLiveExpiry(raw.date, s.e, raw.t);

    parsedSeriesList.push({
      symbol: s.s.toUpperCase().trim(),
      kind: s.k,
      expiry: s.e,
      lot: Math.max(1, Math.round(s.lot)),
      lotSource: s.ls === 'api' ? 'api' : 'catalogue',
      at: s.t,
      spot: s.sp,
      spotPrevClose: isFiniteNum(s.pc) && s.pc > 0 ? s.pc : null,
      atm: isFiniteNum(s.atm) && s.atm > 0 ? s.atm : null,
      isLive,
      quotes: activeQuotes,
      idleQuotes,
      strikeMap: matrix,
      strikes,
      tapeTime: isFiniteNum(s.tp) && s.tp > 0 ? s.tp : null,
    });
  }

  // Parse Historical Minutes Snapshots for Baseline Windows (5m, 15m, 30m, 1h)
  const minutes: Array<[string, number]> = [];
  if (Array.isArray(raw.minutes)) {
    for (const entry of raw.minutes) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && isFiniteNum(entry[1])) {
        minutes.push([entry[0], entry[1]]);
      }
    }
    minutes.sort((a, b) => a[1] - b[1]);
  }

  // Parse Expiry Ladders
  const ladders: Record<string, string[]> = {};
  if (raw.ladders && typeof raw.ladders === 'object' && !Array.isArray(raw.ladders)) {
    for (const [sym, dates] of Object.entries(raw.ladders as Record<string, unknown>)) {
      if (Array.isArray(dates) && dates.length > 0) {
        ladders[sym.toUpperCase().trim()] = dates.filter(
          (d) => typeof d === 'string' && DATE_REGEX.test(d)
        ).sort();
      }
    }
  }

  return {
    at: raw.t,
    date: raw.date,
    series: parsedSeriesList,
    minutes,
    ...(Object.keys(ladders).length > 0 ? { ladders } : {}),
  };
}

// ---------------------------------------------------------------------------
// 5. BASELINE TIME SELECTOR
// ---------------------------------------------------------------------------

/**
 * Finds the nearest stored minute timestamp from `targetMinutesAgo` within safety tolerance.
 */
export function pickBaselineMinute(
  market: ParsedMarketFile,
  targetMinutesAgo: number,
  toleranceMs = 120_000
): { minute: string; at: number } | null {
  const targetMs = market.at - targetMinutesAgo * 60_000;
  let best: [string, number] | null = null;

  for (const entry of market.minutes) {
    if (entry[1] >= market.at) continue;
    if (!best || Math.abs(entry[1] - targetMs) < Math.abs(best[1] - targetMs)) {
      best = entry;
    }
  }

  if (!best || Math.abs(best[1] - targetMs) > toleranceMs) return null;
  return { minute: best[0], at: best[1] };
}