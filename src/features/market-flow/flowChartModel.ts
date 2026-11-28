import { quantile } from './flowLayout';
import { sessionEndOf, SCAN_MINUTES, type FlowStock, type FlowWindow, type MarketFlow } from './marketFlowModel';

export const MINUTE = 60_000;
const IST_OFFSET = 330 * MINUTE;
const OPEN_MINUTE = 9 * 60 + 15;

export interface FlowLine {
  symbol: string;
  t: number[];
  v: number[];
}

export function chartSpan(flow: Pick<MarketFlow, 'date' | 'window' | 'futures'>): [number, number] {
  const open = Date.parse(flow.date + 'T00:00:00+05:30') + OPEN_MINUTE * MINUTE;
  const close = sessionEndOf(flow.date);
  if (flow.window === 'day') return [open, close];
  const end = Math.min(close, flow.futures.latestAt ?? close);
  return [end - SCAN_MINUTES[flow.window] * MINUTE, end];
}

export function lineOf(stock: Pick<FlowStock, 'symbol' | 'fut' | 'candles'>, t0: number, t1: number): FlowLine | null {
  const fut = stock.fut;
  if (!fut || !(fut.priceFrom > 0)) return null;
  const start = fut.from ?? t0;
  const t: number[] = [Math.max(t0, start)];
  const v: number[] = Array();
  for (const candle of stock.candles) {
    const end = candle.at + MINUTE;
    if (end <= start || end > t1) continue;
    t.push(end);
    v.push((candle.close / fut.priceFrom - 1) * 100);
  }
  return t.length >= 2 ? { symbol: stock.symbol, t, v } : null;
}

export function provisionalLine(symbol: string, changePct: number, t0: number, t1: number): FlowLine {
  const steps = 24;
  const t: number[] = [];
  const v: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    t.push(t0 + (t1 - t0) * k);
    v.push(changePct * (1 - Math.pow(1 - k, 2.2)));
  }
  return { symbol, t, v };
}

export function pathOf(line: FlowLine, xOf: (ms: number) => number, yOf: (pct: number) => number): string {
  let d = '';
  for (let i = 0; i < line.t.length; i++) {
    d += (i ? 'L' : 'M') + xOf(line.t[i]).toFixed(1) + ',' + yOf(line.v[i]).toFixed(1);
  }
  return d;
}

export function chartReach(lines: readonly FlowLine[], keep: ReadonlySet<string>, floorPct: number): number {
  let kept = 0;
  const all: number[] = [];
  for (const line of lines) {
    const named = keep.has(line.symbol);
    for (const value of line.v) {
      const abs = Math.abs(value);
      all.push(abs);
      if (named && abs > kept) kept = abs;
    }
  }
  all.sort((a, b) => a - b);
  return Math.max(kept, quantile(all, 0.98), floorPct * 2, 0.2) * 1.08;
}

export function changeTicks(reach: number, halfPx: number, window: FlowWindow, minPx = 26): number[] {
  const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20];
  let step = window === 'day' ? 1 : window === '1h' ? 0.25 : 0.1;
  while (step > 0.05 && reach / step < 1.2) step = steps[Math.max(0, steps.indexOf(step) - 1)];
  while ((step / reach) * halfPx < minPx && steps.indexOf(step) < steps.length - 1) step = steps[steps.indexOf(step) + 1];
  const out: number[] = [];
  for (let value = step; value <= reach + 1e-9; value += step) out.push(Number(value.toFixed(4)));
  return out;
}

export function timeTicks(t0: number, t1: number, plotPx: number, window: FlowWindow): number[] {
  if (window === 'day') {
    const pxPerMin = plotPx / Math.max(1, (t1 - t0) / MINUTE);
        const step = ([15, 30, 60, 120].find(minutes => pxPerMin * minutes >= 46) ?? 120) * MINUTE;

    const clear = 58 / Math.max(0.01, pxPerMin) * MINUTE;
    const out = [t0];
    for (let t = Math.ceil((t0 + IST_OFFSET + 1) / step) * step - IST_OFFSET; t < t1; t += step) {
      if (t - t0 >= clear && t1 - t >= clear) out.push(t);
    }
    out.push(t1);
    return out;
  }
  const step = (window === '1h' ? 10 : 5) * MINUTE;
  const out: number[] = [];
  for (let t = Math.ceil((t0 + IST_OFFSET) / step) * step - IST_OFFSET; t <= t1 + 1; t += step) out.push(t);
  return out;
}

export function namedLines(flow: Pick<MarketFlow, 'bullish' | 'bearish'>, perSide: number, drawn: ReadonlySet<string>, except: string | null = null): { up: FlowStock[]; down: FlowStock[] } {
  const pick = (list: readonly FlowStock[]) => list.filter(stock => stock.source === 'futures' && stock.symbol !== except && drawn.has(stock.symbol)).slice(0, perSide);
  return { up: pick(flow.bullish), down: pick(flow.bearish) };
}

export function bandOf(lines: readonly FlowLine[], t0: number, t1: number): { t: number[]; lo: number[]; mid: number[]; hi: number[] } {
  const minutes = Math.max(0, Math.round((t1 - t0) / MINUTE));
  const out = { t: [] as number[], lo: [] as number[], mid: [] as number[], hi: [] as number[] };
  const cursors = lines.map(() => 0);
  for (let m = 0; m <= minutes; m++) {
    const at = t0 + m * MINUTE;
    const values: number[] = [];
    lines.forEach((line, i) => {
      if (line.t > at || line.t[line.t.length - 1] < at - MINUTE) return;
      while (cursors[i] + 1 < line.t.length && line.t[cursors[i] + 1] <= at) cursors[i]++;
      values.push(line.v[cursors[i]]);
    });
    if (values.length < 3) continue;
    values.sort((a, b) => a - b);
    out.t.push(at);
    out.lo.push(quantile(values, 0.1));
    out.mid.push(quantile(values, 0.5));
    out.hi.push(quantile(values, 0.9));
  }
  return out;
}

export const endLabel = (symbol: string, pct: number | null | undefined) => {
  if (pct == null || !Number.isFinite(pct)) return symbol;
  const s = pct > 0 ? '+' : pct < 0 ? '−' : '';
  return symbol + ' ' + s + Math.abs(pct).toFixed(2) + '%';
};
