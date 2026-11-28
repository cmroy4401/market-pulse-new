import { MINUTE } from './flowChartModel';
import type { FlowCandle } from './marketFlowModel';

export const SCALE_KNEE = 0.35;

const g = (abs: number) => Math.log1p(abs / SCALE_KNEE);

export function compressedScale(reach: number, zeroY: number, half: number) {
  const top = g(Math.max(reach, 0.05));
  const y = (pct: number) => zeroY - Math.sign(pct) * (Math.min(g(Math.abs(pct)), top) / top) * half;
  return y;
}

export function compressedTicks(reach: number, half: number, minPx = 22): number[] {
  const ladder = [0.1, 0.2, 0.5, 1, 2, 3, 5, 8, 10, 15, 20];
  const y = compressedScale(reach, 0, half);
  const out: number[] = [];
  let last = 0;
  for (const value of ladder) {
    if (value > reach * 1.0001) break;
    const at = -y(value);
    if (at - last >= minPx) { out.push(value); last = at; }
  }
  return out;
}

export interface GateRow { symbol: string; y: number }

export function gateRows(
  up: readonly string[], flat: readonly string[], down: readonly string[], top: number, bottom: number,
  { share = 0.1, maxPitch = 3, flatShare = 0.04 }: { share?: number; maxPitch?: number; flatShare?: number } = {},
): { rows: Map<string, number>; upEnd: number; downStart: number; flatTop: number; flatBottom: number } {
  const height = bottom - top;
  const band = (count: number, most: number) => Math.min(height * most, count * maxPitch);
  const upH = band(up.length, share);
  const downH = band(down.length, share);
  const flatH = band(flat.length, flatShare);
  const mid = (top + bottom) / 2;
  const rows = new Map<string, number>();
  up.forEach((symbol, i) => rows.set(symbol, top + ((i + 0.5) / up.length) * upH));
  flat.forEach((symbol, i) => rows.set(symbol, mid - flatH / 2 + ((i + 0.5) / flat.length) * flatH));
  down.forEach((symbol, i) => rows.set(symbol, bottom - ((i + 0.5) / down.length) * downH));
  return { rows, upEnd: top + upH, downStart: bottom - downH, flatTop: mid - flatH / 2, flatBottom: mid + flatH / 2 };
}

export function sCurve(x0: number, y0: number, x1: number, y1: number, pull = 0.5): string {
  const dx = (x1 - x0) * pull;
  return `M${x0.toFixed(1)},${y0.toFixed(1)}C${(x0 + dx).toFixed(1)},${y0.toFixed(1)} ${(x1 - dx).toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
}

export function sCurveOn(x0: number, y0: number, x1: number, y1: number, pull = 0.5): string {
  return sCurve(x0, y0, x1, y1, pull).replace(/^M[^C]+/, '');
}

export interface Candle { at: number; open: number; high: number; low: number; close: number }

export function candlesFromCloses(candles: readonly FlowCandle[], minutes = 5): Candle[] {
  const out: Candle[] = [];
  if (!candles.length) return out;
  const span = minutes * MINUTE;
  const origin = candles[0].at;
  let current: Candle | null = null;
  let bucket = -1;
  for (const candle of candles) {
    const b = Math.floor((candle.at - origin) / span);
    if (b !== bucket || !current) {
      current = { at: origin + b * span, open: candle.close, high: candle.close, low: candle.close, close: candle.close };
      out.push(current);
      bucket = b;
    } else {
      current.high = Math.max(current.high, candle.close);
      current.low = Math.min(current.low, candle.close);
      current.close = candle.close;
    }
  }
  return out;
}

const GLITCH_HALF_WINDOW = 3;
const GLITCH_PCT = 1.5;
const SMOOTH_HALF = 6;
const EASE_MINUTES = 10;

export function drawnValues(values: readonly number[]): number[] {
  const n = values.length;
  if (n < 3) return [...values];
  const clean = values.slice();
  for (let i = 1; i < n; i++) {
    const from = Math.max(1, i - GLITCH_HALF_WINDOW);
    const to = Math.min(n - 1, i + GLITCH_HALF_WINDOW);
    const window = values.slice(from, to + 1).sort((a, b) => a - b);
    const median = window[window.length >> 1];
    if (Math.abs(values[i] - median) > GLITCH_PCT) clean[i] = median;
  }
  const out = [clean[0]];
  for (let i = 1; i < n; i++) {
    const from = Math.max(1, i - SMOOTH_HALF);
    const to = Math.min(n - 1, i + SMOOTH_HALF);
    let sum = 0;
    for (let j = from; j <= to; j++) sum += clean[j];
    const t = Math.min(1, i / EASE_MINUTES);
    out.push((sum / (to - from + 1)) * t * t * (3 - 2 * t));
  }
  return out;
}
