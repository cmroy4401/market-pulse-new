// src/utils/nova/novaSMC.ts
import type { Candle, Side } from '../../types/nova.types';
import { atrS, emaS, istDayKey, toMs } from './novaMath';
import type { ChartStrategyOverlayData } from './novaStrategyOverlay';
import { detectCandlePatterns, type CandlePatternHit } from '../../strategies/candlePatterns';

export function computeStepTrail(candles: Candle[]) {
  if (candles.length < 15) {
    return { vals: [] as number[], baseVals: [] as number[], dir: [] as ('bull' | 'bear')[] };
  }
  const atrPeriod = 14;
  const mult = 1.8;
  const vals: number[] = [];
  const dir: ('bull' | 'bear')[] = [];
  const baseVals = emaS(
    candles.map((c) => c.c),
    9
  );

  let atr = 0;
  const initCount = Math.min(atrPeriod + 1, candles.length);
  for (let i = 1; i < initCount; i++) {
    atr += Math.max(
      candles[i].h - candles[i].l,
      Math.abs(candles[i].h - candles[i - 1].c),
      Math.abs(candles[i].l - candles[i - 1].c)
    );
  }
  atr = atr / Math.max(1, initCount - 1) || candles[0].c * 0.0015;
  let upper = candles[0].h + mult * atr;
  let lower = candles[0].l - mult * atr;
  let trend: 'bull' | 'bear' =
    candles[candles.length > 1 ? 1 : 0].c >= candles[0].o ? 'bull' : 'bear';

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i > 0) {
      const tr = Math.max(
        c.h - c.l,
        Math.abs(c.h - candles[i - 1].c),
        Math.abs(c.l - candles[i - 1].c)
      );
      atr = atr * (1 - 1 / atrPeriod) + tr * (1 / atrPeriod);
    }
    const nu = c.h + mult * atr;
    const nl = c.l - mult * atr;
    if (trend === 'bull') {
      lower = Math.max(lower, nl);
      if (c.c < lower) {
        trend = 'bear';
        upper = nu;
      }
    } else {
      upper = Math.min(upper, nu);
      if (c.c > upper) {
        trend = 'bull';
        lower = nl;
      }
    }
    const trailVal = trend === 'bull' ? lower : upper;
    vals.push(trailVal);
    if (!Number.isFinite(baseVals[i])) {
      baseVals[i] = (c.c + trailVal) / 2;
    }
    dir.push(trend);
  }
  return { vals, baseVals, dir };
}

export interface StructureLabel {
  idx: number;
  kind: string;
  price: number;
  bull: boolean;
  level?: number;
  fromIdx?: number;
}

export interface PatternTag {
  idx: number;
  label: string;
  price: number;
  bull: boolean;
}

interface ConfirmedSwing {
  i: number;
  confirmedAt: number;
  p: number;
  type: 'H' | 'L';
}

/**
 * Causal Alternating Swing Highs & Lows across the full candle series (zero look-ahead / no repainting).
 */
function buildCausalAlternatingSwings(candles: Candle[], w = 2): {
  highs: ConfirmedSwing[];
  lows: ConfirmedSwing[];
  alternating: ConfirmedSwing[];
} {
  const raw: ConfirmedSwing[] = [];
  for (let i = w; i < candles.length - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h < candles[i + j].h) isH = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l > candles[i + j].l) isL = false;
    }
    if (isH) raw.push({ i, confirmedAt: i + w, p: candles[i].h, type: 'H' });
    if (isL) raw.push({ i, confirmedAt: i + w, p: candles[i].l, type: 'L' });
  }

  const alternating: ConfirmedSwing[] = [];
  for (const pt of raw) {
    const prev = alternating[alternating.length - 1];
    if (!prev) {
      alternating.push(pt);
      continue;
    }
    if (prev.type === pt.type) {
      if (pt.type === 'H' ? pt.p > prev.p : pt.p < prev.p) {
        alternating[alternating.length - 1] = pt;
      }
    } else if (pt.i - prev.i >= 2) {
      alternating.push(pt);
    }
  }

  return {
    highs: alternating.filter((s) => s.type === 'H'),
    lows: alternating.filter((s) => s.type === 'L'),
    alternating,
  };
}

/**
 * Causal SMC Structure + High-Conviction Candlestick Patterns across all loaded candles
 */
export function detectStructure(candles: Candle[]): {
  labels: StructureLabel[];
  patterns: PatternTag[];
} {
  const labels: StructureLabel[] = [];
  const patterns: PatternTag[] = [];
  if (candles.length < 30) return { labels, patterns };

  const { highs, lows } = buildCausalAlternatingSwings(candles, 2);

  const avg =
    candles.slice(-60).reduce((a, c) => a + (c.h - c.l), 0) / Math.min(60, candles.length) || 1;

  for (let s = 1; s < highs.length; s++) {
    const bull = highs[s].p > highs[s - 1].p;
    labels.push({ idx: highs[s].i, kind: bull ? 'HH' : 'LH', price: highs[s].p, bull });
    if (
      Math.abs(highs[s].p - highs[s - 1].p) <= avg * 0.35 &&
      highs[s].i - highs[s - 1].i >= 5
    ) {
      patterns.push({ idx: highs[s].i, label: 'DBL TOP', price: highs[s].p, bull: false });
    }
  }

  for (let s = 1; s < lows.length; s++) {
    const bull = lows[s].p > lows[s - 1].p;
    labels.push({ idx: lows[s].i, kind: bull ? 'HL' : 'LL', price: lows[s].p, bull });
    if (
      Math.abs(lows[s].p - lows[s - 1].p) <= avg * 0.35 &&
      lows[s].i - lows[s - 1].i >= 5
    ) {
      patterns.push({ idx: lows[s].i, label: 'DBL BOT', price: lows[s].p, bull: true });
    }
  }

  let lastHigh: ConfirmedSwing | undefined;
  let lastLow: ConfirmedSwing | undefined;
  let bias: 'bull' | 'bear' | null = null;
  let hPtr = 0;
  let lPtr = 0;

  for (let i = 4; i < candles.length; i++) {
    while (hPtr < highs.length && highs[hPtr].confirmedAt <= i) {
      lastHigh = highs[hPtr++];
    }
    while (lPtr < lows.length && lows[lPtr].confirmedAt <= i) {
      lastLow = lows[lPtr++];
    }

    const c = candles[i];
    if (lastHigh && c.c > lastHigh.p && bias !== 'bull') {
      labels.push({
        idx: i,
        kind: bias === 'bear' ? 'CHoCH' : 'BOS',
        price: c.h,
        level: lastHigh.p,
        fromIdx: lastHigh.i,
        bull: true,
      });
      bias = 'bull';
      lastHigh = undefined;
    } else if (lastLow && c.c < lastLow.p && bias !== 'bear') {
      labels.push({
        idx: i,
        kind: bias === 'bull' ? 'CHoCH' : 'BOS',
        price: c.l,
        level: lastLow.p,
        fromIdx: lastLow.i,
        bull: false,
      });
      bias = 'bear';
      lastLow = undefined;
    }
  }

  const candleHits = detectCandlePatterns(candles, Math.min(candles.length, 160), 10);
  for (const hit of candleHits) {
    if (hit.strength < 3) continue;
    patterns.push({
      idx: hit.idx,
      label: hit.shortLabel,
      price: hit.price,
      bull: hit.bull,
    });
  }

  return { labels: labels.slice(-36), patterns: patterns.slice(-6) };
}

export function detectOBFVG(candles: Candle[]) {
  type Z = { top: number; bot: number; start: number; end: number; kind: 'OB' | 'FVG'; bull: boolean };
  const obs: Z[] = [];
  const fvgs: Z[] = [];
  const pois: Array<{ idx: number; price: number; bull: boolean }> = [];
  if (candles.length < 30) return { obs, fvgs, pois };
  const n = candles.length;
  const atr = atrS(candles, 14);
  const ranges = candles.map((c) => c.h - c.l).filter((r) => r > 0);
  const avg = ranges.reduce((a, b) => a + b, 0) / (ranges.length || 1) || candles[0].c * 0.001;

  const capEnd = (
    startIdx: number,
    maxSpan: number,
    top: number,
    bot: number,
    bull: boolean,
    localAtr: number
  ): number => {
    const limit = Math.min(n - 1, startIdx + maxSpan);
    for (let k = startIdx + 3; k <= limit; k++) {
      if (bull && candles[k].c < bot - localAtr * 0.15) return k;
      if (!bull && candles[k].c > top + localAtr * 0.15) return k;
    }
    return limit;
  };

  for (let i = 15; i < n - 1; i++) {
    const b = candles[i];
    const c = candles[i + 1];
    const localAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : avg;
    const bodyC = Math.abs(c.c - c.o);

    if (b.c < b.o && c.c > c.o && c.c >= b.h && bodyC >= localAtr * 0.5) {
      const top = Math.max(b.o, b.c);
      const bot = Math.min(b.l, b.o, b.c);
      obs.push({
        top,
        bot,
        start: i,
        end: capEnd(i, 18, top, bot, true, localAtr),
        kind: 'OB',
        bull: true,
      });
      pois.push({ idx: i, price: (top + bot) / 2, bull: true });
    }
    if (b.c > b.o && c.c < c.o && c.c <= b.l && bodyC >= localAtr * 0.5) {
      const top = Math.max(b.h, b.o, b.c);
      const bot = Math.min(b.o, b.c);
      obs.push({
        top,
        bot,
        start: i,
        end: capEnd(i, 18, top, bot, false, localAtr),
        kind: 'OB',
        bull: false,
      });
      pois.push({ idx: i, price: (top + bot) / 2, bull: false });
    }
  }

  for (let i = 15; i < n - 1; i++) {
    const left = candles[i - 1];
    const right = candles[i + 1];
    const localAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : avg;
    if (left.h < right.l && right.l - left.h >= localAtr * 0.2) {
      const top = right.l;
      const bot = left.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 16, top, bot, true, localAtr),
        kind: 'FVG',
        bull: true,
      });
    }
    if (left.l > right.h && left.l - right.h >= localAtr * 0.2) {
      const top = left.l;
      const bot = right.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 16, top, bot, false, localAtr),
        kind: 'FVG',
        bull: false,
      });
    }
  }

  return { obs: obs.slice(-8), fvgs: fvgs.slice(-8), pois: pois.slice(-6) };
}

export function computeStandardPivots(candles: Candle[]) {
  if (candles.length < 3) return [] as { price: number; color: string; label: string }[];
  const byDay = new Map<string, Candle[]>();
  for (const c of candles) {
    const key = String(Math.floor((toMs(c.t) + 19800000) / 86400000));
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push(c);
  }
  const days = [...byDay.keys()].sort();
  let prior =
    days.length >= 2
      ? byDay.get(days[days.length - 2])!
      : candles.slice(0, Math.max(3, Math.floor(candles.length * 0.6)));
  if (!prior?.length) prior = candles.slice(0, Math.floor(candles.length / 2) || 1);
  const H = Math.max(...prior.map((c) => c.h));
  const L = Math.min(...prior.map((c) => c.l));
  const C = prior[prior.length - 1].c;
  const PP = (H + L + C) / 3;
  return [
    { price: H + 2 * (PP - L), color: '#b91c1c', label: 'R3' },
    { price: PP + (H - L), color: '#dc2626', label: 'R2' },
    { price: 2 * PP - L, color: '#f87171', label: 'R1' },
    { price: PP, color: '#6366f1', label: 'PP' },
    { price: 2 * PP - H, color: '#4ade80', label: 'S1' },
    { price: PP - (H - L), color: '#16a34a', label: 'S2' },
    { price: L - 2 * (H - PP), color: '#15803d', label: 'S3' },
  ];
}

/**
 * Equal Highs (BSL / Sell Liquidity) & Equal Lows (SSL / Buy Liquidity) Pools across all loaded candles.
 */
export function liquidityZones(candles: Candle[]) {
  const sells: { top: number; bot: number; start: number }[] = [];
  const buys: { top: number; bot: number; start: number }[] = [];
  const zones: { top: number; bot: number; start: number; label: string; bull: boolean }[] = [];
  if (candles.length < 30) return { sells, buys, zones };

  const n = candles.length;
  const atrArr = atrS(candles, 14);
  const lastAtr = atrArr[n - 1];
  const curAtr =
    Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : (Math.max(...candles.map((c) => c.h)) - Math.min(...candles.map((c) => c.l))) * 0.04 ||
        candles[n - 1].c * 0.002;
  const tol = Math.max(curAtr * 0.38, candles[n - 1].c * 0.0012);
  const minBand = Math.max(curAtr * 0.18, candles[n - 1].c * 0.0005);

  const { highs, lows } = buildCausalAlternatingSwings(candles, 2);

  const isUnswept = (fromIdx: number, level: number, isHigh: boolean): boolean => {
    for (let k = fromIdx + 1; k < n - 1; k++) {
      if (isHigh && candles[k].c > level + tol * 0.5) return false;
      if (!isHigh && candles[k].c < level - tol * 0.5) return false;
    }
    return true;
  };

  const buildPools = (pts: ConfirmedSwing[], isHigh: boolean) => {
    const used = new Set<number>();
    const pools: Array<{ top: number; bot: number; start: number; count: number; level: number }> = [];

    for (let a = 0; a < pts.length; a++) {
      if (used.has(a)) continue;
      const anchor = pts[a];
      const cluster: ConfirmedSwing[] = [anchor];

      for (let b = a + 1; b < pts.length; b++) {
        if (used.has(b)) continue;
        if (Math.abs(pts[b].p - anchor.p) <= tol) {
          cluster.push(pts[b]);
        }
      }

      if (cluster.length >= 2) {
        const lastIdx = cluster[cluster.length - 1].i;
        const avgLevel = cluster.reduce((sum, x) => sum + x.p, 0) / cluster.length;
        if (!isUnswept(lastIdx, avgLevel, isHigh)) continue;

        cluster.forEach((c) => used.add(pts.indexOf(c)));
        const maxP = Math.max(...cluster.map((x) => x.p));
        const minP = Math.min(...cluster.map((x) => x.p));
        const top = isHigh ? maxP : Math.max(maxP, minP + minBand);
        const bot = isHigh ? Math.min(minP, maxP - minBand) : minP;
        pools.push({
          top,
          bot,
          start: cluster[0].i,
          count: cluster.length,
          level: avgLevel,
        });
      }
    }

    if (pools.length === 0 && pts.length > 0) {
      const unsweptPts = pts.filter((pt) => isUnswept(pt.i, pt.p, isHigh));
      const picked =
        unsweptPts.length > 0
          ? unsweptPts.reduce((best, cur) =>
              isHigh ? (cur.p > best.p ? cur : best) : cur.p < best.p ? cur : best
            )
          : pts[pts.length - 1];

      pools.push({
        top: isHigh ? picked.p : picked.p + minBand,
        bot: isHigh ? picked.p - minBand : picked.p,
        start: Math.max(0, picked.i - 2),
        count: 1,
        level: picked.p,
      });
    }

    pools.sort((a, b) => b.count - a.count || b.start - a.start);
    return pools.slice(0, 2);
  };

  for (const p of buildPools(highs, true)) {
    sells.push({ top: p.top, bot: p.bot, start: p.start });
    zones.push({
      top: p.top,
      bot: p.bot,
      start: p.start,
      label: p.count >= 2 ? `EQH Sell Liq (${p.count}x)` : 'Sell Liquidity',
      bull: false,
    });
  }

  for (const p of buildPools(lows, false)) {
    buys.push({ top: p.top, bot: p.bot, start: p.start });
    zones.push({
      top: p.top,
      bot: p.bot,
      start: p.start,
      label: p.count >= 2 ? `EQL Buy Liq (${p.count}x)` : 'Buy Liquidity',
      bull: true,
    });
  }

  return { sells, buys, zones };
}

export interface TradeSignalMark {
  idx: number;
  endIdx: number;
  price: number;
  side: Side;
  kind: string;
  bull: boolean;
  grade: 'A+' | 'STD';
  reason: string;
  entry: number;
  sl: number; // Fixed Protected Initial SL (never flips into profit zone)
  initialSl: number;
  trailSl: number; // Separate ATR / Break-Even Trailing SL
  t1: number;
  t2: number;
  t3: number;
  t1Hit: boolean;
  t2Hit: boolean;
  netR: number;
  status: 'LIVE' | 'WIN' | 'SL';
}

export interface TradePlanOverlay {
  startIdx: number;
  endIdx: number;
  side: Side;
  base: number;
  risk: number; // Fixed Initial SL
  trail?: number; // Separate Trailing SL line
  z1: number;
  z2: number;
  z3: number;
}

/**
 * Clean Structural Signal & R:R Engine across all loaded candles (900+ bars):
 * - Requires >= 60 candles warm-up & starts evaluation only after EMA 50 warm-up (`bar 50`)
 * - Protected Swing/OB Initial SL (Red Risk Box stays fixed on risk side forever)
 * - Liquidity-Targeted TP + Mandatory Minimum 1.5 R:R Gate
 * - Macro Trend (EMA 9/21/50 + StepTrail) + Discount/Premium Dealing Range filter
 */
export function detectTradeSignals(
  candles: Candle[],
  structs: StructureLabel[],
  trail: { vals: number[]; dir: ('bull' | 'bear')[] },
  obfvg?: ReturnType<typeof detectOBFVG>,
  intraday = true,
  stratOverlay?: ChartStrategyOverlayData | null,
  sliceOffset = 0
): { signals: TradeSignalMark[]; plan: TradePlanOverlay | null } {
  const n = candles.length;
  // Require minimum 60 historical candles so EMA 50, ATR 14, and causal Swings are fully warmed up
  if (n < 60) return { signals: [], plan: null };

  const warmupIdx = 50;
  const closes = candles.map((c) => c.c);
  const ema9 = emaS(closes, 9);
  const ema21 = emaS(closes, 21);
  const ema50 = emaS(closes, 50);
  const atr = atrS(candles, 14);
  const zonesList = obfvg ? [...obfvg.obs, ...obfvg.fvgs] : [];
  const dayKeys = candles.map((c) => istDayKey(c.t));

  const sessionStartFor = new Array<number>(n).fill(0);
  let curDayStart = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0 && dayKeys[i] !== dayKeys[i - 1]) {
      curDayStart = i;
    }
    sessionStartFor[i] = intraday ? curDayStart : 0;
  }

  // Scan patterns across the full loaded candle array (900+ bars)
  const patternByIdx = new Map<number, CandlePatternHit>();
  for (const hit of detectCandlePatterns(candles, n, 80)) {
    patternByIdx.set(hit.idx, hit);
  }

  // Causal swing confirmation (3 left + 3 right closed bars -> zero repaint)
  const w = 3;
  const swingHighs: Array<{ idx: number; confirmedAt: number; price: number }> = [];
  const swingLows: Array<{ idx: number; confirmedAt: number; price: number }> = [];
  for (let i = w; i < n - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h < candles[i + j].h) isH = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l > candles[i + j].l) isL = false;
    }
    if (isH) swingHighs.push({ idx: i, confirmedAt: i + w, price: candles[i].h });
    if (isL) swingLows.push({ idx: i, confirmedAt: i + w, price: candles[i].l });
  }

  const getCausalSwingsBefore = (barIdx: number) => {
    const confHighs = swingHighs.filter((s) => s.confirmedAt <= barIdx);
    const confLows = swingLows.filter((s) => s.confirmedAt <= barIdx);
    return { confHighs, confLows };
  };

  const findNearestOpposingLevel = (
    barIdx: number,
    entryPx: number,
    side: Side,
    curAtr: number
  ): number | null => {
    const { confHighs, confLows } = getCausalSwingsBefore(barIdx);
    const minMeaningful = curAtr * 0.5;
    let nearest: number | null = null;

    if (side === 'BUY') {
      for (let k = confHighs.length - 1; k >= Math.max(0, confHighs.length - 12); k--) {
        const lvl = confHighs[k].price;
        if (lvl > entryPx + minMeaningful && (nearest === null || lvl < nearest)) {
          nearest = lvl;
        }
      }
      for (const z of zonesList) {
        if (!z.bull && z.start < barIdx && z.end >= barIdx - 4 && z.bot > entryPx + minMeaningful) {
          if (nearest === null || z.bot < nearest) nearest = z.bot;
        }
      }
    } else {
      for (let k = confLows.length - 1; k >= Math.max(0, confLows.length - 12); k--) {
        const lvl = confLows[k].price;
        if (lvl < entryPx - minMeaningful && (nearest === null || lvl > nearest)) {
          nearest = lvl;
        }
      }
      for (const z of zonesList) {
        if (z.bull && z.start < barIdx && z.end >= barIdx - 4 && z.top < entryPx - minMeaningful) {
          if (nearest === null || z.top > nearest) nearest = z.top;
        }
      }
    }
    return nearest;
  };

  const computeProtectedSl = (
    barIdx: number,
    entryPx: number,
    side: Side,
    curAtr: number,
    presetSl?: number
  ): { initialSl: number; dist: number } => {
    const { confHighs, confLows } = getCausalSwingsBefore(barIdx);
    const prevBar = candles[Math.max(0, barIdx - 1)];
    const curBar = candles[barIdx];
    const buffer = curAtr * 0.3;

    let rawSl: number;
    if (presetSl && presetSl > 0 && (side === 'BUY' ? presetSl < entryPx : presetSl > entryPx)) {
      rawSl = presetSl;
    } else if (side === 'BUY') {
      const recentLow =
        confLows.length > 0 && barIdx - confLows[confLows.length - 1].idx <= 24
          ? confLows[confLows.length - 1].price
          : Math.min(curBar.l, prevBar.l);
      rawSl = Math.min(recentLow, curBar.l, prevBar.l) - buffer;
    } else {
      const recentHigh =
        confHighs.length > 0 && barIdx - confHighs[confHighs.length - 1].idx <= 24
          ? confHighs[confHighs.length - 1].price
          : Math.max(curBar.h, prevBar.h);
      rawSl = Math.max(recentHigh, curBar.h, prevBar.h) + buffer;
    }

    const minDist = Math.max(curAtr * 1.35, entryPx * 0.0018);
    const maxDist = Math.max(curAtr * 3.0, entryPx * 0.0085);
    const rawDist = Math.abs(entryPx - rawSl);
    const dist = Math.max(minDist, Math.min(maxDist, rawDist));
    const initialSl = side === 'BUY' ? entryPx - dist : entryPx + dist;

    return { initialSl, dist };
  };

  const passesMacroAndRangeFilter = (
    barIdx: number,
    side: Side,
    isChochReversal: boolean
  ): boolean => {
    const c = candles[barIdx];
    const curAtr = Number.isFinite(atr[barIdx]) && atr[barIdx] > 0 ? atr[barIdx] : c.h - c.l || 1;
    const e9 = Number.isFinite(ema9[barIdx]) ? ema9[barIdx] : c.c;
    const e21 = Number.isFinite(ema21[barIdx]) ? ema21[barIdx] : c.c;
    const e50 = Number.isFinite(ema50[barIdx]) ? ema50[barIdx] : e21;
    const trailDir = trail.dir[barIdx];

    const { confHighs, confLows } = getCausalSwingsBefore(barIdx);
    let inDiscount = true;
    let inPremium = true;
    if (confHighs.length > 0 && confLows.length > 0) {
      const hi = confHighs[confHighs.length - 1].price;
      const lo = confLows[confLows.length - 1].price;
      if (hi > lo) {
        const eq = (hi + lo) / 2;
        inDiscount = c.c <= eq + curAtr * 0.35;
        inPremium = c.c >= eq - curAtr * 0.35;
      }
    }

    if (side === 'BUY') {
      const trendBull = c.c > e9 && e9 >= e21 * 0.9994 && (c.c >= e50 * 0.998 || trailDir === 'bull');
      const notOverstretched = c.c - e21 <= curAtr * 3.0;
      if (!notOverstretched) return false;
      return (trendBull && inDiscount) || (trendBull && c.c > e50) || (isChochReversal && c.c > e9 && trailDir === 'bull');
    }

    const trendBear = c.c < e9 && e9 <= e21 * 1.0006 && (c.c <= e50 * 1.002 || trailDir === 'bear');
    const notOverstretched = e21 - c.c <= curAtr * 3.0;
    if (!notOverstretched) return false;
    return (trendBear && inPremium) || (trendBear && c.c < e50) || (isChochReversal && c.c < e9 && trailDir === 'bear');
  };

  type RawCandidate = {
    idx: number;
    price: number;
    side: Side;
    kind: string;
    bull: boolean;
    grade: 'A+' | 'STD';
    reason: string;
    priority: number;
    entry: number;
    initialSl: number;
    dist: number;
    target2Cap: number | null;
  };

  const candidates: RawCandidate[] = [];

  const structByIdx = new Map<number, StructureLabel>();
  for (const s of structs) {
    if (s.kind === 'CHoCH' || s.kind === 'BOS') {
      structByIdx.set(s.idx, s);
    }
  }

  const tryRegisterCandidate = (params: {
    idx: number;
    price: number;
    side: Side;
    kind: string;
    grade: 'A+' | 'STD';
    reason: string;
    priority: number;
    entry: number;
    presetSl?: number;
    isChochReversal?: boolean;
  }) => {
    const { idx, price, side, kind, grade, reason, priority, entry, presetSl, isChochReversal } = params;
    if (idx < warmupIdx || idx >= n) return;
    const c = candles[idx];
    const curAtr = Number.isFinite(atr[idx]) && atr[idx] > 0 ? atr[idx] : Math.max(c.h - c.l, c.c * 0.002);

    if (!passesMacroAndRangeFilter(idx, side, Boolean(isChochReversal))) return;

    const { initialSl, dist } = computeProtectedSl(idx, entry, side, curAtr, presetSl);

    const nearestOpp = findNearestOpposingLevel(idx, entry, side, curAtr);
    let target2Cap: number | null = null;
    if (nearestOpp !== null) {
      const room = side === 'BUY' ? nearestOpp - entry : entry - nearestOpp;
      if (room < dist * 1.5) {
        const barRange = Math.max(c.h - c.l, 1e-6);
        const body = Math.abs(c.c - c.o);
        const brokeThrough =
          body >= barRange * 0.65 &&
          (side === 'BUY' ? c.c > nearestOpp : c.c < nearestOpp);
        if (!brokeThrough) return;
      } else if (room >= dist * 1.6 && room <= dist * 2.8) {
        target2Cap = nearestOpp;
      }
    }

    candidates.push({
      idx,
      price,
      side,
      kind,
      bull: side === 'BUY',
      grade,
      reason,
      priority,
      entry,
      initialSl,
      dist,
      target2Cap,
    });
  };

  // 1. Auto-Picked Best Strategy Signals across all 900+ candles (post 50-bar warm-up)
  if (stratOverlay && stratOverlay.trades.length > 0) {
    for (const t of stratOverlay.trades) {
      const localEntryIdx = t.entryIdx - sliceOffset;
      if (localEntryIdx < warmupIdx || localEntryIdx >= n) continue;

      const c = candles[localEntryIdx];
      const isBuy = t.side === 'CE';
      const reTag = t.isReEntry ? ` #${t.attemptNo || 2}` : '';
      tryRegisterCandidate({
        idx: localEntryIdx,
        price: isBuy ? c.l : c.h,
        side: isBuy ? 'BUY' : 'SELL',
        kind: isBuy ? `★ BUY${reTag}` : `★ SELL${reTag}`,
        grade: stratOverlay.passed ? 'A+' : 'STD',
        reason: `${stratOverlay.strategyName} (${stratOverlay.strategyVersion})${
          t.isReEntry ? ' · RE-ENTRY' : ''
        }`,
        priority: 2,
        entry: t.entryPrice > 0 ? t.entryPrice : c.c,
        presetSl: t.stopPrice,
      });
    }
  }

  // 2. Causal SMC/ICT + Candlestick Confluence Signals across all 900+ candles (post 50-bar warm-up)
  for (let i = warmupIdx; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const barRange = Math.max(c.h - c.l, 1e-6);
    const body = Math.abs(c.c - c.o);
    const curAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : barRange;
    const e9 = Number.isFinite(ema9[i]) ? ema9[i] : c.c;
    const upperWick = c.h - Math.max(c.o, c.c);
    const lowerWick = Math.min(c.o, c.c) - c.l;
    const barsInSession = i - sessionStartFor[i] + 1;
    if (intraday && barsInSession < 4) continue;

    const maxH2 = Math.max(c.h, prev.h);
    const minL2 = Math.min(c.l, prev.l);
    const structBreak = structByIdx.get(i);
    const cPat = patternByIdx.get(i);

    // ---- BEARISH SETUP (SELL / PE) ----
    const bearChoch = Boolean(structBreak && !structBreak.bull && structBreak.kind === 'CHoCH');
    let sweptOldHigh = false;
    for (let k = swingHighs.length - 1; k >= 0; k--) {
      const sh = swingHighs[k];
      if (sh.confirmedAt > i) continue;
      if (i - sh.idx > 120) break;
      if (
        maxH2 >= sh.price - curAtr * 0.2 &&
        c.c < sh.price &&
        c.c < c.o &&
        body >= barRange * 0.45
      ) {
        sweptOldHigh = true;
        break;
      }
    }

    const inBearZone = zonesList.some(
      (z) => !z.bull && i > z.start && i <= z.end && maxH2 >= z.bot && c.c <= z.top
    );
    const patBear = Boolean(cPat && !cPat.bull && cPat.strength >= 2);
    const obBearReject =
      inBearZone &&
      c.c < c.o &&
      (body >= barRange * 0.48 || patBear) &&
      (c.c < prev.l || upperWick >= barRange * 0.35 || patBear);

    if (sweptOldHigh || obBearReject || (bearChoch && body >= curAtr * 0.5 && c.c < e9)) {
      tryRegisterCandidate({
        idx: i,
        price: Math.max(c.h, prev.h),
        side: 'SELL',
        kind: '★ SELL',
        grade: inBearZone || sweptOldHigh || patBear ? 'A+' : 'STD',
        reason: sweptOldHigh
          ? 'BSL Sweep + Trend Reject'
          : obBearReject
            ? `Bearish OB/FVG${patBear ? ` + ${cPat!.shortLabel}` : ''}`
            : 'Bearish CHoCH Breakdown',
        priority: 1,
        entry: c.c,
        isChochReversal: bearChoch,
      });
      continue;
    }

    // ---- BULLISH SETUP (BUY / CE) ----
    const bullChoch = Boolean(structBreak && structBreak.bull && structBreak.kind === 'CHoCH');
    let sweptOldLow = false;
    for (let k = swingLows.length - 1; k >= 0; k--) {
      const sl = swingLows[k];
      if (sl.confirmedAt > i) continue;
      if (i - sl.idx > 120) break;
      if (
        minL2 <= sl.price + curAtr * 0.2 &&
        c.c > sl.price &&
        c.c > c.o &&
        c.c > prev.h &&
        body >= barRange * 0.45
      ) {
        sweptOldLow = true;
        break;
      }
    }

    const inBullZone = zonesList.some(
      (z) => z.bull && i > z.start && i <= z.end && minL2 <= z.top && c.c >= z.bot
    );
    const patBull = Boolean(cPat && cPat.bull && cPat.strength >= 2);
    const obBullReclaim =
      inBullZone &&
      c.c > c.o &&
      (body >= barRange * 0.48 || patBull) &&
      (c.c > prev.h || lowerWick >= barRange * 0.35 || patBull);

    if (sweptOldLow || obBullReclaim || (bullChoch && body >= curAtr * 0.5 && c.c > e9)) {
      tryRegisterCandidate({
        idx: i,
        price: Math.min(c.l, prev.l),
        side: 'BUY',
        kind: '★ BUY',
        grade: inBullZone || sweptOldLow || patBull ? 'A+' : 'STD',
        reason: sweptOldLow
          ? 'SSL Sweep + Trend Reclaim'
          : obBullReclaim
            ? `Bullish OB/FVG${patBull ? ` + ${cPat!.shortLabel}` : ''}`
            : 'Bullish CHoCH Reclaim',
        priority: 1,
        entry: c.c,
        isChochReversal: bullChoch,
      });
    }
  }

  candidates.sort((a, b) => a.idx - b.idx || b.priority - a.priority);

  const cleaned: RawCandidate[] = [];
  const sideDayCount = new Map<string, number>();

  for (const cand of candidates) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && dayKeys[cand.idx] === dayKeys[prev.idx]) {
      const gap = cand.idx - prev.idx;
      const minGap = prev.side === cand.side ? 18 : 12;
      if (gap < minGap) {
        if (cand.priority > prev.priority) {
          cleaned[cleaned.length - 1] = cand;
        }
        continue;
      }
    }
    const sdKey = `${dayKeys[cand.idx]}|${cand.side}`;
    const cnt = sideDayCount.get(sdKey) || 0;
    if (intraday && cnt >= 2) continue;
    sideDayCount.set(sdKey, cnt + 1);

    const taggedCand: RawCandidate =
      cnt === 1 && !cand.kind.includes('#')
        ? {
            ...cand,
            kind: cand.side === 'BUY' ? '↻ BUY #2' : '↻ SELL #2',
            reason: `${cand.reason} · RE-ENTRY`,
          }
        : cand;

    cleaned.push(taggedCand);
  }

  const finalSignals: TradeSignalMark[] = cleaned.slice(-14).map((s, sIdx, arr) => {
    const idx = s.idx;
    const dirSign = s.side === 'BUY' ? 1 : -1;
    const curAtr = Number.isFinite(atr[idx]) && atr[idx] > 0 ? atr[idx] : s.entry * 0.002;
    const entry = s.entry;
    const initialSl = s.initialSl;
    const dist = s.dist;

    const t1 = entry + dirSign * dist * 1.2;
    const t2Default = entry + dirSign * dist * 2.0;
    const t2 = s.target2Cap !== null ? s.target2Cap : t2Default;
    const t3 = entry + dirSign * dist * 3.0;

    const nextSig = arr[sIdx + 1];
    let maxBar = n - 1;
    for (let k = idx + 1; k < n; k++) {
      if (intraday && dayKeys[k] !== dayKeys[idx]) {
        maxBar = k - 1;
        break;
      }
      if (nextSig && k >= nextSig.idx) {
        maxBar = k - 1;
        break;
      }
    }

    const isStillRunningLive =
      (!intraday || dayKeys[n - 1] === dayKeys[idx]) && maxBar === n - 1;
    let endIdx = Math.max(idx + 1, maxBar);
    let status: TradeSignalMark['status'] = isStillRunningLive ? 'LIVE' : 'WIN';
    let exitPx = candles[endIdx]?.c ?? entry;

    let trailSl = initialSl;
    let peakPx = entry;
    let t1Hit = false;
    let t2Hit = false;

    for (let k = idx + 1; k <= maxBar; k++) {
      const bar = candles[k];
      const barAtr = Number.isFinite(atr[k]) && atr[k] > 0 ? atr[k] : curAtr;

      if (s.side === 'BUY') {
        if (bar.l <= trailSl) {
          endIdx = k;
          exitPx = trailSl;
          status = t1Hit ? 'WIN' : 'SL';
          break;
        }
        if (bar.h >= t3) {
          endIdx = k;
          exitPx = t3;
          status = 'WIN';
          break;
        }
        peakPx = Math.max(peakPx, bar.h);
        if (peakPx >= t2) {
          t2Hit = true;
          t1Hit = true;
          trailSl = Math.max(trailSl, t1, peakPx - 1.8 * barAtr);
        } else if (peakPx >= t1) {
          t1Hit = true;
          trailSl = Math.max(trailSl, entry, peakPx - 1.8 * barAtr);
        }
      } else {
        if (bar.h >= trailSl) {
          endIdx = k;
          exitPx = trailSl;
          status = t1Hit ? 'WIN' : 'SL';
          break;
        }
        if (bar.l <= t3) {
          endIdx = k;
          exitPx = t3;
          status = 'WIN';
          break;
        }
        peakPx = Math.min(peakPx, bar.l);
        if (peakPx <= t2) {
          t2Hit = true;
          t1Hit = true;
          trailSl = Math.min(trailSl, t1, peakPx + 1.8 * barAtr);
        } else if (peakPx <= t1) {
          t1Hit = true;
          trailSl = Math.min(trailSl, entry, peakPx + 1.8 * barAtr);
        }
      }
    }

    const rawR = ((exitPx - entry) * dirSign) / Math.max(dist, 1e-6);
    const netR =
      status === 'SL' && !t1Hit
        ? -1.0
        : Number((t2Hit && rawR < 1.2 ? 1.2 : rawR).toFixed(2));
    if (status === 'WIN' && netR < 0 && !t1Hit) {
      status = 'SL';
    }

    return {
      idx: s.idx,
      endIdx,
      price: s.price,
      side: s.side,
      kind: s.kind,
      bull: s.bull,
      grade: s.grade,
      reason: s.reason,
      entry,
      sl: initialSl,
      initialSl,
      trailSl,
      t1,
      t2,
      t3,
      t1Hit,
      t2Hit,
      netR,
      status,
    };
  });

  const latestSignal = finalSignals.length > 0 ? finalSignals[finalSignals.length - 1] : null;

  const plan: TradePlanOverlay | null = latestSignal
    ? {
        startIdx: latestSignal.idx,
        endIdx: latestSignal.endIdx,
        side: latestSignal.side,
        base: latestSignal.entry,
        risk: latestSignal.initialSl,
        trail: latestSignal.trailSl !== latestSignal.initialSl ? latestSignal.trailSl : undefined,
        z1: latestSignal.t1,
        z2: latestSignal.t2,
        z3: latestSignal.t3,
      }
    : null;

  return { signals: finalSignals, plan };
}