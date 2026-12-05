// src/utils/nova/novaMath.ts
import { Candle } from '../../types/nova.types';

export function toMs(t: number): number {
  if (t > 1e12) return t;
  if (t > 1e9) return t * 1000;
  return t;
}

export function istDayKey(t: number): number {
  return Math.floor((toMs(t) + 19800000) / 86400000);
}

export function niceStep(range: number, target = 10): number {
  const raw = range / Math.max(1, target);
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-12))));
  const n = raw / pow;
  if (n <= 1) return pow;
  if (n <= 2) return 2 * pow;
  if (n <= 5) return 5 * pow;
  return 10 * pow;
}

export const nanArr = (n: number): number[] => new Array<number>(n).fill(NaN);

export function smaS(a: number[], n: number): number[] {
  const out = nanArr(a.length);
  let s = 0;
  let c = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (Number.isFinite(v)) {
      s += v;
      c++;
    }
    if (i >= n) {
      const o = a[i - n];
      if (Number.isFinite(o)) {
        s -= o;
        c--;
      }
    }
    if (c === n) out[i] = s / n;
  }
  return out;
}

function emaLike(a: number[], n: number, alpha: number): number[] {
  const out = nanArr(a.length);
  let prev = NaN;
  let cnt = 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (!Number.isFinite(v)) continue;
    if (!Number.isFinite(prev)) {
      sum += v;
      cnt++;
      if (cnt === n) {
        prev = sum / n;
        out[i] = prev;
      }
    } else {
      prev = v * alpha + prev * (1 - alpha);
      out[i] = prev;
    }
  }
  return out;
}

export const emaS = (a: number[], n: number) => emaLike(a, n, 2 / (n + 1));
export const rmaS = (a: number[], n: number) => emaLike(a, n, 1 / n);

export function wmaS(a: number[], n: number): number[] {
  const out = nanArr(a.length);
  const den = (n * (n + 1)) / 2;
  for (let i = n - 1; i < a.length; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = a[i - j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      s += v * (n - j);
    }
    if (ok) out[i] = s / den;
  }
  return out;
}

export function stdevS(a: number[], n: number): number[] {
  const out = nanArr(a.length);
  for (let i = n - 1; i < a.length; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = a[i - j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      s += v;
    }
    if (!ok) continue;
    const m = s / n;
    let q = 0;
    for (let j = 0; j < n; j++) q += (a[i - j] - m) ** 2;
    out[i] = Math.sqrt(q / n);
  }
  return out;
}

export function extremeS(a: number[], n: number, hi: boolean): number[] {
  const out = nanArr(a.length);
  for (let i = n - 1; i < a.length; i++) {
    let r = hi ? -Infinity : Infinity;
    let ok = true;
    for (let j = 0; j < n; j++) {
      const v = a[i - j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      r = hi ? Math.max(r, v) : Math.min(r, v);
    }
    if (ok) out[i] = r;
  }
  return out;
}

export function sumS(a: number[], n: number): number[] {
  const s = smaS(a, n);
  return s.map((v) => (Number.isFinite(v) ? v * n : NaN));
}

export function rsiS(src: number[], n: number): number[] {
  const g = nanArr(src.length);
  const l = nanArr(src.length);
  for (let i = 1; i < src.length; i++) {
    const d = src[i] - src[i - 1];
    if (Number.isFinite(d)) {
      g[i] = Math.max(d, 0);
      l[i] = Math.max(-d, 0);
    }
  }
  const ag = rmaS(g, n);
  const al = rmaS(l, n);
  return ag.map((x, i) =>
    Number.isFinite(x) && Number.isFinite(al[i])
      ? al[i] === 0
        ? 100
        : 100 - 100 / (1 + x / al[i])
      : NaN
  );
}

export function trS(cs: Candle[]): number[] {
  return cs.map((c, i) =>
    i === 0 ? c.h - c.l : Math.max(c.h - c.l, Math.abs(c.h - cs[i - 1].c), Math.abs(c.l - cs[i - 1].c))
  );
}

export const atrS = (cs: Candle[], n: number) => rmaS(trS(cs), n);

export function rsiWilder(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }
  const al = losses / period;
  if (al === 0) return 100;
  return Math.round((100 - 100 / (1 + gains / period / al)) * 10) / 10;
}

export function toHA(cs: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    const hc = (c.o + c.h + c.l + c.c) / 4;
    const ho = i === 0 ? (c.o + c.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    out.push({ t: c.t, o: ho, h: Math.max(c.h, ho, hc), l: Math.min(c.l, ho, hc), c: hc, v: c.v });
  }
  return out;
}