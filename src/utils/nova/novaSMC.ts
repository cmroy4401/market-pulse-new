// src/utils/nova/novaSMC.ts
import type { Candle, Side } from '../../types/nova.types';
import { atrS, emaS, istDayKey, toMs } from './novaMath';
import type { ChartStrategyOverlayData } from './novaStrategyOverlay';
import { detectCandlePatterns, type CandlePatternHit } from '../../strategies/candlePatterns';

export function computeStepTrail(candles: Candle[]) {
  if (candles.length < 5) {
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
 * Causal Alternating Swing Highs & Lows (zero look-ahead / no repainting).
 * Ensures pivots strictly alternate High <-> Low <-> High.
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
 * Causal SMC Structure + Full Candlestick Pattern Recognition (from candlePatterns.ts)
 */
export function detectStructure(candles: Candle[]): {
  labels: StructureLabel[];
  patterns: PatternTag[];
} {
  const labels: StructureLabel[] = [];
  const patterns: PatternTag[] = [];
  if (candles.length < 12) return { labels, patterns };

  const { highs, lows } = buildCausalAlternatingSwings(candles, 2);

  const avg =
    candles.slice(-30).reduce((a, c) => a + (c.h - c.l), 0) / Math.min(30, candles.length) || 1;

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

  // Causal BOS / CHoCH confirmation (fires ONLY at/after confirmedAt)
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

  // Integrate 10+ Candlestick Patterns from candlePatterns.ts (only strength >= 2 so chart stays clean)
  const candleHits = detectCandlePatterns(candles, 90, 14);
  for (const hit of candleHits) {
    if (hit.strength < 2) continue;
    patterns.push({
      idx: hit.idx,
      label: hit.shortLabel,
      price: hit.price,
      bull: hit.bull,
    });
  }

  return { labels: labels.slice(-34), patterns: patterns.slice(-10) };
}

export function detectOBFVG(candles: Candle[]) {
  type Z = { top: number; bot: number; start: number; end: number; kind: 'OB' | 'FVG'; bull: boolean };
  const obs: Z[] = [];
  const fvgs: Z[] = [];
  const pois: Array<{ idx: number; price: number; bull: boolean }> = [];
  if (candles.length < 10) return { obs, fvgs, pois };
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

  for (let i = 2; i < n - 1; i++) {
    const b = candles[i];
    const c = candles[i + 1];
    const localAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : avg;
    const bodyC = Math.abs(c.c - c.o);

    // Order Block requires genuine displacement candle (>= 0.45 ATR) breaking prior bar extreme
    if (b.c < b.o && c.c > c.o && c.c >= b.h && bodyC >= localAtr * 0.45) {
      const top = Math.max(b.o, b.c);
      const bot = Math.min(b.l, b.o, b.c);
      obs.push({
        top,
        bot,
        start: i,
        end: capEnd(i, 16, top, bot, true, localAtr),
        kind: 'OB',
        bull: true,
      });
      pois.push({ idx: i, price: (top + bot) / 2, bull: true });
    }
    if (b.c > b.o && c.c < c.o && c.c <= b.l && bodyC >= localAtr * 0.45) {
      const top = Math.max(b.h, b.o, b.c);
      const bot = Math.min(b.o, b.c);
      obs.push({
        top,
        bot,
        start: i,
        end: capEnd(i, 16, top, bot, false, localAtr),
        kind: 'OB',
        bull: false,
      });
      pois.push({ idx: i, price: (top + bot) / 2, bull: false });
    }
  }

  for (let i = 1; i < n - 1; i++) {
    const left = candles[i - 1];
    const right = candles[i + 1];
    const localAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : avg;
    if (left.h < right.l && right.l - left.h >= localAtr * 0.15) {
      const top = right.l;
      const bot = left.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 15, top, bot, true, localAtr),
        kind: 'FVG',
        bull: true,
      });
    }
    if (left.l > right.h && left.l - right.h >= localAtr * 0.15) {
      const top = left.l;
      const bot = right.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 15, top, bot, false, localAtr),
        kind: 'FVG',
        bull: false,
      });
    }
  }

  return { obs: obs.slice(-10), fvgs: fvgs.slice(-12), pois: pois.slice(-8) };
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
 * Equal Highs (BSL / Sell Liquidity) & Equal Lows (SSL / Buy Liquidity) Liquidity Pools.
 * Clusters 2+ un-swept swing pivots within 0.35 ATR tolerance (or falls back to clearest un-swept swing pool).
 */
export function liquidityZones(candles: Candle[]) {
  const sells: { top: number; bot: number; start: number }[] = [];
  const buys: { top: number; bot: number; start: number }[] = [];
  const zones: { top: number; bot: number; start: number; label: string; bull: boolean }[] = [];
  if (candles.length < 15) return { sells, buys, zones };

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

    // Fallback to clearest single un-swept major swing if no Equal High/Low cluster exists yet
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
  sl: number;
  t1: number;
  t2: number;
  t3: number;
  netR: number;
  status: 'LIVE' | 'WIN' | 'SL';
}

export interface TradePlanOverlay {
  startIdx: number;
  endIdx: number;
  side: Side;
  base: number;
  risk: number;
  z1: number;
  z2: number;
  z3: number;
}

export function detectTradeSignals(
  candles: Candle[],
  structs: StructureLabel[],
  _trail: { vals: number[]; dir: ('bull' | 'bear')[] },
  obfvg?: ReturnType<typeof detectOBFVG>,
  intraday = true,
  stratOverlay?: ChartStrategyOverlayData | null,
  sliceOffset = 0
): { signals: TradeSignalMark[]; plan: TradePlanOverlay | null } {
  const n = candles.length;
  if (n < 15) return { signals: [], plan: null };

  const closes = candles.map((c) => c.c);
  const ema9 = emaS(closes, 9);
  const ema21 = emaS(closes, 21);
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

  // Index candlestick patterns by bar for fast confluence check
  const patternByIdx = new Map<number, CandlePatternHit>();
  for (const hit of detectCandlePatterns(candles, Math.min(n, 240), 40)) {
    patternByIdx.set(hit.idx, hit);
  }

  // Causal swing confirmation (3 left + 3 right closed bars)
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

  type RawCandidate = {
    idx: number;
    price: number;
    side: Side;
    kind: string;
    bull: boolean;
    grade: 'A+' | 'STD';
    reason: string;
    priority: number;
    presetEntry?: number;
    presetSl?: number;
  };

  const candidates: RawCandidate[] = [];

  // 1. Auto-Picked Best Strategy Signals (including Re-Entry #2 from walkForwardBacktester)
  if (stratOverlay && stratOverlay.trades.length > 0) {
    for (const t of stratOverlay.trades) {
      const localEntryIdx = t.entryIdx - sliceOffset;
      if (localEntryIdx < 1 || localEntryIdx >= n) continue;

      const c = candles[localEntryIdx];
      const isBuy = t.side === 'CE';
      const reTag = t.isReEntry ? ` #${t.attemptNo || 2}` : '';
      candidates.push({
        idx: localEntryIdx,
        price: isBuy ? c.l : c.h,
        side: isBuy ? 'BUY' : 'SELL',
        kind: isBuy ? `★ BUY${reTag}` : `★ SELL${reTag}`,
        bull: isBuy,
        grade: stratOverlay.passed ? 'A+' : 'STD',
        reason: `${stratOverlay.strategyName} (${stratOverlay.strategyVersion})${
          t.isReEntry ? ' · RE-ENTRY' : ''
        }`,
        priority: 2,
        presetEntry: t.entryPrice,
        presetSl: t.stopPrice,
      });
    }
  }

  // 2. Causal Trend-Aligned SMC/ICT + Candlestick Confluence Signals
  const structByIdx = new Map<number, StructureLabel>();
  for (const s of structs) {
    if (s.kind === 'CHoCH' || s.kind === 'BOS') {
      structByIdx.set(s.idx, s);
    }
  }

  for (let i = 6; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const barRange = Math.max(c.h - c.l, 1e-6);
    const body = Math.abs(c.c - c.o);
    const curAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : barRange;
    const e9 = Number.isFinite(ema9[i]) ? ema9[i] : c.c;
    const e21 = Number.isFinite(ema21[i]) ? ema21[i] : c.c;
    const upperWick = c.h - Math.max(c.o, c.c);
    const lowerWick = Math.min(c.o, c.c) - c.l;
    const barsInSession = i - sessionStartFor[i] + 1;

    const maxH2 = Math.max(c.h, prev.h);
    const minL2 = Math.min(c.l, prev.l);
    const structBreak = structByIdx.get(i);
    const cPat = patternByIdx.get(i);

    // ---- BEARISH SETUP (SELL / BUY PE) ----
    const bearTrendAligned = c.c < e9 && e9 <= e21 * 1.0008;
    const bearChoch = Boolean(structBreak && !structBreak.bull && structBreak.kind === 'CHoCH');
    const bearNotStretched = e21 - c.c <= curAtr * 3.2;

    if ((bearTrendAligned || bearChoch) && bearNotStretched && (!intraday || barsInSession >= 3)) {
      let sweptOldHigh = false;
      for (let k = swingHighs.length - 1; k >= 0; k--) {
        const sh = swingHighs[k];
        if (sh.confirmedAt > i) continue;
        if (i - sh.idx > 75) break;
        if (
          Math.abs(maxH2 - sh.price) <= curAtr * 0.35 &&
          c.c < sh.price &&
          c.c < c.o &&
          body >= barRange * 0.42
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
        (body >= barRange * 0.45 || patBear) &&
        (c.c < prev.l || upperWick >= barRange * 0.35 || patBear);

      if (sweptOldHigh || obBearReject || (bearChoch && body >= curAtr * 0.45 && c.c < e9)) {
        candidates.push({
          idx: i,
          price: Math.max(c.h, prev.h),
          side: 'SELL',
          kind: '★ SELL',
          bull: false,
          grade: inBearZone || sweptOldHigh || patBear ? 'A+' : 'STD',
          reason: sweptOldHigh
            ? 'BSL Sweep + Trend Reject'
            : obBearReject
              ? `Bearish OB/FVG${patBear ? ` + ${cPat!.shortLabel}` : ''}`
              : 'Bearish CHoCH Breakdown',
          priority: 1,
        });
        continue;
      }
    }

    // ---- BULLISH SETUP (BUY / BUY CE) ----
    const bullTrendAligned = c.c > e9 && e9 >= e21 * 0.9992;
    const bullChoch = Boolean(structBreak && structBreak.bull && structBreak.kind === 'CHoCH');
    const bullNotStretched = c.c - e21 <= curAtr * 3.2;

    if ((bullTrendAligned || bullChoch) && bullNotStretched && (!intraday || barsInSession >= 3)) {
      let sweptOldLow = false;
      for (let k = swingLows.length - 1; k >= 0; k--) {
        const sl = swingLows[k];
        if (sl.confirmedAt > i) continue;
        if (i - sl.idx > 75) break;
        if (
          minL2 <= sl.price + curAtr * 0.3 &&
          c.c > sl.price &&
          c.c > c.o &&
          c.c > prev.h &&
          body >= barRange * 0.42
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
        (body >= barRange * 0.45 || patBull) &&
        (c.c > prev.h || lowerWick >= barRange * 0.35 || patBull);

      if (sweptOldLow || obBullReclaim || (bullChoch && body >= curAtr * 0.45 && c.c > e9)) {
        candidates.push({
          idx: i,
          price: Math.min(c.l, prev.l),
          side: 'BUY',
          kind: '★ BUY',
          bull: true,
          grade: inBullZone || sweptOldLow || patBull ? 'A+' : 'STD',
          reason: sweptOldLow
            ? 'SSL Sweep + Trend Reclaim'
            : obBullReclaim
              ? `Bullish OB/FVG${patBull ? ` + ${cPat!.shortLabel}` : ''}`
              : 'Bullish CHoCH Reclaim',
          priority: 1,
        });
      }
    }
  }

  candidates.sort((a, b) => a.idx - b.idx || b.priority - a.priority);

  // Deduplicate & cap controlled Re-Entry to max 2 attempts per side per day
  const cleaned: RawCandidate[] = [];
  const sideDayCount = new Map<string, number>();

  for (const cand of candidates) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && dayKeys[cand.idx] === dayKeys[prev.idx]) {
      const gap = cand.idx - prev.idx;
      const minGap = prev.side === cand.side ? 14 : 10;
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

  const finalSignals: TradeSignalMark[] = cleaned.slice(-12).map((s, sIdx, arr) => {
    const idx = s.idx;
    const c = candles[idx];
    const dirSign = s.side === 'BUY' ? 1 : -1;
    const curAtr = Number.isFinite(atr[idx]) && atr[idx] > 0 ? atr[idx] : c.c * 0.002;

    const entry = s.presetEntry && s.presetEntry > 0 ? s.presetEntry : c.c;
    // ATR × 1.8 protective floor so 1-candle liquidity wicks don't stop out good trades
    const minDist = Math.max(curAtr * 1.4, entry * 0.002);
    const maxDist = Math.max(curAtr * 2.8, entry * 0.008);

    const rawDist =
      s.presetSl && s.presetSl > 0
        ? Math.abs(entry - s.presetSl)
        : Math.max(Math.abs(entry - s.price) + curAtr * 0.25, curAtr * 1.8);
    const dist = Math.max(minDist, Math.min(maxDist, rawDist));

    const initialSl = entry - dirSign * dist;
    const t1 = entry + dirSign * dist * 1.2;
    const t2 = entry + dirSign * dist * 2.2;
    const t3 = entry + dirSign * dist * 3.2;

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

    let curSl = initialSl;
    let peakPx = entry;
    let t1Hit = false;
    let t2Hit = false;

    for (let k = idx + 1; k <= maxBar; k++) {
      const bar = candles[k];
      const barAtr = Number.isFinite(atr[k]) && atr[k] > 0 ? atr[k] : curAtr;

      if (s.side === 'BUY') {
        if (bar.l <= curSl) {
          endIdx = k;
          exitPx = curSl;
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
          curSl = Math.max(curSl, t1, peakPx - 1.8 * barAtr);
        } else if (peakPx >= t1) {
          t1Hit = true;
          curSl = Math.max(curSl, entry, peakPx - 1.8 * barAtr);
        }
      } else {
        if (bar.h >= curSl) {
          endIdx = k;
          exitPx = curSl;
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
          curSl = Math.min(curSl, t1, peakPx + 1.8 * barAtr);
        } else if (peakPx <= t1) {
          t1Hit = true;
          curSl = Math.min(curSl, entry, peakPx + 1.8 * barAtr);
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
      sl: curSl,
      t1,
      t2,
      t3,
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
        risk: latestSignal.sl,
        z1: latestSignal.t1,
        z2: latestSignal.t2,
        z3: latestSignal.t3,
      }
    : null;

  return { signals: finalSignals, plan };
}