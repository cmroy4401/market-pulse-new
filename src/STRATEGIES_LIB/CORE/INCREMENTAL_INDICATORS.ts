// src/STRATEGIES_LIB/CORE/INCREMENTAL_INDICATORS.ts

/**
 * ============================================================================
 * INCREMENTAL O(1) LATENCY-FREE INDICATOR ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Real-time per-bar O(1) stateful tracker for EMA9,
 * EMA21, ATR14, ATR10, RSI14, VWAP, and SuperTrend with isolated closed vs
 * forming-bar evaluation.
 * ============================================================================
 */

export interface IndicatorBar {
  time: number; // Unix seconds (or ms)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface IndicatorSnapshot {
  time: number;
  close: number;
  ema9: number;
  ema21: number;
  atr14: number;
  atr10: number;
  rsi14: number;
  vwap: number;
  supertrendDir: 1 | -1;
  supertrendLine: number;
  barsProcessed: number;
}

interface InternalState {
  count: number;
  lastTime: number;
  prevClose: number;
  ema9: number;
  ema21: number;
  atr14: number;
  atr10: number;
  avgGain14: number;
  avgLoss14: number;
  vwapDay: number;
  cumPV: number;
  cumVol: number;
  stFinalUp: number;
  stFinalDn: number;
  stDir: 1 | -1;
}

const IST_OFFSET_SEC = 19_800;

function toUnixSec(t: number): number {
  return t > 1e12 ? Math.floor(t / 1000) : Math.floor(t);
}

function istDayOf(sec: number): number {
  return Math.floor((sec + IST_OFFSET_SEC) / 86_400);
}

function createEmptyState(): InternalState {
  return {
    count: 0,
    lastTime: 0,
    prevClose: 0,
    ema9: 0,
    ema21: 0,
    atr14: 0,
    atr10: 0,
    avgGain14: 0,
    avgLoss14: 0,
    vwapDay: -1,
    cumPV: 0,
    cumVol: 0,
    stFinalUp: 0,
    stFinalDn: 0,
    stDir: 1,
  };
}

function advanceState(
  prev: InternalState,
  bar: IndicatorBar
): { next: InternalState; snap: IndicatorSnapshot } {
  const sec = toUnixSec(bar.time);
  const day = istDayOf(sec);
  const c = bar.close;
  const h = bar.high;
  const l = bar.low;
  const w = bar.volume > 0 ? bar.volume : 1;
  const tp = (h + l + c) / 3;

  if (prev.count === 0) {
    const tr = Math.max(h - l, 1e-6);
    const hl2 = (h + l) / 2;
    const up = hl2 - 3.0 * tr;
    const dn = hl2 + 3.0 * tr;
    const dir: 1 | -1 = c >= bar.open ? 1 : -1;

    const next: InternalState = {
      count: 1,
      lastTime: sec,
      prevClose: c,
      ema9: c,
      ema21: c,
      atr14: tr,
      atr10: tr,
      avgGain14: 0,
      avgLoss14: 0,
      vwapDay: day,
      cumPV: tp * w,
      cumVol: w,
      stFinalUp: up,
      stFinalDn: dn,
      stDir: dir,
    };

    return {
      next,
      snap: {
        time: sec,
        close: c,
        ema9: c,
        ema21: c,
        atr14: tr,
        atr10: tr,
        rsi14: 50,
        vwap: tp,
        supertrendDir: dir,
        supertrendLine: dir > 0 ? up : dn,
        barsProcessed: 1,
      },
    };
  }

  const count = prev.count + 1;

  const a9 = 2 / 10;
  const a21 = 2 / 22;
  const ema9 = c * a9 + prev.ema9 * (1 - a9);
  const ema21 = c * a21 + prev.ema21 * (1 - a21);

  const tr = Math.max(
    h - l,
    Math.abs(h - prev.prevClose),
    Math.abs(l - prev.prevClose),
    1e-6
  );
  const atr14 = prev.atr14 + (tr - prev.atr14) / 14;
  const atr10 = prev.atr10 + (tr - prev.atr10) / 10;

  const delta = c - prev.prevClose;
  const gain = delta > 0 ? delta : 0;
  const loss = delta < 0 ? -delta : 0;
  const avgGain14 = prev.avgGain14 + (gain - prev.avgGain14) / 14;
  const avgLoss14 = prev.avgLoss14 + (loss - prev.avgLoss14) / 14;
  const rsi14 =
    avgLoss14 <= 1e-12
      ? avgGain14 <= 1e-12
        ? 50
        : 100
      : Number((100 - 100 / (1 + avgGain14 / avgLoss14)).toFixed(2));

  const sameDay = day === prev.vwapDay;
  const cumPV = (sameDay ? prev.cumPV : 0) + tp * w;
  const cumVol = (sameDay ? prev.cumVol : 0) + w;
  const vwap = cumPV / Math.max(cumVol, 1e-9);

  const hl2 = (h + l) / 2;
  const rawUp = hl2 - 3.0 * atr10;
  const rawDn = hl2 + 3.0 * atr10;
  const stFinalUp =
    prev.prevClose > prev.stFinalUp ? Math.max(rawUp, prev.stFinalUp) : rawUp;
  const stFinalDn =
    prev.prevClose < prev.stFinalDn ? Math.min(rawDn, prev.stFinalDn) : rawDn;
  const stDir: 1 | -1 =
    c > prev.stFinalDn ? 1 : c < prev.stFinalUp ? -1 : prev.stDir;
  const supertrendLine = stDir > 0 ? stFinalUp : stFinalDn;

  const next: InternalState = {
    count,
    lastTime: sec,
    prevClose: c,
    ema9,
    ema21,
    atr14,
    atr10,
    avgGain14,
    avgLoss14,
    vwapDay: day,
    cumPV,
    cumVol,
    stFinalUp,
    stFinalDn,
    stDir,
  };

  return {
    next,
    snap: {
      time: sec,
      close: c,
      ema9,
      ema21,
      atr14,
      atr10,
      rsi14,
      vwap,
      supertrendDir: stDir,
      supertrendLine,
      barsProcessed: count,
    },
  };
}

export class SymbolIndicatorStream {
  private committed: InternalState = createEmptyState();
  private formingBar: IndicatorBar | null = null;
  private latestSnapshot: IndicatorSnapshot | null = null;

  public seed(bars: IndicatorBar[]): IndicatorSnapshot | null {
    this.committed = createEmptyState();
    this.formingBar = null;
    this.latestSnapshot = null;

    if (!bars || bars.length === 0) return null;

    const sorted = [...bars].sort(
      (a, b) => toUnixSec(a.time) - toUnixSec(b.time)
    );
    for (let i = 0; i < sorted.length - 1; i++) {
      const res = advanceState(this.committed, sorted[i]);
      this.committed = res.next;
    }
    const last = sorted[sorted.length - 1];
    this.formingBar = { ...last, time: toUnixSec(last.time) };
    this.latestSnapshot = advanceState(this.committed, this.formingBar).snap;
    return this.latestSnapshot;
  }

  public update(bar: IndicatorBar): IndicatorSnapshot {
    const sec = toUnixSec(bar.time);

    if (!this.formingBar) {
      this.formingBar = { ...bar, time: sec };
      this.latestSnapshot = advanceState(this.committed, this.formingBar).snap;
      return this.latestSnapshot;
    }

    const formingSec = toUnixSec(this.formingBar.time);
    if (sec > formingSec) {
      this.committed = advanceState(this.committed, this.formingBar).next;
      this.formingBar = { ...bar, time: sec };
    } else if (sec === formingSec) {
      this.formingBar = { ...bar, time: sec };
    } else {
      return (
        this.latestSnapshot ??
        advanceState(this.committed, this.formingBar).snap
      );
    }

    this.latestSnapshot = advanceState(this.committed, this.formingBar).snap;
    return this.latestSnapshot;
  }

  public getSnapshot(): IndicatorSnapshot | null {
    return this.latestSnapshot;
  }
}

export class IncrementalIndicatorRegistry {
  private streams = new Map<string, SymbolIndicatorStream>();

  public seedSymbol(
    symbol: string,
    bars: IndicatorBar[]
  ): IndicatorSnapshot | null {
    const key = symbol.toUpperCase().trim();
    let stream = this.streams.get(key);
    if (!stream) {
      stream = new SymbolIndicatorStream();
      this.streams.set(key, stream);
    }
    return stream.seed(bars);
  }

  public updateBar(symbol: string, bar: IndicatorBar): IndicatorSnapshot {
    const key = symbol.toUpperCase().trim();
    let stream = this.streams.get(key);
    if (!stream) {
      stream = new SymbolIndicatorStream();
      this.streams.set(key, stream);
    }
    return stream.update(bar);
  }

  public getSnapshot(symbol: string): IndicatorSnapshot | null {
    return this.streams.get(symbol.toUpperCase().trim())?.getSnapshot() ?? null;
  }
}