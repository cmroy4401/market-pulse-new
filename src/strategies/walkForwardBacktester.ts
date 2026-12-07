// src/strategies/walkForwardBacktester.ts
import { FeatureFrame } from './featureBuilder';
import { StrategyFn } from './intraday/breakoutStrategies';

export type ExitMode = 'rr15' | 'rr2' | 'rr3' | 'trail' | 'eod';

export interface BacktestTrade {
  strategy: string;
  side: 'CE' | 'PE'; // CE = Bullish Option Buy, PE = Bearish Option Buy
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
}

export interface StrategyBacktestReport {
  strategy: string;
  trades: BacktestTrade[];
  closedCount: number;
  winRate: number; // 0-100
  avgR: number;
  totalR: number;
  profitFactor: number;
  maxDrawdownR: number;
  walkForwardPassed: number; // out of 3 windows
  walkForwardTotal: number;
  passed: boolean;
  verdictNote: string;
  latestActiveTrade: BacktestTrade | null; // Live SIGNAL or OPEN trade on latest session
}

const EXIT_RR: Record<ExitMode, number | null> = {
  rr15: 1.5,
  rr2: 2.0,
  rr3: 3.0,
  trail: null,
  eod: null,
};

const INDEX_SET = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY']);

/**
 * Full Indian round-trip cost fraction (brokerage + STT + NSE txn + SEBI + stamp + GST + slippage)
 */
export function indianRoundTripCostFrac(symbol: string): number {
  const sym = symbol.toUpperCase();
  if (INDEX_SET.has(sym)) {
    // Index F&O / Options execution friction proxy
    return 0.00079; // ~0.079%
  }
  return 0.00094; // ~0.094% for F&O stocks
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
): { exitIdx: number; exitPx: number; reason: string; target: number } {
  const rr = EXIT_RR[mode];
  const target = entry + (rr ?? 2.0) * risk;
  let curStop = stop;
  let peak = entry;

  for (let j = entryIdx; j <= maxExitIdx; j++) {
    if (f.l[j] <= curStop) {
      const fillPx = j > entryIdx ? Math.min(curStop, f.o[j]) : curStop;
      return {
        exitIdx: j,
        exitPx: fillPx,
        reason: curStop > stop ? 'Trail SL Hit' : 'SL Hit',
        target,
      };
    }
    if (rr !== null && f.h[j] >= target) {
      return {
        exitIdx: j,
        exitPx: target,
        reason: `Target ${rr}R Hit`,
        target,
      };
    }
    if (mode === 'trail') {
      peak = Math.max(peak, f.h[j]);
      if (peak >= entry + risk) {
        curStop = Math.max(curStop, entry); // Move to Breakeven (BE) after +1R
      }
      curStop = Math.max(curStop, peak - 2.5 * f.atr[j]);
    }
  }

  return {
    exitIdx: maxExitIdx,
    exitPx: f.c[maxExitIdx],
    reason: '15:15 EOD Exit',
    target,
  };
}

/**
 * Runs a single strategy on both Bullish (fBull -> BUY CE) and Bearish Mirrored (fBear -> BUY PE) frames.
 */
export function runStrategyBacktest(
  symbol: string,
  strategyName: string,
  fn: StrategyFn,
  fBull: FeatureFrame,
  fBear: FeatureFrame,
  options?: {
    isIntraday?: boolean;
    exitMode?: ExitMode;
    maxCostR?: number;
    requireTrendAlignment?: boolean;
  }
): StrategyBacktestReport {
  const isIntraday = options?.isIntraday ?? true;
  const exitMode: ExitMode = options?.exitMode ?? 'rr2';
  const maxCostR = options?.maxCostR ?? 0.25;
  const requireTrend = options?.requireTrendAlignment ?? true;
  const costFrac = indianRoundTripCostFrac(symbol);

  const allTrades: BacktestTrade[] = [];

  const runSide = (g: FeatureFrame, side: 'CE' | 'PE') => {
    const signNum = side === 'CE' ? 1 : -1;
    const { signal, stop } = fn(g);
    const exitByDay = computeSessionExitIndex(g, isIntraday);
    const takenDays = new Set<number>();
    let busyUntil = -1;

    for (let i = 2; i < g.n; i++) {
      if (!signal[i]) continue;

      // Intraday entry window: 09:20 to 14:30 IST (avoid opening 1st bar noise & late 14:30+ traps)
      if (isIntraday && (g.mins[i] < 555 + g.tfMin || g.mins[i] > 870)) continue;

      // Intraday trend alignment filter (Price > VWAP & EMA21 >= EMA50 in trade's direction)
      if (requireTrend && isIntraday) {
        const trendOk = g.c[i] > g.vwap[i] && g.ema21[i] >= g.ema50[i] * (g.sign > 0 ? 0.998 : 1.002);
        if (!trendOk) continue;
      }

      const d = g.day[i];
      if (isIntraday && takenDays.has(d)) continue;
      if (!isIntraday && i <= busyUntil) continue;

      const s = stop[i];
      if (!Number.isFinite(s)) continue;

      const entryIdx = i + 1;

      // Case 1: Signal fired on the VERY LATEST candle -> Live SIGNAL for next open!
      if (entryIdx >= g.n) {
        const e = g.c[i];
        const risk = e - s;
        if (risk <= 0) continue;
        const costR = (costFrac * Math.abs(e)) / risk;
        if (costR > maxCostR) continue;

        const rr = EXIT_RR[exitMode] ?? 2.0;
        const target = e + rr * risk;

        allTrades.push({
          strategy: strategyName,
          side,
          entryIdx: i,
          exitIdx: i,
          entryTime: g.ts[i],
          exitTime: g.ts[i],
          entryPrice: Number((signNum * e).toFixed(2)),
          stopPrice: Number((signNum * s).toFixed(2)),
          targetPrice: Number((signNum * target).toFixed(2)),
          exitPrice: Number((signNum * e).toFixed(2)),
          grossR: 0,
          netR: 0,
          riskPct: Number(((risk / Math.abs(e)) * 100).toFixed(2)),
          costR: Number(costR.toFixed(3)),
          status: 'SIGNAL',
          reason: 'Live Trigger on Latest Bar',
        });
        continue;
      }

      // Same-day check for intraday
      if (isIntraday && g.day[entryIdx] !== d) continue;

      const e = g.o[entryIdx];
      const risk = e - s;
      if (risk <= 0 || risk / Math.abs(e) > 0.15) continue;

      const costR = (costFrac * Math.abs(e)) / risk;
      if (costR > maxCostR) continue;

      const maxExitIdx = isIntraday
        ? Math.min(exitByDay.get(d) ?? g.n - 1, g.n - 1)
        : Math.min(entryIdx + 40, g.n - 1);
      if (maxExitIdx < entryIdx) continue;

      takenDays.add(d);
      const sim = simulateSingleTrade(g, entryIdx, s, e, risk, maxExitIdx, exitMode);
      busyUntil = sim.exitIdx;

      const grossR = (sim.exitPx - e) / risk;
      const netR = grossR - costR;
      const isLastDay = d === g.day[g.n - 1];
      const stillOpen =
        sim.exitIdx === g.n - 1 &&
        sim.reason === '15:15 EOD Exit' &&
        (isLastDay || !isIntraday);

      allTrades.push({
        strategy: strategyName,
        side,
        entryIdx,
        exitIdx: sim.exitIdx,
        entryTime: g.ts[entryIdx],
        exitTime: g.ts[sim.exitIdx],
        entryPrice: Number((signNum * e).toFixed(2)),
        stopPrice: Number((signNum * s).toFixed(2)),
        targetPrice: Number((signNum * sim.target).toFixed(2)),
        exitPrice: Number((signNum * sim.exitPx).toFixed(2)),
        grossR: Number(grossR.toFixed(2)),
        netR: Number(netR.toFixed(2)),
        riskPct: Number(((risk / Math.abs(e)) * 100).toFixed(2)),
        costR: Number(costR.toFixed(3)),
        status: stillOpen ? 'OPEN' : 'CLOSED',
        reason: stillOpen ? 'Running Live' : sim.reason,
      });
    }
  };

  runSide(fBull, 'CE');
  runSide(fBear, 'PE');

  allTrades.sort((a, b) => a.entryTime - b.entryTime);

  const closed = allTrades.filter((t) => t.status === 'CLOSED');
  const closedCount = closed.length;

  let wins = 0;
  let winSum = 0;
  let lossSum = 0;
  let eq = 0;
  let peakEq = 0;
  let maxDd = 0;

  for (const t of closed) {
    if (t.netR > 0) {
      wins++;
      winSum += t.netR;
    } else {
      lossSum += Math.abs(t.netR);
    }
    eq += t.netR;
    if (eq > peakEq) peakEq = eq;
    const dd = peakEq - eq;
    if (dd > maxDd) maxDd = dd;
  }

  const winRate = closedCount > 0 ? Number(((wins / closedCount) * 100).toFixed(1)) : 0;
  const totalR = Number(eq.toFixed(2));
  const avgR = closedCount > 0 ? Number((totalR / closedCount).toFixed(3)) : 0;
  const profitFactor =
    lossSum > 0 ? Number((winSum / lossSum).toFixed(2)) : winSum > 0 ? 5.0 : 0;

  // Walk-Forward 3-Window Consistency Check (splits closed trades into 3 chronological windows)
  let wfPassed = 0;
  const wfTotal = 3;
  if (closedCount >= 3) {
    const chunk = Math.max(1, Math.floor(closedCount / 3));
    for (let w = 0; w < 3; w++) {
      const slice = closed.slice(w * chunk, w === 2 ? closedCount : (w + 1) * chunk);
      const sumW = slice.reduce((acc, t) => acc + t.netR, 0);
      if (sumW > 0) wfPassed++;
    }
  } else if (closedCount > 0 && totalR > 0) {
    wfPassed = 2;
  }

  // Find latest active trade (SIGNAL or OPEN on the latest trading day)
  const latestDay = fBull.day[fBull.n - 1];
  const latestActiveTrade =
    [...allTrades]
      .reverse()
      .find(
        (t) =>
          (t.status === 'SIGNAL' || t.status === 'OPEN') &&
          fBull.day[t.entryIdx] === latestDay
      ) || null;

  // Robustness Gate Verdict (PASS vs FAIL)
  let passed = false;
  let verdictNote = 'No trades in history';

  if (closedCount === 0 && latestActiveTrade) {
    passed = true;
    verdictNote = 'Fresh intraday breakout (live)';
  } else if (closedCount > 0) {
    if (totalR > 0 && winRate >= 40 && wfPassed >= 2) {
      passed = true;
      verdictNote = `PASS · Walk-forward ${wfPassed}/3 · +${totalR}R (${winRate}% win)`;
    } else if (totalR <= 0) {
      verdictNote = `FAIL · Negative expectancy (${totalR}R after costs)`;
    } else if (wfPassed < 2) {
      verdictNote = `FAIL · Walk-forward unstable (${wfPassed}/3 windows)`;
    } else {
      verdictNote = `FAIL · Low win rate (${winRate}%)`;
    }
  }

  return {
    strategy: strategyName,
    trades: allTrades,
    closedCount,
    winRate,
    avgR,
    totalR,
    profitFactor,
    maxDrawdownR: Number(maxDd.toFixed(2)),
    walkForwardPassed: wfPassed,
    walkForwardTotal: wfTotal,
    passed,
    verdictNote,
    latestActiveTrade,
  };
}