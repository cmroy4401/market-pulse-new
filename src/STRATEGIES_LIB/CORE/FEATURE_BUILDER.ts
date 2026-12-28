// src/STRATEGIES_LIB/CORE/FEATURE_BUILDER.ts
/**
 * ============================================================================
 * FILE: src/STRATEGIES_LIB/CORE/FEATURE_BUILDER.ts — STEP 03 (FILE 01/90)
 * VECTORIZED FEATURE FRAME, SYMMETRIC MIRROR & OVERLAY VS SIGNAL CONTRACTS
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Constructs a vectorized time-series FeatureFrame from
 * raw OHLCV candles. Supports symmetric anchor mirroring (mirrorCandles)
 * for Bearish (BUY PE) setups, O(n) rolling windows, IST (+05:30) market
 * session anchoring, and strict Overlay vs. Signal contracts.
 *
 * Zero-Copy Performance: Returns pre-allocated TypedArrays (`Float64Array`,
 * `Uint8Array`, `Int32Array`, `Int8Array`) directly without heap array copies.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Raw spot candle arrays (`LabCandle`), timeframe minutes,
 *              directional `sign` (`1 | -1`), and optional mirror anchor.
 *   - Exports: `TradeSide`, `MarketRegime`, `TargetLevel`,
 *              `StructuralOverlayPayload`, `BoxEligibleSignal`, `LabCandle`,
 *              `FeatureFrame`, `shiftArr`, `crossUp`, `emaArr`, `rmaArr`,
 *              `smaArr`, `rollingMax`, `rollingMin`, `mirrorCandles`,
 *              `buildFeatures`.
 *   - State:   Stateless pure math (no mutable global cache, zero UI).
 *
 * Connected Modules:
 *   - Consumed by: `INCREMENTAL_INDICATORS.ts` (#02), `CANDLE_PATTERNS.ts`
 *                  (#03), `BACKTESTER.ts` (#04), `STRATEGY_SELECTOR.ts` (#08),
 *                  all engines (#10–#26), and all strategies (#28–#87).
 * ============================================================================
 */

export type TradeSide = 'LONG' | 'SHORT';
export type MarketRegime = 'TREND' | 'RANGE' | 'SQUEEZE' | 'VOLATILE' | 'UNKNOWN';

export interface TargetLevel {
  readonly label: 'T1' | 'T2' | 'T3';
  readonly price: number;
  readonly rr: number;
}

/**
 * Permanent overlay contract (Files #10–#26).
 * Intentionally omits `entry`, `sl`, `target`, and `rr` — zero boxes ever.
 */
export interface StructuralOverlayPayload {
  readonly kind: 'OVERLAY';
  readonly engineId: string;
  readonly symbol: string;
  readonly asOfMs: number;
  readonly levels: ReadonlyArray<number>;
  readonly regime: MarketRegime;
  readonly metrics: Readonly<Record<string, number>>;
}

/**
 * Box-eligible strategy signal contract (Files #28–#87).
 */
export interface BoxEligibleSignal {
  readonly kind: 'SIGNAL';
  readonly strategyId: string;
  readonly category: 'INTRADAY' | 'SWING';
  readonly symbol: string;
  readonly asOfMs: number;
  readonly direction: TradeSide;
  readonly entry: number;
  readonly protectedSl: number;
  readonly targets: ReadonlyArray<TargetLevel>;
  readonly rr: number;
  readonly confidence: number;
  readonly reasons: ReadonlyArray<string>;
}

export interface LabCandle {
  time: number; // Unix timestamp in seconds or ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FeatureFrame {
  readonly n: number;
  readonly tfMin: number;
  readonly sign: 1 | -1; // 1 = Bullish (BUY CE), -1 = Mirrored Bearish (BUY PE)

  readonly ts: Float64Array;
  readonly day: Int32Array;
  readonly k: Int32Array; // Bar index within the day (0 = 09:15 bar)
  readonly mins: Int32Array; // IST minute of day (555 = 09:15)
  readonly first: Uint8Array; // 1 if first bar of session, else 0
  readonly last: Uint8Array; // 1 if last bar of session, else 0

  readonly o: Float64Array;
  readonly h: Float64Array;
  readonly l: Float64Array;
  readonly c: Float64Array;
  readonly v: Float64Array;

  readonly body: Float64Array;
  readonly rng: Float64Array;
  readonly atr: Float64Array;
  readonly ema9: Float64Array;
  readonly ema10: Float64Array;
  readonly ema20: Float64Array;
  readonly ema21: Float64Array;
  readonly ema50: Float64Array;
  readonly ema200: Float64Array;
  readonly sma5: Float64Array;
  readonly sma20: Float64Array;
  readonly sma50: Float64Array;
  readonly sma200: Float64Array;

  readonly vwap: Float64Array;
  readonly rsi: Float64Array;
  readonly rsi2: Float64Array;
  readonly macd: Float64Array;
  readonly macds: Float64Array;

  readonly bbu: Float64Array;
  readonly bbl: Float64Array;
  readonly bbm: Float64Array;
  readonly bbw: Float64Array;
  readonly bbwMin: Float64Array;
  readonly kcu: Float64Array;
  readonly kcl: Float64Array;
  readonly squeeze: Uint8Array;

  readonly stDir: Int8Array;
  readonly stLine: Float64Array;

  readonly pdi: Float64Array;
  readonly mdi: Float64Array;
  readonly adx: Float64Array;
  readonly dch: Float64Array;
  readonly dcl: Float64Array;
  readonly hh10: Float64Array;
  readonly hh20: Float64Array;
  readonly hh55: Float64Array;
  readonly hh252: Float64Array;
  readonly ll10: Float64Array;
  readonly ll20: Float64Array;

  readonly haBull: Uint8Array;
  readonly haBear: Uint8Array;
  readonly haNowickBull: Uint8Array;
  readonly haBullPrev: Uint8Array;

  readonly dopen: Float64Array;
  readonly hod: Float64Array;
  readonly lod: Float64Array;
  readonly hodPrev: Float64Array;
  readonly lodPrev: Float64Array;
  readonly or15h: Float64Array;
  readonly or15l: Float64Array;
  readonly or30h: Float64Array;
  readonly or30l: Float64Array;
  readonly pdh: Float64Array;
  readonly pdl: Float64Array;
  readonly pdc: Float64Array;

  readonly cprTop: Float64Array;
  readonly cprBot: Float64Array;
  readonly r1: Float64Array;
  readonly s1: Float64Array;
  readonly gap: Float64Array;
  readonly chg: Float64Array;

  readonly rvol: Float64Array;
  readonly vavg: Float64Array;

  readonly bullEngulf: Uint8Array;
  readonly bearEngulf: Uint8Array;
  readonly hammer: Uint8Array;
  readonly star: Uint8Array;
  readonly inside: Uint8Array;
  readonly insidePrev: Uint8Array;
  readonly marubozuBull: Uint8Array;
  readonly marubozuBear: Uint8Array;
  readonly soldiers: Uint8Array;
  readonly crows: Uint8Array;
  readonly morningStar: Uint8Array;
  readonly eveningStar: Uint8Array;

  readonly swh: Float64Array;
  readonly swl: Float64Array;
  readonly low3: Float64Array;
  readonly high3: Float64Array;
  readonly low6: Float64Array;
  readonly high6: Float64Array;

  readonly nr7: Uint8Array;
  readonly roc63: Float64Array;
  readonly rs: Float64Array;
  readonly uptrend: Uint8Array;
}

const IST_OFFSET_SEC = 19800; // +05:30 IST Offset in seconds

export function shiftArr(x: Float64Array, k = 1, fill = NaN): Float64Array {
  const n = x.length;
  const out = new Float64Array(n);
  out.fill(fill, 0, Math.min(k, n));
  for (let i = k; i < n; i++) {
    out[i] = x[i - k];
  }
  return out;
}

export function crossUp(a: Float64Array, b: Float64Array | number): Uint8Array {
  const n = a.length;
  const out = new Uint8Array(n);
  const isNumber = typeof b === 'number';
  for (let i = 1; i < n; i++) {
    const bi = isNumber ? b : b[i];
    const bPrev = isNumber ? b : b[i - 1];
    if (
      Number.isFinite(a[i]) &&
      Number.isFinite(bi) &&
      Number.isFinite(a[i - 1]) &&
      Number.isFinite(bPrev)
    ) {
      out[i] = a[i] > bi && a[i - 1] <= bPrev ? 1 : 0;
    }
  }
  return out;
}

export function emaArr(x: Float64Array, span: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n).fill(NaN);
  if (!n) return out;
  const alpha = 2 / (span + 1);
  let prev = Number.isFinite(x[0]) ? x[0] : 0;
  out[0] = prev;
  for (let i = 1; i < n; i++) {
    const val = Number.isFinite(x[i]) ? x[i] : prev;
    prev = alpha * val + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export function rmaArr(x: Float64Array, period: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n).fill(NaN);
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

export function smaArr(x: Float64Array, period: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n).fill(NaN);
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
    if (count > 0) {
      out[i] = sum / count;
    }
  }
  return out;
}

/** O(1)-amortized monotonic deque rolling maximum. */
export function rollingMax(x: Float64Array, window: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n).fill(NaN);
  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    const start = i - window + 1;
    while (head < tail && deque[head] < start) head++;
    if (Number.isFinite(x[i])) {
      while (head < tail && x[deque[tail - 1]] <= x[i]) tail--;
      deque[tail++] = i;
    }
    if (head < tail) out[i] = x[deque[head]];
  }
  return out;
}

/** O(1)-amortized monotonic deque rolling minimum. */
export function rollingMin(x: Float64Array, window: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n).fill(NaN);
  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) {
    const start = i - window + 1;
    while (head < tail && deque[head] < start) head++;
    if (Number.isFinite(x[i])) {
      while (head < tail && x[deque[tail - 1]] >= x[i]) tail--;
      deque[tail++] = i;
    }
    if (head < tail) out[i] = x[deque[head]];
  }
  return out;
}

/** O(1)-amortized sliding-window standard deviation (Welford/prefix-safe). */
function rollingStd(
  x: Float64Array,
  window: number,
  meanArr: Float64Array
): Float64Array {
  const n = x.length;
  const out = new Float64Array(n).fill(0);
  let sumSq = 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const val = x[i];
    if (Number.isFinite(val)) {
      sum += val;
      sumSq += val * val;
      count++;
    }
    if (i >= window) {
      const old = x[i - window];
      if (Number.isFinite(old)) {
        sum -= old;
        sumSq -= old * old;
        count--;
      }
    }
    if (count >= 2) {
      const m = Number.isFinite(meanArr[i]) ? meanArr[i] : sum / count;
      const variance = Math.max(0, (sumSq - 2 * m * sum + count * m * m) / (count - 1));
      out[i] = Math.sqrt(variance);
    }
  }
  return out;
}

/**
 * Positive-anchor symmetric candle mirror:
 * Keeps prices strictly positive (`>= 0.01`) around a reference anchor so
 * percentage ratios (`gap`, `chg`, `roc63`, `bbw`) stay finite and crash-free.
 */
export function mirrorCandles(
  candles: LabCandle[],
  anchorPrice?: number
): LabCandle[] {
  const len = candles.length;
  if (!len) return [];
  const anchor =
    anchorPrice !== undefined && Number.isFinite(anchorPrice) && anchorPrice > 0
      ? anchorPrice
      : Number.isFinite(candles[0].close) && candles[0].close > 0
        ? candles[0].close
        : 1;
  const doubleAnchor = anchor * 2;
  const result = new Array<LabCandle>(len);
  for (let i = 0; i < len; i++) {
    const c = candles[i];
    const mOpen = Math.max(0.01, doubleAnchor - c.open);
    const mClose = Math.max(0.01, doubleAnchor - c.close);
    const mHigh = Math.max(0.01, doubleAnchor - c.low);
    const mLow = Math.max(0.01, doubleAnchor - c.high);
    result[i] = {
      time: c.time,
      open: mOpen,
      high: Math.max(mHigh, mOpen, mClose),
      low: Math.min(mLow, mOpen, mClose),
      close: mClose,
      volume: c.volume,
    };
  }
  return result;
}
function calcSupertrend(
  h: Float64Array,
  l: Float64Array,
  c: Float64Array,
  atr: Float64Array,
  mult = 3.0
): { dir: Int8Array; line: Float64Array } {
  const n = c.length;
  const fu = new Float64Array(n);
  const fd = new Float64Array(n);
  const dir = new Int8Array(n).fill(1);
  const line = new Float64Array(n);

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

function calcSwings(
  h: Float64Array,
  l: Float64Array,
  k = 2
): { swh: Float64Array; swl: Float64Array } {
  const n = h.length;
  const swh = new Float64Array(n).fill(NaN);
  const swl = new Float64Array(n).fill(NaN);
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
  const ts = new Float64Array(n);
  const o = new Float64Array(n);
  const h = new Float64Array(n);
  const l = new Float64Array(n);
  const c = new Float64Array(n);
  const v = new Float64Array(n);
  const day = new Int32Array(n);
  const k = new Int32Array(n);
  const mins = new Int32Array(n);
  const first = new Uint8Array(n);
  const last = new Uint8Array(n);

  let curDayId = -1;
  let lastDayNum = -1;
  let barInDay = 0;

  for (let i = 0; i < n; i++) {
    const rawT =
      candles[i].time > 1e12 ? Math.floor(candles[i].time / 1000) : candles[i].time;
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
      first[i] = 1;
      if (i > 0) last[i - 1] = 1;
    } else {
      barInDay++;
    }
    day[i] = curDayId;
    k[i] = barInDay;
  }
  if (n > 0) last[n - 1] = 1;

  const prevC = shiftArr(c, 1, c[0] ?? 0);
  const tr = new Float64Array(n);
  const body = new Float64Array(n);
  const rng = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    body[i] = Math.abs(c[i] - o[i]);
    rng[i] = Math.max(h[i] - l[i], 1e-9);
    tr[i] = Math.max(
      h[i] - l[i],
      Math.abs(h[i] - prevC[i]),
      Math.abs(l[i] - prevC[i])
    );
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

  const vwap = new Float64Array(n);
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

  const upMove = new Float64Array(n);
  const dnMove = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const dff = c[i] - c[i - 1];
    upMove[i] = Math.max(dff, 0);
    dnMove[i] = Math.max(-dff, 0);
  }
  const rmaUp14 = rmaArr(upMove, 14);
  const rmaDn14 = rmaArr(dnMove, 14);
  const rmaUp2 = rmaArr(upMove, 2);
  const rmaDn2 = rmaArr(dnMove, 2);
  const rsi = new Float64Array(n);
  const rsi2 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    rsi[i] = 100 - 100 / (1 + rmaUp14[i] / Math.max(rmaDn14[i], 1e-12));
    rsi2[i] = 100 - 100 / (1 + rmaUp2[i] / Math.max(rmaDn2[i], 1e-12));
  }

  const ema12 = emaArr(c, 12);
  const ema26 = emaArr(c, 26);
  const macd = new Float64Array(n);
  for (let i = 0; i < n; i++) macd[i] = ema12[i] - ema26[i];
  const macds = emaArr(macd, 9);

  const sd20 = rollingStd(c, 20, sma20);
  const bbu = new Float64Array(n);
  const bbl = new Float64Array(n);
  const bbm = sma20;
  const bbw = new Float64Array(n);
  const kcu = new Float64Array(n);
  const kcl = new Float64Array(n);
  const squeeze = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    bbu[i] = sma20[i] + 2 * sd20[i];
    bbl[i] = sma20[i] - 2 * sd20[i];
    bbw[i] = Math.abs((4 * sd20[i]) / (Math.abs(sma20[i]) || 1));
    kcu[i] = ema20[i] + 1.5 * atr[i];
    kcl[i] = ema20[i] - 1.5 * atr[i];
    squeeze[i] = bbu[i] < kcu[i] && bbl[i] > kcl[i] ? 1 : 0;
  }
  const bbwMin = rollingMin(bbw, 120);

  const { dir: stDir, line: stLine } = calcSupertrend(
    h,
    l,
    c,
    rmaArr(tr, 10),
    3.0
  );

  const pdm = new Float64Array(n);
  const mdm = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const u = h[i] - h[i - 1];
    const d = l[i - 1] - l[i];
    pdm[i] = u > d && u > 0 ? u : 0;
    mdm[i] = d > u && d > 0 ? d : 0;
  }
  const rmaPdm = rmaArr(pdm, 14);
  const rmaMdm = rmaArr(mdm, 14);
  const pdi = new Float64Array(n);
  const mdi = new Float64Array(n);
  const dx = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a14 = Math.max(atr[i], 1e-12);
    pdi[i] = (100 * rmaPdm[i]) / a14;
    mdi[i] = (100 * rmaMdm[i]) / a14;
    dx[i] =
      (100 * Math.abs(pdi[i] - mdi[i])) / Math.max(pdi[i] + mdi[i], 1e-12);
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

  const haBull = new Uint8Array(n);
  const haBear = new Uint8Array(n);
  const haNowickBull = new Uint8Array(n);
  const haBullPrev = new Uint8Array(n);
  let prevHao = o[0] ?? 0;
  let prevHac = c[0] ?? 0;
  for (let i = 0; i < n; i++) {
    const hac = (o[i] + h[i] + l[i] + c[i]) / 4;
    const hao = i === 0 ? o[0] : (prevHao + prevHac) / 2;
    haBull[i] = hac > hao ? 1 : 0;
    haBear[i] = hac < hao ? 1 : 0;
    haNowickBull[i] = hac > hao && hao <= l[i] + 1e-9 ? 1 : 0;
    if (i > 0) haBullPrev[i] = haBull[i - 1];
    prevHao = hao;
    prevHac = hac;
  }

  const dopen = new Float64Array(n);
  const hod = new Float64Array(n);
  const lod = new Float64Array(n);
  const hodPrev = new Float64Array(n).fill(NaN);
  const lodPrev = new Float64Array(n).fill(NaN);
  const or15h = new Float64Array(n).fill(NaN);
  const or15l = new Float64Array(n).fill(NaN);
  const or30h = new Float64Array(n).fill(NaN);
  const or30l = new Float64Array(n).fill(NaN);
  const pdh = new Float64Array(n).fill(NaN);
  const pdl = new Float64Array(n).fill(NaN);
  const pdc = new Float64Array(n).fill(NaN);
  const cprTop = new Float64Array(n).fill(NaN);
  const cprBot = new Float64Array(n).fill(NaN);
  const r1 = new Float64Array(n).fill(NaN);
  const s1 = new Float64Array(n).fill(NaN);
  const gap = new Float64Array(n);
  const chg = new Float64Array(n);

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

    if (
      Number.isFinite(yestH) &&
      Number.isFinite(yestL) &&
      Number.isFinite(yestC)
    ) {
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
  const rvol = new Float64Array(n).fill(1.0);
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

  const bullEngulf = new Uint8Array(n);
  const bearEngulf = new Uint8Array(n);
  const hammer = new Uint8Array(n);
  const star = new Uint8Array(n);
  const inside = new Uint8Array(n);
  const insidePrev = new Uint8Array(n);
  const marubozuBull = new Uint8Array(n);
  const marubozuBear = new Uint8Array(n);
  const soldiers = new Uint8Array(n);
  const crows = new Uint8Array(n);
  const morningStar = new Uint8Array(n);
  const eveningStar = new Uint8Array(n);

  for (let i = 1; i < n; i++) {
    const uw = h[i] - Math.max(o[i], c[i]);
    const lw = Math.min(o[i], c[i]) - l[i];

    if (
      c[i] > o[i] &&
      pc[i] < po[i] &&
      c[i] >= po[i] &&
      o[i] <= pc[i] &&
      body[i] > 0.5 * rng[i]
    ) {
      bullEngulf[i] = 1;
    }
    if (
      c[i] < o[i] &&
      pc[i] > po[i] &&
      c[i] <= po[i] &&
      o[i] >= pc[i] &&
      body[i] > 0.5 * rng[i]
    ) {
      bearEngulf[i] = 1;
    }
    if (lw >= 2 * body[i] && uw <= 0.25 * rng[i] && rng[i] > 0.5 * atr[i]) {
      hammer[i] = 1;
    }
    if (uw >= 2 * body[i] && lw <= 0.25 * rng[i] && rng[i] > 0.5 * atr[i]) {
      star[i] = 1;
    }
    if (h[i] < ph[i] && l[i] > pl[i]) {
      inside[i] = 1;
    }
    insidePrev[i] = inside[i - 1] ?? 0;

    if (c[i] > o[i] && body[i] >= 0.8 * rng[i] && rng[i] > 1.2 * atr[i]) {
      marubozuBull[i] = 1;
    }
    if (c[i] < o[i] && body[i] >= 0.8 * rng[i] && rng[i] > 1.2 * atr[i]) {
      marubozuBear[i] = 1;
    }

    if (i >= 2) {
      if (
        c[i] > o[i] &&
        pc[i] > po[i] &&
        c2[i] > o2[i] &&
        c[i] > pc[i] &&
        pc[i] > c2[i]
      ) {
        soldiers[i] = 1;
      }
      if (
        c[i] < o[i] &&
        pc[i] < po[i] &&
        c2[i] < o2[i] &&
        c[i] < pc[i] &&
        pc[i] < c2[i]
      ) {
        crows[i] = 1;
      }

      const b2 = Math.abs(c2[i] - o2[i]);
      const b1 = Math.abs(pc[i] - po[i]);
      if (
        c2[i] < o2[i] &&
        b2 > 0.6 * atr2[i] &&
        b1 < 0.4 * b2 &&
        c[i] > o[i] &&
        c[i] > (o2[i] + c2[i]) / 2
      ) {
        morningStar[i] = 1;
      }
      if (
        c2[i] > o2[i] &&
        b2 > 0.6 * atr2[i] &&
        b1 < 0.4 * b2 &&
        c[i] < o[i] &&
        c[i] < (o2[i] + c2[i]) / 2
      ) {
        eveningStar[i] = 1;
      }
    }
  }

  const minRng7 = rollingMin(rng, 7);
  const nr7 = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (rng[i] <= minRng7[i]) nr7[i] = 1;
  }

  const roc63 = new Float64Array(n);
  const rs = new Float64Array(n);
  const uptrend = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    if (i >= 63 && Math.abs(c[i - 63]) > 1e-9) {
      roc63[i] = sign * ((c[i] / c[i - 63] - 1) * 100);
    }
    rs[i] = chg[i];
    const s200 = Number.isFinite(sma200[i]) ? sma200[i] : ema50[i];
    const s50 = Number.isFinite(sma50[i]) ? sma50[i] : ema21[i];
    if (c[i] > s200 && s50 >= s200 && ema20[i] >= s50) uptrend[i] = 1;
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
