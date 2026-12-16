// src/STRATEGIES_LIB/CORE/BACKTESTER.ts

import type { FeatureFrame } from './FEATURE_BUILDER';

export type ExitMode = 'rr15' | 'rr2' | 'rr3' | 'trail' | 'eod';

export interface BacktestTrade {
  strategy: string;
  side: 'CE' | 'PE';
  entryIdx: number;
  exitIdx: number;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  exitPrice: number;
  grossR: number;
  netR: number;
  riskPct: number;
  costR: number;
  status: 'SIGNAL' | 'OPEN' | 'CLOSED';
  reason: string;
  attemptNo?: number;
  isReEntry?: boolean;
}

export interface StrategyBacktestReport {
  strategy: string;
  trades: BacktestTrade[];
  closedCount: number;
  winRate: number;
  avgR: number;
  totalR: number;
  profitFactor: number;
  maxDrawdownR: number;
  walkForwardPassed: number;
  walkForwardTotal: number;
  passed: boolean;
  verdictNote: string;
  latestActiveTrade: BacktestTrade | null;
  latestDayTrade: BacktestTrade | null;
}

const EXIT_RR: Record<ExitMode, number | null> = {
  rr15: 1.5,
  rr2: 2.0,
  rr3: 3.0,
  trail: null,
  eod: null,
};

const INDEX_SET = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY']);

export function indianRoundTripCostFrac(symbol: string): number {
  return INDEX_SET.has(symbol.toUpperCase()) ? 0.00079 : 0.00094;
}

function computeSessionExitIndex(f: FeatureFrame, isIntraday: boolean): Map<number, number> {
  const exitByDay = new Map<number, number>();
  for (let i = 0; i < f.n; i++) {
    if (!isIntraday) {
      exitByDay.set(f.day[i], i);
      continue;
    }
    if (f.mins[i] + f.tfMin <= 915) {
      exitByDay.set(f.day[i], i);
    } else if (!exitByDay.has(f.day[i])) {
      exitByDay.set(f.day[i], i);
    }
  }
  return exitByDay;
}

function simulateSingleTrade(
  f: FeatureFrame,
  entryIdx: number,
  stop: number,
  entry: number,
  risk: number,
  maxExitIdx: number,
  mode: ExitMode
) {
  const rr = EXIT_RR[mode];
  const target = entry + (rr ?? 2.2) * risk;
  const t1Level = entry + 1.2 * risk;
  const t2Level = entry + 2.2 * risk;

  let curStop = stop;
  let peak = entry;
  let t1Locked = false;
  let t2Locked = false;

  for (let j = entryIdx; j <= maxExitIdx; j++) {
    if (f.l[j] <= curStop) {
      const fillPx = j > entryIdx ? Math.min(curStop, f.o[j]) : curStop;
      const reason = t2Locked ? 'T1 Lock Trail Hit' : t1Locked ? 'BE Cost Trail Hit' : curStop > stop ? 'ATR Trail Hit' : 'SL Hit';
      return { exitIdx: j, exitPx: fillPx, reason, target };
    }

    if (rr !== null && f.h[j] >= target) {
      return { exitIdx: j, exitPx: target, reason: `Target ${rr}R Hit`, target };
    }

    peak = Math.max(peak, f.h[j]);
    const barAtr = Number.isFinite(f.atr[j]) && f.atr[j] > 0 ? f.atr[j] : risk / 1.8;

    if (peak >= t2Level) {
      t2Locked = true;
      t1Locked = true;
      curStop = Math.max(curStop, t1Level, peak - 1.8 * barAtr);
    } else if (peak >= t1Level) {
      t1Locked = true;
      curStop = Math.max(curStop, entry, peak - 1.8 * barAtr);
    } else if (mode === 'trail') {
      curStop = Math.max(curStop, peak - 1.8 * barAtr);
    }
  }

  return { exitIdx: maxExitIdx, exitPx: f.c[maxExitIdx], reason: '15:15 EOD Exit', target };
}

export function runStrategyBacktest(
  symbol: string,
  strategyName: string,
  fn: (f: FeatureFrame) => { signal: boolean[]; stop: number[] },
  fBull: FeatureFrame,
  fBear: FeatureFrame,
  options?: { isIntraday?: boolean; exitMode?: ExitMode; maxCostR?: number; requireTrendAlignment?: boolean; }
): StrategyBacktestReport {
  const isIntraday = options?.isIntraday ?? true;
  const exitMode = options?.exitMode ?? 'rr2';
  const maxCostR = options?.maxCostR ?? 0.25;
  const requireTrend = options?.requireTrendAlignment ?? true;
  const costFrac = indianRoundTripCostFrac(symbol);
  const allTrades: BacktestTrade[] = [];

  const runSide = (g: FeatureFrame, side: 'CE' | 'PE') => {
    const signNum = side === 'CE' ? 1 : -1;
    const { signal, stop } = fn(g);
    const exitByDay = computeSessionExitIndex(g, isIntraday);

    let busyUntil = -1;

    for (let i = 2; i < g.n; i++) {
      if (!signal[i] || i <= busyUntil) continue;
      if (isIntraday && (g.mins[i] < 555 + g.tfMin || g.mins[i] > 885)) continue;

      const curAtr = Number.isFinite(g.atr[i]) && g.atr[i] > 0 ? g.atr[i] : g.rng[i];

      if (requireTrend && isIntraday) {
        const emaTol = Math.abs(g.ema21[i]) * 0.001;
        const trendOk = g.c[i] > g.vwap[i] && g.ema9[i] >= g.ema21[i] - emaTol;
        if (!trendOk || (g.c[i] - g.vwap[i] > 3.2 * curAtr) || (g.rng[i] > 0 && g.body[i] < 0.2 * g.rng[i])) continue;
      }

      const rawStop = stop[i];
      if (!Number.isFinite(rawStop)) continue;

      const entryIdx = i + 1;
      if (entryIdx >= g.n) {
        const e = g.c[i];
        const rawRisk = e - rawStop;
        if (rawRisk <= 0) continue;
        const risk = Math.max(rawRisk, curAtr * 1.0);
        const effStop = e - risk;
        const costR = (costFrac * Math.abs(e)) / risk;
        if (costR > maxCostR) continue;

        const target = e + (EXIT_RR[exitMode] ?? 2.0) * risk;
        allTrades.push({
          strategy: strategyName, side, entryIdx: i, exitIdx: i, entryTime: g.ts[i], exitTime: g.ts[i],
          entryPrice: Number((signNum * e).toFixed(2)), stopPrice: Number((signNum * effStop).toFixed(2)),
          targetPrice: Number((signNum * target).toFixed(2)), exitPrice: Number((signNum * e).toFixed(2)),
          grossR: 0, netR: 0, riskPct: Number(((risk / Math.max(Math.abs(e), 1e-9)) * 100).toFixed(2)),
          costR: Number(costR.toFixed(3)), status: 'SIGNAL', reason: 'Live Trigger on Latest Bar'
        });
        continue;
      }

      const d = g.day[i];
      if (isIntraday && g.day[entryIdx] !== d) continue;

      const e = g.o[entryIdx];
      const rawRisk = e - rawStop;
      if (rawRisk <= 0) continue;
      const risk = Math.max(rawRisk, curAtr * 1.0);
      const effStop = e - risk;
      const costR = (costFrac * Math.abs(e)) / risk;
      if (costR > maxCostR) continue;

      const maxExitIdx = isIntraday ? Math.min(exitByDay.get(d) ?? g.n - 1, g.n - 1) : Math.min(entryIdx + 40, g.n - 1);
      if (maxExitIdx < entryIdx) continue;

      const sim = simulateSingleTrade(g, entryIdx, effStop, e, risk, maxExitIdx, exitMode);
      busyUntil = sim.exitIdx;

      const grossR = (sim.exitPx - e) / risk;
      const netR = grossR - costR;
      const stillOpen = sim.exitIdx === g.n - 1 && sim.reason === '15:15 EOD Exit' && (d === g.day[g.n - 1] || !isIntraday);

      allTrades.push({
        strategy: strategyName, side, entryIdx, exitIdx: sim.exitIdx, entryTime: g.ts[entryIdx], exitTime: g.ts[sim.exitIdx],
        entryPrice: Number((signNum * e).toFixed(2)), stopPrice: Number((signNum * effStop).toFixed(2)),
        targetPrice: Number((signNum * sim.target).toFixed(2)), exitPrice: Number((signNum * sim.exitPx).toFixed(2)),
        grossR: Number(grossR.toFixed(2)), netR: Number(netR.toFixed(2)),
        riskPct: Number(((risk / Math.max(Math.abs(e), 1e-9)) * 100).toFixed(2)), costR: Number(costR.toFixed(3)),
        status: stillOpen ? 'OPEN' : 'CLOSED', reason: stillOpen ? 'Running Live' : sim.reason
      });
    }
  };

  runSide(fBull, 'CE');
  runSide(fBear, 'PE');
  allTrades.sort((a, b) => a.entryTime - b.entryTime);

  const closed = allTrades.filter((t) => t.status === 'CLOSED');
  let wins = 0, winSum = 0, lossSum = 0, eq = 0, peakEq = 0, maxDd = 0;
  for (const t of closed) {
    if (t.netR > 0) { wins++; winSum += t.netR; } else { lossSum += Math.abs(t.netR); }
    eq += t.netR;
    if (eq > peakEq) peakEq = eq;
    const dd = peakEq - eq;
    if (dd > maxDd) maxDd = dd;
  }

  const winRate = closed.length > 0 ? Number(((wins / closed.length) * 100).toFixed(1)) : 0;
  const totalR = Number(eq.toFixed(2));
  let wfPassed = 0;
  if (closed.length >= 3) {
    const chunk = Math.max(1, Math.floor(closed.length / 3));
    for (let w = 0; w < 3; w++) {
      if (closed.slice(w * chunk, w === 2 ? closed.length : (w + 1) * chunk).reduce((a, t) => a + t.netR, 0) > 0) wfPassed++;
    }
  } else if (closed.length > 0 && totalR > 0) {
    wfPassed = 2;
  }

  const latestDay = fBull.day[fBull.n - 1];
  const latestActiveTrade = [...allTrades].reverse().find(t => (t.status === 'SIGNAL' || t.status === 'OPEN') && fBull.day[t.entryIdx] === latestDay) || null;
  const latestDayTrade = [...allTrades].reverse().find(t => fBull.day[t.entryIdx] === latestDay) || null;

  let passed = false;
  let verdictNote = 'No trades in history';
  if (closed.length === 0 && latestActiveTrade) {
    passed = true;
    verdictNote = 'Fresh intraday breakout (live)';
  } else if (closed.length > 0) {
    if (totalR > 0 && winRate >= 40 && wfPassed >= 2) { passed = true; verdictNote = `PASS · Walk-forward ${wfPassed}/3 · +${totalR}R (${winRate}% win)`; }
    else if (totalR <= 0) verdictNote = `FAIL · Negative expectancy (${totalR}R after costs)`;
    else if (wfPassed < 2) verdictNote = `FAIL · Walk-forward unstable (${wfPassed}/3 windows)`;
    else verdictNote = `FAIL · Low win rate (${winRate}%)`;
  }

  return {
    strategy: strategyName, trades: allTrades, closedCount: closed.length, winRate,
    avgR: closed.length > 0 ? Number((totalR / closed.length).toFixed(3)) : 0,
    totalR, profitFactor: lossSum > 0 ? Number((winSum / lossSum).toFixed(2)) : winSum > 0 ? 5.0 : 0,
    maxDrawdownR: Number(maxDd.toFixed(2)), walkForwardPassed: wfPassed, walkForwardTotal: 3,
    passed, verdictNote, latestActiveTrade, latestDayTrade,
  };
}