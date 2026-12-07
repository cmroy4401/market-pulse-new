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
const WINDOW_BARS = 220;

interface SwingPt {
  i: number;
  p: number;
}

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

  for (let i = w; i < n - 1; i++) {
    const rightSpan = Math.min(w, n - 1 - i);
    if (rightSpan < 1) continue;

    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (cs[i].h < cs[i - j].h) isH = false;
      if (cs[i].l > cs[i - j].l) isL = false;
    }
    for (let j = 1; j <= rightSpan; j++) {
      if (cs[i].h <= cs[i + j].h) isH = false;
      if (cs[i].l >= cs[i + j].l) isL = false;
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

function linearSlope(cs: Candle[], s: number, e: number): number {
  const len = e - s + 1;
  if (len < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let k = 0; k < len; k++) {
    const y = cs[s + k].c;
    sumX += k;
    sumY += y;
    sumXY += k * y;
    sumXX += k * k;
  }
  const denom = len * sumXX - sumX * sumX;
  return denom > 0 ? (len * sumXY - sumX * sumY) / denom : 0;
}

function detectSidewaysBox(cs: Candle[], off: number, atr: number): AutoBox | null {
  const n = cs.length;
  if (n < 18) return null;

  const lengths = [16, 24, 34, 46, 62];
  const endOffsets = [0, 3, 6];

  let bestScore = -Infinity;
  let bestBox: AutoBox | null = null;

  for (const eOff of endOffsets) {
    const e = n - 1 - eOff;
    if (e < 16) continue;

    for (const len of lengths) {
      const s = e - len + 1;
      if (s < 0) continue;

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

      if (height < atr * 1.1 || height > atr * 6.5) continue;

      const regSlope = linearSlope(cs, s, e);
      const slopeRatio = Math.abs(regSlope * len) / height;
      if (slopeRatio > 0.24) continue;

      let insideBodies = 0;
      const topTouches: TouchPoint[] = [];
      const botTouches: TouchPoint[] = [];
      const touchBand = Math.max(height * 0.18, atr * 0.22);

      for (let i = s; i <= e; i++) {
        const c = cs[i];
        const bHi = Math.max(c.o, c.c);
        const bLo = Math.min(c.o, c.c);
        if (bHi <= top + atr * 0.15 && bLo >= bot - atr * 0.15) insideBodies++;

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

      if (insideBodies / len < 0.88) continue;
      if (topTouches.length < 2 || botTouches.length < 2) continue;

      const totalTouches = topTouches.length + botTouches.length;
      const recencyBonus = (7 - eOff) * 2.5;
      const tightnessBonus = Math.max(0, 10 - height / atr);
      const score = totalTouches * 18 + len * 0.3 + recencyBonus + tightnessBonus - slopeRatio * 60;

      if (score > bestScore) {
        bestScore = score;
        const last = cs[n - 1];
        let breakout: BreakoutInfo | null = null;
        if (last.c > top + atr * 0.15) {
          breakout = { idx: n - 1 + off, price: last.c, dir: 'up' };
        } else if (last.c < bot - atr * 0.15) {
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
  slope: number;
  touches: TouchPoint[];
  breakout: BreakoutInfo | null;
  score: number;
}

function findTopTrendlines(
  cs: Candle[],
  swings: SwingPt[],
  role: 'support' | 'resistance',
  off: number,
  atr: number,
  maxLines = 3
): CandidateLine[] {
  const n = cs.length;
  if (swings.length < 2) return [];

  const isSup = role === 'support';
  const lastPrice = cs[n - 1].c;
  const candidates: CandidateLine[] = [];

  const recentSwings = swings.slice(-24);

  for (let a = 0; a < recentSwings.length - 1; a++) {
    for (let b = a + 1; b < recentSwings.length; b++) {
      const s1 = recentSwings[a];
      const s2 = recentSwings[b];
      const span = s2.i - s1.i;
      if (span < 4) continue;

      const dp = s2.p - s1.p;
      // Support trendline slopes up, Resistance trendline slopes down
      if (isSup && dp < atr * 0.18) continue;
      if (!isSup && -dp < atr * 0.18) continue;

      const slope = dp / span;

      // Guard 1: Reject vertical spike lines, allow healthy intraday slopes
      if (Math.abs(slope) > atr * 0.58) continue;

      const projEnd = s1.p + slope * (n - 1 - s1.i);
      if (Math.abs(lastPrice - projEnd) > atr * 11) continue;

      // Guard 2: Between anchor s1 and anchor s2, line must hold cleanly (no severe body cuts).
      // After s2, if price breaks through in the last 14 bars, we record it as a BREAKOUT instead of deleting the line!
      let violationsBetween = 0;
      let severe = false;
      let distSum = 0;
      let distCnt = 0;

      for (let k = s1.i; k <= s2.i; k++) {
        const ly = s1.p + slope * (k - s1.i);
        const bodyEdge = isSup ? Math.min(cs[k].o, cs[k].c) : Math.max(cs[k].o, cs[k].c);
        const breach = isSup ? ly - bodyEdge : bodyEdge - ly;
        if (breach > atr * 0.25) {
          violationsBetween++;
          if (breach > atr * 0.65 || violationsBetween > 1) {
            severe = true;
            break;
          }
        }
        distSum += Math.abs(cs[k].c - ly);
        distCnt++;
      }
      if (severe) continue;

      const avgDist = distCnt > 0 ? distSum / distCnt : 0;
      if (avgDist > atr * 5.2) continue;

      // Check post-s2 bars: allow recent breakout (last 12 bars), reject ancient broken lines
      let brokenLongAgo = false;
      let breakout: BreakoutInfo | null = null;
      const breakCutoff = Math.max(s2.i + 1, n - 12);

      for (let k = s2.i + 1; k < n; k++) {
        const ly = s1.p + slope * (k - s1.i);
        const bodyEdge = isSup ? Math.min(cs[k].o, cs[k].c) : Math.max(cs[k].o, cs[k].c);
        const breach = isSup ? ly - bodyEdge : bodyEdge - ly;
        if (breach > atr * 0.35) {
          if (k < breakCutoff) {
            brokenLongAgo = true;
            break;
          } else if (!breakout && (isSup ? cs[k].c < ly - atr * 0.18 : cs[k].c > ly + atr * 0.18)) {
            breakout = {
              idx: k + off,
              price: cs[k].c,
              dir: isSup ? 'down' : 'up',
            };
          }
        }
      }
      if (brokenLongAgo) continue;

      // Count clean wick/body touches along the line
      const touches: TouchPoint[] = [];
      const tol = atr * 0.42;
      for (let k = s1.i; k < n; k++) {
        const ly = s1.p + slope * (k - s1.i);
        const wick = isSup ? cs[k].l : cs[k].h;
        if (Math.abs(wick - ly) <= tol) {
          const prev = touches[touches.length - 1];
          if (!prev || k + off - prev.idx >= 3) {
            touches.push({ idx: k + off, price: ly, rail: isSup ? 'lower' : 'upper' });
          }
        }
      }
      if (touches.length < 2) continue;

      const lastTouchI = touches[touches.length - 1].idx - off;
      const recency = (lastTouchI / n) * 32;
      const spanBonus = Math.min(20, span * 0.24);
      const proximityBonus = Math.max(0, 16 - Math.abs(lastPrice - projEnd) / atr);
      const breakoutBonus = breakout ? 14 : 0;
      const score =
        touches.length * 34 +
        recency +
        spanBonus +
        proximityBonus +
        breakoutBonus -
        violationsBetween * 16;

      candidates.push({
        role,
        i1: s1.i,
        p1: s1.p,
        i2: s2.i,
        p2: s2.p,
        slope,
        touches,
        breakout,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Pick distinct trendlines (only reject if BOTH anchors AND slope are nearly identical)
  const picked: CandidateLine[] = [];
  for (const cand of candidates) {
    if (picked.length >= maxLines) break;
    const isDuplicate = picked.some((p) => {
      const sameStart = Math.abs(p.i1 - cand.i1) <= 4;
      const sameSecond = Math.abs(p.i2 - cand.i2) <= 4;
      const sameSlope = Math.abs(p.slope - cand.slope) <= atr * 0.025;
      const endDiff = Math.abs(
        p.p1 + p.slope * (n - 1 - p.i1) - (cand.p1 + cand.slope * (n - 1 - cand.i1))
      );
      return (sameStart && sameSecond) || (sameSlope && endDiff <= atr * 0.65);
    });
    if (!isDuplicate) picked.push(cand);
  }

  return picked;
}

function candidateToTrendline(cs: Candle[], line: CandidateLine, off: number): AutoTrendline {
  const n = cs.length;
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
    endIdx: n - 1 + off,
    slope: line.slope,
    touches: line.touches,
    breakout: line.breakout,
    label: `${isSup ? 'UP TREND' : 'DOWN TREND'} · ${line.touches.length}T`,
  };
}

/**
 * Strict Parallel Channel detector:
 * Only returns a Channel when a genuinely tight parallel opposite rail exists (3+ opposite touches, width <= 6 ATR).
 */
function tryBuildChannel(
  cs: Candle[],
  line: CandidateLine,
  off: number,
  atr: number
): AutoChannel | null {
  const n = cs.length;
  const isSup = line.role === 'support';
  const maxCheckIdx = Math.min(n - 1, Math.max(line.i2, n - 3));
  const projAt = (idx: number) => line.p1 + line.slope * (idx - line.i1);

  const deltas: number[] = [];
  for (let k = line.i1; k <= maxCheckIdx; k++) {
    const ly = projAt(k);
    const oppWick = isSup ? cs[k].h : cs[k].l;
    const d = isSup ? oppWick - ly : ly - oppWick;
    if (d > 0) deltas.push(d);
  }

  if (deltas.length < 8) return null;
  deltas.sort((a, b) => a - b);
  const trimIdx = Math.max(0, deltas.length - 1 - (deltas.length >= 20 ? 1 : 0));
  const width = deltas[trimIdx];

  // Tight channel width guard so wide open trends remain Trendlines instead of giant Channels
  if (width < atr * 1.4 || width > atr * 6.0) return null;

  const oppDelta = isSup ? width : -width;
  const oppTouches: TouchPoint[] = [];
  let oppBreach = 0;
  const tol = atr * 0.38;

  for (let k = line.i1; k < n; k++) {
    const oppY = projAt(k) + oppDelta;
    const oppWick = isSup ? cs[k].h : cs[k].l;
    const oppBody = isSup ? Math.max(cs[k].o, cs[k].c) : Math.min(cs[k].o, cs[k].c);

    if (k <= maxCheckIdx) {
      const b = isSup ? oppBody - oppY : oppY - oppBody;
      if (b > atr * 0.25) oppBreach++;
    }

    if (Math.abs(oppWick - oppY) <= tol) {
      const prev = oppTouches[oppTouches.length - 1];
      if (!prev || k + off - prev.idx >= 3) {
        oppTouches.push({ idx: k + off, price: oppY, rail: isSup ? 'upper' : 'lower' });
      }
    }
  }

  const totalTouches = line.touches.length + oppTouches.length;
  if (oppBreach > 1 || oppTouches.length < 2 || totalTouches < 5) return null;

  const last = cs[n - 1];
  const primaryEnd = projAt(n - 1);
  const upperEnd = isSup ? primaryEnd + oppDelta : primaryEnd;
  const lowerEnd = isSup ? primaryEnd : primaryEnd + oppDelta;

  let breakout: BreakoutInfo | null = null;
  if (last.c > upperEnd + atr * 0.15) {
    breakout = { idx: n - 1 + off, price: last.c, dir: 'up' };
  } else if (last.c < lowerEnd - atr * 0.15) {
    breakout = { idx: n - 1 + off, price: last.c, dir: 'down' };
  }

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
    endIdx: n - 1 + off,
    slope: line.slope,
    touches: [...line.touches, ...oppTouches],
    breakout,
    label: `${dir === 'up' ? 'RISING CHANNEL' : 'FALLING CHANNEL'} · ${totalTouches}T`,
  };
}

/**
 * Verified Horizontal Key Support / Resistance shelves (3+ distinct wick bounces)
 */
function findHorizontalKeyLevels(
  cs: Candle[],
  swings: { highs: SwingPt[]; lows: SwingPt[] },
  off: number,
  atr: number
): AutoTrendline[] {
  const n = cs.length;
  const lastPrice = cs[n - 1].c;
  const tol = atr * 0.35;
  const out: AutoTrendline[] = [];

  const clusterLevels = (pts: SwingPt[], role: 'support' | 'resistance'): AutoTrendline | null => {
    const isSup = role === 'support';
    let best: { level: number; touches: TouchPoint[]; firstI: number; lastI: number; score: number } | null = null;

    for (const anchor of pts) {
      if (Math.abs(anchor.p - lastPrice) > atr * 7) continue;
      const touches: TouchPoint[] = [];
      for (let k = Math.max(0, anchor.i - 40); k < n; k++) {
        const wick = isSup ? cs[k].l : cs[k].h;
        if (Math.abs(wick - anchor.p) <= tol) {
          const prev = touches[touches.length - 1];
          if (!prev || k + off - prev.idx >= 4) {
            touches.push({ idx: k + off, price: anchor.p, rail: isSup ? 'lower' : 'upper' });
          }
        }
      }
      if (touches.length < 3) continue;
      const firstI = touches[0].idx - off;
      const lastI = touches[touches.length - 1].idx - off;
      if (lastI - firstI < 10) continue;

      const score = touches.length * 25 + (lastI / n) * 20 - (Math.abs(anchor.p - lastPrice) / atr) * 2;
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

/**
 * Multi-structure Auto Price Action Engine:
 * - Guaranteed Standalone `UP TREND` & `DOWN TREND` Trendlines (Major + Local/Intraday)
 * - Parallel `RISING CHANNEL` / `FALLING CHANNEL` (only when a true parallel channel exists, without eating all trendlines)
 * - `SIDEWAYS BOX` & 3+ Touch `KEY SUPPORT` / `KEY RESIST`
 */
export function detectAutoDrawings(candles: Candle[]): AutoDrawing[] {
  const total = candles.length;
  if (total < 12) return [];

  const off = Math.max(0, total - WINDOW_BARS);
  const cs = off > 0 ? candles.slice(off) : candles;
  const atr = calcAtr(cs);

  // Merge 3-bar major swings + 2-bar local swings so both Major & Intraday Trendlines are detected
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

  const supCands = findTopTrendlines(cs, swings.lows, 'support', off, atr, 3);
  const resCands = findTopTrendlines(cs, swings.highs, 'resistance', off, atr, 3);

  const out: AutoDrawing[] = [];
  const channels: AutoChannel[] = [];

  // Process Support side:
  // If #1 candidate forms a valid tight Channel, AND we have a 2nd trendline candidate, show #1 as Channel and #2 as UP TREND.
  // If we only have 1 candidate on the support side, ALWAYS keep it as a crisp UP TREND line so Trendline is never missing!
  if (supCands.length > 0) {
    const ch = supCands.length >= 2 ? tryBuildChannel(cs, supCands[0], off, atr) : null;
    if (ch) {
      channels.push(ch);
      out.push(ch);
      for (const c of supCands.slice(1, 3)) {
        out.push(candidateToTrendline(cs, c, off));
      }
    } else {
      for (const c of supCands.slice(0, 2)) {
        out.push(candidateToTrendline(cs, c, off));
      }
    }
  }

  // Process Resistance side:
  // Same rule: never let a Channel swallow the only DOWN TREND line!
  if (resCands.length > 0) {
    const ch = resCands.length >= 2 ? tryBuildChannel(cs, resCands[0], off, atr) : null;
    if (ch) {
      channels.push(ch);
      out.push(ch);
      for (const c of resCands.slice(1, 3)) {
        out.push(candidateToTrendline(cs, c, off));
      }
    } else {
      for (const c of resCands.slice(0, 2)) {
        out.push(candidateToTrendline(cs, c, off));
      }
    }
  }

  const box = detectSidewaysBox(cs, off, atr);
  if (box) {
    const overlapsChannel = channels.some(
      (ch) => overlapShare(box.iStart, box.iEnd, ch.i1, ch.endIdx) >= 0.55
    );
    if (!overlapsChannel) out.unshift(box);
  }

  const horiz = findHorizontalKeyLevels(cs, swings, off, atr);
  for (const h of horiz) {
    const nearBox = out.some(
      (d) => d.kind === 'box' && (Math.abs(d.top - h.p1) < atr * 0.6 || Math.abs(d.bot - h.p1) < atr * 0.6)
    );
    if (!nearBox) out.push(h);
  }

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
  extendBars = 8,
  thresholdPx = 12
): AutoDrawing | null {
  let best: AutoDrawing | null = null;
  let bestDist = thresholdPx;

  for (const d of drawings) {
    if (d.kind === 'trendline') {
      const endI = d.endIdx + extendBars;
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
      const endI = d.endIdx + extendBars;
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
      const x2 = X(d.iEnd + Math.min(4, extendBars));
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