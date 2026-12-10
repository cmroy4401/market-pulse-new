// src/services/optionChainFeed.ts
import {
  parseMarketFile,
  type ContractMarket,
  type ContractQuote,
  type ContractSeries,
} from '../features/options-scanner/contractScanModel';
import { nearSeries } from '../features/market-flow/marketFlowModel';
import { isMarketSessionTime } from '../lib/marketSession';
import { upstoxFeed, type AtmOptionPremium } from './upstoxFeed';

const BACKEND_URL = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'http://localhost:8787'
    : '')
).replace(/\/+$/, '');

const INDEX_UNDERLYINGS = new Set([
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'FINNIFTY',
  'MIDCPNIFTY',
]);

const CHAIN_CACHE_TTL_MS = 35_000;
const ERROR_RETRY_MS = 12_000;

export interface LiveAtmExtended extends AtmOptionPremium {
  ceBid?: number;
  ceAsk?: number;
  peBid?: number;
  peAsk?: number;
  itmCeStrike?: number;
  itmCeLtp?: number;
  itmCeBid?: number;
  itmCeAsk?: number;
  itmPeStrike?: number;
  itmPeLtp?: number;
  itmPeBid?: number;
  itmPeAsk?: number;
}

export interface OptionLegSnapshot {
  symbol: string;
  side: 'CE' | 'PE';
  isIndex: boolean;
  selectionMode: 'ITM1' | 'ATM';
  strike: number;
  expiry: string | null;
  ltp: number;
  bid: number;
  ask: number;
  spreadPct: number | null;
  delta: number | null;
  iv: number | null;
  oi: number;
  putWallStrike: number | null;
  callWallStrike: number | null;
  pcr: number | null;
  liquid: boolean;
  liquidityWarning: string | null;
  hasLiveData: boolean;
  source: 'chain+live' | 'chain' | 'live-atm' | 'unavailable';
}

let cachedMarket: ContractMarket | null = null;
let cachedAt = 0;
let lastAttemptAt = 0;
let inFlight: Promise<ContractMarket | null> | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber error
    }
  });
}

export function subscribeOptionChain(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export async function refreshOptionChainMarket(force = false): Promise<ContractMarket | null> {
  const now = Date.now();
  if (!force && cachedMarket && now - cachedAt < CHAIN_CACHE_TTL_MS) {
    return cachedMarket;
  }
  if (!force && !cachedMarket && now - lastAttemptAt < ERROR_RETRY_MS) {
    return null;
  }
  if (inFlight) return inFlight;

  lastAttemptAt = now;
  inFlight = fetch(`${BACKEND_URL}/api/market`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const json = await res.json().catch(() => null);
      const parsed = parseMarketFile(json);
      if (parsed) {
        cachedMarket = parsed;
        cachedAt = Date.now();
        notifyListeners();
      }
      return cachedMarket;
    })
    .catch(() => null)
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

function ensureWarmBackground() {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  const ttl = isMarketSessionTime(now) ? CHAIN_CACHE_TTL_MS : 120_000;
  if (!cachedMarket || now - cachedAt >= ttl) {
    void refreshOptionChainMarket(false);
  }
}

function findOiWalls(
  series: ContractSeries,
  spot: number
): { putWallStrike: number | null; callWallStrike: number | null; pcr: number | null } {
  let putOiSum = 0;
  let callOiSum = 0;
  let bestPut: ContractQuote | null = null;
  let bestCall: ContractQuote | null = null;

  for (const q of series.quotes) {
    if (!(q.oi > 0)) continue;
    if (q.side === 'PE') {
      putOiSum += q.oi;
      if (q.strike <= spot && (!bestPut || q.oi > bestPut.oi)) {
        bestPut = q;
      }
    } else {
      callOiSum += q.oi;
      if (q.strike >= spot && (!bestCall || q.oi > bestCall.oi)) {
        bestCall = q;
      }
    }
  }

  return {
    putWallStrike: bestPut ? bestPut.strike : null,
    callWallStrike: bestCall ? bestCall.strike : null,
    pcr: callOiSum > 0 ? Number((putOiSum / callOiSum).toFixed(2)) : null,
  };
}

function pickChainLeg(
  series: ContractSeries,
  side: 'CE' | 'PE',
  spot: number,
  isIndex: boolean
): ContractQuote | null {
  const allQuotes = [...series.quotes, ...(series.idle ?? [])].filter(
    (q) => q.side === side && q.strike > 0
  );
  if (allQuotes.length === 0) return null;

  // Prefer contracts with real LTP > 0
  const priced = allQuotes.filter((q) => q.ltp > 0);
  const pool = priced.length > 0 ? priced : allQuotes;

  if (isIndex) {
    // 1-Step ITM for Indices:
    // CE -> highest strike strictly below spot (deepest safety without losing liquidity)
    // PE -> lowest strike strictly above spot
    const itmCandidates = pool
      .filter((q) => (side === 'CE' ? q.strike < spot : q.strike > spot))
      .sort((a, b) => (side === 'CE' ? b.strike - a.strike : a.strike - b.strike));
    if (itmCandidates.length > 0) return itmCandidates[0];
  }

  // ATM for F&O Stocks (and fallback if spot is at chain boundary)
  const sortedByAtm = [...pool].sort(
    (a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot)
  );
  return sortedByAtm[0] ?? null;
}

function calcSpreadPct(bid: number, ask: number): number | null {
  if (!(bid > 0) || !(ask > 0) || ask < bid) return null;
  const mid = (bid + ask) / 2;
  if (!(mid > 0)) return null;
  return Number((((ask - bid) / mid) * 100).toFixed(2));
}

/**
 * Returns real Option Chain + Greeks snapshot for a symbol & side.
 * - Index: 1-Step ITM
 * - Stock: ATM
 * Never returns fake or guessed premiums if backend data hasn't arrived yet.
 */
export function getOptionLegSnapshot(
  symbol: string,
  spotLtp: number,
  side: 'CE' | 'PE',
  preferredStrike?: number
): OptionLegSnapshot {
  const sym = symbol.toUpperCase().trim();
  const isIndex = INDEX_UNDERLYINGS.has(sym);
  const selectionMode: 'ITM1' | 'ATM' = isIndex ? 'ITM1' : 'ATM';
  const maxAllowedSpread = isIndex ? 3.5 : 4.5;

  ensureWarmBackground();

  const liveAtm = upstoxFeed.getAtmPremium(sym) as LiveAtmExtended | null;
  const series = cachedMarket ? nearSeries(cachedMarket, sym) : null;
  const effectiveSpot = spotLtp > 0 ? spotLtp : series?.spot || 0;

  let chainLeg: ContractQuote | null = null;
  let walls = { putWallStrike: null as number | null, callWallStrike: null as number | null, pcr: null as number | null };

  if (series && effectiveSpot > 0) {
    walls = findOiWalls(series, effectiveSpot);
    if (preferredStrike && preferredStrike > 0) {
      const exact = [...series.quotes, ...(series.idle ?? [])].find(
        (q) => q.side === side && q.strike === preferredStrike
      );
      chainLeg = exact ?? pickChainLeg(series, side, effectiveSpot, isIndex);
    } else {
      chainLeg = pickChainLeg(series, side, effectiveSpot, isIndex);
    }
  }

  // Match fast 20s live quote from /api/options/atm ONLY if strike matches!
  let liveStrike = 0;
  let liveLtp = 0;
  let liveBid = 0;
  let liveAsk = 0;

  if (liveAtm) {
    if (isIndex) {
      const itmS = side === 'CE' ? liveAtm.itmCeStrike ?? 0 : liveAtm.itmPeStrike ?? 0;
      const itmL = side === 'CE' ? liveAtm.itmCeLtp ?? 0 : liveAtm.itmPeLtp ?? 0;
      if (itmS > 0 && itmL > 0) {
        liveStrike = itmS;
        liveLtp = itmL;
        liveBid = side === 'CE' ? liveAtm.itmCeBid ?? 0 : liveAtm.itmPeBid ?? 0;
        liveAsk = side === 'CE' ? liveAtm.itmCeAsk ?? 0 : liveAtm.itmPeAsk ?? 0;
      }
    } else {
      const atmL = side === 'CE' ? liveAtm.ceLtp : liveAtm.peLtp;
      if (liveAtm.strike > 0 && atmL > 0) {
        liveStrike = liveAtm.strike;
        liveLtp = atmL;
        liveBid = side === 'CE' ? liveAtm.ceBid ?? 0 : liveAtm.peBid ?? 0;
        liveAsk = side === 'CE' ? liveAtm.ceAsk ?? 0 : liveAtm.peAsk ?? 0;
      }
    }
  }

  const targetStrike = chainLeg?.strike || liveStrike || 0;
  const sameStrikeLive =
    liveStrike > 0 && (targetStrike === 0 || liveStrike === targetStrike);

  const ltp =
    sameStrikeLive && liveLtp > 0
      ? liveLtp
      : chainLeg && chainLeg.ltp > 0
        ? chainLeg.ltp
        : 0;

  const bid =
    sameStrikeLive && liveBid > 0
      ? liveBid
      : chainLeg?.bid ?? 0;
  const ask =
    sameStrikeLive && liveAsk > 0
      ? liveAsk
      : chainLeg?.ask ?? 0;

  const spreadPct = calcSpreadPct(bid, ask);
  const delta =
    chainLeg?.delta != null && Number.isFinite(chainLeg.delta)
      ? Math.abs(chainLeg.delta)
      : null;
  const iv =
    chainLeg?.iv != null && Number.isFinite(chainLeg.iv) && chainLeg.iv > 0
      ? chainLeg.iv
      : null;

  let liquidityWarning: string | null = null;
  let liquid = ltp > 0;
  if (!(ltp > 0)) {
    liquid = false;
    liquidityWarning = 'Awaiting live option LTP';
  } else if (spreadPct != null && spreadPct > maxAllowedSpread) {
    liquid = false;
    liquidityWarning = `Wide Bid-Ask spread (${spreadPct}%)`;
  }

  const source: OptionLegSnapshot['source'] =
    chainLeg && sameStrikeLive && liveLtp > 0
      ? 'chain+live'
      : chainLeg && ltp > 0
        ? 'chain'
        : sameStrikeLive && liveLtp > 0
          ? 'live-atm'
          : 'unavailable';

  return {
    symbol: sym,
    side,
    isIndex,
    selectionMode,
    strike: targetStrike,
    expiry: series?.expiry ?? null,
    ltp,
    bid,
    ask,
    spreadPct,
    delta,
    iv,
    oi: chainLeg?.oi ?? 0,
    putWallStrike: walls.putWallStrike,
    callWallStrike: walls.callWallStrike,
    pcr: walls.pcr,
    liquid,
    liquidityWarning,
    hasLiveData: ltp > 0,
    source,
  };
}