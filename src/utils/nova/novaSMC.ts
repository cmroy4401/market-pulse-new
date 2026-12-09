// src/utils/nova/novaSMC.ts
import type { Candle, Side } from '../../types/nova.types';
import { atrS, emaS, istDayKey, toMs } from './novaMath';
import type { ChartStrategyOverlayData } from './novaStrategyOverlay';

export function computeStepTrail(candles: Candle[]) {
  if (candles.length < 5) {
    return { vals: [] as number[], baseVals: [] as number[], dir: [] as ('bull' | 'bear')[] };
  }
  const atrPeriod = 10;
  const mult = 1.25;
  const vals: number[] = [];
  const dir: ('bull' | 'bear')[] = [];
  const baseVals = emaS(candles.map((c) => c.c), 9);

  let atr = 0;
  for (let i = 1; i < Math.min(atrPeriod + 1, candles.length); i++) {
    atr += Math.max(
      candles[i].h - candles[i].l,
      Math.abs(candles[i].h - candles[i - 1].c),
      Math.abs(candles[i].l - candles[i - 1].c)
    );
  }
  atr = atr / atrPeriod || candles[0].c * 0.001;
  let upper = candles[0].h + mult * atr;
  let lower = candles[0].l - mult * atr;
  let trend: 'bull' | 'bear' = candles[candles.length > 1 ? 1 : 0].c >= candles[0].o ? 'bull' : 'bear';

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i > 0) {
      const tr = Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c));
      atr = atr * 0.88 + tr * 0.12;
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

export function detectStructure(candles: Candle[]): {
  labels: StructureLabel[];
  patterns: PatternTag[];
} {
  const labels: StructureLabel[] = [];
  const patterns: PatternTag[] = [];
  if (candles.length < 12) return { labels, patterns };

  const w = 2;
  const swingH: { i: number; p: number }[] = [];
  const swingL: { i: number; p: number }[] = [];
  for (let i = w; i < candles.length - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h <= candles[i + j].h) isH = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l >= candles[i + j].l) isL = false;
    }
    if (isH) swingH.push({ i, p: candles[i].h });
    if (isL) swingL.push({ i, p: candles[i].l });
  }

  const avg =
    candles.slice(-30).reduce((a, c) => a + (c.h - c.l), 0) / Math.min(30, candles.length) || 1;
  const clean = (arr: { i: number; p: number }[], isHigh: boolean) => {
    const out: { i: number; p: number }[] = [];
    for (const s of arr) {
      const prev = out[out.length - 1];
      if (!prev || s.i - prev.i >= 4) out.push(s);
      else if (isHigh ? s.p > prev.p : s.p < prev.p) out[out.length - 1] = s;
    }
    return out;
  };
  const highs = clean(swingH, true);
  const lows = clean(swingL, false);

  for (let s = 1; s < highs.length; s++) {
    const bull = highs[s].p > highs[s - 1].p;
    labels.push({ idx: highs[s].i, kind: bull ? 'HH' : 'LH', price: highs[s].p, bull });
    if (Math.abs(highs[s].p - highs[s - 1].p) <= avg * 0.3 && highs[s].i - highs[s - 1].i >= 5) {
      patterns.push({ idx: highs[s].i, label: 'DBL TOP', price: highs[s].p, bull: false });
    }
  }
  for (let s = 1; s < lows.length; s++) {
    const bull = lows[s].p > lows[s - 1].p;
    labels.push({ idx: lows[s].i, kind: bull ? 'HL' : 'LL', price: lows[s].p, bull });
    if (Math.abs(lows[s].p - lows[s - 1].p) <= avg * 0.3 && lows[s].i - lows[s - 1].i >= 5) {
      patterns.push({ idx: lows[s].i, label: 'DBL BOT', price: lows[s].p, bull: true });
    }
  }

  let lastHigh: { i: number; p: number } | undefined;
  let lastLow: { i: number; p: number } | undefined;
  let bias: 'bull' | 'bear' | null = null;
  let hPtr = 0;
  let lPtr = 0;

  for (let i = 4; i < candles.length; i++) {
    while (hPtr < highs.length && highs[hPtr].i + w <= i) {
      lastHigh = highs[hPtr++];
    }
    while (lPtr < lows.length && lows[lPtr].i + w <= i) {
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

  return { labels: labels.slice(-34), patterns: patterns.slice(-4) };
}

export function detectOBFVG(candles: Candle[]) {
  type Z = { top: number; bot: number; start: number; end: number; kind: 'OB' | 'FVG'; bull: boolean };
  const obs: Z[] = [];
  const fvgs: Z[] = [];
  const pois: Array<{ idx: number; price: number; bull: boolean }> = [];
  if (candles.length < 10) return { obs, fvgs, pois };
  const n = candles.length;
  const ranges = candles.map((c) => c.h - c.l).filter((r) => r > 0);
  const avg = ranges.reduce((a, b) => a + b, 0) / (ranges.length || 1) || candles[0].c * 0.001;

  const capEnd = (startIdx: number, maxSpan: number, top: number, bot: number, bull: boolean): number => {
    const limit = Math.min(n - 1, startIdx + maxSpan);
    for (let k = startIdx + 3; k <= limit; k++) {
      if (bull && candles[k].c < bot - avg * 0.15) return k;
      if (!bull && candles[k].c > top + avg * 0.15) return k;
    }
    return limit;
  };

  for (let i = 2; i < n - 1; i++) {
    const b = candles[i];
    const c = candles[i + 1];
    const bodyC = Math.abs(c.c - c.o);
    if (b.c < b.o && c.c > c.o && c.c >= b.h - avg * 0.12 && bodyC > avg * 0.16) {
      const top = Math.max(b.o, b.c);
      const bot = Math.min(b.l, b.o, b.c);
      obs.push({ top, bot, start: i, end: capEnd(i, 15, top, bot, true), kind: 'OB', bull: true });
      pois.push({ idx: i, price: (top + bot) / 2, bull: true });
    }
    if (b.c > b.o && c.c < c.o && c.c <= b.l + avg * 0.12 && bodyC > avg * 0.16) {
      const top = Math.max(b.h, b.o, b.c);
      const bot = Math.min(b.o, b.c);
      obs.push({ top, bot, start: i, end: capEnd(i, 15, top, bot, false), kind: 'OB', bull: false });
      pois.push({ idx: i, price: (top + bot) / 2, bull: false });
    }
  }
  for (let i = 1; i < n - 1; i++) {
    const left = candles[i - 1];
    const right = candles[i + 1];
    if (left.h < right.l && right.l - left.h >= avg * 0.06) {
      const top = right.l;
      const bot = left.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 14, top, bot, true),
        kind: 'FVG',
        bull: true,
      });
    }
    if (left.l > right.h && left.l - right.h >= avg * 0.06) {
      const top = left.l;
      const bot = right.h;
      fvgs.push({
        top,
        bot,
        start: i - 1,
        end: capEnd(i, 14, top, bot, false),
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

export function liquidityZones(candles: Candle[]) {
  const sells: { top: number; bot: number; start: number }[] = [];
  const buys: { top: number; bot: number; start: number }[] = [];
  const zones: { top: number; bot: number; start: number; label: string; bull: boolean }[] = [];
  if (candles.length < 15) return { sells, buys, zones };
  const n = candles.length;
  const rng = Math.max(...candles.map((c) => c.h)) - Math.min(...candles.map((c) => c.l)) || 1;
  let hi = 0;
  let hiI = 0;
  let lo = Infinity;
  let loI = 0;
  for (let i = Math.floor(n * 0.2); i < n - 2; i++) {
    if (candles[i].h > hi) {
      hi = candles[i].h;
      hiI = i;
    }
    if (candles[i].l < lo) {
      lo = candles[i].l;
      loI = i;
    }
  }
  sells.push({ top: hi, bot: hi - rng * 0.012, start: Math.max(0, hiI - 4) });
  buys.push({ bot: lo, top: lo + rng * 0.012, start: Math.max(0, loI - 4) });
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
  // Built-in R:R Box levels anchored to this exact signal candle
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

/**
 * UNIFIED 39-STRATEGY + SMC LIQUIDITY SWEEP SIGNAL ENGINE:
 * - Combines the #1 Auto-Picked Winning Strategy (from the 39 Intraday / 23 Swing strategies + v2.1 Self-Improvement)
 *   with Early Top/Bottom SMC Liquidity Sweeps into ONE unified signal stream!
 * - Every `★ BUY` / `★ SELL` signal has its own Red (SL Risk) + Green (Target Reward) R:R Box
 *   starting right at the signal candle (`idx` -> `endIdx`).
 * - Zero contradiction between `NOVA`, `STRAT`, and Intraday Booster!
 */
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

  // Confirmed 3-bar swing highs & lows (for Double Top / Double Bottom SSL/BSL sweeps)
  const w = 3;
  const swingHighs: Array<{ idx: number; price: number }> = [];
  const swingLows: Array<{ idx: number; price: number }> = [];
  for (let i = w; i < n - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h < candles[i + j].h) isH = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l > candles[i + j].l) isL = false;
    }
    if (isH) swingHighs.push({ idx: i, price: candles[i].h });
    if (isL) swingLows.push({ idx: i, price: candles[i].l });
  }

  type RawCandidate = {
    idx: number;
    endIdx?: number;
    price: number;
    side: Side;
    kind: string;
    bull: boolean;
    grade: 'A+' | 'STD';
    reason: string;
    priority: number; // 2 = Winning Strategy, 1 = SMC Sweep / CHoCH
    presetEntry?: number;
    presetSl?: number;
    presetTarget?: number;
    presetExitIdx?: number;
  };

  const candidates: RawCandidate[] = [];

  // 1. Add trades from the #1 Auto-Picked Winning Strategy (39 Intraday / 23 Swing + v2.1)
  if (stratOverlay && stratOverlay.trades.length > 0) {
    for (const t of stratOverlay.trades) {
      const localEntryIdx = t.entryIdx - sliceOffset;
      const localExitIdx = t.exitIdx - sliceOffset;
      if (localEntryIdx < 1 || localEntryIdx >= n) continue;

      const c = candles[localEntryIdx];
      const isBuy = t.side === 'CE';
      candidates.push({
        idx: localEntryIdx,
        price: isBuy ? c.l : c.h,
        side: isBuy ? 'BUY' : 'SELL',
        kind: isBuy ? '★ BUY' : '★ SELL',
        bull: isBuy,
        grade: stratOverlay.passed ? 'A+' : 'STD',
        reason: `${stratOverlay.strategyName} (${stratOverlay.strategyVersion})`,
        priority: 2,
        presetEntry: t.entryPrice,
        presetSl: t.stopPrice,
        presetTarget: t.targetPrice,
        presetExitIdx: Math.max(localEntryIdx, Math.min(n - 1, localExitIdx)),
      });
    }
  }

  // 2. Scan Early SMC Top/Bottom Liquidity Sweeps & CHoCH Reversals
  const chochByIdx = new Map<number, StructureLabel>();
  for (const s of structs) {
    if (s.kind === 'CHoCH' || s.kind === 'BOS') {
      chochByIdx.set(s.idx, s);
    }
  }

  for (let i = 6; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const prev2 = candles[Math.max(0, i - 2)];
    const barRange = Math.max(c.h - c.l, 1e-6);
    const body = Math.abs(c.c - c.o);
    const curAtr = Number.isFinite(atr[i]) && atr[i] > 0 ? atr[i] : barRange;
    const e9 = Number.isFinite(ema9[i]) ? ema9[i] : c.c;
    const e21 = Number.isFinite(ema21[i]) ? ema21[i] : c.c;
    const upperWick = c.h - Math.max(c.o, c.c);
    const lowerWick = Math.min(c.o, c.c) - c.l;

    const sessStart = sessionStartFor[i];
    const barsInSession = i - sessStart + 1;

    let high25 = -Infinity;
    let low25 = Infinity;
    for (let m = Math.max(0, i - 25); m <= i; m++) {
      if (candles[m].h > high25) high25 = candles[m].h;
      if (candles[m].l < low25) low25 = candles[m].l;
    }

    const maxH2 = Math.max(c.h, prev.h);
    const minL2 = Math.min(c.l, prev.l);

    // ── EARLY TOP ★ SELL (BSL Liquidity Sweep / Climax Top Rejection) ──
    const notOpeningDriveFade = !intraday || barsInSession >= 4 || e9 < e21;
    if (notOpeningDriveFade) {
      const atMajorTop = maxH2 >= high25 - curAtr * 0.12;
      const stretchedAboveEma21 = maxH2 - e21 >= curAtr * 1.1;
      const firstTopRejectionBar =
        atMajorTop &&
        stretchedAboveEma21 &&
        ((c.c < c.o &&
          body >= barRange * 0.35 &&
          body >= curAtr * 0.24 &&
          (c.c < prev.l || c.c < (prev.o + prev.c) / 2)) ||
          (upperWick >= barRange * 0.44 && upperWick >= curAtr * 0.32 && c.c <= c.l + barRange * 0.48));

      let sweptOldHigh = false;
      for (let k = swingHighs.length - 1; k >= 0; k--) {
        const sh = swingHighs[k];
        if (i - sh.idx < 7) continue;
        if (i - sh.idx > 75) break;
        if (Math.abs(maxH2 - sh.price) <= curAtr * 0.35 && c.c < sh.price && c.c < c.o && body >= barRange * 0.36) {
          sweptOldHigh = true;
          break;
        }
      }

      const structBreak = chochByIdx.get(i);
      const bearChoch =
        structBreak &&
        !structBreak.bull &&
        structBreak.kind === 'CHoCH' &&
        c.c < e9 &&
        e9 <= e21 &&
        body >= curAtr * 0.35;

      if (firstTopRejectionBar || sweptOldHigh || bearChoch) {
        const inBearZone = zonesList.some(
          (z) => !z.bull && i > z.start && i <= z.end && maxH2 >= z.bot && c.c <= z.top
        );
        candidates.push({
          idx: i,
          price: Math.max(c.h, prev.h, prev2.h),
          side: 'SELL',
          kind: '★ SELL',
          bull: false,
          grade: atMajorTop || inBearZone ? 'A+' : 'STD',
          reason: firstTopRejectionBar
            ? 'Top Liquidity Sweep Rejection'
            : sweptOldHigh
              ? 'Double Top BSL Sweep'
              : 'Bearish CHoCH Breakdown',
          priority: 1,
        });
        continue;
      }
    }

    // ── EARLY BOTTOM ★ BUY (SSL Liquidity Sweep / Double Bottom / Climax Hammer) ──
    const atMajorBot = minL2 <= low25 + curAtr * 0.12;
    const deepPanicFlush = e21 - minL2 >= curAtr * 1.5;
    const climaxBotReversal =
      atMajorBot &&
      deepPanicFlush &&
      ((lowerWick >= barRange * 0.44 && barRange >= curAtr * 1.1 && c.c >= c.l + barRange * 0.55) ||
        (c.c > c.o && body >= curAtr * 0.7 && c.c > prev.h && prev.l <= low25 + curAtr * 0.08));

    let sweptOldLow = false;
    for (let k = swingLows.length - 1; k >= 0; k--) {
      const sl = swingLows[k];
      if (i - sl.idx < 8) continue;
      if (i - sl.idx > 75) break;
      let crashedBelow = false;
      for (let m = sl.idx + 1; m < i - 1; m++) {
        if (candles[m].c < sl.price - curAtr * 0.4) {
          crashedBelow = true;
          break;
        }
      }
      if (crashedBelow) continue;
      if (
        minL2 <= sl.price + curAtr * 0.25 &&
        c.c > sl.price &&
        c.c > c.o &&
        c.c > prev.h &&
        body >= barRange * 0.38 &&
        c.c >= e9
      ) {
        sweptOldLow = true;
        break;
      }
    }

    const structBreak = chochByIdx.get(i);
    const bullChoch =
      structBreak &&
      structBreak.bull &&
      structBreak.kind === 'CHoCH' &&
      c.c > e9 &&
      e9 >= e21 &&
      body >= curAtr * 0.35;

    if (climaxBotReversal || sweptOldLow || bullChoch) {
      const inBullZone = zonesList.some(
        (z) => z.bull && i > z.start && i <= z.end && minL2 <= z.top && c.c >= z.bot
      );
      candidates.push({
        idx: i,
        price: Math.min(c.l, prev.l, prev2.l),
        side: 'BUY',
        kind: '★ BUY',
        bull: true,
        grade: sweptOldLow || inBullZone ? 'A+' : 'STD',
        reason: sweptOldLow
          ? 'Double Bottom SSL Sweep'
          : climaxBotReversal
            ? 'Climax Liquidity Flush Reversal'
            : 'Bullish CHoCH Reclaim',
        priority: 1,
      });
    }
  }

  // 3. Unified Deduplication:
  // Sort chronologically; if two candidates land within 12 bars on the same day, keep the higher-priority one
  // (so the #1 Winning Strategy from the 39 strategies never clashes with an opposite SMC signal).
  candidates.sort((a, b) => a.idx - b.idx || b.priority - a.priority);

  const cleaned: RawCandidate[] = [];
  for (const cand of candidates) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && dayKeys[cand.idx] === dayKeys[prev.idx]) {
      const gap = cand.idx - prev.idx;
      const minGap = prev.side === cand.side ? 16 : 12;
      if (gap < minGap) {
        if (cand.priority > prev.priority) {
          cleaned[cleaned.length - 1] = cand;
        }
        continue;
      }
    }
    cleaned.push(cand);
  }

  // 4. Build Complete Red (SL) & Green (Target) R:R Box for EVERY unified signal!
  const finalSignals: TradeSignalMark[] = cleaned.slice(-12).map((s, sIdx, arr) => {
    const idx = s.idx;
    const c = candles[idx];
    const dirSign = s.side === 'BUY' ? 1 : -1;
    const curAtr = Number.isFinite(atr[idx]) && atr[idx] > 0 ? atr[idx] : c.c * 0.002;

    const entry = s.presetEntry && s.presetEntry > 0 ? s.presetEntry : c.c;
    const minDist = Math.max(curAtr * 0.65, entry * 0.0012);
    const maxDist = Math.max(curAtr * 2.4, entry * 0.0055);

    const rawDist =
      s.presetSl && s.presetSl > 0
        ? Math.abs(entry - s.presetSl)
        : Math.abs(entry - s.price) + curAtr * 0.15;
    const dist = Math.max(minDist, Math.min(maxDist, rawDist));

    const sl = entry - dirSign * dist;
    const t1 = entry + dirSign * dist * 1.2;
    const t2 =
      s.presetTarget && s.presetTarget > 0
        ? s.presetTarget
        : entry + dirSign * dist * 2.2;
    const t3 = entry + dirSign * dist * 3.2;

    // Cap the R:R box before the end of the trading session OR before the next signal on the chart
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

    let endIdx = Math.max(idx + 1, maxBar);
    let status: TradeSignalMark['status'] =
      (!intraday || dayKeys[n - 1] === dayKeys[idx]) && maxBar === n - 1 ? 'LIVE' : 'WIN';
    let bestPx = entry;

    for (let k = idx + 1; k <= maxBar; k++) {
      const bar = candles[k];
      if (s.side === 'BUY') {
        if (bar.l <= sl) {
          endIdx = k;
          status = 'SL';
          bestPx = sl;
          break;
        }
        if (bar.h > bestPx) bestPx = bar.h;
        if (bar.h >= t3) {
          endIdx = k;
          status = 'WIN';
          bestPx = t3;
          break;
        }
      } else {
        if (bar.h >= sl) {
          endIdx = k;
          status = 'SL';
          bestPx = sl;
          break;
        }
        if (bar.l < bestPx) bestPx = bar.l;
        if (bar.l <= t3) {
          endIdx = k;
          status = 'WIN';
          bestPx = t3;
          break;
        }
      }
    }

    const netR =
      status === 'SL'
        ? -1.0
        : Number((Math.abs(bestPx - entry) / Math.max(dist, 1e-6)).toFixed(2));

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
      sl,
      t1,
      t2,
      t3,
      netR,
      status,
    };
  });

  // 5. Latest Signal drives the ENTRY / SL / T1 / T2 / T3 lines (`plan`)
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