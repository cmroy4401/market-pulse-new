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
  oppDelta: number; // signed price offset from primary rail to parallel opposite rail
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
    if (rightSpan < 2) continue;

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
  if (n < 20) return null;

  const lengths = [18, 26, 36, 48, 64, 84];
  const endOffsets = [0, 3, 7];

  let bestScore = -Infinity;
  let bestBox: AutoBox | null = null;

  for (const eOff of endOffsets) {
    const e = n - 1 - eOff;
    if (e < 18) continue;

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

      const trim = len >= 26 ? 1 : 0;
      const top = highs[highs.length - 1 - trim];
      const bot = lows[trim];
      const height = top - bot;

      if (height < atr * 1.1 || height > atr * 7.5) continue;

      // Must be genuinely sideways (flat regression slope)
      const regSlope = linearSlope(cs, s, e);
      const slopeRatio = Math.abs(regSlope * len) / height;
      if (slopeRatio > 0.38) continue;

      // Body containment inside the box
      let insideBodies = 0;
      const topTouches: TouchPoint[] = [];
      const botTouches: TouchPoint[] = [];
      const touchBand = Math.max(height * 0.2, atr * 0.25);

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

      if (insideBodies / len < 0.85) continue;
      if (topTouches.length < 2 || botTouches.length < 2) continue;

      const totalTouches = topTouches.length + botTouches.length;
      const recencyBonus = (8 - eOff) * 2.5;
      const tightnessBonus = Math.max(0, 10 - height / atr);
      const score = totalTouches * 18 + len * 0.35 + recencyBonus + tightnessBonus - slopeRatio * 45;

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
  score: number;
}

function findBestTrendline(
  cs: Candle[],
  swings: SwingPt[],
  role: 'support' | 'resistance',
  off: number,
  atr: number
): CandidateLine | null {
  const n = cs.length;
  if (swings.length < 2) return null;

  const isSup = role === 'support';
  const lastPrice = cs[n - 1].c;
  const maxCheckIdx = Math.max(0, n - 3); // allow latest 2 candles to break out
  let best: CandidateLine | null = null;

  const recentSwings = swings.slice(-14);

  for (let a = 0; a < recentSwings.length - 1; a++) {
    for (let b = a + 1; b < recentSwings.length; b++) {
      const s1 = recentSwings[a];
      const s2 = recentSwings[b];
      const span = s2.i - s1.i;
      if (span < 6) continue;

      const dp = s2.p - s1.p;
      if (isSup && dp < atr * 0.45) continue;
      if (!isSup && -dp < atr * 0.45) continue;

      const slope = dp / span;
      const projEnd = s1.p + slope * (n - 1 - s1.i);
      if (Math.abs(lastPrice - projEnd) > atr * 12) continue;

      // Strict no-body-cutting check between s1.i and maxCheckIdx
      let violations = 0;
      let severe = false;
      for (let k = s1.i; k <= maxCheckIdx; k++) {
        const ly = s1.p + slope * (k - s1.i);
        const bodyEdge = isSup ? Math.min(cs[k].o, cs[k].c) : Math.max(cs[k].o, cs[k].c);
        const breach = isSup ? ly - bodyEdge : bodyEdge - ly;
        if (breach > atr * 0.22) {
          violations++;
          if (breach > atr * 0.65 || violations > 1) {
            severe = true;
            break;
          }
        }
      }
      if (severe) continue;

      // Count clean wick touches along the line
      const touches: TouchPoint[] = [];
      const tol = atr * 0.35;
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

      const recency = (s2.i / n) * 24;
      const spanBonus = Math.min(20, span * 0.22);
      const proximityBonus = Math.max(0, 12 - Math.abs(lastPrice - projEnd) / atr);
      const score = touches.length * 32 + recency + spanBonus + proximityBonus - violations * 18;

      if (!best || score > best.score) {
        best = { role, i1: s1.i, p1: s1.p, i2: s2.i, p2: s2.p, slope, touches, score };
      }
    }
  }

  return best;
}

function tryUpgradeToChannel(
  cs: Candle[],
  line: CandidateLine,
  off: number,
  atr: number
): AutoChannel | AutoTrendline {
  const n = cs.length;
  const isSup = line.role === 'support';
  const maxCheckIdx = Math.max(0, n - 3);
  const projAt = (idx: number) => line.p1 + line.slope * (idx - line.i1);

  // Measure distances from primary rail to opposite wicks across the line's span
  const deltas: number[] = [];
  for (let k = line.i1; k <= maxCheckIdx; k++) {
    const ly = projAt(k);
    const oppWick = isSup ? cs[k].h : cs[k].l;
    const d = isSup ? oppWick - ly : ly - oppWick;
    if (d > 0) deltas.push(d);
  }

  if (deltas.length >= 6) {
    deltas.sort((a, b) => a - b);
    const trimIdx = Math.max(0, deltas.length - 1 - (deltas.length >= 25 ? 1 : 0));
    const width = deltas[trimIdx];

    if (width >= atr * 1.4 && width <= atr * 11.5) {
      const oppDelta = isSup ? width : -width;
      const oppTouches: TouchPoint[] = [];
      let oppBreach = 0;
      const tol = atr * 0.42;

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
      if (oppBreach <= 1 && oppTouches.length >= 2 && totalTouches >= 4) {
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
    }
  }

  // Otherwise keep as a clean single Trendline
  const last = cs[n - 1];
  const lineEnd = projAt(n - 1);
  let breakout: BreakoutInfo | null = null;
  if (isSup && last.c < lineEnd - atr * 0.18) {
    breakout = { idx: n - 1 + off, price: last.c, dir: 'down' };
  } else if (!isSup && last.c > lineEnd + atr * 0.18) {
    breakout = { idx: n - 1 + off, price: last.c, dir: 'up' };
  }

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
    breakout,
    label: `${isSup ? 'UP TREND' : 'DOWN TREND'} · ${line.touches.length}T`,
  };
}

/**
 * Automatically detects the cleanest human-style Price Action structures on any timeframe:
 * - Parallel Rising / Falling Channels
 * - Rising Support / Falling Resistance Trendlines
 * - Sideways Consolidation Boxes
 */
export function detectAutoDrawings(candles: Candle[]): AutoDrawing[] {
  const total = candles.length;
  if (total < 16) return [];

  const off = Math.max(0, total - WINDOW_BARS);
  const cs = off > 0 ? candles.slice(off) : candles;
  const atr = calcAtr(cs);

  let swings = findSwings(cs, 4);
  if (swings.highs.length < 2 || swings.lows.length < 2) {
    swings = findSwings(cs, 2);
  }

  const out: AutoDrawing[] = [];

  // 1. Detect Sideways Consolidation Box
  const box = detectSidewaysBox(cs, off, atr);
  if (box) out.push(box);

  // 2. Detect Best Rising Support Line -> Upgrade to Rising Channel if parallel upper rail exists
  const supLine = findBestTrendline(cs, swings.lows, 'support', off, atr);
  const supItem = supLine ? tryUpgradeToChannel(cs, supLine, off, atr) : null;

  // 3. Detect Best Falling Resistance Line -> Upgrade to Falling Channel if parallel lower rail exists
  const resLine = findBestTrendline(cs, swings.highs, 'resistance', off, atr);
  const resItem = resLine ? tryUpgradeToChannel(cs, resLine, off, atr) : null;

  if (supItem) out.push(supItem);
  if (resItem) out.push(resItem);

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
    // Keep store bounded to 120 symbol|tf keys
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

  // Re-attach user-pinned drawings that are no longer in the latest auto list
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