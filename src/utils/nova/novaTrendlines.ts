// src/utils/nova/novaTrendlines.ts
import type { Candle } from '../../types/nova.types';

export interface TouchPoint {
  idx: number;
  price: number;
  rail?: 'upper' | 'lower';
}

export interface BreakoutInfo {
  idx: number;
  price: number;
  dir: 'up' | 'down';
}

export interface AutoTrendline {
  id: string;
  kind: 'trendline';
  role: 'support' | 'resistance';
  t1: number;
  p1: number;
  t2: number;
  p2: number;
  i1: number;
  i2: number;
  endIdx: number;
  slope: number;
  touches: TouchPoint[];
  breakout: BreakoutInfo | null;
  label: string;
  pinned?: boolean;
}

export interface AutoChannel {
  id: string;
  kind: 'channel';
  dir: 'up' | 'down';
  t1: number;
  p1: number;
  t2: number;
  p2: number;
  oppDelta: number;
  i1: number;
  i2: number;
  endIdx: number;
  slope: number;
  touches: TouchPoint[];
  breakout: BreakoutInfo | null;
  label: string;
  pinned?: boolean;
}

export interface AutoBox {
  id: string;
  kind: 'box';
  tStart: number;
  tEnd: number;
  iStart: number;
  iEnd: number;
  top: number;
  bot: number;
  touches: TouchPoint[];
  breakout: BreakoutInfo | null;
  label: string;
  pinned?: boolean;
}

export type AutoDrawing = AutoTrendline | AutoChannel | AutoBox;

export type SavedDrawing =
  | {
      id: string;
      kind: 'trendline';
      role: 'support' | 'resistance';
      t1: number;
      p1: number;
      t2: number;
      p2: number;
      label: string;
    }
  | {
      id: string;
      kind: 'channel';
      dir: 'up' | 'down';
      t1: number;
      p1: number;
      t2: number;
      p2: number;
      oppDelta: number;
      label: string;
    }
  | {
      id: string;
      kind: 'box';
      tStart: number;
      tEnd: number;
      top: number;
      bot: number;
      label: string;
    };

export interface TlStoreEntry {
  hiddenIds: string[];
  saved: SavedDrawing[];
}

const TL_STORE_KEY = 'nova_tl_store_v1';
const WINDOW_BARS = 240;

interface SwingPt {
  i: number;
  p: number;
}

// Smart Closed-Candle Cache so 200ms live ticks never re-run nested hull/regression loops
const DRAWINGS_CACHE = new Map<string, AutoDrawing[]>();

function calcAtr(cs: Candle[]): number {
  if (cs.length < 2) return cs[0] ? Math.max(cs[0].h - cs[0].l, cs[0].c * 0.001) : 1;
  const start = Math.max(1, cs.length - 40);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i < cs.length; i++) {
    const tr = Math.max(
      cs[i].h - cs[i].l,
      Math.abs(cs[i].h - cs[i - 1].c),
      Math.abs(cs[i].l - cs[i - 1].c)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      cnt++;
    }
  }
  const avg = cnt > 0 ? sum / cnt : cs[cs.length - 1].c * 0.002;
  return Math.max(avg, cs[cs.length - 1].c * 0.0005, 1e-6);
}

function findSwings(cs: Candle[], w: number): { highs: SwingPt[]; lows: SwingPt[] } {
  const highs: SwingPt[] = [];
  const lows: SwingPt[] = [];
  const n = cs.length;

  for (let i = w; i < n - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (cs[i].h < cs[i - j].h || cs[i].h <= cs[i + j].h) isH = false;
      if (cs[i].l > cs[i - j].l || cs[i].l >= cs[i + j].l) isL = false;
    }

    if (isH) highs.push({ i, p: cs[i].h });
    if (isL) lows.push({ i, p: cs[i].l });
  }

  const dedupe = (pts: SwingPt[], pickHigh: boolean) => {
    const out: SwingPt[] = [];
    for (const pt of pts) {
      const prev = out[out.length - 1];
      if (!prev || pt.i - prev.i >= 3) {
        out.push(pt);
      } else if (pickHigh ? pt.p > prev.p : pt.p < prev.p) {
        out[out.length - 1] = pt;
      }
    }
    return out;
  };

  return {
    highs: dedupe(highs, true),
    lows: dedupe(lows, false),
  };
}

/**
 * Ordinary Least Squares (OLS) Linear Regression + R² (Goodness of Fit)
 */
function calcLinearRegression(
  cs: Candle[],
  s: number,
  e: number
): { slope: number; intercept: number; r2: number } {
  const len = e - s + 1;
  if (len < 3) return { slope: 0, intercept: cs[s]?.c ?? 0, r2: 0 };

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let k = 0; k < len; k++) {
    const y = (cs[s + k].h + cs[s + k].l + cs[s + k].c) / 3;
    sumX += k;
    sumY += y;
    sumXY += k * y;
    sumXX += k * k;
  }
  const denom = len * sumXX - sumX * sumX;
  const slope = denom > 0 ? (len * sumXY - sumX * sumY) / denom : 0;
  const meanY = sumY / len;
  const intercept = meanY - slope * (sumX / len);

  let ssTot = 0;
  let ssRes = 0;
  for (let k = 0; k < len; k++) {
    const y = (cs[s + k].h + cs[s + k].l + cs[s + k].c) / 3;
    const pred = intercept + slope * k;
    ssTot += (y - meanY) ** 2;
    ssRes += (y - pred) ** 2;
  }
  const r2 = ssTot > 1e-9 ? Math.max(0, 1 - ssRes / ssTot) : 0;
  return { slope, intercept, r2 };
}

function detectSidewaysBox(cs: Candle[], off: number, atr: number): AutoBox | null {
  const n = cs.length;
  if (n < 20) return null;

  const lengths = [18, 26, 36, 48];
  const endOffsets = [0, 2];

  let bestScore = -Infinity;
  let bestBox: AutoBox | null = null;

  for (const eOff of endOffsets) {
    const e = n - 1 - eOff;
    if (e < 18) continue;

    for (const len of lengths) {
      const s = e - len + 1;
      if (s < 0) continue;

      const reg = calcLinearRegression(cs, s, e);
      // True sideways box must have near-zero trend R²
      if (reg.r2 > 0.22) continue;

      const highs: number[] = [];
      const lows: number[] = [];
      for (let i = s; i <= e; i++) {
        highs.push(cs[i].h);
        lows.push(cs[i].l);
      }
      highs.sort((a, b) => a - b);
      lows.sort((a, b) => a - b);

      const trim = len >= 24 ? 1 : 0;
      const top = highs[highs.length - 1 - trim];
      const bot = lows[trim];
      const height = top - bot;

      if (height < atr * 1.2 || height > atr * 4.8) continue;

      const slopeRatio = Math.abs(reg.slope * len) / height;
      if (slopeRatio > 0.18) continue;

      let insideBodies = 0;
      const topTouches: TouchPoint[] = [];
      const botTouches: TouchPoint[] = [];
      const touchBand = Math.max(height * 0.16, atr * 0.2);

      for (let i = s; i <= e; i++) {
        const c = cs[i];
        const bHi = Math.max(c.o, c.c);
        const bLo = Math.min(c.o, c.c);
        if (bHi <= top + atr * 0.12 && bLo >= bot - atr * 0.12) insideBodies++;

        if (c.h >= top - touchBand) {
          const prev = topTouches[topTouches.length - 1];
          if (!prev || i + off - prev.idx >= 3) {
            topTouches.push({ idx: i + off, price: Math.min(c.h, top), rail: 'upper' });
          } else if (c.h > prev.price) {
            prev.idx = i + off;
            prev.price = Math.min(c.h, top);
          }
        }
        if (c.l <= bot + touchBand) {
          const prev = botTouches[botTouches.length - 1];
          if (!prev || i + off - prev.idx >= 3) {
            botTouches.push({ idx: i + off, price: Math.max(c.l, bot), rail: 'lower' });
          } else if (c.l < prev.price) {
            prev.idx = i + off;
            prev.price = Math.max(c.l, bot);
          }
        }
      }

      if (insideBodies / len < 0.9) continue;
      if (topTouches.length < 2 || botTouches.length < 2) continue;

      const totalTouches = topTouches.length + botTouches.length;
      const score = totalTouches * 18 + len * 0.35 - slopeRatio * 70 - reg.r2 * 40;

      if (score > bestScore) {
        bestScore = score;
        const last = cs[n - 1];
        let breakout: BreakoutInfo | null = null;
        if (last.c > top + atr * 0.2) {
          breakout = { idx: n - 1 + off, price: last.c, dir: 'up' };
        } else if (last.c < bot - atr * 0.2) {
          breakout = { idx: n - 1 + off, price: last.c, dir: 'down' };
        }
        const tStart = cs[s].t;
        const tEnd = cs[e].t;
        bestBox = {
          id: `box:${tStart}:${tEnd}`,
          kind: 'box',
          tStart,
          tEnd,
          iStart: s + off,
          iEnd: e + off,
          top,
          bot,
          touches: [...topTouches, ...botTouches],
          breakout,
          label: `SIDEWAYS BOX · ${totalTouches}T`,
        };
      }
    }
  }

  return bestBox;
}

interface CandidateLine {
  role: 'support' | 'resistance';
  i1: number;
  p1: number;
  i2: number;
  p2: number;
  endLocalIdx: number;
  slope: number;
  touches: TouchPoint[];
  breakout: BreakoutInfo | null;
  score: number;
}

/**
 * Outer-Hull Envelope Trendline Detector:
 * - Zero candle-body cuts allowed between anchor 1 and anchor 2
 * - Hard Stop-At-Break (`endLocalIdx = breakIdx`) so broken lines NEVER slice through future candles
 * - Stale broken lines (broken > 5 bars ago) are discarded so only active/fresh structure remains
 */
function findHullEnvelopeTrendlines(
  cs: Candle[],
  swings: SwingPt[],
  role: 'support' | 'resistance',
  off: number,
  atr: number,
  maxLines = 2
): CandidateLine[] {
  const n = cs.length;
  if (swings.length < 2) return [];

  const isSup = role === 'support';
  const lastPrice = cs[n - 1].c;
  const candidates: CandidateLine[] = [];

  const recentSwings = swings.slice(-28);

  for (let a = 0; a < recentSwings.length - 1; a++) {
    for (let b = a + 1; b < recentSwings.length; b++) {
      const s1 = recentSwings[a];
      const s2 = recentSwings[b];
      const span = s2.i - s1.i;
      if (span < 6) continue;

      const dp = s2.p - s1.p;
      if (isSup && dp < atr * 0.22) continue;
      if (!isSup && -dp < atr * 0.22) continue;

      const slope = dp / span;
      if (Math.abs(slope) > atr * 0.52) continue;

      const projNow = s1.p + slope * (n - 1 - s1.i);
      if (Math.abs(lastPrice - projNow) > atr * 9.5) continue;

      // 1. Strict Outer-Hull Envelope Check from s1 to s2 (ZERO body cuts allowed)
      let hullViolated = false;
      for (let k = s1.i; k <= s2.i; k++) {
        const ly = s1.p + slope * (k - s1.i);
        const bodyEdge = isSup ? Math.min(cs[k].o, cs[k].c) : Math.max(cs[k].o, cs[k].c);
        const wickEdge = isSup ? cs[k].l : cs[k].h;
        const bodyBreach = isSup ? ly - bodyEdge : bodyEdge - ly;
        const wickBreach = isSup ? ly - wickEdge : wickEdge - ly;

        if (bodyBreach > atr * 0.08 || wickBreach > atr * 0.24) {
          hullViolated = true;
          break;
        }
      }
      if (hullViolated) continue;

      // 2. Post-s2 Stop-At-Break Check:
      // The first bar after s2 where a candle body closes > 0.22 ATR past the line terminates the line at that bar.
      let endLocalIdx = n - 1;
      let breakout: BreakoutInfo | null = null;
      let brokenTooLongAgo = false;

      for (let k = s2.i + 1; k < n; k++) {
        const ly = s1.p + slope * (k - s1.i);
        const bodyEdge = isSup ? Math.min(cs[k].o, cs[k].c) : Math.max(cs[k].o, cs[k].c);
        const closeBreach = isSup ? ly - cs[k].c : cs[k].c - ly;
        const bodyBreach = isSup ? ly - bodyEdge : bodyEdge - ly;

        if (closeBreach > atr * 0.22 || bodyBreach > atr * 0.25) {
          // If broken more than 5 bars ago, discard completely so old broken lines don't clutter the chart
          if (k < n - 5) {
            brokenTooLongAgo = true;
          } else {
            endLocalIdx = k;
            breakout = {
              idx: k + off,
              price: cs[k].c,
              dir: isSup ? 'down' : 'up',
            };
          }
          break;
        }
      }
      if (brokenTooLongAgo) continue;

      // 3. Count clean pivot/wick touches along the active segment [s1.i .. endLocalIdx]
      const touches: TouchPoint[] = [];
      const touchTol = atr * 0.3;
      let perpDistSum = 0;

      for (let k = s1.i; k <= endLocalIdx; k++) {
        const ly = s1.p + slope * (k - s1.i);
        const wick = isSup ? cs[k].l : cs[k].h;
        const dist = Math.abs(wick - ly);
        if (dist <= touchTol) {
          const prev = touches[touches.length - 1];
          if (!prev || k + off - prev.idx >= 3) {
            touches.push({ idx: k + off, price: ly, rail: isSup ? 'lower' : 'upper' });
            perpDistSum += dist / atr;
          }
        }
      }

      if (touches.length < 2) continue;
      // Require 3+ touches for long lines unless it's a very clean recent 2-anchor hull line
      if (span >= 28 && touches.length < 3) continue;

      const avgTouchErr = perpDistSum / touches.length;
      const activeSpan = endLocalIdx - s1.i;
      const unbrokenBonus = breakout === null ? 28 : 6;
      const recencyBonus = (endLocalIdx / n) * 25;
      const spanBonus = Math.min(24, activeSpan * 0.28);
      const proximityBonus = Math.max(0, 18 - Math.abs(lastPrice - projNow) / atr);

      const score =
        touches.length * 36 +
        unbrokenBonus +
        recencyBonus +
        spanBonus +
        proximityBonus -
        avgTouchErr * 22;

      candidates.push({
        role,
        i1: s1.i,
        p1: s1.p,
        i2: s2.i,
        p2: s2.p,
        endLocalIdx,
        slope,
        touches,
        breakout,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Multi-scale selection: allow a 2nd trendline on the same side ONLY if it represents a distinct inner/macro angle
  // and sits at least 1.8 ATR away at the right edge (prevents parallel red-line clutter)
  const picked: CandidateLine[] = [];
  for (const cand of candidates) {
    if (picked.length >= maxLines) break;
    const candEndP = cand.p1 + cand.slope * (cand.endLocalIdx - cand.i1);

    const tooSimilar = picked.some((p) => {
      const pEndP = p.p1 + p.slope * (p.endLocalIdx - p.i1);
      const sameAnchor = Math.abs(p.i1 - cand.i1) <= 5 || Math.abs(p.i2 - cand.i2) <= 5;
      const similarSlope = Math.abs(p.slope - cand.slope) <= atr * 0.04;
      const closeAtEnd = Math.abs(pEndP - candEndP) <= atr * 1.8;
      return (sameAnchor && similarSlope) || closeAtEnd;
    });

    if (!tooSimilar) picked.push(cand);
  }

  return picked;
}

function candidateToTrendline(cs: Candle[], line: CandidateLine, off: number): AutoTrendline {
  const isSup = line.role === 'support';
  const t1 = cs[line.i1].t;
  const t2 = cs[line.i2].t;
  return {
    id: `tl:${isSup ? 'sup' : 'res'}:${t1}:${t2}`,
    kind: 'trendline',
    role: line.role,
    t1,
    p1: line.p1,
    t2,
    p2: line.p2,
    i1: line.i1 + off,
    i2: line.i2 + off,
    endIdx: line.endLocalIdx + off,
    slope: line.slope,
    touches: line.touches,
    breakout: line.breakout,
    label: `${isSup ? 'UP TREND' : 'DOWN TREND'} · ${line.touches.length}T`,
  };
}

/**
 * R² Linear Regression + Outer-Hull Parallel Channel Builder:
 * Only builds a Parallel Channel if:
 * 1. OLS Regression R² >= 0.62 over the active span (price is genuinely trending in a channel)
 * 2. Opposite rail has ZERO candle-body cuts and >= 2 clean swing touches (total touches >= 5)
 * 3. Channel width is tight and structural (1.5 ATR to 5.2 ATR)
 */
function tryBuildRegressionChannel(
  cs: Candle[],
  line: CandidateLine,
  off: number,
  atr: number
): AutoChannel | null {
  const isSup = line.role === 'support';
  const endI = line.endLocalIdx;
  const span = endI - line.i1;
  if (span < 14) return null;

  const reg = calcLinearRegression(cs, line.i1, endI);
  if (reg.r2 < 0.62) return null;

  const projAt = (idx: number) => line.p1 + line.slope * (idx - line.i1);

  const deltas: number[] = [];
  for (let k = line.i1; k <= endI; k++) {
    const ly = projAt(k);
    const oppWick = isSup ? cs[k].h : cs[k].l;
    const d = isSup ? oppWick - ly : ly - oppWick;
    if (d > 0) deltas.push(d);
  }

  if (deltas.length < 10) return null;
  deltas.sort((a, b) => a - b);
  const trimIdx = Math.max(0, deltas.length - 1 - (deltas.length >= 24 ? 1 : 0));
  const width = deltas[trimIdx];

  if (width < atr * 1.5 || width > atr * 5.2) return null;

  const oppDelta = isSup ? width : -width;
  const oppTouches: TouchPoint[] = [];
  let oppBodyCut = false;
  const tol = atr * 0.32;

  for (let k = line.i1; k <= endI; k++) {
    const oppY = projAt(k) + oppDelta;
    const oppWick = isSup ? cs[k].h : cs[k].l;
    const oppBody = isSup ? Math.max(cs[k].o, cs[k].c) : Math.min(cs[k].o, cs[k].c);

    const bodyBreach = isSup ? oppBody - oppY : oppY - oppBody;
    if (bodyBreach > atr * 0.15) {
      oppBodyCut = true;
      break;
    }

    if (Math.abs(oppWick - oppY) <= tol) {
      const prev = oppTouches[oppTouches.length - 1];
      if (!prev || k + off - prev.idx >= 3) {
        oppTouches.push({ idx: k + off, price: oppY, rail: isSup ? 'upper' : 'lower' });
      }
    }
  }

  if (oppBodyCut) return null;
  const totalTouches = line.touches.length + oppTouches.length;
  if (oppTouches.length < 2 || totalTouches < 5) return null;

  const dir = isSup ? 'up' : 'down';
  const t1 = cs[line.i1].t;
  const t2 = cs[line.i2].t;

  return {
    id: `ch:${dir}:${t1}:${t2}`,
    kind: 'channel',
    dir,
    t1,
    p1: line.p1,
    t2,
    p2: line.p2,
    oppDelta,
    i1: line.i1 + off,
    i2: line.i2 + off,
    endIdx: endI + off,
    slope: line.slope,
    touches: [...line.touches, ...oppTouches],
    breakout: line.breakout,
    label: `${dir === 'up' ? 'RISING CHANNEL' : 'FALLING CHANNEL'} · ${totalTouches}T`,
  };
}

/**
 * Unbroken Horizontal Support & Resistance Shelves (3+ touches, zero recent body cuts)
 */
function findHorizontalKeyLevels(
  cs: Candle[],
  swings: { highs: SwingPt[]; lows: SwingPt[] },
  off: number,
  atr: number
): AutoTrendline[] {
  const n = cs.length;
  const lastPrice = cs[n - 1].c;
  const tol = atr * 0.28;
  const out: AutoTrendline[] = [];

  const clusterLevels = (pts: SwingPt[], role: 'support' | 'resistance'): AutoTrendline | null => {
    const isSup = role === 'support';
    let best: { level: number; touches: TouchPoint[]; firstI: number; lastI: number; score: number } | null = null;

    for (const anchor of pts) {
      if (Math.abs(anchor.p - lastPrice) > atr * 6.5) continue;
      // Support shelf must be at or below current price; Resistance shelf must be at or above current price
      if (isSup && anchor.p > lastPrice + atr * 0.25) continue;
      if (!isSup && anchor.p < lastPrice - atr * 0.25) continue;

      const touches: TouchPoint[] = [];
      let slicedByBody = false;

      for (let k = Math.max(0, anchor.i - 45); k < n; k++) {
        const bodyHi = Math.max(cs[k].o, cs[k].c);
        const bodyLo = Math.min(cs[k].o, cs[k].c);
        // Reject if recent candles sliced straight through the horizontal level
        if (k >= anchor.i && (isSup ? bodyLo < anchor.p - atr * 0.25 : bodyHi > anchor.p + atr * 0.25)) {
          slicedByBody = true;
          break;
        }

        const wick = isSup ? cs[k].l : cs[k].h;
        if (Math.abs(wick - anchor.p) <= tol) {
          const prev = touches[touches.length - 1];
          if (!prev || k + off - prev.idx >= 4) {
            touches.push({ idx: k + off, price: anchor.p, rail: isSup ? 'lower' : 'upper' });
          }
        }
      }

      if (slicedByBody || touches.length < 3) continue;
      const firstI = touches[0].idx - off;
      const lastI = touches[touches.length - 1].idx - off;
      if (lastI - firstI < 14) continue;

      const score = touches.length * 26 + (lastI / n) * 20 - (Math.abs(anchor.p - lastPrice) / atr) * 2.5;
      if (!best || score > best.score) {
        best = { level: anchor.p, touches, firstI, lastI, score };
      }
    }

    if (!best) return null;
    const t1 = cs[best.firstI].t;
    const t2 = cs[best.lastI].t;
    return {
      id: `hz:${isSup ? 'sup' : 'res'}:${t1}:${Math.round(best.level)}`,
      kind: 'trendline',
      role,
      t1,
      p1: best.level,
      t2,
      p2: best.level,
      i1: best.firstI + off,
      i2: best.lastI + off,
      endIdx: n - 1 + off,
      slope: 0,
      touches: best.touches,
      breakout: null,
      label: `${isSup ? 'KEY SUPPORT' : 'KEY RESIST'} · ${best.touches.length}T`,
    };
  };

  const sup = clusterLevels(swings.lows, 'support');
  const res = clusterLevels(swings.highs, 'resistance');
  if (sup) out.push(sup);
  if (res) out.push(res);
  return out;
}

function overlapShare(a0: number, a1: number, b0: number, b1: number): number {
  const inter = Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  const minSpan = Math.max(1, Math.min(a1 - a0, b1 - b0));
  return inter / minSpan;
}

export function detectAutoDrawings(candles: Candle[]): AutoDrawing[] {
  const total = candles.length;
  if (total < 20) return [];

  // Closed-candle cache check (zero lag on 200ms live ticks)
  const closedBar = candles[total - 2] ?? candles[total - 1];
  const liveBar = candles[total - 1];
  const liveStep = Math.round(liveBar.c * 2);
  const cacheKey = `${total}|${closedBar.t}|${closedBar.c}|${closedBar.h}|${closedBar.l}|${liveStep}`;
  const cached = DRAWINGS_CACHE.get(cacheKey);
  if (cached) return cached;

  const off = Math.max(0, total - WINDOW_BARS);
  const cs = off > 0 ? candles.slice(off) : candles;
  const atr = calcAtr(cs);

  const swingsW3 = findSwings(cs, 3);
  const swingsW2 = findSwings(cs, 2);

  const mergeSwings = (a: SwingPt[], b: SwingPt[], isHigh: boolean): SwingPt[] => {
    const map = new Map<number, SwingPt>();
    for (const p of [...a, ...b]) {
      const existing = map.get(p.i);
      if (!existing || (isHigh ? p.p > existing.p : p.p < existing.p)) {
        map.set(p.i, p);
      }
    }
    return Array.from(map.values()).sort((x, y) => x.i - y.i);
  };

  const swings = {
    highs: mergeSwings(swingsW3.highs, swingsW2.highs, true),
    lows: mergeSwings(swingsW3.lows, swingsW2.lows, false),
  };

  const supCands = findHullEnvelopeTrendlines(cs, swings.lows, 'support', off, atr, 2);
  const resCands = findHullEnvelopeTrendlines(cs, swings.highs, 'resistance', off, atr, 2);

  const out: AutoDrawing[] = [];
  const channels: AutoChannel[] = [];

  // Check if primary support or resistance forms a true R² >= 0.62 Parallel Channel.
  // Only 1 dominant channel is allowed on screen so two channels never cross each other.
  const supChannel = supCands.length > 0 ? tryBuildRegressionChannel(cs, supCands[0], off, atr) : null;
  const resChannel = resCands.length > 0 ? tryBuildRegressionChannel(cs, resCands[0], off, atr) : null;

  if (supChannel && (!resChannel || supCands[0].score >= resCands[0].score)) {
    channels.push(supChannel);
    out.push(supChannel);
    // Keep non-overlapping secondary support trendline if distinct
    if (supCands.length > 1) out.push(candidateToTrendline(cs, supCands[1], off));
    // Keep primary resistance trendline only if it does not duplicate the channel's upper rail
    if (resCands.length > 0) {
      const r0 = resCands[0];
      const sameSlope = Math.abs(r0.slope - supChannel.slope) <= atr * 0.04;
      if (!sameSlope) out.push(candidateToTrendline(cs, r0, off));
    }
  } else if (resChannel) {
    channels.push(resChannel);
    out.push(resChannel);
    if (resCands.length > 1) out.push(candidateToTrendline(cs, resCands[1], off));
    if (supCands.length > 0) {
      const s0 = supCands[0];
      const sameSlope = Math.abs(s0.slope - resChannel.slope) <= atr * 0.04;
      if (!sameSlope) out.push(candidateToTrendline(cs, s0, off));
    }
  } else {
    // No parallel channel -> draw clean standalone Support & Resistance trendlines (Wedges, Triangles, Trend legs)
    for (const c of supCands) out.push(candidateToTrendline(cs, c, off));
    for (const c of resCands) out.push(candidateToTrendline(cs, c, off));
  }

  const box = detectSidewaysBox(cs, off, atr);
  if (box) {
    const overlapsChannel = channels.some(
      (ch) => overlapShare(box.iStart, box.iEnd, ch.i1, ch.endIdx) >= 0.5
    );
    if (!overlapsChannel) out.unshift(box);
  }

  const horiz = findHorizontalKeyLevels(cs, swings, off, atr);
  for (const h of horiz) {
    const nearBox = out.some(
      (d) => d.kind === 'box' && (Math.abs(d.top - h.p1) < atr * 0.7 || Math.abs(d.bot - h.p1) < atr * 0.7)
    );
    if (!nearBox) out.push(h);
  }

  if (DRAWINGS_CACHE.size > 30) DRAWINGS_CACHE.clear();
  DRAWINGS_CACHE.set(cacheKey, out);
  return out;
}

// -------------------------------------------------------------------------
// PERSISTENCE (localStorage per symbol + timeframe)
// -------------------------------------------------------------------------

type FullTlStore = Record<string, TlStoreEntry>;

function readFullStore(): FullTlStore {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(TL_STORE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeFullStore(store: FullTlStore) {
  if (typeof window === 'undefined') return;
  try {
    const keys = Object.keys(store);
    if (keys.length > 120) {
      for (const k of keys.slice(0, keys.length - 120)) delete store[k];
    }
    localStorage.setItem(TL_STORE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

const keyFor = (symbol: string, tf: string) => `${(symbol || '').toUpperCase().trim()}|${tf}`;

export function loadTlStore(symbol: string, tf: string): TlStoreEntry {
  const entry = readFullStore()[keyFor(symbol, tf)];
  if (!entry) return { hiddenIds: [], saved: [] };
  return {
    hiddenIds: Array.isArray(entry.hiddenIds) ? entry.hiddenIds : [],
    saved: Array.isArray(entry.saved) ? entry.saved : [],
  };
}

export function hideAutoDrawing(symbol: string, tf: string, id: string): TlStoreEntry {
  const full = readFullStore();
  const k = keyFor(symbol, tf);
  const cur = full[k] || { hiddenIds: [], saved: [] };
  const hiddenSet = new Set(cur.hiddenIds || []);
  hiddenSet.add(id);
  const next: TlStoreEntry = {
    hiddenIds: Array.from(hiddenSet).slice(-80),
    saved: (cur.saved || []).filter((d) => d.id !== id),
  };
  full[k] = next;
  writeFullStore(full);
  return next;
}

export function togglePinAutoDrawing(symbol: string, tf: string, drawing: AutoDrawing): TlStoreEntry {
  const full = readFullStore();
  const k = keyFor(symbol, tf);
  const cur = full[k] || { hiddenIds: [], saved: [] };
  const exists = (cur.saved || []).some((d) => d.id === drawing.id);

  let nextSaved: SavedDrawing[];
  if (exists) {
    nextSaved = cur.saved.filter((d) => d.id !== drawing.id);
  } else {
    let serialized: SavedDrawing;
    if (drawing.kind === 'box') {
      serialized = {
        id: drawing.id,
        kind: 'box',
        tStart: drawing.tStart,
        tEnd: drawing.tEnd,
        top: drawing.top,
        bot: drawing.bot,
        label: drawing.label,
      };
    } else if (drawing.kind === 'channel') {
      serialized = {
        id: drawing.id,
        kind: 'channel',
        dir: drawing.dir,
        t1: drawing.t1,
        p1: drawing.p1,
        t2: drawing.t2,
        p2: drawing.p2,
        oppDelta: drawing.oppDelta,
        label: drawing.label,
      };
    } else {
      serialized = {
        id: drawing.id,
        kind: 'trendline',
        role: drawing.role,
        t1: drawing.t1,
        p1: drawing.p1,
        t2: drawing.t2,
        p2: drawing.p2,
        label: drawing.label,
      };
    }
    nextSaved = [...(cur.saved || []), serialized].slice(-12);
  }

  const next: TlStoreEntry = {
    hiddenIds: (cur.hiddenIds || []).filter((id) => id !== drawing.id),
    saved: nextSaved,
  };
  full[k] = next;
  writeFullStore(full);
  return next;
}

export function resetHiddenAutoDrawings(symbol: string, tf: string): TlStoreEntry {
  const full = readFullStore();
  const k = keyFor(symbol, tf);
  const cur = full[k] || { hiddenIds: [], saved: [] };
  const next: TlStoreEntry = {
    hiddenIds: [],
    saved: cur.saved || [],
  };
  full[k] = next;
  writeFullStore(full);
  return next;
}

function findIdxByTime(candles: Candle[], t: number): number {
  if (!candles.length) return -1;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].t === t) return mid;
    if (candles[mid].t < t) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(0, Math.min(candles.length - 1, lo));
}

export function resolveActiveDrawings(
  autoDrawings: AutoDrawing[],
  store: TlStoreEntry,
  candles: Candle[]
): AutoDrawing[] {
  const hidden = new Set(store.hiddenIds);
  const pinnedIds = new Set(store.saved.map((s) => s.id));
  const out: AutoDrawing[] = [];
  const present = new Set<string>();

  for (const d of autoDrawings) {
    if (hidden.has(d.id)) continue;
    present.add(d.id);
    out.push(pinnedIds.has(d.id) ? { ...d, pinned: true } : d);
  }

  const n = candles.length;
  if (n >= 2) {
    for (const s of store.saved) {
      if (present.has(s.id) || hidden.has(s.id)) continue;
      if (s.kind === 'box') {
        const iStart = findIdxByTime(candles, s.tStart);
        const iEnd = findIdxByTime(candles, s.tEnd);
        if (iEnd > iStart) {
          out.push({
            id: s.id,
            kind: 'box',
            tStart: s.tStart,
            tEnd: s.tEnd,
            iStart,
            iEnd,
            top: s.top,
            bot: s.bot,
            touches: [],
            breakout: null,
            label: s.label,
            pinned: true,
          });
        }
      } else {
        const i1 = findIdxByTime(candles, s.t1);
        const i2 = findIdxByTime(candles, s.t2);
        if (i2 > i1) {
          const slope = (s.p2 - s.p1) / (i2 - i1);
          if (s.kind === 'channel') {
            out.push({
              id: s.id,
              kind: 'channel',
              dir: s.dir,
              t1: s.t1,
              p1: s.p1,
              t2: s.t2,
              p2: s.p2,
              oppDelta: s.oppDelta,
              i1,
              i2,
              endIdx: n - 1,
              slope,
              touches: [],
              breakout: null,
              label: s.label,
              pinned: true,
            });
          } else {
            out.push({
              id: s.id,
              kind: 'trendline',
              role: s.role,
              t1: s.t1,
              p1: s.p1,
              t2: s.t2,
              p2: s.p2,
              i1,
              i2,
              endIdx: n - 1,
              slope,
              touches: [],
              breakout: null,
              label: s.label,
              pinned: true,
            });
          }
        }
      }
    }
  }

  return out;
}

// -------------------------------------------------------------------------
// CANVAS HIT-TESTING (Click / Tap to Select any Line, Channel, or Box)
// -------------------------------------------------------------------------

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestAutoDrawing(
  drawings: AutoDrawing[],
  px: number,
  py: number,
  X: (idx: number) => number,
  Y: (price: number) => number,
  extendBars = 6,
  thresholdPx = 12
): AutoDrawing | null {
  let best: AutoDrawing | null = null;
  let bestDist = thresholdPx;

  for (const d of drawings) {
    if (d.kind === 'trendline') {
      const ext = d.breakout ? 0 : extendBars;
      const endI = d.endIdx + ext;
      const dist = distToSegment(
        px,
        py,
        X(d.i1),
        Y(d.p1),
        X(endI),
        Y(d.p1 + d.slope * (endI - d.i1))
      );
      if (dist < bestDist) {
        bestDist = dist;
        best = d;
      }
    } else if (d.kind === 'channel') {
      const ext = d.breakout ? 0 : extendBars;
      const endI = d.endIdx + ext;
      const d1 = distToSegment(
        px,
        py,
        X(d.i1),
        Y(d.p1),
        X(endI),
        Y(d.p1 + d.slope * (endI - d.i1))
      );
      const d2 = distToSegment(
        px,
        py,
        X(d.i1),
        Y(d.p1 + d.oppDelta),
        X(endI),
        Y(d.p1 + d.oppDelta + d.slope * (endI - d.i1))
      );
      const dist = Math.min(d1, d2);
      if (dist < bestDist) {
        bestDist = dist;
        best = d;
      }
    } else if (d.kind === 'box') {
      const x1 = X(d.iStart);
      const x2 = X(d.iEnd + (d.breakout ? 0 : Math.min(4, extendBars)));
      const y1 = Y(d.top);
      const y2 = Y(d.bot);
      const dist = Math.min(
        distToSegment(px, py, x1, y1, x2, y1),
        distToSegment(px, py, x1, y2, x2, y2),
        distToSegment(px, py, x1, y1, x1, y2),
        distToSegment(px, py, x2, y1, x2, y2)
      );
      if (dist < bestDist) {
        bestDist = dist;
        best = d;
      }
    }
  }

  return best;
}