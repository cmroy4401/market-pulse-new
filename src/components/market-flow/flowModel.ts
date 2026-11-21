/**
 * Flow model — rank stocks into bullish / bearish from live quotes.
 * Data source: useMarketStore (Upstox via Render or browser).
 */
import type { Quote } from '../../store/useMarketStore';
import type { InstrumentInfo } from '../../data/instruments';
import type { SectorItem } from '../../data/sectorsData';

export const FLOOR_PCT = 0.5;
export const FEATURED_COUNT = 2;
export const NAMED_COUNT = 8;

export type FlowSide = 'bullish' | 'bearish' | 'rangebound';

export interface FlowStock {
  symbol: string;
  name: string;
  changePct: number;
  ltp: number;
  open: number;
  high: number;
  low: number;
  buildup?: string;
  oiChangePct?: number;
  volume?: number;
  side: FlowSide;
  sector?: string;
}

export interface FlowSectorRow {
  id: string;
  name: string;
  pct: number | null;
}

export interface FlowBoardModel {
  stocks: FlowStock[];
  bullish: FlowStock[];
  bearish: FlowStock[];
  rangebound: FlowStock[];
  featuredBull: FlowStock[];
  featuredBear: FlowStock[];
  /** Tiles exclude featured so cards don't duplicate */
  bullTiles: FlowStock[];
  bearTiles: FlowStock[];
  named: FlowStock[];
  sectors: FlowSectorRow[];
}

export function sideOf(pct: number, floor = FLOOR_PCT): FlowSide {
  if (pct >= floor) return 'bullish';
  if (pct <= -floor) return 'bearish';
  return 'rangebound';
}

export function buildFlowModel(
  instruments: InstrumentInfo[],
  quotes: Record<string, Quote>,
  sectorsData: SectorItem[],
  opts?: { floor?: number; featured?: number; named?: number; maxTiles?: number }
): FlowBoardModel {
  const floor = opts?.floor ?? FLOOR_PCT;
  const featuredN = opts?.featured ?? FEATURED_COUNT;
  const namedN = opts?.named ?? NAMED_COUNT;
  const maxTiles = opts?.maxTiles ?? 30;

  const sectorOf: Record<string, string> = {};
  for (const sec of sectorsData) {
    for (const st of sec.stocks) sectorOf[st.symbol] = sec.name;
  }

  const stocks: FlowStock[] = instruments
    .map((inst) => {
      const q = quotes[inst.symbol];
      const changePct = q?.changePct ?? 0;
      const ltp = q?.ltp ?? 0;
      return {
        symbol: inst.symbol,
        name: inst.name,
        changePct,
        ltp,
        open: q?.open ?? 0,
        high: q?.high ?? 0,
        low: q?.low ?? 0,
        buildup: q?.buildup,
        oiChangePct: q?.oiChangePct,
        volume: q?.volume,
        side: sideOf(changePct, floor),
        sector: sectorOf[inst.symbol],
      };
    })
    .filter((s) => s.ltp > 0 || Math.abs(s.changePct) > 0.01);

  const bullish = stocks.filter((s) => s.side === 'bullish').sort((a, b) => b.changePct - a.changePct);
  const bearish = stocks.filter((s) => s.side === 'bearish').sort((a, b) => a.changePct - b.changePct);
  const rangebound = stocks.filter((s) => s.side === 'rangebound');

  const featuredBull = bullish.slice(0, featuredN);
  const featuredBear = bearish.slice(0, featuredN);
  const bullTiles = bullish.slice(featuredN, featuredN + maxTiles);
  const bearTiles = bearish.slice(featuredN, featuredN + maxTiles);
  const named = [...bullish.slice(0, Math.ceil(namedN / 2)), ...bearish.slice(0, Math.floor(namedN / 2))];

  const sectors: FlowSectorRow[] = sectorsData
    .map((sec) => {
      let pct: number | null = sec.changePercent;
      if (pct == null && sec.indexSymbol) {
        const q = quotes[sec.indexSymbol];
        if (q) pct = q.changePct;
      }
      if (pct == null) {
        const members = sec.stocks
          .map((s) => quotes[s.symbol]?.changePct)
          .filter((v): v is number => typeof v === 'number');
        if (members.length) pct = members.reduce((a, b) => a + b, 0) / members.length;
      }
      return { id: sec.id, name: sec.name, pct };
    })
    .sort((a, b) => (b.pct ?? -999) - (a.pct ?? -999));

  return {
    stocks,
    bullish,
    bearish,
    rangebound,
    featuredBull,
    featuredBear,
    bullTiles,
    bearTiles,
    named,
    sectors,
  };
}

export function fmtPct(n: number) {
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function fmtPrice(n: number) {
  if (!n || !Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return n.toFixed(2);
}
