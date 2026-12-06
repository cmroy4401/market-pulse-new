import type { Underlying } from '@/lib/underlyings';
import { isExpirySettled, marketSessionBounds } from '@/lib/marketSession';
import type { Quote } from '@/types/market.types';
import type { ContractMarket, ContractSeries } from '../options-scanner/contractScanModel';
import { readFuturesWindow, type FuturesBuildUp, type FuturesReading, type FuturesSeries } from '../options-scanner/futuresModel';

/**
 * Order Flow (100% Spot + Option Chain): every F&O underlying on one board,
 * read from its LIVE SPOT price & 1-minute Spot candles and sorted into the
 * side it moved on, the way option writers & volume moved, and the strength
 * of that reading, with the heaviest option positions either side of spot as
 * the levels and the stretch of the session with the heaviest volume in the
 * move's direction as the zone.
 */

export type FlowWindow = 'day' | '1h' | '15m';
export type FlowSide = 'bullish' | 'bearish' | 'rangebound';
export type FlowScope = 'all' | 'stocks' | 'indices';
export type FlowBucket = Exclude<FuturesBuildUp, 'NEUTRAL'>;
export type SectorLean = FlowSide | 'mixed';

export interface FlowSettings {
  window: FlowWindow;
  scope: FlowScope;
  /** Smallest move, in %, that counts as a direction; null is the window's own floor (FLOOR_DEFAULT). */
  floorPct: number | null;
  /** How many lines each side names on the chart; null is as many as the chart's height suits. */
  named: number | null;
  /** Every underlying's line on the chart, or the middle 80% as a band with its median. */
  lines: 'all' | 'band';
}

export const FLOOR_DEFAULT: Record<FlowWindow, number> = { day: 0.5, '1h': 0.3, '15m': 0.15 };
export const NAMED_COUNTS = [3, 5, 8] as const;
export const DEFAULT_FLOW_SETTINGS: FlowSettings = { window: 'day', scope: 'all', floorPct: null, named: null, lines: 'all' };
/** How many underlyings each side shows as a large card. */
export const FEATURED_PER_SIDE = 3;
/** Spot prices & Option Chain OI arrive immediately, so show Tall OI + Big Cards right away. */
export const FEATURED_HOLD_SHARE = 0;
export const SESSION_END_MINUTE = 15 * 60 + 30;
export const WINDOW_LABEL: Record<FlowWindow, string> = { day: 'Day', '1h': '1 hour', '15m': '15 minutes' };
export const WINDOW_SCOPE: Record<FlowWindow, string> = { day: 'since the previous close', '1h': 'over the last hour', '15m': 'over the last 15 minutes' };
export const SCAN_MINUTES: Record<FlowWindow, number> = { day: 375, '1h': 60, '15m': 15 };

export const ZONE_SPAN_MINUTES = 15;
const MINUTE = 60_000;

export const floorFor = (settings: Pick<FlowSettings, 'window' | 'floorPct'>): number => settings.floorPct ?? FLOOR_DEFAULT[settings.window];

export interface FlowLevel {
  strike: number;
  oi: number;
  oiChange: number | null;
  distancePct: number;
}

export interface FlowZone {
  low: number;
  high: number;
  from: number;
  to: number;
  oiAdded: number;
}

export type FlowCheckId = 'fresh' | 'spot' | 'day' | 'hour' | 'quarter' | 'options' | 'sector';

export interface FlowCheck {
  id: FlowCheckId;
  label: string;
  pass: boolean | null;
  note: string;
}

export interface FlowCandle { at: number; close: number; oi: number }

export interface FlowProfileRow { strike: number; put: number; call: number }

export const PROFILE_STRIKES = 8;

export function oiProfile(series: Pick<ContractSeries, 'quotes' | 'spot'>, perSide = PROFILE_STRIKES): FlowProfileRow[] {
  const byStrike = new Map<number, FlowProfileRow>();
  for (const quote of series.quotes) {
    if (!(quote.oi > 0)) continue;
    const row = byStrike.get(quote.strike) ?? { strike: quote.strike, put: 0, call: 0 };
    if (quote.side === 'PE') row.put += quote.oi; else row.call += quote.oi;
    byStrike.set(quote.strike, row);
  }
  const rows = [...byStrike.values()].sort((a, b) => a.strike - b.strike);
  const below = rows.filter(row => row.strike <= series.spot).slice(-perSide);
  const above = rows.filter(row => row.strike > series.spot).slice(0, perSide);
  return [...below, ...above];
}

export interface FlowStock {
  symbol: string;
  name: string;
  kind: 'index' | 'stock';
  sector: string;
  sectorLabel: string;
  lot: number;
  expiry: string;
  spot: number;
  prevClose: number | null;
  spotChangePct: number | null;
  fut: FuturesReading | null;
  futDay: FuturesReading | null;
  futHour: FuturesReading | null;
  futQuarter: FuturesReading | null;
  futures: 'pending' | 'unavailable' | 'failed' | 'read';
  changePct: number | null;
  source: 'futures' | 'spot' | null;
  oiChangePct: number | null;
  buildUp: FuturesBuildUp | null;
  side: FlowSide | null;
  options: {
    putOi: number;
    callOi: number;
    putOiAdded: number | null;
    callOiAdded: number | null;
    pcr: number | null;
  };
  support: FlowLevel | null;
  support2: FlowLevel | null;
  resistance: FlowLevel | null;
  resistance2: FlowLevel | null;
  zone: FlowZone | null;
  profile: FlowProfileRow[];
  zoneNote: string | null;
  checks: FlowCheck[];
  strength: number;
  rank: number | null;
  candles: readonly FlowCandle[];
}

export interface FlowSector {
  id: string;
  label: string;
  count: number;
  bullish: number;
  bearish: number;
  rangebound: number;
  unread: number;
  lean: SectorLean;
  changePct: number | null;
  symbols: string[];
}

export interface MarketFlow {
  asOf: number;
  date: string;
  window: FlowWindow;
  floorPct: number;
  stocks: FlowStock[];
  sectors: FlowSector[];
  bullish: FlowStock[];
  bearish: FlowStock[];
  rangebound: FlowStock[];
  unread: FlowStock[];
  buckets: Record<FlowBucket, FlowStock[]>;
  featured: { bullish: FlowStock[]; bearish: FlowStock[] };
  futures: { read: number; unavailable: number; failed: number; pending: number; total: number; latestAt: number | null };
  provisional: boolean;
}

export interface FlowBuildOptions {
  /** Underlyings whose spot candles read failed. */
  failed?: ReadonlySet<string>;
  /** The clock, for which expiries have settled. */
  now?: number;
  /** Live spot quotes from Upstox SSE store. */
  liveQuotes?: Readonly<Record<string, Quote>>;
}

export const BUCKET_SIDE: Record<FlowBucket, Exclude<FlowSide, 'rangebound'>> = {
  LONG_BUILD: 'bullish', SHORT_COVER: 'bullish', SHORT_BUILD: 'bearish', LONG_UNWIND: 'bearish',
};
export const SIDE_BUCKETS: Record<Exclude<FlowSide, 'rangebound'>, FlowBucket[]> = {
  bullish: ['LONG_BUILD', 'SHORT_COVER'], bearish: ['SHORT_BUILD', 'LONG_UNWIND'],
};

const INDEX_SECTOR = 'index';
const pct = (now: number, from: number | null) => (from != null && from > 0 ? ((now - from) / from) * 100 : null);
const sign = (value: number | null | undefined): -1 | 0 | 1 => (value == null || !(Math.abs(value) > 1e-9) ? 0 : value > 0 ? 1 : -1);

export function nearSeries(market: ContractMarket, symbol: string, now: number = Date.now()): ContractSeries | null {
  let best: ContractSeries | null = null;
  let expiring: ContractSeries | null = null;
  const clock = Math.max(now, market.at);
  for (const series of market.series) {
    if (series.symbol !== symbol || series.expiry < market.date) continue;
    if (series.expiry === market.date && (isExpirySettled(series.expiry, clock) || clock >= marketSessionBounds(Date.parse(`${market.date}T12:00:00+05:30`)).close)) {
      expiring = series;
      continue;
    }
    if (!best || series.expiry < best.expiry) best = series;
  }
  return best ?? expiring;
}

export const sessionEndOf = (date: string, minuteOfDay: number = SESSION_END_MINUTE) => Date.parse(`${date}T00:00:00+05:30`) + minuteOfDay * MINUTE;

export function trimToSession(series: FuturesSeries, date: string): FuturesSeries {
  const end = sessionEndOf(date);
  const last = series.candles.at(-1);
  if (!last || last.at + MINUTE <= end) return series;
  return { ...series, candles: series.candles.filter(candle => candle.at + MINUTE <= end) };
}

export function heaviestLevels(series: ContractSeries, side: 'CE' | 'PE', spot: number): [FlowLevel | null, FlowLevel | null] {
  const candidates = series.quotes
    .filter(quote => quote.side === side && quote.oi > 0 && (side === 'CE' ? quote.strike >= spot : quote.strike <= spot))
    .sort((a, b) => b.oi - a.oi || Math.abs(a.strike - spot) - Math.abs(b.strike - spot));
  const level = (index: number): FlowLevel | null => {
    const quote = candidates[index];
    if (!quote) return null;
    return { strike: quote.strike, oi: quote.oi, oiChange: quote.prevOi == null ? null : quote.oi - quote.prevOi, distancePct: ((quote.strike - spot) / spot) * 100 };
  };
  return [level(0), level(1)];
}

export function readZone(candles: readonly FlowCandle[], side: Exclude<FlowSide, 'rangebound'>): { zone: FlowZone | null; note: string | null } {
  if (candles.length < 2) return { zone: null, note: candles.length ? 'one spot candle is not a stretch' : 'no spot candles for this session' };
  const span = Math.min(ZONE_SPAN_MINUTES, candles.length);
  const direction = side === 'bullish' ? 1 : -1;
  let best: FlowZone | null = null;
  for (let end = span - 1; end < candles.length; end++) {
    const start = end - span + 1;
    const first = candles[start];
    const last = candles[end];
    const activity = last.oi - first.oi;
    if (!(activity > 0) || sign(last.close - first.close) !== direction) continue;
    if (best && activity <= best.oiAdded) continue;
    let low = Infinity;
    let high = -Infinity;
    for (let i = start; i <= end; i++) { low = Math.min(low, candles[i].close); high = Math.max(high, candles[i].close); }
    best = { low, high, from: first.at, to: last.at + MINUTE, oiAdded: activity };
  }
  return best ? { zone: best, note: null } : { zone: null, note: `no ${ZONE_SPAN_MINUTES}-minute stretch gained volume while moving this way` };
}

const sideOf = (changePct: number | null, floor: number): FlowSide | null =>
  changePct == null ? null : Math.abs(changePct) >= floor ? (changePct > 0 ? 'bullish' : 'bearish') : 'rangebound';

const sideWord = (side: Exclude<FlowSide, 'rangebound'>) => (side === 'bullish' ? 'up' : 'down');

function agrees(reading: FuturesReading | null, side: Exclude<FlowSide, 'rangebound'>): boolean | null {
  if (!reading) return null;
  const s = sign(reading.priceChange);
  return s === 0 ? false : (s > 0) === (side === 'bullish');
}

const windowNote = (reading: FuturesReading | null, what: string, side: Exclude<FlowSide, 'rangebound'>) =>
  reading == null ? `${what} is not measured yet` : `${what}: ${signedPct(reading.priceChangePct)}, ${agrees(reading, side) ? 'the same way' : 'the other way'}`;

export const signedPct = (value: number | null | undefined, digits = 2): string => {
  if (value == null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${abs.toFixed(abs >= 100 ? 0 : digits)}%`;
};

function buildChecks(stock: Omit<FlowStock, 'checks' | 'strength' | 'rank'>, side: Exclude<FlowSide, 'rangebound'>, window: FlowWindow, sectorLean: SectorLean | null, sectorSize: number): FlowCheck[] {
  const checks: FlowCheck[] = [];
  const opened = side === 'bullish' ? 'LONG_BUILD' : 'SHORT_BUILD';
  checks.push({
    id: 'fresh', label: 'Positions opened with the move',
    pass: stock.buildUp == null ? null : stock.buildUp === opened,
    note: stock.buildUp == null ? 'option positioning is not loaded yet'
      : stock.buildUp === opened ? `option positioning ${signedPct(stock.oiChangePct)} with spot ${sideWord(side)}`
        : stock.buildUp === 'NEUTRAL' ? 'option positioning did not shift' : `positions closed, not opened`,
  });
  if (window === 'day') {
    const s = sign(stock.spotChangePct);
    checks.push({
      id: 'spot', label: 'Spot moved the same way',
      pass: stock.spotChangePct == null ? null : s !== 0 && (s > 0) === (side === 'bullish'),
      note: stock.spotChangePct == null ? 'no previous close for the spot' : `spot ${signedPct(stock.spotChangePct)} since the previous close`,
    });
    checks.push({ id: 'hour', label: 'The last hour agrees', pass: agrees(stock.futHour, side), note: windowNote(stock.futHour, 'last hour', side) });
  } else {
    checks.push({ id: 'day', label: 'The day agrees', pass: agrees(stock.futDay, side), note: windowNote(stock.futDay, 'since the previous close', side) });
    checks.push(window === '1h'
      ? { id: 'quarter', label: 'The last 15 minutes agree', pass: agrees(stock.futQuarter, side), note: windowNote(stock.futQuarter, 'last 15 minutes', side) }
      : { id: 'hour', label: 'The last hour agrees', pass: agrees(stock.futHour, side), note: windowNote(stock.futHour, 'last hour', side) });
  }
  const { putOiAdded, callOiAdded } = stock.options;
  const optionsLean = putOiAdded == null || callOiAdded == null ? null : side === 'bullish' ? putOiAdded > callOiAdded : callOiAdded > putOiAdded;
  checks.push({
    id: 'options', label: 'Option writers lean the same way',
    pass: optionsLean,
    note: putOiAdded == null || callOiAdded == null ? 'the market file carries no previous open interest for the options'
      : `puts ${signedUnits(putOiAdded)} and calls ${signedUnits(callOiAdded)} since the previous close`,
  });
  checks.push({
    id: 'sector', label: 'Its sector leans the same way',
    pass: sectorLean == null ? null : sectorLean === side,
    note: sectorLean == null ? (sectorSize < 3 ? 'too few underlyings in the sector to say' : 'the sector is not measured yet')
      : sectorLean === 'mixed' ? 'the sector is split' : `the sector reads ${sectorLean}`,
  });
  return checks;
}

const signedUnits = (units: number) => `${units > 0 ? '+' : units < 0 ? '−' : ''}${compactUnits(Math.abs(units))}`;
export function compactUnits(units: number): string {
  const trim = (value: number, digits: number) => value.toFixed(digits).replace(/\.?0+$/, '');
  if (units >= 1e7) return `${trim(units / 1e7, 2)} Cr`;
  if (units >= 1e5) return `${trim(units / 1e5, 2)} L`;
  if (units >= 1e3) return `${trim(units / 1e3, 1)} K`;
  return String(Math.round(units));
}

function percentile(values: number[], value: number): number {
  if (values.length <= 1) return 1;
  let below = 0;
  for (const other of values) if (other < value) below++;
  return below / (values.length - 1);
}

function conviction(stock: Pick<FlowStock, 'buildUp' | 'oiChangePct'>): number {
  if (stock.buildUp == null || stock.oiChangePct == null) return 0;
  if (stock.buildUp === 'LONG_BUILD' || stock.buildUp === 'SHORT_BUILD') return Math.max(stock.oiChangePct, 0);
  if (stock.buildUp === 'SHORT_COVER' || stock.buildUp === 'LONG_UNWIND') return Math.abs(stock.oiChangePct) / 2;
  return 0;
}

const checksHeld = (checks: FlowCheck[]) => {
  const counted = checks.filter(check => check.pass != null);
  return counted.length ? counted.filter(check => check.pass).length / counted.length : 0;
};

export const STRENGTH_WEIGHTS = { move: 0.45, conviction: 0.35, checks: 0.2 } as const;

export function buildMarketFlow(
  market: ContractMarket,
  spotSeries: ReadonlyMap<string, FuturesSeries | null>,
  universe: readonly Underlying[],
  sectorLabels: Readonly<Record<string, string>>,
  settings: FlowSettings,
  options: FlowBuildOptions = {},
): MarketFlow {
  const floor = floorFor(settings);
  const now = options.now ?? Date.now();
  const failedSet = options.failed;
  const liveQuotes = options.liveQuotes;
  const { window } = settings;
  const inScope = (item: Underlying) => settings.scope === 'all' || (settings.scope === 'stocks' ? item.kind === 'stock' : item.kind === 'index');
  const partial: Array<Omit<FlowStock, 'checks' | 'strength' | 'rank'>> = [];

  for (const item of universe) {
    if (!inScope(item)) continue;
    const series = nearSeries(market, item.symbol, now);
    if (!series) continue;

    // 100% Spot Price & % (exact match with Intraday / Stocks / Signal tabs)
    const liveQ = liveQuotes?.[item.symbol];
    const spotPrice = liveQ && liveQ.ltp > 0 ? liveQ.ltp : series.spot;
    const spotPrev = liveQ && liveQ.prevClose > 0 ? liveQ.prevClose : series.spotPrevClose;
    const spotChangePct =
      liveQ && liveQ.ltp > 0 && Number.isFinite(liveQ.changePct) && spotPrev === liveQ.prevClose
        ? liveQ.changePct
        : pct(spotPrice, spotPrev);

    const raw = spotSeries.get(item.symbol);
    const held = raw ? trimToSession(raw, market.date) : raw;
    const candlesReady = Boolean(held && held.candles.length >= 2);
    const futuresState: FlowStock['futures'] =
      held === undefined ? 'pending' : candlesReady ? 'read' : failedSet?.has(item.symbol) ? 'failed' : 'unavailable';

    const read = (w: 'day' | '1h' | '15m') => (held ? readFuturesWindow(held, w) : null);
    const candleReading = read(window);
    const changePct = window === 'day' ? spotChangePct : candleReading?.priceChangePct ?? null;
    const source: FlowStock['source'] = changePct != null ? 'spot' : null;
    const side = sideOf(changePct, floor);

    let putOi = 0;
    let callOi = 0;
    let putOiAdded: number | null = null;
    let callOiAdded: number | null = null;
    let matchedPrevOi = 0;
    for (const quote of series.quotes) {
      if (quote.side === 'PE') {
        putOi += quote.oi;
        if (quote.prevOi != null) {
          putOiAdded = (putOiAdded ?? 0) + quote.oi - quote.prevOi;
          matchedPrevOi += quote.prevOi;
        }
      } else {
        callOi += quote.oi;
        if (quote.prevOi != null) {
          callOiAdded = (callOiAdded ?? 0) + quote.oi - quote.prevOi;
          matchedPrevOi += quote.prevOi;
        }
      }
    }

    // Build-up derived from Spot direction + Option Chain Writers
    let buildUp: FuturesBuildUp = 'NEUTRAL';
    if (side === 'bullish') {
      if (putOiAdded != null && callOiAdded != null) {
        buildUp = putOiAdded >= callOiAdded ? 'LONG_BUILD' : 'SHORT_COVER';
      } else {
        buildUp = liveQ?.buildup === 'Short Covering' ? 'SHORT_COVER' : 'LONG_BUILD';
      }
    } else if (side === 'bearish') {
      if (putOiAdded != null && callOiAdded != null) {
        buildUp = callOiAdded >= putOiAdded ? 'SHORT_BUILD' : 'LONG_UNWIND';
      } else {
        buildUp = liveQ?.buildup === 'Long Unwinding' ? 'LONG_UNWIND' : 'SHORT_BUILD';
      }
    }

    const totalAddedOi =
      putOiAdded != null || callOiAdded != null ? (putOiAdded ?? 0) + (callOiAdded ?? 0) : null;
    const totalPrevOi = matchedPrevOi;
    const optOiChangePct =
      totalAddedOi != null && totalPrevOi > 0 ? (totalAddedOi / totalPrevOi) * 100 : null;

    const fut: FuturesReading | null =
      changePct != null && spotPrev != null && spotPrev > 0
        ? {
            contractDate: series.expiry,
            months: [series.expiry],
            price: spotPrice,
            priceFrom: window === 'day' ? spotPrev : candleReading?.priceFrom ?? spotPrev,
            priceChange: window === 'day' ? spotPrice - spotPrev : candleReading?.priceChange ?? 0,
            priceChangePct: changePct,
            oi: putOi + callOi,
            oiFrom: totalPrevOi,
            oiChange: totalAddedOi ?? 0,
            oiChangePct: optOiChangePct,
            from: window === 'day' ? null : candleReading?.from ?? null,
            to: candleReading?.to ?? market.at,
            buildUp,
          }
        : null;

    const futDayReading: FuturesReading | null =
      window === 'day'
        ? fut
        : spotChangePct != null && spotPrev != null && spotPrev > 0
          ? {
              contractDate: series.expiry,
              months: [series.expiry],
              price: spotPrice,
              priceFrom: spotPrev,
              priceChange: spotPrice - spotPrev,
              priceChangePct: spotChangePct,
              oi: putOi + callOi,
              oiFrom: totalPrevOi,
              oiChange: totalAddedOi ?? 0,
              oiChangePct: optOiChangePct,
              from: null,
              to: market.at,
              buildUp,
            }
          : null;

    const [support, support2] = heaviestLevels(series, 'PE', spotPrice);
    const [resistance, resistance2] = heaviestLevels(series, 'CE', spotPrice);
    const candles: readonly FlowCandle[] = held?.candles ?? [];
    const zoneRead = side && side !== 'rangebound' ? readZone(candles, side) : { zone: null, note: null };
    const sector = item.kind === 'index' ? INDEX_SECTOR : item.sector ?? 'other';
    partial.push({
      symbol: item.symbol, name: item.name, kind: item.kind, sector,
      sectorLabel: item.kind === 'index' ? 'Indices' : sectorLabels[sector] ?? (item.sector ? sector : 'Other'),
      lot: series.lot, expiry: series.expiry, spot: spotPrice, prevClose: spotPrev, spotChangePct,
      fut, futDay: futDayReading, futHour: read('1h'), futQuarter: read('15m'), futures: futuresState,
      changePct, source, oiChangePct: optOiChangePct, buildUp, side,
      options: { putOi, callOi, putOiAdded, callOiAdded, pcr: callOi > 0 ? putOi / callOi : null },
      support, support2, resistance, resistance2,
      zone: candlesReady ? zoneRead.zone : null,
      profile: oiProfile({ ...series, spot: spotPrice }),
      zoneNote: side === 'rangebound' || side == null ? null : !candlesReady ? 'loading spot candles' : zoneRead.note,
      candles,
    });
  }

  const sectorMap = new Map<string, FlowSector>();
  for (const stock of partial) {
    let sector = sectorMap.get(stock.sector);
    if (!sector) { sector = { id: stock.sector, label: stock.sectorLabel, count: 0, bullish: 0, bearish: 0, rangebound: 0, unread: 0, lean: 'mixed', changePct: null, symbols: [] }; sectorMap.set(stock.sector, sector); }
    sector.count++;
    sector.symbols.push(stock.symbol);
    if (stock.side === 'bullish') sector.bullish++; else if (stock.side === 'bearish') sector.bearish++; else if (stock.side === 'rangebound') sector.rangebound++; else sector.unread++;
  }
  const changesBySector = new Map<string, number[]>();
  for (const stock of partial) if (stock.changePct != null) changesBySector.set(stock.sector, [...(changesBySector.get(stock.sector) ?? []), stock.changePct]);
  for (const sector of sectorMap.values()) {
    sector.changePct = median(changesBySector.get(sector.id) ?? []);
    const measured = sector.bullish + sector.bearish + sector.rangebound;
    sector.lean = measured === 0 ? 'mixed'
      : sector.bullish > sector.bearish && sector.bullish * 2 >= measured ? 'bullish'
        : sector.bearish > sector.bullish && sector.bearish * 2 >= measured ? 'bearish'
          : sector.rangebound * 2 > measured ? 'rangebound' : 'mixed';
  }
  const sectorLean = (stock: typeof partial[number]): SectorLean | null => {
    const sector = sectorMap.get(stock.sector);
    if (!sector || sector.count < 3) return null;
    if (sector.bullish + sector.bearish + sector.rangebound === 0) return null;
    return sector.lean;
  };

  const withChecks = partial.map(stock => ({
    ...stock,
    checks: stock.side && stock.side !== 'rangebound' ? buildChecks(stock, stock.side, window, sectorLean(stock), sectorMap.get(stock.sector)?.count ?? 0) : [],
  }));

  const strengthOf = (list: typeof withChecks): FlowStock[] => {
    const moves = list.map(stock => Math.abs(stock.changePct ?? 0));
    const convictions = list.map(conviction);
    return list.map((stock, i) => ({
      ...stock,
      strength: STRENGTH_WEIGHTS.move * percentile(moves, moves[i]) + STRENGTH_WEIGHTS.conviction * percentile(convictions, convictions[i]) + STRENGTH_WEIGHTS.checks * checksHeld(stock.checks),
      rank: null,
    })).sort(byMove)
      .map((stock, index) => ({ ...stock, rank: index + 1 }));
  };
  const bullish = strengthOf(withChecks.filter(stock => stock.side === 'bullish'));
  const bearish = strengthOf(withChecks.filter(stock => stock.side === 'bearish'));
  const rangebound: FlowStock[] = withChecks.filter(stock => stock.side === 'rangebound').map(stock => ({ ...stock, strength: 0, rank: null }))
    .sort((a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0) || a.symbol.localeCompare(b.symbol));
  const unread: FlowStock[] = withChecks.filter(stock => stock.side == null).map(stock => ({ ...stock, strength: 0, rank: null }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  const stocks = [...bullish, ...bearish, ...rangebound, ...unread];

  const buckets: Record<FlowBucket, FlowStock[]> = { LONG_BUILD: [], SHORT_COVER: [], SHORT_BUILD: [], LONG_UNWIND: [] };
  for (const stock of [...bullish, ...bearish]) if (stock.buildUp && stock.buildUp !== 'NEUTRAL' && BUCKET_SIDE[stock.buildUp] === stock.side) buckets[stock.buildUp].push(stock);

  const sectors = [...sectorMap.values()].sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity) || b.count - a.count || a.label.localeCompare(b.label));
  const count = (state: FlowStock['futures']) => partial.filter(stock => stock.futures === state).length;
  const read = count('read');
  const unavailable = count('unavailable');
  const failed = count('failed');
  const pending = count('pending');
  const total = partial.length;
  let latestAt: number | null = null;
  for (const stock of partial) if (stock.fut) latestAt = Math.max(latestAt ?? 0, stock.fut.to);
  const settledShare = total ? (total - pending) / total : 1;
  const featured = settledShare >= FEATURED_HOLD_SHARE
    ? { bullish: featuredOf(bullish, 'LONG_BUILD'), bearish: featuredOf(bearish, 'SHORT_BUILD') }
    : { bullish: [], bearish: [] };
  return {
    asOf: market.at, date: market.date, window, floorPct: floor, stocks, sectors, bullish, bearish, rangebound, unread, buckets,
    featured,
    futures: { read, unavailable, failed, pending, total, latestAt },
    provisional: pending > 0,
  };
}

function byMove(a: Pick<FlowStock, 'changePct' | 'source' | 'symbol'>, b: Pick<FlowStock, 'changePct' | 'source' | 'symbol'>): number {
  return Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0) || a.symbol.localeCompare(b.symbol);
}

function featuredOf(side: readonly FlowStock[], opened: FlowBucket): FlowStock[] {
  const strongest = side.filter(stock => stock.buildUp === opened).sort((a, b) => b.strength - a.strength || byMove(a, b)).slice(0, FEATURED_PER_SIDE);
  for (const stock of side) {
    if (strongest.length >= FEATURED_PER_SIDE) break;
    if (!strongest.includes(stock)) strongest.push(stock);
  }
  return strongest;
}

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const timeFormat = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
export const clockOf = (ms: number) => timeFormat.format(ms);

export const levelText = (level: number) => (Number.isInteger(level) ? String(level) : level.toFixed(2));

const articleFor = (code: FlowBucket) => ({ LONG_BUILD: 'a long build-up', SHORT_BUILD: 'a short build-up', SHORT_COVER: 'short covering', LONG_UNWIND: 'long unwinding' })[code];

export function flowWhy(stock: FlowStock, window: FlowWindow): string[] {
  const lines: string[] = [];
  const scope = WINDOW_SCOPE[window];
  if (stock.spotChangePct != null) {
    const bu = stock.buildUp && stock.buildUp !== 'NEUTRAL' ? `: ${articleFor(stock.buildUp)}` : '';
    lines.push(`${stock.symbol}'s spot is ${signedPct(stock.changePct)} ${scope} with option positioning ${signedPct(stock.oiChangePct)}${bu}.`);
  }
  if (stock.zone) lines.push(`Volume was heaviest between ${stock.zone.low.toFixed(2)} and ${stock.zone.high.toFixed(2)}, ${clockOf(stock.zone.from)}–${clockOf(stock.zone.to)}.`);
  else if (stock.zoneNote) lines.push(`No zone: ${stock.zoneNote}.`);
  const levels: string[] = [];
  if (stock.support) levels.push(`the heaviest put open interest at or below spot sits at ${levelText(stock.support.strike)} (${Math.abs(stock.support.distancePct).toFixed(1)}% below)`);
  if (stock.resistance) levels.push(`the heaviest call open interest at or above spot at ${levelText(stock.resistance.strike)} (${levelText(stock.resistance.distancePct)}% above)`);
  if (levels.length) lines.push(`${levels.join(', and ')}.`.replace(/^./, c => c.toUpperCase()));
  return lines;
}