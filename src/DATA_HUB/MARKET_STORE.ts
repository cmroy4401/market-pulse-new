// src/DATA_HUB/MARKET_STORE.ts
/**
 * ============================================================================
 * FILE: src/DATA_HUB/MARKET_STORE.ts — STEP 01 (FILE 17/19)
 * CENTRAL ZUSTAND V5 MARKET STORE, SHALLOW-DIFF BATCHING & ATOMIC SELECTORS
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve as the single reactive market-state store for all spot quotes, real
 *   ATM/1-step ITM option premiums, tick-direction flashes, market breadth,
 *   22 NSE sectoral board summaries, and live connection/availability status:
 *     - Vanilla Zustand v5 store (`createStore` + `subscribeWithSelector`) so
 *       non-React engines (`DATA_HUB_COORDINATOR`, `STRATEGIES_LIB`,
 *       `AI_AGENTS`) and React 19 components (`useStore` + `useShallow`) share
 *       one tear-free source of truth.
 *     - Structural-sharing shallow-diff ingestion for snapshots and live delta
 *       ticks: unchanged symbols keep exact object identity and no-op frames
 *       trigger zero store notifications.
 *     - Monotonic IST `(date, revision, updatedAt)` anti-rollback protection,
 *       automatic IST calendar rollover purging, and `UNIVERSE_STORE` rotation
 *       pruning for removed F&O tickers.
 *     - Zero-timer tick-direction flash map (`up | down | flat`, `deltaPts`,
 *       `prevLtp`, `at`), direct live tick forwarding into `CANDLE_CACHE.ts`,
 *       and `WeakMap`-memoized breadth, 22-sector board, top-mover, and live
 *       spot-enriched ATM option selectors.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `zustand`, `zustand/vanilla`, `zustand/middleware`,
 *              `zustand/react/shallow`, `./MARKET_TYPES`, `./UNIVERSE_STORE`,
 *              `./QUOTES_API`, `./SSE_STREAM`, `./OPTIONS_ATM_API`,
 *              `./CANDLE_CACHE`.
 *   - Exports: `CORE_INDEX_SYMBOLS`, `SECTOR_BOARD_DEFINITIONS`,
 *              `DataHubLifecycleState`, `TickFlashDirection`,
 *              `TickFlashEntry`, `MarketAvailabilityBanner`,
 *              `MarketServerStatusSummary`, `CoreIndexQuoteItem`,
 *              `MarketBreadthSummary`, `SectorBoardDefinition`,
 *              `SectorBoardSummary`, `MarketMoverKind`,
 *              `MarketMoverQueryOptions`, `MarketMoverEntry`,
 *              `QuotesSnapshotIngestInput`, `AtmSnapshotIngestInput`,
 *              `MarketStoreState`, `MarketStoreActions`, `MarketStore`,
 *              `MarketStoreApi`, `CreateMarketStoreOptions`,
 *              `ConnectionSummary`, `computeMarketBreadth`,
 *              `computeSectorBoardSummaries`, `selectTopMovers`,
 *              `selectQuote`, `selectTickFlash`, `selectAtmPremium`,
 *              `selectEnrichedAtmPremium`, `selectCoreIndexQuotes`,
 *              `selectMarketBreadth`, `selectSectorBoardSummaries`,
 *              `selectConnectionSummary`, `createMarketStore`, `marketStore`,
 *              `useMarketStore`, `useMarketShallow`, `useSpotQuote`,
 *              `useSpotLtp`, `useTickFlash`, `useAtmPremium`,
 *              `useEnrichedAtmPremium`, `useCoreIndexQuotes`,
 *              `useMarketBreadth`, `useSectorBoardSummaries`,
 *              `useSectorBoardSummary`, `useConnectionStatus`,
 *              `useMarketAvailability`, `useMarketStoreMeta`.
 *   - State:   Shared lazy vanilla Zustand v5 store singleton `marketStore`
 *              plus `WeakMap` selector caches (zero network traffic on import).
 *
 * Connected Modules:
 *   - Imports: `zustand/*`, `./MARKET_TYPES`, `./UNIVERSE_STORE`,
 *              `./QUOTES_API`, `./SSE_STREAM`, `./OPTIONS_ATM_API`,
 *              `./CANDLE_CACHE`
 *   - Used by: `DATA_HUB_COORDINATOR.ts`, `HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`,
 *              `CHART_PAGE/`, and `STEP 10 Market Tab Bridge` via `@/DATA_HUB`.
 * ============================================================================
 */

import { createStore } from 'zustand/vanilla';
import { subscribeWithSelector } from 'zustand/middleware';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type {
  ConnectionStatus,
  OptionLegSnapshot,
  Quote,
  SseConnectionState,
} from './MARKET_TYPES';
import { isOptionLegSnapshot } from './MARKET_TYPES';
import {
  getUniverseInstrument,
  isUniverseIndex,
  isUniverseStock,
  resolveUniverseQuoteSymbol,
  subscribeUniverseRotation,
} from './UNIVERSE_STORE';
import { sanitizeAtmPremiumsMap, sanitizeQuotesMap } from './QUOTES_API';
import type {
  NormalizedSseAtm,
  NormalizedSseShutdown,
  NormalizedSseSnapshot,
  NormalizedSseStatus,
  NormalizedSseTicks,
  SseStreamError,
} from './SSE_STREAM';
import {
  enrichAtmOptionPremium,
  getTodayIstDateKey,
  isValidExpiryDate,
} from './OPTIONS_ATM_API';
import type { EnrichedOptionLegSnapshot } from './OPTIONS_ATM_API';
import { candleCache } from './CANDLE_CACHE';

export type DataHubLifecycleState =
  | 'idle'
  | 'booting'
  | 'running'
  | 'degraded'
  | 'stopped';

export type TickFlashDirection = 'up' | 'down' | 'flat';

export interface TickFlashEntry {
  readonly direction: TickFlashDirection;
  readonly deltaPts: number;
  readonly prevLtp: number;
  readonly ltp: number;
  readonly at: number;
}

export interface MarketAvailabilityBanner {
  readonly kind:
    | 'warming'
    | 'closed'
    | 'no-token'
    | 'token-expired'
    | 'rate-limited'
    | 'capacity-reached'
    | 'shutting-down'
    | 'offline'
    | 'error';
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly at: number;
}

export interface MarketServerStatusSummary {
  readonly ok: boolean;
  readonly connectionStatus: ConnectionStatus;
  readonly marketOpen: boolean | null;
  readonly quotesCount: number;
  readonly atmCount: number;
  readonly sseClients: number | null;
  readonly uptimeSec: number | null;
  readonly serverDate: string | null;
  readonly fetchedAt: number;
  readonly raw?: Readonly<Record<string, unknown>>;
}

export interface CoreIndexQuoteItem {
  readonly symbol: string;
  readonly label: string;
  readonly quote: Quote | null;
}

export interface MarketBreadthSummary {
  readonly totalTracked: number;
  readonly quotedCount: number;
  readonly unquotedCount: number;
  readonly advances: number;
  readonly declines: number;
  readonly unchanged: number;
  /** `advances / declines` when `declines > 0`, else `null` (zero fabricated infinity). */
  readonly adRatio: number | null;
  /** `advances - declines`. */
  readonly adNet: number;
  /** Percentage of advancing stocks among quoted stocks with real `changePct`. */
  readonly advancePct: number | null;
  /** Mean `changePct` across all quoted F&O equities (`null` if none quoted). */
  readonly meanChangePct: number | null;
  readonly strongGainersCount: number;
  readonly strongLosersCount: number;
}

export interface SectorBoardDefinition {
  readonly slug: string;
  readonly label: string;
  readonly primarySymbol: string;
  readonly aliases: readonly string[];
  readonly sectorKeys: readonly string[];
}

export interface SectorBoardSummary {
  readonly slug: string;
  readonly label: string;
  readonly indexSymbol: string;
  readonly indexQuote: Quote | null;
  /** Real index `changePct` when quoted, else constituent mean `changePct` or `null`. */
  readonly changePct: number | null;
  readonly constituentCount: number;
  readonly quotedConstituents: number;
  readonly advances: number;
  readonly declines: number;
  readonly unchanged: number;
  readonly meanConstituentChangePct: number | null;
  readonly topGainer: { readonly symbol: string; readonly changePct: number } | null;
  readonly topLoser: { readonly symbol: string; readonly changePct: number } | null;
}

export type MarketMoverKind = 'gainers' | 'losers' | 'volume';

export interface MarketMoverQueryOptions {
  readonly kind: MarketMoverKind;
  readonly limit?: number;
  /** Restrict to F&O equities only (default: `true`). */
  readonly stocksOnly?: boolean;
  /** Optional sector slug or label filter. */
  readonly sector?: string | null;
  /** Minimum absolute `changePct` threshold (optional). */
  readonly minAbsChangePct?: number;
}

export interface MarketMoverEntry {
  readonly symbol: string;
  readonly quote: Quote;
  readonly rank: number;
}

export interface QuotesSnapshotIngestInput {
  readonly quotes: Readonly<Record<string, Quote>>;
  readonly date?: string | null;
  readonly revision?: number | null;
  readonly at?: number | null;
  readonly seq?: number | null;
  readonly epoch?: string | null;
  readonly marketOpen?: boolean | null;
  /** When `true`, replaces map atomically (e.g. full snapshot or `gapReset: true`). */
  readonly replace?: boolean;
}

export interface AtmSnapshotIngestInput {
  readonly atmPremiums: Readonly<Record<string, OptionLegSnapshot>>;
  readonly date?: string | null;
  readonly at?: number | null;
  readonly replace?: boolean;
}

export interface ConnectionSummary {
  readonly lifecycle: DataHubLifecycleState;
  readonly sseState: SseConnectionState;
  readonly connectionStatus: ConnectionStatus;
  readonly marketOpen: boolean | null;
  readonly isFeedStale: boolean;
  readonly availability: MarketAvailabilityBanner | null;
  readonly lastTickAt: number | null;
  readonly lastSnapshotAt: number | null;
}

/** Core 6 Indian benchmark index strip definitions. */
export const CORE_INDEX_SYMBOLS: readonly {
  readonly symbol: string;
  readonly label: string;
}[] = Object.freeze([
  Object.freeze({ symbol: 'NIFTY', label: 'NIFTY 50' }),
  Object.freeze({ symbol: 'BANKNIFTY', label: 'BANK NIFTY' }),
  Object.freeze({ symbol: 'FINNIFTY', label: 'FINNIFTY' }),
  Object.freeze({ symbol: 'MIDCPNIFTY', label: 'MIDCAP NIFTY' }),
  Object.freeze({ symbol: 'SENSEX', label: 'SENSEX' }),
  Object.freeze({ symbol: 'INDIAVIX', label: 'INDIA VIX' }),
]);

/** Canonical 22 Indian market sectoral board definitions. */
export const SECTOR_BOARD_DEFINITIONS: readonly SectorBoardDefinition[] =
  Object.freeze([
    Object.freeze({
      slug: 'bank',
      label: 'Nifty Bank',
      primarySymbol: 'BANKNIFTY',
      aliases: ['BANKNIFTY', 'NIFTY BANK', 'NIFTY_BANK'],
      sectorKeys: ['bank', 'banking', 'banks', 'nifty bank'],
    }),
    Object.freeze({
      slug: 'it',
      label: 'Nifty IT',
      primarySymbol: 'NIFTY_IT',
      aliases: ['NIFTY_IT', 'NIFTY IT', 'NIFTYIT', 'CNXIT'],
      sectorKeys: ['it', 'information technology', 'software', 'tech', 'nifty it'],
    }),
    Object.freeze({
      slug: 'auto',
      label: 'Nifty Auto',
      primarySymbol: 'NIFTY_AUTO',
      aliases: ['NIFTY_AUTO', 'NIFTY AUTO', 'NIFTYAUTO'],
      sectorKeys: ['auto', 'automobile', 'automobiles', 'nifty auto'],
    }),
    Object.freeze({
      slug: 'pharma',
      label: 'Nifty Pharma',
      primarySymbol: 'NIFTY_PHARMA',
      aliases: ['NIFTY_PHARMA', 'NIFTY PHARMA', 'NIFTYPHARMA'],
      sectorKeys: ['pharma', 'pharmaceuticals', 'nifty pharma'],
    }),
    Object.freeze({
      slug: 'fmcg',
      label: 'Nifty FMCG',
      primarySymbol: 'NIFTY_FMCG',
      aliases: ['NIFTY_FMCG', 'NIFTY FMCG', 'NIFTYFMCG'],
      sectorKeys: ['fmcg', 'consumer staples', 'nifty fmcg'],
    }),
    Object.freeze({
      slug: 'metal',
      label: 'Nifty Metal',
      primarySymbol: 'NIFTY_METAL',
      aliases: ['NIFTY_METAL', 'NIFTY METAL', 'NIFTYMETAL'],
      sectorKeys: ['metal', 'metals', 'metals & mining', 'mining', 'nifty metal'],
    }),
    Object.freeze({
      slug: 'realty',
      label: 'Nifty Realty',
      primarySymbol: 'NIFTY_REALTY',
      aliases: ['NIFTY_REALTY', 'NIFTY REALTY', 'NIFTYREALTY'],
      sectorKeys: ['realty', 'real estate', 'nifty realty'],
    }),
    Object.freeze({
      slug: 'energy',
      label: 'Nifty Energy',
      primarySymbol: 'NIFTY_ENERGY',
      aliases: ['NIFTY_ENERGY', 'NIFTY ENERGY', 'NIFTYENERGY'],
      sectorKeys: ['energy', 'power', 'nifty energy'],
    }),
    Object.freeze({
      slug: 'infra',
      label: 'Nifty Infra',
      primarySymbol: 'NIFTY_INFRA',
      aliases: ['NIFTY_INFRA', 'NIFTY INFRA', 'NIFTYINFRA'],
      sectorKeys: ['infra', 'infrastructure', 'capital goods', 'construction', 'nifty infra'],
    }),
    Object.freeze({
      slug: 'psu-bank',
      label: 'Nifty PSU Bank',
      primarySymbol: 'NIFTY_PSU_BANK',
      aliases: ['NIFTY_PSU_BANK', 'NIFTY PSU BANK', 'NIFTYPSUBANK'],
      sectorKeys: ['psu bank', 'psu-bank', 'public bank', 'nifty psu bank'],
    }),
    Object.freeze({
      slug: 'pvt-bank',
      label: 'Nifty Pvt Bank',
      primarySymbol: 'NIFTY_PVT_BANK',
      aliases: ['NIFTY_PVT_BANK', 'NIFTY PVT BANK', 'NIFTYPVTBANK'],
      sectorKeys: ['pvt bank', 'pvt-bank', 'private bank', 'nifty pvt bank'],
    }),
    Object.freeze({
      slug: 'fin-service',
      label: 'Nifty Fin Service',
      primarySymbol: 'FINNIFTY',
      aliases: ['FINNIFTY', 'NIFTY FIN SERVICE', 'NIFTY_FIN_SERVICE'],
      sectorKeys: ['financial services', 'fin-service', 'finance', 'nbfc', 'insurance', 'finnifty'],
    }),
    Object.freeze({
      slug: 'media',
      label: 'Nifty Media',
      primarySymbol: 'NIFTY_MEDIA',
      aliases: ['NIFTY_MEDIA', 'NIFTY MEDIA', 'NIFTYMEDIA'],
      sectorKeys: ['media', 'entertainment', 'nifty media'],
    }),
    Object.freeze({
      slug: 'consumption',
      label: 'Nifty Consumption',
      primarySymbol: 'NIFTY_CONSUME',
      aliases: ['NIFTY_CONSUME', 'NIFTY CONSUMPTION', 'NIFTY INDIA CONSUMPTION'],
      sectorKeys: ['consumption', 'india consumption', 'retail', 'nifty consumption'],
    }),
    Object.freeze({
      slug: 'commodities',
      label: 'Nifty Commodities',
      primarySymbol: 'NIFTY_COMMODITIES',
      aliases: ['NIFTY_COMMODITIES', 'NIFTY COMMODITIES', 'NIFTYCOMMODITIES'],
      sectorKeys: ['commodities', 'cement', 'chemicals', 'nifty commodities'],
    }),
    Object.freeze({
      slug: 'cpse',
      label: 'Nifty CPSE',
      primarySymbol: 'NIFTY_CPSE',
      aliases: ['NIFTY_CPSE', 'NIFTY CPSE', 'NIFTYCPSE'],
      sectorKeys: ['cpse', 'nifty cpse'],
    }),
    Object.freeze({
      slug: 'pse',
      label: 'Nifty PSE',
      primarySymbol: 'NIFTY_PSE',
      aliases: ['NIFTY_PSE', 'NIFTY PSE', 'NIFTYPSE'],
      sectorKeys: ['pse', 'psu', 'nifty pse'],
    }),
    Object.freeze({
      slug: 'mnc',
      label: 'Nifty MNC',
      primarySymbol: 'NIFTY_MNC',
      aliases: ['NIFTY_MNC', 'NIFTY MNC', 'NIFTYMNC'],
      sectorKeys: ['mnc', 'nifty mnc'],
    }),
    Object.freeze({
      slug: 'services',
      label: 'Nifty Services',
      primarySymbol: 'NIFTY_SERV_SECTOR',
      aliases: ['NIFTY_SERV_SECTOR', 'NIFTY SERV SECTOR', 'NIFTY SERVICES SECTOR'],
      sectorKeys: ['services', 'telecom', 'aviation', 'logistics', 'nifty services'],
    }),
    Object.freeze({
      slug: 'healthcare',
      label: 'Nifty Healthcare',
      primarySymbol: 'NIFTY_HEALTHCARE',
      aliases: ['NIFTY_HEALTHCARE', 'NIFTY HEALTHCARE', 'NIFTY HEALTHCARE INDEX'],
      sectorKeys: ['healthcare', 'hospitals', 'diagnostics', 'nifty healthcare'],
    }),
    Object.freeze({
      slug: 'oil-gas',
      label: 'Nifty Oil & Gas',
      primarySymbol: 'NIFTY_OIL_GAS',
      aliases: ['NIFTY_OIL_GAS', 'NIFTY OIL AND GAS', 'NIFTY OIL & GAS'],
      sectorKeys: ['oil & gas', 'oil and gas', 'oil-gas', 'oil', 'gas', 'nifty oil & gas'],
    }),
    Object.freeze({
      slug: 'consumer-durables',
      label: 'Nifty Consumer Durables',
      primarySymbol: 'NIFTY_CONSUMER_DURABLES',
      aliases: [
        'NIFTY_CONSUMER_DURABLES',
        'NIFTY CONSUMER DURABLES',
        'NIFTY_CONSR_DURBL',
        'NIFTY CONSR DURBL',
      ],
      sectorKeys: ['consumer durables', 'consumer-durables', 'durables', 'nifty consumer durables'],
    }),
  ]);

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeSectorToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[&_/-]+/g, ' ').replace(/\s+/g, ' ');
}

function readInstrumentSector(symbol: string): string | null {
  const inst = getUniverseInstrument(symbol) as
    | ({ readonly sector?: unknown; readonly sectorSlug?: unknown } & Record<string, unknown>)
    | null
    | undefined;
  if (!inst) {
    return null;
  }
  if (typeof inst.sector === 'string' && inst.sector.trim()) {
    return inst.sector.trim();
  }
  if (typeof inst.sectorSlug === 'string' && inst.sectorSlug.trim()) {
    return inst.sectorSlug.trim();
  }
  return null;
}

function areQuotesEqual(a: Quote | undefined, b: Quote): boolean {
  if (!a) {
    return false;
  }
  return (
    a.ltp === b.ltp &&
    a.open === b.open &&
    a.high === b.high &&
    a.low === b.low &&
    a.prevClose === b.prevClose &&
    a.changePct === b.changePct &&
    a.changePts === b.changePts &&
    a.volume === b.volume &&
    a.updatedAt === b.updatedAt &&
    a.vwap === b.vwap &&
    a.avgVolume === b.avgVolume &&
    a.lastTradeAt === b.lastTradeAt
  );
}

function areAtmPremiumsEqual(
  a: OptionLegSnapshot | undefined,
  b: OptionLegSnapshot
): boolean {
  if (!a) {
    return false;
  }
  return (
    a.strike === b.strike &&
    a.expiry === b.expiry &&
    a.ceKey === b.ceKey &&
    a.peKey === b.peKey &&
    a.ceLtp === b.ceLtp &&
    a.peLtp === b.peLtp &&
    a.ceBid === b.ceBid &&
    a.ceAsk === b.ceAsk &&
    a.ceOi === b.ceOi &&
    a.peBid === b.peBid &&
    a.peAsk === b.peAsk &&
    a.peOi === b.peOi &&
    a.itmCeStrike === b.itmCeStrike &&
    a.itmCeLtp === b.itmCeLtp &&
    a.itmCeBid === b.itmCeBid &&
    a.itmCeAsk === b.itmCeAsk &&
    a.itmCeOi === b.itmCeOi &&
    a.itmPeStrike === b.itmPeStrike &&
    a.itmPeLtp === b.itmPeLtp &&
    a.itmPeBid === b.itmPeBid &&
    a.itmPeAsk === b.itmPeAsk &&
    a.itmPeOi === b.itmPeOi &&
    a.updatedAt === b.updatedAt
  );
}

const BREADTH_MEMO = new WeakMap<
  Readonly<Record<string, Quote>>,
  MarketBreadthSummary
>();
const SECTOR_BOARDS_MEMO = new WeakMap<
  Readonly<Record<string, Quote>>,
  readonly SectorBoardSummary[]
>();
const CORE_INDICES_MEMO = new WeakMap<
  Readonly<Record<string, Quote>>,
  readonly CoreIndexQuoteItem[]
>();
const ENRICHED_ATM_MEMO = new WeakMap<
  OptionLegSnapshot,
  { readonly spotLtp: number | null; readonly value: EnrichedOptionLegSnapshot }
>();

/**
 * Computes real F&O equity market breadth (`advances`, `declines`, `unchanged`,
 * `adRatio`, `meanChangePct`) strictly from quotes carrying verified
 * `changePct !== null`. Never fabricates breadth on unquoted tickers.
 */
export function computeMarketBreadth(
  quotes: Readonly<Record<string, Quote>>,
  stockSymbols?: readonly string[]
): MarketBreadthSummary {
  const entries = stockSymbols
    ? stockSymbols.map((sym) => [sym, quotes[sym]] as const)
    : Object.entries(quotes).filter(
        ([sym]) => isUniverseStock(sym) || !isUniverseIndex(sym)
      );

  let quotedCount = 0;
  let unquotedCount = 0;
  let advances = 0;
  let declines = 0;
  let unchanged = 0;
  let strongGainersCount = 0;
  let strongLosersCount = 0;
  let changeSum = 0;
  let changeCount = 0;

  for (const [, quote] of entries) {
    if (!quote || !Number.isFinite(quote.ltp) || quote.ltp <= 0) {
      unquotedCount += 1;
      continue;
    }
    quotedCount += 1;
    const chg = quote.changePct;
    if (chg === null || !Number.isFinite(chg)) {
      continue;
    }
    changeSum += chg;
    changeCount += 1;
    if (chg > 0) {
      advances += 1;
      if (chg >= 2.0) {
        strongGainersCount += 1;
      }
    } else if (chg < 0) {
      declines += 1;
      if (chg <= -2.0) {
        strongLosersCount += 1;
      }
    } else {
      unchanged += 1;
    }
  }

  return Object.freeze({
    totalTracked: entries.length,
    quotedCount,
    unquotedCount,
    advances,
    declines,
    unchanged,
    adRatio: declines > 0 ? round2(advances / declines) : null,
    adNet: advances - declines,
    advancePct: changeCount > 0 ? round2((advances / changeCount) * 100) : null,
    meanChangePct: changeCount > 0 ? round2(changeSum / changeCount) : null,
    strongGainersCount,
    strongLosersCount,
  });
}

function findIndexQuoteForSector(
  quotes: Readonly<Record<string, Quote>>,
  def: SectorBoardDefinition
): { readonly symbol: string; readonly quote: Quote | null } {
  for (const alias of def.aliases) {
    const resolved = resolveUniverseQuoteSymbol(alias);
    if (resolved && quotes[resolved]) {
      return { symbol: resolved, quote: quotes[resolved] ?? null };
    }
    if (quotes[alias]) {
      return { symbol: alias, quote: quotes[alias] ?? null };
    }
  }
  const fallback = resolveUniverseQuoteSymbol(def.primarySymbol) ?? def.primarySymbol;
  return { symbol: fallback, quote: quotes[fallback] ?? null };
}

/**
 * Aggregates live index quotes and F&O constituent breadth across all 22 NSE
 * sectoral boards in a single pass. Preserves `null` when quotes are absent.
 */
export function computeSectorBoardSummaries(
  quotes: Readonly<Record<string, Quote>>,
  definitions: readonly SectorBoardDefinition[] = SECTOR_BOARD_DEFINITIONS
): readonly SectorBoardSummary[] {
  // Pre-bucket quoted F&O equities by normalized sector label once in O(N).
  const stocksBySectorToken = new Map<
    string,
    Array<{ readonly symbol: string; readonly quote: Quote }>
  >();

  for (const [symbol, quote] of Object.entries(quotes)) {
    if (!quote || isUniverseIndex(symbol)) {
      continue;
    }
    const rawSector = readInstrumentSector(symbol);
    if (!rawSector) {
      continue;
    }
    const token = normalizeSectorToken(rawSector);
    let list = stocksBySectorToken.get(token);
    if (!list) {
      list = [];
      stocksBySectorToken.set(token, list);
    }
    list.push({ symbol, quote });
  }

  const summaries: SectorBoardSummary[] = definitions.map((def) => {
    const idx = findIndexQuoteForSector(quotes, def);

    const seen = new Set<string>();
    let constituentCount = 0;
    let quotedConstituents = 0;
    let advances = 0;
    let declines = 0;
    let unchanged = 0;
    let chgSum = 0;
    let chgCount = 0;
    let topGainer: { readonly symbol: string; readonly changePct: number } | null =
      null;
    let topLoser: { readonly symbol: string; readonly changePct: number } | null =
      null;

    for (const rawKey of def.sectorKeys) {
      const bucket = stocksBySectorToken.get(normalizeSectorToken(rawKey));
      if (!bucket) {
        continue;
      }
      for (const item of bucket) {
        if (seen.has(item.symbol)) {
          continue;
        }
        seen.add(item.symbol);
        constituentCount += 1;
        quotedConstituents += 1;

        const chg = item.quote.changePct;
        if (chg === null || !Number.isFinite(chg)) {
          continue;
        }
        chgSum += chg;
        chgCount += 1;
        if (chg > 0) {
          advances += 1;
        } else if (chg < 0) {
          declines += 1;
        } else {
          unchanged += 1;
        }

        if (!topGainer || chg > topGainer.changePct) {
          topGainer = Object.freeze({ symbol: item.symbol, changePct: chg });
        }
        if (!topLoser || chg < topLoser.changePct) {
          topLoser = Object.freeze({ symbol: item.symbol, changePct: chg });
        }
      }
    }

    const meanConstituentChangePct =
      chgCount > 0 ? round2(chgSum / chgCount) : null;
    const indexChg =
      idx.quote && idx.quote.changePct !== null ? idx.quote.changePct : null;

    return Object.freeze({
      slug: def.slug,
      label: def.label,
      indexSymbol: idx.symbol,
      indexQuote: idx.quote,
      changePct: indexChg ?? meanConstituentChangePct,
      constituentCount,
      quotedConstituents,
      advances,
      declines,
      unchanged,
      meanConstituentChangePct,
      topGainer,
      topLoser,
    });
  });

  return Object.freeze(summaries);
}

/**
 * Ranks live market movers (`gainers`, `losers`, or `volume`) strictly from
 * real quoted fields with optional stock-only and sector filtering.
 */
export function selectTopMovers(
  quotes: Readonly<Record<string, Quote>>,
  options: MarketMoverQueryOptions
): readonly MarketMoverEntry[] {
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 15)));
  const stocksOnly = options.stocksOnly !== false;
  const sectorFilter =
    typeof options.sector === 'string' && options.sector.trim()
      ? normalizeSectorToken(options.sector)
      : null;
  const minAbs =
    typeof options.minAbsChangePct === 'number' &&
    Number.isFinite(options.minAbsChangePct)
      ? Math.abs(options.minAbsChangePct)
      : 0;

  const candidates: Array<{ readonly symbol: string; readonly quote: Quote }> = [];

  for (const [symbol, quote] of Object.entries(quotes)) {
    if (!quote || !Number.isFinite(quote.ltp) || quote.ltp <= 0) {
      continue;
    }
    if (stocksOnly && isUniverseIndex(symbol)) {
      continue;
    }
    if (sectorFilter) {
      const sec = readInstrumentSector(symbol);
      if (!sec || normalizeSectorToken(sec) !== sectorFilter) {
        continue;
      }
    }

    if (options.kind === 'volume') {
      if (quote.volume === null || !Number.isFinite(quote.volume) || quote.volume <= 0) {
        continue;
      }
    } else {
      if (quote.changePct === null || !Number.isFinite(quote.changePct)) {
        continue;
      }
      if (Math.abs(quote.changePct) < minAbs) {
        continue;
      }
    }

    candidates.push({ symbol, quote });
  }

  candidates.sort((a, b) => {
    if (options.kind === 'volume') {
      return (b.quote.volume ?? 0) - (a.quote.volume ?? 0) || a.symbol.localeCompare(b.symbol);
    }
    if (options.kind === 'gainers') {
      return (
        (b.quote.changePct ?? -Infinity) - (a.quote.changePct ?? -Infinity) ||
        a.symbol.localeCompare(b.symbol)
      );
    }
    return (
      (a.quote.changePct ?? Infinity) - (b.quote.changePct ?? Infinity) ||
      a.symbol.localeCompare(b.symbol)
    );
  });

  return Object.freeze(
    candidates.slice(0, limit).map((item, idx) =>
      Object.freeze({
        symbol: item.symbol,
        quote: item.quote,
        rank: idx + 1,
      })
    )
  );
}
export interface MarketStoreState {
  readonly lifecycle: DataHubLifecycleState;
  readonly sseState: SseConnectionState;
  readonly connectionStatus: ConnectionStatus;
  readonly marketOpen: boolean | null;
  readonly isFeedStale: boolean;
  readonly sessionDate: string;
  readonly revision: number;
  readonly epoch: string | null;
  readonly lastSeq: number;
  readonly universeRevision: number;
  readonly quotes: Readonly<Record<string, Quote>>;
  readonly quotesCount: number;
  readonly quotesVersion: number;
  readonly atmPremiums: Readonly<Record<string, OptionLegSnapshot>>;
  readonly atmCount: number;
  readonly atmVersion: number;
  readonly tickFlashes: Readonly<Record<string, TickFlashEntry>>;
  readonly lastSnapshotAt: number | null;
  readonly lastTickAt: number | null;
  readonly lastAtmAt: number | null;
  readonly availability: MarketAvailabilityBanner | null;
  readonly serverStatus: MarketServerStatusSummary | null;
}

export interface MarketStoreActions {
  setLifecycle: (lifecycle: DataHubLifecycleState) => void;
  setSseState: (sseState: SseConnectionState) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setMarketOpen: (marketOpen: boolean | null) => void;
  setFeedStale: (isFeedStale: boolean) => void;
  setAvailability: (availability: MarketAvailabilityBanner | null) => void;
  setServerStatus: (serverStatus: MarketServerStatusSummary | null) => void;
  applyQuotesSnapshot: (input: QuotesSnapshotIngestInput) => number;
  applyQuoteTicks: (
    ticks: Readonly<Record<string, Quote>>,
    meta?: {
      readonly at?: number;
      readonly seq?: number | null;
      readonly epoch?: string | null;
      readonly date?: string | null;
    }
  ) => number;
  applyAtmSnapshot: (input: AtmSnapshotIngestInput) => number;
  applyAtmTicks: (
    atmPremiums: Readonly<Record<string, OptionLegSnapshot>>,
    meta?: { readonly at?: number }
  ) => number;
  applySseSnapshot: (snapshot: NormalizedSseSnapshot) => number;
  applySseTicks: (ticks: NormalizedSseTicks) => number;
  applySseAtm: (atm: NormalizedSseAtm) => number;
  applySseStatus: (status: NormalizedSseStatus) => void;
  applySseShutdown: (shutdown: NormalizedSseShutdown) => void;
  applySseError: (error: SseStreamError) => void;
  pruneToUniverse: (
    allowedSymbols: ReadonlySet<string>,
    universeRevision?: number
  ) => { readonly removedQuotes: number; readonly removedAtm: number };
  clearExpiredFlashes: (maxAgeMs?: number) => number;
  resetSession: (nextDate?: string) => void;
}

export type MarketStore = MarketStoreState & MarketStoreActions;

export interface CreateMarketStoreOptions {
  /** Forward every genuinely changed spot tick into `CANDLE_CACHE` (default: `true`). */
  readonly syncCandlesOnTick?: boolean;
  /** Auto-prune quotes/ATM when `UNIVERSE_STORE` rotates structurally (default: `false` on isolated test stores, `true` on shared singleton). */
  readonly autoSyncUniverse?: boolean;
  readonly now?: () => number;
}

const EMPTY_QUOTES: Readonly<Record<string, Quote>> = Object.freeze({});
const EMPTY_ATM: Readonly<Record<string, OptionLegSnapshot>> = Object.freeze({});
const EMPTY_FLASHES: Readonly<Record<string, TickFlashEntry>> = Object.freeze({});

function mapStatusBanner(
  status: NormalizedSseStatus
): MarketAvailabilityBanner | null {
  const code = status.code?.toUpperCase() ?? '';
  if (!code) {
    if (status.mode === 'replay' && status.synced) {
      return null;
    }
    return null;
  }

  const at = status.at ?? status.receivedAt;
  const message = status.message ?? `Market stream status: ${code}`;

  if (code === 'NO_UPSTOX_TOKEN') {
    return Object.freeze({
      kind: 'no-token',
      code,
      message,
      retryable: false,
      retryAfterMs: null,
      at,
    });
  }
  if (code === 'TOKEN_EXPIRED') {
    return Object.freeze({
      kind: 'token-expired',
      code,
      message,
      retryable: false,
      retryAfterMs: null,
      at,
    });
  }
  if (code === 'MARKET_CLOSED_NO_QUOTES') {
    return Object.freeze({
      kind: 'closed',
      code,
      message,
      retryable: true,
      retryAfterMs: null,
      at,
    });
  }
  if (code === 'QUOTES_WARMING') {
    return Object.freeze({
      kind: 'warming',
      code,
      message,
      retryable: true,
      retryAfterMs: 3_000,
      at,
    });
  }

  return Object.freeze({
    kind: 'error',
    code,
    message,
    retryable: true,
    retryAfterMs: null,
    at,
  });
}

function mapSseErrorBanner(error: SseStreamError): MarketAvailabilityBanner {
  let kind: MarketAvailabilityBanner['kind'] = 'error';
  if (error.code === 'TOO_MANY_STREAMS') {
    kind = 'rate-limited';
  } else if (error.code === 'CAPACITY_REACHED') {
    kind = 'capacity-reached';
  } else if (error.code === 'SERVER_SHUTTING_DOWN') {
    kind = 'shutting-down';
  } else if (
    error.code === 'NETWORK_ERROR' ||
    error.code === 'CONNECT_TIMEOUT' ||
    error.code === 'STALE_TIMEOUT' ||
    error.code === 'EVENTSOURCE_ERROR'
  ) {
    kind = 'offline';
  }

  return Object.freeze({
    kind,
    code: error.serverCode ?? error.code,
    message: error.message,
    retryable: error.retryable,
    retryAfterMs: error.retryAfterMs,
    at: error.at,
  });
}

function createInitialState(todayIst: string): MarketStoreState {
  return {
    lifecycle: 'idle',
    sseState: 'idle',
    connectionStatus: 'disconnected',
    marketOpen: null,
    isFeedStale: false,
    sessionDate: todayIst,
    revision: 0,
    epoch: null,
    lastSeq: 0,
    universeRevision: 0,
    quotes: EMPTY_QUOTES,
    quotesCount: 0,
    quotesVersion: 0,
    atmPremiums: EMPTY_ATM,
    atmCount: 0,
    atmVersion: 0,
    tickFlashes: EMPTY_FLASHES,
    lastSnapshotAt: null,
    lastTickAt: null,
    lastAtmAt: null,
    availability: null,
    serverStatus: null,
  };
}

function buildMarketStoreInternal(options?: CreateMarketStoreOptions) {
  const syncCandlesOnTick = options?.syncCandlesOnTick !== false;
  const now = options?.now ?? Date.now;
  const initialDate = getTodayIstDateKey(now());

  const store = createStore<MarketStore>()(
    subscribeWithSelector((set, get) => ({
      ...createInitialState(initialDate),

      setLifecycle(lifecycle) {
        if (get().lifecycle === lifecycle) {
          return;
        }
        set({ lifecycle });
      },

      setSseState(sseState) {
        const prev = get();
        const nextStale = sseState === 'stale' ? true : sseState === 'open' ? false : prev.isFeedStale;
        if (prev.sseState === sseState && prev.isFeedStale === nextStale) {
          return;
        }
        set({ sseState, isFeedStale: nextStale });
      },

      setConnectionStatus(connectionStatus) {
        if (get().connectionStatus === connectionStatus) {
          return;
        }
        set({ connectionStatus });
      },

      setMarketOpen(marketOpen) {
        if (get().marketOpen === marketOpen) {
          return;
        }
        set({ marketOpen });
      },

      setFeedStale(isFeedStale) {
        if (get().isFeedStale === isFeedStale) {
          return;
        }
        set({ isFeedStale });
      },

      setAvailability(availability) {
        const prev = get().availability;
        if (
          prev === availability ||
          (prev !== null &&
            availability !== null &&
            prev.kind === availability.kind &&
            prev.code === availability.code &&
            prev.message === availability.message)
        ) {
          return;
        }
        set({ availability });
      },

      setServerStatus(serverStatus) {
        const prev = get();
        const nextPatch: Partial<MarketStoreState> = { serverStatus };
        if (serverStatus) {
          if (serverStatus.marketOpen !== null) {
            nextPatch.marketOpen = serverStatus.marketOpen;
          }
          if (prev.sseState !== 'open') {
            nextPatch.connectionStatus = serverStatus.connectionStatus;
          }
        }
        set(nextPatch);
      },

      applyQuotesSnapshot(input) {
        const state = get();
        const ts =
          typeof input.at === 'number' && Number.isFinite(input.at) && input.at > 0
            ? Math.round(input.at)
            : now();

        const incomingDate =
          typeof input.date === 'string' && isValidExpiryDate(input.date)
            ? input.date
            : getTodayIstDateKey(ts);

        // Reject previous-day snapshots cleanly.
        if (incomingDate < state.sessionDate) {
          return 0;
        }

        const rolledOver = incomingDate > state.sessionDate;
        const incomingRev =
          typeof input.revision === 'number' && Number.isFinite(input.revision)
            ? Math.floor(input.revision)
            : null;

        // Monotonic revision anti-rollback on same-day full snapshots (unless explicit replace/gapReset).
        if (
          !rolledOver &&
          !input.replace &&
          incomingRev !== null &&
          incomingRev > 0 &&
          incomingRev < state.revision
        ) {
          return 0;
        }

        const sanitized = sanitizeQuotesMap(input.quotes, ts);
        const baseQuotes = rolledOver || input.replace ? EMPTY_QUOTES : state.quotes;
        const baseFlashes = rolledOver || input.replace ? EMPTY_FLASHES : state.tickFlashes;

        let nextQuotes: Record<string, Quote> | null =
          rolledOver || input.replace ? {} : null;
        let nextFlashes: Record<string, TickFlashEntry> | null =
          rolledOver || input.replace ? {} : null;
        let changedCount = 0;

        for (const [symbol, incoming] of Object.entries(sanitized.quotes)) {
          const existing = baseQuotes[symbol];

          // Preserve exact existing reference if nothing changed.
          if (existing && areQuotesEqual(existing, incoming)) {
            if (nextQuotes) {
              nextQuotes[symbol] = existing;
            }
            continue;
          }

          if (!nextQuotes) {
            nextQuotes = { ...baseQuotes };
          }
          nextQuotes[symbol] = incoming;
          changedCount += 1;

          if (existing && existing.ltp !== incoming.ltp) {
            if (!nextFlashes) {
              nextFlashes = { ...baseFlashes };
            }
            const deltaPts = round2(incoming.ltp - existing.ltp);
            nextFlashes[symbol] = Object.freeze({
              direction: deltaPts > 0 ? 'up' : deltaPts < 0 ? 'down' : 'flat',
              deltaPts,
              prevLtp: existing.ltp,
              ltp: incoming.ltp,
              at: ts,
            });
          }
        }

        const finalQuotes = nextQuotes ?? baseQuotes;
        const finalCount = Object.keys(finalQuotes).length;
        const structureChanged =
          rolledOver ||
          changedCount > 0 ||
          finalCount !== state.quotesCount;

        if (!structureChanged && input.marketOpen === undefined && !input.epoch) {
          return 0;
        }

        const nextPatch: Partial<MarketStoreState> = {
          sessionDate: incomingDate,
          lastSnapshotAt: ts,
          isFeedStale: false,
        };

        if (incomingRev !== null && (rolledOver || input.replace || incomingRev >= state.revision)) {
          nextPatch.revision = incomingRev;
        }
        if (typeof input.seq === 'number' && Number.isSafeInteger(input.seq) && input.seq >= 0) {
          nextPatch.lastSeq = rolledOver || input.replace ? input.seq : Math.max(state.lastSeq, input.seq);
        }
        if (typeof input.epoch === 'string' && input.epoch.trim()) {
          nextPatch.epoch = input.epoch.trim();
        }
        if (typeof input.marketOpen === 'boolean') {
          nextPatch.marketOpen = input.marketOpen;
        }
        if (finalCount > 0) {
          nextPatch.availability = null;
          nextPatch.connectionStatus = 'live';
        }

        if (rolledOver) {
          nextPatch.atmPremiums = EMPTY_ATM;
          nextPatch.atmCount = 0;
          nextPatch.atmVersion = state.atmVersion + 1;
        }

        if (structureChanged) {
          nextPatch.quotes = finalQuotes;
          nextPatch.quotesCount = finalCount;
          nextPatch.quotesVersion = state.quotesVersion + 1;
          if (nextFlashes) {
            nextPatch.tickFlashes = nextFlashes;
          }
        }

        set(nextPatch);
        return changedCount;
      },

      applyQuoteTicks(ticks, meta) {
        const state = get();
        const ts =
          typeof meta?.at === 'number' && Number.isFinite(meta.at) && meta.at > 0
            ? Math.round(meta.at)
            : now();

        const tickDate =
          typeof meta?.date === 'string' && isValidExpiryDate(meta.date)
            ? meta.date
            : getTodayIstDateKey(ts);

        if (tickDate < state.sessionDate) {
          return 0;
        }

        const rolledOver = tickDate > state.sessionDate;
        const baseQuotes = rolledOver ? EMPTY_QUOTES : state.quotes;
        const baseFlashes = rolledOver ? EMPTY_FLASHES : state.tickFlashes;

        let nextQuotes: Record<string, Quote> | null = rolledOver ? {} : null;
        let nextFlashes: Record<string, TickFlashEntry> | null = rolledOver ? {} : null;
        const changedQuotes: Quote[] = [];

        for (const [rawSym, incoming] of Object.entries(ticks)) {
          if (!incoming || !Number.isFinite(incoming.ltp) || incoming.ltp <= 0) {
            continue;
          }
          const symbol =
            resolveUniverseQuoteSymbol(rawSym || incoming.symbol) ??
            rawSym.trim().toUpperCase();
          if (!symbol) {
            continue;
          }

          const existing = baseQuotes[symbol];

          // Reject out-of-order stale ticks older than existing quote timestamp.
          if (
            existing &&
            Number.isFinite(incoming.updatedAt) &&
            Number.isFinite(existing.updatedAt) &&
            incoming.updatedAt > 0 &&
            incoming.updatedAt < existing.updatedAt
          ) {
            continue;
          }

          if (existing && areQuotesEqual(existing, incoming)) {
            continue;
          }

          if (!nextQuotes) {
            nextQuotes = { ...baseQuotes };
          }
          nextQuotes[symbol] = incoming;
          changedQuotes.push(incoming);

          if (existing && existing.ltp !== incoming.ltp) {
            if (!nextFlashes) {
              nextFlashes = { ...baseFlashes };
            }
            const deltaPts = round2(incoming.ltp - existing.ltp);
            nextFlashes[symbol] = Object.freeze({
              direction: deltaPts > 0 ? 'up' : deltaPts < 0 ? 'down' : 'flat',
              deltaPts,
              prevLtp: existing.ltp,
              ltp: incoming.ltp,
              at: ts,
            });
          }
        }

        if (changedQuotes.length === 0 && !rolledOver) {
          if (
            typeof meta?.seq === 'number' &&
            Number.isSafeInteger(meta.seq) &&
            meta.seq > state.lastSeq
          ) {
            set({ lastSeq: meta.seq, lastTickAt: ts, isFeedStale: false });
          }
          return 0;
        }

        const finalQuotes = nextQuotes ?? baseQuotes;
        const nextPatch: Partial<MarketStoreState> = {
          sessionDate: tickDate,
          quotes: finalQuotes,
          quotesCount: Object.keys(finalQuotes).length,
          quotesVersion: state.quotesVersion + 1,
          lastTickAt: ts,
          isFeedStale: false,
          connectionStatus: 'live',
          availability: null,
        };

        if (nextFlashes) {
          nextPatch.tickFlashes = nextFlashes;
        }
        if (typeof meta?.seq === 'number' && Number.isSafeInteger(meta.seq) && meta.seq > 0) {
          nextPatch.lastSeq = Math.max(state.lastSeq, meta.seq);
        }
        if (typeof meta?.epoch === 'string' && meta.epoch.trim()) {
          nextPatch.epoch = meta.epoch.trim();
        }
        if (rolledOver) {
          nextPatch.atmPremiums = EMPTY_ATM;
          nextPatch.atmCount = 0;
          nextPatch.atmVersion = state.atmVersion + 1;
        }

        set(nextPatch);

        if (syncCandlesOnTick && changedQuotes.length > 0) {
          for (const q of changedQuotes) {
            candleCache.ingestSpotTick({
              symbol: q.symbol,
              ltp: q.ltp,
              volume: q.volume,
              updatedAt: q.updatedAt,
            });
          }
        }

        return changedQuotes.length;
      },

      applyAtmSnapshot(input) {
        const state = get();
        const ts =
          typeof input.at === 'number' && Number.isFinite(input.at) && input.at > 0
            ? Math.round(input.at)
            : now();
        const incomingDate =
          typeof input.date === 'string' && isValidExpiryDate(input.date)
            ? input.date
            : getTodayIstDateKey(ts);

        if (incomingDate < state.sessionDate) {
          return 0;
        }

        const sanitized = sanitizeAtmPremiumsMap(input.atmPremiums);
        const replace = Boolean(input.replace) || incomingDate > state.sessionDate;
        const baseAtm = replace ? EMPTY_ATM : state.atmPremiums;

        let nextAtm: Record<string, OptionLegSnapshot> | null = replace ? {} : null;
        let changedCount = 0;

        for (const [symbol, incoming] of Object.entries(sanitized.atmPremiums)) {
          const existing = baseAtm[symbol];
          if (existing && areAtmPremiumsEqual(existing, incoming)) {
            if (nextAtm) {
              nextAtm[symbol] = existing;
            }
            continue;
          }
          if (!nextAtm) {
            nextAtm = { ...baseAtm };
          }
          nextAtm[symbol] = incoming;
          changedCount += 1;
        }

        const finalAtm = nextAtm ?? baseAtm;
        const finalCount = Object.keys(finalAtm).length;
        if (changedCount === 0 && finalCount === state.atmCount) {
          return 0;
        }

        set({
          atmPremiums: finalAtm,
          atmCount: finalCount,
          atmVersion: state.atmVersion + 1,
          lastAtmAt: ts,
        });
        return changedCount;
      },

      applyAtmTicks(atmPremiums, meta) {
        const state = get();
        const ts =
          typeof meta?.at === 'number' && Number.isFinite(meta.at) && meta.at > 0
            ? Math.round(meta.at)
            : now();

        let nextAtm: Record<string, OptionLegSnapshot> | null = null;
        let changedCount = 0;

        for (const [rawSym, incoming] of Object.entries(atmPremiums)) {
          if (!isOptionLegSnapshot(incoming)) {
            continue;
          }
          const symbol =
            resolveUniverseQuoteSymbol(rawSym) ?? rawSym.trim().toUpperCase();
          if (!symbol) {
            continue;
          }
          const existing = state.atmPremiums[symbol];
          if (existing && areAtmPremiumsEqual(existing, incoming)) {
            continue;
          }
          if (!nextAtm) {
            nextAtm = { ...state.atmPremiums };
          }
          nextAtm[symbol] = incoming;
          changedCount += 1;
        }

        if (changedCount === 0 || !nextAtm) {
          return 0;
        }

        set({
          atmPremiums: nextAtm,
          atmCount: Object.keys(nextAtm).length,
          atmVersion: state.atmVersion + 1,
          lastAtmAt: ts,
        });
        return changedCount;
      },

      applySseSnapshot(snapshot) {
        const quotesChanged = get().applyQuotesSnapshot({
          quotes: snapshot.quotes,
          date: snapshot.date,
          revision: snapshot.revision,
          at: snapshot.at,
          seq: snapshot.seq,
          epoch: snapshot.epoch,
          marketOpen: snapshot.marketOpen,
          replace: snapshot.gapReset || snapshot.count > 0,
        });

        if (snapshot.atmCount > 0) {
          get().applyAtmSnapshot({
            atmPremiums: snapshot.atmPremiums,
            date: snapshot.date,
            at: snapshot.at,
            replace: snapshot.gapReset,
          });
        }

        return quotesChanged;
      },

      applySseTicks(ticks) {
        return get().applyQuoteTicks(ticks.quotes, {
          at: ticks.at,
          seq: ticks.seq,
          epoch: ticks.epoch,
        });
      },

      applySseAtm(atm) {
        return get().applyAtmTicks(atm.atmPremiums, { at: atm.at });
      },

      applySseStatus(status) {
        const prev = get();
        const patch: Partial<MarketStoreState> = {};

        if (typeof status.marketOpen === 'boolean') {
          patch.marketOpen = status.marketOpen;
        }
        if (typeof status.isFeedStale === 'boolean') {
          patch.isFeedStale = status.isFeedStale;
        }
        if (status.connectionStatus) {
          patch.connectionStatus = status.connectionStatus;
        }
        if (typeof status.epoch === 'string' && status.epoch.trim()) {
          patch.epoch = status.epoch.trim();
        }
        if (typeof status.seq === 'number' && Number.isSafeInteger(status.seq) && status.seq >= 0) {
          patch.lastSeq = Math.max(prev.lastSeq, status.seq);
        }

        const banner = mapStatusBanner(status);
        if (banner !== null || (status.mode === 'replay' && status.synced)) {
          patch.availability = banner;
        }

        if (Object.keys(patch).length > 0) {
          set(patch);
        }
      },

      applySseShutdown(shutdown) {
        set({
          connectionStatus: 'shutting-down',
          availability: Object.freeze({
            kind: 'shutting-down',
            code: 'SERVER_SHUTTING_DOWN',
            message: `Market server restarting (${shutdown.reason || 'shutdown'}); reconnecting automatically.`,
            retryable: true,
            retryAfterMs: shutdown.retryAfterMs ?? 3_000,
            at: shutdown.at ?? shutdown.receivedAt,
          }),
        });
      },

      applySseError(error) {
        set({
          availability: mapSseErrorBanner(error),
          isFeedStale: error.code === 'STALE_TIMEOUT' ? true : get().isFeedStale,
        });
      },

      pruneToUniverse(allowedSymbols, universeRevision) {
        const state = get();
        let nextQuotes: Record<string, Quote> | null = null;
        let nextFlashes: Record<string, TickFlashEntry> | null = null;
        let nextAtm: Record<string, OptionLegSnapshot> | null = null;
        let removedQuotes = 0;
        let removedAtm = 0;

        for (const sym of Object.keys(state.quotes)) {
          if (!allowedSymbols.has(sym)) {
            if (!nextQuotes) {
              nextQuotes = { ...state.quotes };
            }
            delete nextQuotes[sym];
            removedQuotes += 1;

            if (state.tickFlashes[sym]) {
              if (!nextFlashes) {
                nextFlashes = { ...state.tickFlashes };
              }
              delete nextFlashes[sym];
            }
          }
        }

        for (const sym of Object.keys(state.atmPremiums)) {
          if (!allowedSymbols.has(sym)) {
            if (!nextAtm) {
              nextAtm = { ...state.atmPremiums };
            }
            delete nextAtm[sym];
            removedAtm += 1;
          }
        }

        const patch: Partial<MarketStoreState> = {};
        if (typeof universeRevision === 'number' && Number.isFinite(universeRevision)) {
          patch.universeRevision = Math.floor(universeRevision);
        }
        if (nextQuotes) {
          patch.quotes = nextQuotes;
          patch.quotesCount = Object.keys(nextQuotes).length;
          patch.quotesVersion = state.quotesVersion + 1;
        }
        if (nextFlashes) {
          patch.tickFlashes = nextFlashes;
        }
        if (nextAtm) {
          patch.atmPremiums = nextAtm;
          patch.atmCount = Object.keys(nextAtm).length;
          patch.atmVersion = state.atmVersion + 1;
        }

        if (Object.keys(patch).length > 0) {
          set(patch);
        }

        return { removedQuotes, removedAtm };
      },

      clearExpiredFlashes(maxAgeMs = 1_500) {
        const state = get();
        const cutoff = now() - Math.max(200, Math.floor(maxAgeMs));
        let nextFlashes: Record<string, TickFlashEntry> | null = null;
        let cleared = 0;

        for (const [sym, entry] of Object.entries(state.tickFlashes)) {
          if (entry.at <= cutoff) {
            if (!nextFlashes) {
              nextFlashes = { ...state.tickFlashes };
            }
            delete nextFlashes[sym];
            cleared += 1;
          }
        }

        if (cleared > 0 && nextFlashes) {
          set({ tickFlashes: nextFlashes });
        }
        return cleared;
      },

      resetSession(nextDate) {
        const dateKey =
          typeof nextDate === 'string' && isValidExpiryDate(nextDate)
            ? nextDate
            : getTodayIstDateKey(now());
        const prev = get();
        set({
          ...createInitialState(dateKey),
          lifecycle: prev.lifecycle,
          universeRevision: prev.universeRevision,
        });
      },
    }))
  );

  if (options?.autoSyncUniverse) {
    subscribeUniverseRotation((evt) => {
      if (!evt.structural) {
        return;
      }
      const allowed = new Set<string>(
        Object.keys(store.getState().quotes).filter(
          (sym) => !evt.diff.removed.includes(sym)
        )
      );
      for (const sym of Object.keys(store.getState().atmPremiums)) {
        if (!evt.diff.removed.includes(sym)) {
          allowed.add(sym);
        }
      }
      store.getState().pruneToUniverse(allowed, evt.revision);
    });
  }

  return store;
}

export type MarketStoreApi = ReturnType<typeof buildMarketStoreInternal>;

/**
 * Factory creating an isolated Zustand v5 vanilla `MarketStoreApi` instance
 * (ideal for deterministic unit tests and headless Node/Termux simulations).
 */
export function createMarketStore(
  options?: CreateMarketStoreOptions
): MarketStoreApi {
  return buildMarketStoreInternal(options);
}

/**
 * Shared central Zustand v5 market store singleton used across `DATA_HUB`,
 * `STRATEGIES_LIB`, and all UI tabs (`HEADER_SHELL` through `CHART_PAGE`).
 */
export const marketStore: MarketStoreApi = buildMarketStoreInternal({
  syncCandlesOnTick: true,
  autoSyncUniverse: true,
});
// ============================================================================
// PURE MEMOIZED SELECTORS (ZERO-ALLOCATION ON REPEAT READS)
// ============================================================================

/** O(1) spot quote selector resolving aliases cleanly (`null` if unquoted). */
export function selectQuote(
  state: MarketStoreState,
  rawSymbol: string
): Quote | null {
  if (!rawSymbol) {
    return null;
  }
  const direct = state.quotes[rawSymbol];
  if (direct) {
    return direct;
  }
  const canonical = resolveUniverseQuoteSymbol(rawSymbol);
  return canonical ? (state.quotes[canonical] ?? null) : null;
}

/** O(1) tick-direction flash selector (`up | down | flat`, or `null`). */
export function selectTickFlash(
  state: MarketStoreState,
  rawSymbol: string
): TickFlashEntry | null {
  if (!rawSymbol) {
    return null;
  }
  const direct = state.tickFlashes[rawSymbol];
  if (direct) {
    return direct;
  }
  const canonical = resolveUniverseQuoteSymbol(rawSymbol);
  return canonical ? (state.tickFlashes[canonical] ?? null) : null;
}

/** O(1) raw ATM / 1-step ITM option premium selector (`null` if unavailable). */
export function selectAtmPremium(
  state: MarketStoreState,
  rawSymbol: string
): OptionLegSnapshot | null {
  if (!rawSymbol) {
    return null;
  }
  const direct = state.atmPremiums[rawSymbol];
  if (direct) {
    return direct;
  }
  const canonical = resolveUniverseQuoteSymbol(rawSymbol);
  return canonical ? (state.atmPremiums[canonical] ?? null) : null;
}

/**
 * WeakMap-memoized live spot-enriched ATM / 1-step ITM option selector:
 * combines real `atmPremium` with live `quote.ltp` to compute real straddle %,
 * bid-ask spreads, and spot-to-ATM drift at 0ms network cost.
 */
export function selectEnrichedAtmPremium(
  state: MarketStoreState,
  rawSymbol: string
): EnrichedOptionLegSnapshot | null {
  const prem = selectAtmPremium(state, rawSymbol);
  if (!prem) {
    return null;
  }
  const quote = selectQuote(state, rawSymbol);
  const spotLtp = quote && quote.ltp > 0 ? quote.ltp : null;

  const cached = ENRICHED_ATM_MEMO.get(prem);
  if (cached && cached.spotLtp === spotLtp) {
    return cached.value;
  }

  const enriched = Object.freeze(enrichAtmOptionPremium(prem, spotLtp));
  ENRICHED_ATM_MEMO.set(prem, { spotLtp, value: enriched });
  return enriched;
}

/** WeakMap-memoized Core 6 benchmark index strip selector (`HEADER_SHELL`). */
export function selectCoreIndexQuotes(
  state: MarketStoreState
): readonly CoreIndexQuoteItem[] {
  const cached = CORE_INDICES_MEMO.get(state.quotes);
  if (cached) {
    return cached;
  }
  const items: CoreIndexQuoteItem[] = CORE_INDEX_SYMBOLS.map((item) => {
    const resolved = resolveUniverseQuoteSymbol(item.symbol) ?? item.symbol;
    return Object.freeze({
      symbol: resolved,
      label: item.label,
      quote: state.quotes[resolved] ?? state.quotes[item.symbol] ?? null,
    });
  });
  const frozen = Object.freeze(items);
  CORE_INDICES_MEMO.set(state.quotes, frozen);
  return frozen;
}

/** WeakMap-memoized F&O equity market breadth selector. */
export function selectMarketBreadth(
  state: MarketStoreState
): MarketBreadthSummary {
  const cached = BREADTH_MEMO.get(state.quotes);
  if (cached) {
    return cached;
  }
  const computed = computeMarketBreadth(state.quotes);
  BREADTH_MEMO.set(state.quotes, computed);
  return computed;
}

/** WeakMap-memoized 22 NSE sectoral board summaries selector. */
export function selectSectorBoardSummaries(
  state: MarketStoreState
): readonly SectorBoardSummary[] {
  const cached = SECTOR_BOARDS_MEMO.get(state.quotes);
  if (cached) {
    return cached;
  }
  const computed = computeSectorBoardSummaries(state.quotes);
  SECTOR_BOARDS_MEMO.set(state.quotes, computed);
  return computed;
}

/** Pure connection & availability projection (`useShallow`-compatible). */
export function selectConnectionSummary(
  state: MarketStoreState
): ConnectionSummary {
  return {
    lifecycle: state.lifecycle,
    sseState: state.sseState,
    connectionStatus: state.connectionStatus,
    marketOpen: state.marketOpen,
    isFeedStale: state.isFeedStale,
    availability: state.availability,
    lastTickAt: state.lastTickAt,
    lastSnapshotAt: state.lastSnapshotAt,
  };
}

// ============================================================================
// REACT 19 ATOMIC HOOKS (ZERO-TEARING & SHALLOW-MEMOIZED)
// ============================================================================

/** Primary React 19 hook bound to the shared `marketStore` vanilla instance. */
export function useMarketStore<T>(selector: (state: MarketStore) => T): T {
  return useStore(marketStore, selector);
}

/** Shallow-compared React 19 selector hook for multi-field projections. */
export function useMarketShallow<T>(selector: (state: MarketStore) => T): T {
  return useStore(marketStore, useShallow(selector));
}

/** Atomic spot quote hook: re-renders ONLY when this exact symbol changes. */
export function useSpotQuote(symbol: string): Quote | null {
  return useStore(marketStore, (state) => selectQuote(state, symbol));
}

/** Ultra-lightweight LTP primitive hook (`null` when unquoted). */
export function useSpotLtp(symbol: string): number | null {
  return useStore(marketStore, (state) => selectQuote(state, symbol)?.ltp ?? null);
}

/** Atomic tick-direction flash hook (`up | down | flat`, or `null`). */
export function useTickFlash(symbol: string): TickFlashEntry | null {
  return useStore(marketStore, (state) => selectTickFlash(state, symbol));
}

/** Atomic raw ATM / 1-step ITM option premium hook. */
export function useAtmPremium(symbol: string): OptionLegSnapshot | null {
  return useStore(marketStore, (state) => selectAtmPremium(state, symbol));
}

/** Atomic live spot-enriched ATM / 1-step ITM option hook (WeakMap-memoized). */
export function useEnrichedAtmPremium(
  symbol: string
): EnrichedOptionLegSnapshot | null {
  return useStore(marketStore, (state) =>
    selectEnrichedAtmPremium(state, symbol)
  );
}

/** Core 6 benchmark index strip hook (`NIFTY`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY`, `SENSEX`, `INDIAVIX`). */
export function useCoreIndexQuotes(): readonly CoreIndexQuoteItem[] {
  return useStore(marketStore, selectCoreIndexQuotes);
}

/** Live F&O advances/declines breadth hook (WeakMap-memoized). */
export function useMarketBreadth(): MarketBreadthSummary {
  return useStore(marketStore, selectMarketBreadth);
}

/** All 22 NSE sectoral board summaries hook (WeakMap-memoized). */
export function useSectorBoardSummaries(): readonly SectorBoardSummary[] {
  return useStore(marketStore, selectSectorBoardSummaries);
}

/** Single sector board lookup hook by slug (`'it'`, `'bank'`) or index symbol (`'NIFTY_IT'`). */
export function useSectorBoardSummary(
  slugOrSymbol: string
): SectorBoardSummary | null {
  return useStore(marketStore, (state) => {
    if (!slugOrSymbol) {
      return null;
    }
    const target = slugOrSymbol.trim().toLowerCase();
    const list = selectSectorBoardSummaries(state);
    for (const item of list) {
      if (
        item.slug === target ||
        item.indexSymbol.toLowerCase() === target ||
        item.label.toLowerCase() === target
      ) {
        return item;
      }
    }
    return null;
  });
}

/** Live SSE, Upstox feed, staleness, and market-session status hook (`HEADER_SHELL`). */
export function useConnectionStatus(): ConnectionSummary {
  return useStore(marketStore, useShallow(selectConnectionSummary));
}

/** Active availability/outage banner hook (`warming`, `no-token`, `token-expired`, `offline`). */
export function useMarketAvailability(): MarketAvailabilityBanner | null {
  return useStore(marketStore, (state) => state.availability);
}

/** Store diagnostics & counts hook (`PROFILE_PAGE` & system panels). */
export function useMarketStoreMeta() {
  return useStore(
    marketStore,
    useShallow((state) => ({
      lifecycle: state.lifecycle,
      sessionDate: state.sessionDate,
      revision: state.revision,
      epoch: state.epoch,
      lastSeq: state.lastSeq,
      universeRevision: state.universeRevision,
      quotesCount: state.quotesCount,
      atmCount: state.atmCount,
      lastSnapshotAt: state.lastSnapshotAt,
      lastTickAt: state.lastTickAt,
      lastAtmAt: state.lastAtmAt,
      serverStatus: state.serverStatus,
    }))
  );
}
