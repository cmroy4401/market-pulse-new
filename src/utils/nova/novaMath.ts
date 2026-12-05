*(Real `RSI`, `DI+`, `DI-`, `ADX`, aur `1M → M` Multi-Timeframe Heat Map calculations ke saath)*

```ts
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
export function computeDmiAdx(cs: Candle[], period = 14): { diPlus: number; diMinus: number; adx: number } {
  if (cs.length < period + 2) return { diPlus: 20, diMinus: 20, adx: 18 };

  const tr: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];

  for (let i = 1; i < cs.length; i++) {
    const cur = cs[i];
    const prev = cs[i - 1];
    const up = cur.h - prev.h;
    const dn = prev.l - cur.l;
    plusDm.push(up > dn && up > 0 ? up : 0);
    minusDm.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(cur.h - cur.l, Math.abs(cur.h - prev.c), Math.abs(cur.l - prev.c)));
  }
let sTr = 0;
  let sPlus = 0;
  let sMinus = 0;
  for (let i = 0; i < period; i++) {
    sTr += tr[i];
    sPlus += plusDm[i];
    sMinus += minusDm[i];
  }

  const dxList: number[] = [];
  let diPlus = 0;
  let diMinus = 0;

  for (let i = period; i < tr.length; i++) {
    sTr = sTr - sTr / period + tr[i];
    sPlus = sPlus - sPlus / period + plusDm[i];
    sMinus = sMinus - sMinus / period + minusDm[i];
diPlus = sTr > 0 ? (sPlus / sTr) * 100 : 0;
    diMinus = sTr > 0 ? (sMinus / sTr) * 100 : 0;
    const sum = diPlus + diMinus;
    dxList.push(sum > 0 ? (Math.abs(diPlus - diMinus) / sum) * 100 : 0);
  }

  let adx = 0;
  if (dxList.length >= period) {
    adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < dxList.length; i++) {
      adx = (adx * (period - 1) + dxList[i]) / period;
    }
} else if (dxList.length > 0) {
    adx = dxList.reduce((a, b) => a + b, 0) / dxList.length;
  }

  return {
    diPlus: Math.round(diPlus),
    diMinus: Math.round(diMinus),
    adx: Math.round(adx),
  };
}
export interface MtfCell {
  tf: string;
  bias: 1 | -1 | 0; // 1 = bull, -1 = bear, 0 = neutral/unavailable
}

export interface MtfHudStats {
  rsi: number;
  diPlus: number;
  diMinus: number;
  adx: number;
  cells: MtfCell[];
  bullCount: number;
  bearCount: number;
  heatScore: number;
}
const HUD_TFS: Array<{ tf: string; sec: number }> = [
  { tf: "1M", sec: 60 },
  { tf: "3M", sec: 180 },
  { tf: "5M", sec: 300 },
  { tf: "15M", sec: 900 },
  { tf: "30M", sec: 1800 },
  { tf: "1H", sec: 3600 },
  { tf: "2H", sec: 7200 },
  { tf: "4H", sec: 14400 },
  { tf: "8H", sec: 28800 },
  { tf: "D", sec: 86400 },
  { tf: "W", sec: 604800 },
  { tf: "M", sec: 2592000 },
];
const TF_SEC_MAP: Record<string, number> = {
  "1m": 60,
  "3m": 180,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  D: 86400,
  W: 604800,
  M: 2592000,
};
function resampleCloses(cs: Candle[], sec: number): number[] {
  const out: number[] = [];
  let lastKey = -1;
  for (const c of cs) {
    const t = toMs(c.t) / 1000;
    const key = Math.floor((t + 19800) / sec);
    if (key === lastKey) {
      out[out.length - 1] = c.c;
    } else {
      lastKey = key;
      out.push(c.c);
    }
  }
  return out;
}
export function computeMtfHud(cs: Candle[], baseTf: string): MtfHudStats {
  const tail = cs.slice(-500);
  const closes = tail.map((c) => c.c);
  const rsi = Math.round(rsiWilder(closes));
  const { diPlus, diMinus, adx } = computeDmiAdx(tail, 14);
  const baseSec = TF_SEC_MAP[baseTf] || 300;

  let bullCount = 0;
  let bearCount = 0
const cells: MtfCell[] = HUD_TFS.map(({ tf, sec }) => {
    if (sec < baseSec) return { tf, bias: 0 };
    const rc = sec === baseSec ? closes : resampleCloses(tail, sec);
    if (rc.length < 4) return { tf, bias: 0 };
    const eFast = emaS(rc, Math.min(8, Math.max(2, Math.floor(rc.length / 3))));
    const eSlow = emaS(rc, Math.min(20, Math.max(3, Math.floor(rc.length / 2))));
    const last = rc.length - 1;
    const f = eFast[last];
    const s = eSlow[last];
    let bias: 1 | -1 | 0 = 0;
    if (Number.isFinite(f) &&
Number.isFinite(s)) {
      if (rc[last] > f && f >= s) bias = 1;
      else if (rc[last] < f && f <= s) bias = -1;
    } else {
      bias = rc[last] > rc[0] ? 1 : rc[last] < rc[0] ? -1 : 0;
    }
    if (bias === 1) bullCount++;
    else if (bias === -1) bearCount++;
    return { tf, bias };
  });
if (rsi >= 55) bullCount++;
  else if (rsi <= 45) bearCount++;
  if (diPlus > diMinus) bullCount++;
  else if (diMinus > diPlus) bearCount++;

  const total = Math.max(1, bullCount + bearCount);
  const heatScore = Math.round((Math.max(bullCount, bearCount) / total) * 20);

  return { rsi, diPlus, diMinus, adx, cells, bullCount, bearCount, heatScore };
}