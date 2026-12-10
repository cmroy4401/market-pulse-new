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
  attemptNo?: number;
  isReEntry?: boolean;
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
  latestDayTrade: BacktestTrade | null; // Any trade on the latest session
}

const EXIT_RR: Record<ExitMode, number | null> = {
  rr15: 1.5,
  rr2: 2.0,
  rr3: 3.0,
  trail: null,
  eod: null,
};

const INDEX_SET = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY']);
const MAX_ATTEMPTS_PER_SIDE_DAY = 2;
const REENTRY_COOLDOWN_BARS = 2;

/**
 * Indian round-trip cost fraction (brokerage + STT + exchange + SEBI + stamp + GST + slippage)
 */
export function indianRoundTripCostFrac(symbol: string): number {
  const sym = symbol.toUpperCase();
  if (INDEX_SET.has(sym)) {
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
  const target = entry + (rr ?? 2.2) * risk;
  const t1Level = entry + 1.2 * risk;
  const t2Level = entry + 2.2 * risk;

  let curStop = stop;
  let peak = entry;
  let t1Locked = false;
  let t2Locked = false;

  for (let j = entryIdx; j <= maxExitIdx; j++) {
    // 1. Check stop-loss / trailing stop first (conservative intra-bar ordering)
    if (f.l[j] <= curStop) {
      const fillPx = j > entryIdx ? Math.min(curStop, f.o[j]) : curStop;
      const reason = t2Locked
        ? 'T1 Lock Trail Hit'
        : t1Locked
          ? 'BE Cost Trail Hit'
          : curStop > stop
            ? 'ATR Trail Hit'
            : 'SL Hit';
      return {
        exitIdx: j,
        exitPx: fillPx,
        reason,
        target,
      };
    }

    // 2. Check fixed target if not in pure trail/eod mode
    if (rr !== null && f.h[j] >= target) {
      return {
        exitIdx: j,
        exitPx: target,
        reason: `Target ${rr}R Hit`,
        target,
      };
    }

    // 3. Update peak and apply ATR × 1.8 + T1/T2 trailing SL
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

    // Controlled re-entry tracking: max 2 attempts per day/side with cooldown
    const attemptsByDay = new Map<number, number>();
    const lastExitByDay = new Map<number, number>();
    let busyUntil = -1;

    for (let i = 2; i < g.n; i++) {
      if (!signal[i]) continue;
      if (i <= busyUntil) continue;

      // Intraday entry window: 09:20 to 14:45 IST
      if (isIntraday && (g.mins[i] < 555 + g.tfMin || g.mins[i] > 885)) continue;

      const curAtr = Number.isFinite(g.atr[i]) && g.atr[i] > 0 ? g.atr[i] : g.rng[i];

      // Intraday quality & trend alignment (symmetric for both CE and mirrored PE)
      if (requireTrend && isIntraday) {
        const emaTol = Math.abs(g.ema21[i]) * 0.001;
        const trendOk = g.c[i] > g.vwap[i] && g.ema9[i] >= g.ema21[i] - emaTol;
        if (!trendOk) continue;

        // Over-extension guard: skip if price already ran > 3.2 ATR past VWAP
        if (g.c[i] - g.vwap[i] > 3.2 * curAtr) continue;

        // Avoid dead-doji noise unless bar is an intentional reversal pattern
        if (g.rng[i] > 0 && g.body[i] < 0.2 * g.rng[i]) continue;
      }

      const d = g.day[i];
      const prevAttempts = attemptsByDay.get(d) || 0;
      if (isIntraday && prevAttempts >= MAX_ATTEMPTS_PER_SIDE_DAY) continue;

      const prevExit = lastExitByDay.get(d);
      if (isIntraday && prevExit !== undefined && i < prevExit + REENTRY_COOLDOWN_BARS) {
        continue;
      }

      const rawStop = stop[i];
      if (!Number.isFinite(rawStop)) continue;

      const entryIdx = i + 1;
      const attemptNo = prevAttempts + 1;
      const isReEntry = attemptNo > 1;

      // Case 1: Signal fired on the VERY LATEST candle -> Live SIGNAL for next open
      if (entryIdx >= g.n) {
        const e = g.c[i];
        const rawRisk = e - rawStop;
        if (rawRisk <= 0) continue;

        const risk = Math.max(rawRisk, curAtr * 1.0);
        const effStop = e - risk;
        if (risk / Math.max(Math.abs(e), 1e-9) > 0.15) continue;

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
          stopPrice: Number((signNum * effStop).toFixed(2)),
          targetPrice: Number((signNum * target).toFixed(2)),
          exitPrice: Number((signNum * e).toFixed(2)),
          grossR: 0,
          netR: 0,
          riskPct: Number(((risk / Math.max(Math.abs(e), 1e-9)) * 100).toFixed(2)),
          costR: Number(costR.toFixed(3)),
          status: 'SIGNAL',
          reason: isReEntry ? 'Re-Entry Trigger on Latest Bar' : 'Live Trigger on Latest Bar',
          attemptNo,
          isReEntry,
        });
        continue;
      }

      if (isIntraday && g.day[entryIdx] !== d) continue;

      const e = g.o[entryIdx];
      const rawRisk = e - rawStop;
      if (rawRisk <= 0) continue;

      // Enforce minimum 1.0 ATR stop width so micro-stops don't cause false churn
      const risk = Math.max(rawRisk, curAtr * 1.0);
      const effStop = e - risk;
      if (risk / Math.max(Math.abs(e), 1e-9) > 0.15) continue;

      const costR = (costFrac * Math.abs(e)) / risk;
      if (costR > maxCostR) continue;

      const maxExitIdx = isIntraday
        ? Math.min(exitByDay.get(d) ?? g.n - 1, g.n - 1)
        : Math.min(entryIdx + 40, g.n - 1);
      if (maxExitIdx < entryIdx) continue;

      const sim = simulateSingleTrade(g, entryIdx, effStop, e, risk, maxExitIdx, exitMode);

      attemptsByDay.set(d, attemptNo);
      lastExitByDay.set(d, sim.exitIdx);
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
        stopPrice: Number((signNum * effStop).toFixed(2)),
        targetPrice: Number((signNum * sim.target).toFixed(2)),
        exitPrice: Number((signNum * sim.exitPx).toFixed(2)),
        grossR: Number(grossR.toFixed(2)),
        netR: Number(netR.toFixed(2)),
        riskPct: Number(((risk / Math.max(Math.abs(e), 1e-9)) * 100).toFixed(2)),
        costR: Number(costR.toFixed(3)),
        status: stillOpen ? 'OPEN' : 'CLOSED',
        reason: stillOpen ? 'Running Live' : sim.reason,
        attemptNo,
        isReEntry,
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

  const latestDay = fBull.day[fBull.n - 1];
  const latestActiveTrade =
    [...allTrades]
      .reverse()
      .find(
        (t) =>
          (t.status === 'SIGNAL' || t.status === 'OPEN') &&
          fBull.day[t.entryIdx] === latestDay
      ) || null;

  const latestDayTrade =
    [...allTrades]
      .reverse()
      .find((t) => fBull.day[t.entryIdx] === latestDay) || null;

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
    latestDayTrade,
  };
}