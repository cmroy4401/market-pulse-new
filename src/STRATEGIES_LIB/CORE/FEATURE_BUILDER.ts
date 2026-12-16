// src/STRATEGIES_LIB/CORE/FEATURE_BUILDER.ts

/**
 * ============================================================================
 * INSTITUTIONAL MULTI-FEATURE CANDLE FRAME BUILDER
 * Single Responsibility: Constructs a vectorized time-series FeatureFrame from
 * raw OHLCAV candles. Supports 100% symmetric inverse mirroring (mirrorCandles)
 * for Bearish (BUY PE) setups and IST (+05:30) market session anchoring.
 * Benchmarked: QuantConnect LEAN DataPortal & Zipline Vectorized Portal.
 * Zero UI, Zero External Links, Zero Fake Data.
 * ============================================================================
 */

export interface LabCandle {
  time: number; // Unix timestamp in seconds or ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FeatureFrame {
  n: number;
  tfMin: number;
  sign: 1 | -1; // 1 = Bullish (BUY CE), -1 = Mirrored Bearish (BUY PE)
  ts: number[];
  day: number[];
  k: number[]; // Bar index within the day (0 = 09:15 bar)
  mins: number[]; // IST minute of day (555 = 09:15)
  first: boolean[];
  last: boolean[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  body: number[];
  rng: number[];
  atr: number[];
  ema9: number[];
  ema10: number[];
  ema20: number[];
  ema21: number[];
  ema50: number[];
  ema200: number[];
  sma5: number[];
  sma20: number[];
  sma50: number[];
  sma200: number[];
  vwap: number[];
  rsi: number[];
  rsi2: number[];
  macd: number[];
  macds: number[];
  bbu: number[];
  bbl: number[];
  bbm: number[];
  bbw: number[];
  bbwMin: number[];
  kcu: number[];
  kcl: number[];
  squeeze: boolean[];
  stDir: number[];
  stLine: number[];
  pdi: number[];
  mdi: number[];
  adx: number[];
  dch: number[];
  dcl: number[];
  hh10: number[];
  hh20: number[];
  hh55: number[];
  hh252: number[];
  ll10: number[];
  ll20: number[];
  haBull: boolean[];
  haBear: boolean[];
  haNowickBull: boolean[];
  haBullPrev: boolean[];
  dopen: number[];
  hod: number[];
  lod: number[];
  hodPrev: number[];
  lodPrev: number[];
  or15h: number[];
  or15l: number[];
  or30h: number[];
  or30l: number[];
  pdh: number[];
  pdl: number[];
  pdc: number[];
  cprTop: number[];
  cprBot: number[];
  r1: number[];
  s1: number[];
  gap: number[];
  chg: number[];
  rvol: number[];
  vavg: number[];
  bullEngulf: boolean[];
  bearEngulf: boolean[];
  hammer: boolean[];
  star: boolean[];
  inside: boolean[];
  insidePrev: boolean[];
  marubozuBull: boolean[];
  marubozuBear: boolean[];
  soldiers: boolean[];
  crows: boolean[];
  morningStar: boolean[];
  eveningStar: boolean[];
  swh: number[];
  swl: number[];
  low3: number[];
  high3: number[];
  low6: number[];
  high6: number[];
  nr7: boolean[];
  roc63: number[];
  rs: number[];
  uptrend: boolean[];
}

const IST_OFFSET_SEC = 19800; // +05:30 IST Offset in seconds

export function shiftArr(x: number[], k = 1, fill = NaN): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(fill);
  for (let i = k; i < n; i++) {
    out[i] = x[i - k];
  }
  return out;
}

export function crossUp(a: number[], b: number[] | number): boolean[] {
  const n = a.length;
  const out = new Array<boolean>(n).fill(false);
  for (let i = 1; i < n; i++) {
    const bi = typeof b === 'number' ? b : b[i];
    const bPrev = typeof b === 'number' ? b : b[i - 1];
    if (
      Number.isFinite(a[i]) &&
      Number.isFinite(bi) &&
      Number.isFinite(a[i - 1]) &&
      Number.isFinite(bPrev)
    ) {
      out[i] = a[i] > bi && a[i - 1] <= bPrev;
    }
  }
  return out;
}

export function emaArr(x: number[], span: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (!n) return out;
  const alpha = 2 / (span + 1);
  let prev = x[0];
  out[0] = prev;
  for (let i = 1; i < n; i++) {
    const val = Number.isFinite(x[i]) ? x[i] : prev;
    prev = alpha * val + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export function rmaArr(x: number[], period: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  if (!n) return out;
  const alpha = 1 / period;
  let prev = Number.isFinite(x[0]) ? x[0] : 0;
  out[0] = prev;
  for (let i = 1; i < n; i++) {
    const val = Number.isFinite(x[i]) ? x[i] : prev;
    prev = alpha * val + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export function smaArr(x: number[], period: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(x[i])) {
      sum += x[i];
      count++;
    }
    if (i >= period && Number.isFinite(x[i - period])) {
      sum -= x[i - period];
      count--;
    }
    if (i >= period - 1 && count > 0) {
      out[i] = sum / count;
    } else if (count > 0) {
      out[i] = sum / count;
    }
  }
  return out;
}

export function rollingMax(x: number[], window: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    let mx = -Infinity;
    const start = Math.max(0, i - window + 1);
    for (let j = start; j <= i; j++) {
      if (Number.isFinite(x[j]) && x[j] > mx) mx = x[j];
    }
    out[i] = mx > -Infinity ? mx : NaN;
  }
  return out;
}

export function rollingMin(x: number[], window: number): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    let mn = Infinity;
    const start = Math.max(0, i - window + 1);
    for (let j = start; j <= i; j++) {
      if (Number.isFinite(x[j]) && x[j] < mn) mn = x[j];
    }
    out[i] = mn < Infinity ? mn : NaN;
  }
  return out;
}

function rollingStd(x: number[], window: number, meanArr: number[]): number[] {
  const n = x.length;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - window + 1);
    const len = i - start + 1;
    if (len < 2) continue;
    const m = meanArr[i];
    let sq = 0;
    for (let j = start; j <= i; j++) {
      const d = x[j] - m;
      sq += d * d;
    }
    out[i] = Math.sqrt(sq / (len - 1));
  }
  return out;
}

/**
 * Upside-down copy of candles (QuantConnect / Market-Lab mirror pattern):
 * A Bearish (BUY PE) setup on normal candles is 100% identical to a Bullish (BUY CE) setup on mirrored candles!
 */
export function mirrorCandles(candles: LabCandle[]): LabCandle[] {
  return candles.map((c) => ({
    time: c.time,
    open: -c.open,
    high: -c.low,
    low: -c.high,
    close: -c.close,
    volume: c.volume,
  }));
}

function calcSupertrend(
  h: number[],
  l: number[],
  c: number[],
  atr: number[],
  mult = 3.0
): { dir: number[]; line: number[] } {
  const n = c.length;
  const fu = new Array<number>(n);
  const fd = new Array<number>(n);
  const dir = new Array<number>(n).fill(1);
  const line = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const hl2 = (h[i] + l[i]) / 2;
    const up = hl2 - mult * atr[i];
    const dn = hl2 + mult * atr[i];
    if (i === 0) {
      fu[0] = up;
      fd[0] = dn;
      dir[0] = 1;
      line[0] = up;
    } else {
      fu[i] = c[i - 1] > fu[i - 1] ? Math.max(up, fu[i - 1]) : up;
      fd[i] = c[i - 1] < fd[i - 1] ? Math.min(dn, fd[i - 1]) : dn;
      dir[i] = c[i] > fd[i - 1] ? 1 : c[i] < fu[i - 1] ? -1 : dir[i - 1];
      line[i] = dir[i] > 0 ? fu[i] : fd[i];
    }
  }
  return { dir, line };
}

function calcSwings(h: number[], l: number[], k = 2): { swh: number[]; swl: number[] } {
  const n = h.length;
  const swh = new Array<number>(n).fill(NaN);
  const swl = new Array<number>(n).fill(NaN);
  let lastH = NaN;
  let lastL = NaN;

  for (let i = 2 * k; i < n; i++) {
    const j = i - k;
    let isMax = true;
    let isMin = true;
    for (let m = j - k; m <= i; m++) {
      if (h[m] > h[j]) isMax = false;
      if (l[m] < l[j]) isMin = false;
    }
    if (isMax) lastH = h[j];
    if (isMin) lastL = l[j];
    swh[i] = lastH;
    swl[i] = lastL;
  }
  return { swh, swl };
}

export function buildFeatures(
  candles: LabCandle[],
  tfMin = 5,
  sign: 1 | -1 = 1
): FeatureFrame {
  const n = candles.length;
  const ts = new Array<number>(n);
  const o = new Array<number>(n);
  const h = new Array<number>(n);
  const l = new Array<number>(n);
  const c = new Array<number>(n);
  const v = new Array<number>(n);
  const day = new Array<number>(n);
  const k = new Array<number>(n);
  const mins = new Array<number>(n);
  const first = new Array<boolean>(n).fill(false);
  const last = new Array<boolean>(n).fill(false);

  let curDayId = -1;
  let lastDayNum = -1;
  let barInDay = 0;

  for (let i = 0; i < n; i++) {
    const rawT = candles[i].time > 1e12 ? Math.floor(candles[i].time / 1000) : candles[i].time;
    ts[i] = rawT;
    o[i] = candles[i].open;
    h[i] = candles[i].high;
    l[i] = candles[i].low;
    c[i] = candles[i].close;
    v[i] = candles[i].volume || 0;

    const istSec = rawT + IST_OFFSET_SEC;
    const dayNum = Math.floor(istSec / 86400);
    const secInDay = ((istSec % 86400) + 86400) % 86400;
    mins[i] = Math.floor(secInDay / 60);

    if (dayNum !== lastDayNum) {
      curDayId++;
      lastDayNum = dayNum;
      barInDay = 0;
      first[i] = true;
      if (i > 0) last[i - 1] = true;
    } else {
      barInDay++;
    }
    day[i] = curDayId;
    k[i] = barInDay;
  }
  if (n > 0) last[n - 1] = true;

  const prevC = shiftArr(c, 1, c[0] ?? 0);
  const tr = new Array<number>(n);
  const body = new Array<number>(n);
  const rng = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    body[i] = Math.abs(c[i] - o[i]);
    rng[i] = Math.max(h[i] - l[i], 1e-9);
    tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - prevC[i]), Math.abs(l[i] - prevC[i]));
  }

  const atr = rmaArr(tr, 14);
  const ema9 = emaArr(c, 9);
  const ema10 = emaArr(c, 10);
  const ema20 = emaArr(c, 20);
  const ema21 = emaArr(c, 21);
  const ema50 = emaArr(c, 50);
  const ema200 = emaArr(c, 200);

  const sma5 = smaArr(c, 5);
  const sma20 = smaArr(c, 20);
  const sma50 = smaArr(c, 50);
  const sma200 = smaArr(c, 200);

  const vwap = new Array<number>(n);
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < n; i++) {
    if (first[i]) {
      cumPV = 0;
      cumV = 0;
    }
    const w = v[i] > 0 ? v[i] : 1.0;
    const tp = (h[i] + l[i] + c[i]) / 3;
    cumPV += tp * w;
    cumV += w;
    vwap[i] = cumPV / Math.max(cumV, 1e-9);
  }

  const diff = new Array<number>(n).fill(0);
  const upMove = new Array<number>(n).fill(0);
  const dnMove = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    diff[i] = c[i] - c[i - 1];
    upMove[i] = Math.max(diff[i], 0);
    dnMove[i] = Math.max(-diff[i], 0);
  }
  const rmaUp14 = rmaArr(upMove, 14);
  const rmaDn14 = rmaArr(dnMove, 14);
  const rmaUp2 = rmaArr(upMove, 2);
  const rmaDn2 = rmaArr(dnMove, 2);
  const rsi = new Array<number>(n);
  const rsi2 = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    rsi[i] = 100 - 100 / (1 + rmaUp14[i] / Math.max(rmaDn14[i], 1e-12));
    rsi2[i] = 100 - 100 / (1 + rmaUp2[i] / Math.max(rmaDn2[i], 1e-12));
  }

  const ema12 = emaArr(c, 12);
  const ema26 = emaArr(c, 26);
  const macd = ema12.map((v12, i) => v12 - ema26[i]);
  const macds = emaArr(macd, 9);

  const sd20 = rollingStd(c, 20, sma20);
  const bbu = new Array<number>(n);
  const bbl = new Array<number>(n);
  const bbm = sma20;
  const bbw = new Array<number>(n);
  const kcu = new Array<number>(n);
  const kcl = new Array<number>(n);
  const squeeze = new Array<boolean>(n);
  for (let i = 0; i < n; i++) {
    bbu[i] = sma20[i] + 2 * sd20[i];
    bbl[i] = sma20[i] - 2 * sd20[i];
    bbw[i] = Math.abs((4 * sd20[i]) / (Math.abs(sma20[i]) || 1));
    kcu[i] = ema20[i] + 1.5 * atr[i];
    kcl[i] = ema20[i] - 1.5 * atr[i];
    squeeze[i] = bbu[i] < kcu[i] && bbl[i] > kcl[i];
  }
  const bbwMin = rollingMin(bbw, 120);

  const { dir: stDir, line: stLine } = calcSupertrend(h, l, c, rmaArr(tr, 10), 3.0);

  const pdm = new Array<number>(n).fill(0);
  const mdm = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    const u = h[i] - h[i - 1];
    const d = l[i - 1] - l[i];
    pdm[i] = u > d && u > 0 ? u : 0;
    mdm[i] = d > u && d > 0 ? d : 0;
  }
  const rmaPdm = rmaArr(pdm, 14);
  const rmaMdm = rmaArr(mdm, 14);
  const pdi = new Array<number>(n);
  const mdi = new Array<number>(n);
  const dx = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const a14 = Math.max(atr[i], 1e-12);
    pdi[i] = (100 * rmaPdm[i]) / a14;
    mdi[i] = (100 * rmaMdm[i]) / a14;
    dx[i] = (100 * Math.abs(pdi[i] - mdi[i])) / Math.max(pdi[i] + mdi[i], 1e-12);
  }
  const adx = rmaArr(dx, 14);

  const dch = shiftArr(rollingMax(h, 20), 1);
  const dcl = shiftArr(rollingMin(l, 20), 1);
  const hh10 = shiftArr(rollingMax(h, 10), 1);
  const hh20 = dch;
  const hh55 = shiftArr(rollingMax(h, 55), 1);
  const hh252 = shiftArr(rollingMax(h, 252), 1);
  const ll10 = rollingMin(l, 10);
  const ll20 = rollingMin(l, 20);
  const low3 = rollingMin(l, 3);
  const high3 = rollingMax(h, 3);
  const low6 = rollingMin(l, 6);
  const high6 = rollingMax(h, 6);

  const haBull = new Array<boolean>(n);
  const haBear = new Array<boolean>(n);
  const haNowickBull = new Array<boolean>(n);
  const haBullPrev = new Array<boolean>(n).fill(false);
  let prevHao = o[0] ?? 0;
  let prevHac = c[0] ?? 0;
  for (let i = 0; i < n; i++) {
    const hac = (o[i] + h[i] + l[i] + c[i]) / 4;
    const hao = i === 0 ? o[0] : (prevHao + prevHac) / 2;
    haBull[i] = hac > hao;
    haBear[i] = hac < hao;
    haNowickBull[i] = hac > hao && hao <= l[i] + 1e-9;
    if (i > 0) haBullPrev[i] = haBull[i - 1];
    prevHao = hao;
    prevHac = hac;
  }

  const dopen = new Array<number>(n);
  const hod = new Array<number>(n);
  const lod = new Array<number>(n);
  const hodPrev = new Array<number>(n).fill(NaN);
  const lodPrev = new Array<number>(n).fill(NaN);
  const or15h = new Array<number>(n).fill(NaN);
  const or15l = new Array<number>(n).fill(NaN);
  const or30h = new Array<number>(n).fill(NaN);
  const or30l = new Array<number>(n).fill(NaN);
  const pdh = new Array<number>(n).fill(NaN);
  const pdl = new Array<number>(n).fill(NaN);
  const pdc = new Array<number>(n).fill(NaN);
  const cprTop = new Array<number>(n).fill(NaN);
  const cprBot = new Array<number>(n).fill(NaN);
  const r1 = new Array<number>(n).fill(NaN);
  const s1 = new Array<number>(n).fill(NaN);
  const gap = new Array<number>(n).fill(0);
  const chg = new Array<number>(n).fill(0);

  const nb15 = Math.max(1, Math.floor(15 / tfMin));
  const nb30 = Math.max(1, Math.floor(30 / tfMin));

  let curOpen = 0;
  let curHod = -Infinity;
  let curLod = Infinity;
  let curOr15H = -Infinity;
  let curOr15L = Infinity;
  let curOr30H = -Infinity;
  let curOr30L = Infinity;
  let yestH = NaN;
  let yestL = NaN;
  let yestC = NaN;

  for (let i = 0; i < n; i++) {
    if (first[i]) {
      if (i > 0) {
        yestH = curHod;
        yestL = curLod;
        yestC = c[i - 1];
      }
      curOpen = o[i];
      curHod = h[i];
      curLod = l[i];
      curOr15H = -Infinity;
      curOr15L = Infinity;
      curOr30H = -Infinity;
      curOr30L = Infinity;
    } else {
      hodPrev[i] = curHod;
      lodPrev[i] = curLod;
      if (h[i] > curHod) curHod = h[i];
      if (l[i] < curLod) curLod = l[i];
    }

    dopen[i] = curOpen;
    hod[i] = curHod;
    lod[i] = curLod;

    if (k[i] < nb15) {
      if (h[i] > curOr15H) curOr15H = h[i];
      if (l[i] < curOr15L) curOr15L = l[i];
    } else {
      or15h[i] = curOr15H;
      or15l[i] = curOr15L;
    }

    if (k[i] < nb30) {
      if (h[i] > curOr30H) curOr30H = h[i];
      if (l[i] < curOr30L) curOr30L = l[i];
    } else {
      or30h[i] = curOr30H;
      or30l[i] = curOr30L;
    }

    pdh[i] = yestH;
    pdl[i] = yestL;
    pdc[i] = yestC;

    if (Number.isFinite(yestH) && Number.isFinite(yestL) && Number.isFinite(yestC)) {
      const P = (yestH + yestL + yestC) / 3;
      const BC = (yestH + yestL) / 2;
      const TC = 2 * P - BC;
      cprTop[i] = Math.max(BC, TC);
      cprBot[i] = Math.min(BC, TC);
      r1[i] = 2 * P - yestL;
      s1[i] = 2 * P - yestH;
      if (Math.abs(yestC) > 1e-9) {
        gap[i] = sign * ((curOpen / yestC - 1) * 100);
        chg[i] = sign * ((c[i] / yestC - 1) * 100);
      }
    } else if (Math.abs(curOpen) > 1e-9) {
      chg[i] = sign * ((c[i] / curOpen - 1) * 100);
    }
  }

  const vavg = smaArr(v, 20);
  const rvol = new Array<number>(n).fill(1.0);
  for (let i = 0; i < n; i++) {
    if (vavg[i] > 0 && v[i] > 0) {
      rvol[i] = v[i] / vavg[i];
    }
  }

  const po = shiftArr(o, 1);
  const pc = shiftArr(c, 1);
  const ph = shiftArr(h, 1);
  const pl = shiftArr(l, 1);
  const o2 = shiftArr(o, 2);
  const c2 = shiftArr(c, 2);
  const atr2 = shiftArr(atr, 2);

  const bullEngulf = new Array<boolean>(n).fill(false);
  const bearEngulf = new Array<boolean>(n).fill(false);
  const hammer = new Array<boolean>(n).fill(false);
  const star = new Array<boolean>(n).fill(false);
  const inside = new Array<boolean>(n).fill(false);
  const insidePrev = new Array<boolean>(n).fill(false);
  const marubozuBull = new Array<boolean>(n).fill(false);
  const marubozuBear = new Array<boolean>(n).fill(false);
  const soldiers = new Array<boolean>(n).fill(false);
  const crows = new Array<boolean>(n).fill(false);
  const morningStar = new Array<boolean>(n).fill(false);
  const eveningStar = new Array<boolean>(n).fill(false);

  for (let i = 1; i < n; i++) {
    const uw = h[i] - Math.max(o[i], c[i]);
    const lw = Math.min(o[i], c[i]) - l[i];

    bullEngulf[i] =
      c[i] > o[i] && pc[i] < po[i] && c[i] >= po[i] && o[i] <= pc[i] && body[i] > 0.5 * rng[i];
    bearEngulf[i] =
      c[i] < o[i] && pc[i] > po[i] && c[i] <= po[i] && o[i] >= pc[i] && body[i] > 0.5 * rng[i];
    hammer[i] = lw >= 2 * body[i] && uw <= 0.25 * rng[i] && rng[i] > 0.5 * atr[i];
    star[i] = uw >= 2 * body[i] && lw <= 0.25 * rng[i] && rng[i] > 0.5 * atr[i];
    inside[i] = h[i] < ph[i] && l[i] > pl[i];
    insidePrev[i] = inside[i - 1];
    marubozuBull[i] = c[i] > o[i] && body[i] >= 0.8 * rng[i] && rng[i] > 1.2 * atr[i];
    marubozuBear[i] = c[i] < o[i] && body[i] >= 0.8 * rng[i] && rng[i] > 1.2 * atr[i];

    if (i >= 2) {
      soldiers[i] =
        c[i] > o[i] &&
        pc[i] > po[i] &&
        c2[i] > o2[i] &&
        c[i] > pc[i] &&
        pc[i] > c2[i];
      crows[i] =
        c[i] < o[i] &&
        pc[i] < po[i] &&
        c2[i] < o2[i] &&
        c[i] < pc[i] &&
        pc[i] < c2[i];

      const b2 = Math.abs(c2[i] - o2[i]);
      const b1 = Math.abs(pc[i] - po[i]);
      morningStar[i] =
        c2[i] < o2[i] &&
        b2 > 0.6 * atr2[i] &&
        b1 < 0.4 * b2 &&
        c[i] > o[i] &&
        c[i] > (o2[i] + c2[i]) / 2;
      eveningStar[i] =
        c2[i] > o2[i] &&
        b2 > 0.6 * atr2[i] &&
        b1 < 0.4 * b2 &&
        c[i] < o[i] &&
        c[i] < (o2[i] + c2[i]) / 2;
    }
  }

  const minRng7 = rollingMin(rng, 7);
  const nr7 = rng.map((r, i) => r <= minRng7[i]);
  const roc63 = new Array<number>(n).fill(0);
  const rs = new Array<number>(n).fill(0);
  const uptrend = new Array<boolean>(n).fill(false);

  for (let i = 0; i < n; i++) {
    if (i >= 63 && Math.abs(c[i - 63]) > 1e-9) {
      roc63[i] = sign * ((c[i] / c[i - 63] - 1) * 100);
    }
    rs[i] = chg[i];
    const s200 = Number.isFinite(sma200[i]) ? sma200[i] : ema50[i];
    const s50 = Number.isFinite(sma50[i]) ? sma50[i] : ema21[i];
    uptrend[i] = c[i] > s200 && s50 >= s200 && ema20[i] >= s50;
  }

  const { swh, swl } = calcSwings(h, l, 2);

  return {
    n,
    tfMin,
    sign,
    ts,
    day,
    k,
    mins,
    first,
    last,
    o,
    h,
    l,
    c,
    v,
    body,
    rng,
    atr,
    ema9,
    ema10,
    ema20,
    ema21,
    ema50,
    ema200,
    sma5,
    sma20,
    sma50,
    sma200,
    vwap,
    rsi,
    rsi2,
    macd,
    macds,
    bbu,
    bbl,
    bbm,
    bbw,
    bbwMin,
    kcu,
    kcl,
    squeeze,
    stDir,
    stLine,
    pdi,
    mdi,
    adx,
    dch,
    dcl,
    hh10,
    hh20,
    hh55,
    hh252,
    ll10,
    ll20,
    haBull,
    haBear,
    haNowickBull,
    haBullPrev,
    dopen,
    hod,
    lod,
    hodPrev,
    lodPrev,
    or15h,
    or15l,
    or30h,
    or30l,
    pdh,
    pdl,
    pdc,
    cprTop,
    cprBot,
    r1,
    s1,
    gap,
    chg,
    rvol,
    vavg,
    bullEngulf,
    bearEngulf,
    hammer,
    star,
    inside,
    insidePrev,
    marubozuBull,
    marubozuBear,
    soldiers,
    crows,
    morningStar,
    eveningStar,
    swh,
    swl,
    low3,
    high3,
    low6,
    high6,
    nr7,
    roc63,
    rs,
    uptrend,
  };
}