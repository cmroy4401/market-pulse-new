// src/ai-agents/selfImprovementAgent.ts
import {
  buildFeatures,
  FeatureFrame,
  LabCandle,
  mirrorCandles,
} from '../strategies/featureBuilder';
import {
  ALL_INTRADAY_STRATEGIES,
  ALL_SWING_STRATEGIES,
} from '../strategies/autoStrategySelector';
import type { StrategyFn } from '../strategies/intraday/breakoutStrategies';
import {
  BacktestTrade,
  ExitMode,
  runStrategyBacktest,
  StrategyBacktestReport,
} from '../strategies/walkForwardBacktester';

export interface ExperimentRow {
  version: string; // v1.0, v1.1, v1.2, v2.0, v2.1
  change: string;
  tradesCount: number;
  winRate: number;
  totalR: number;
  maxDrawdownR: number;
  status: 'BASELINE' | 'PROMOTED' | 'REJECTED';
}

export interface AgentEventLogItem {
  id: string;
  timeIst: string;
  type: 'SIGNAL' | 'DIAGNOSIS' | 'EXPERIMENT' | 'PROMOTED' | 'REVERTED';
  symbol: string;
  detail: string;
}

export interface SelfImprovementReport {
  agent: 'EVOLVE';
  symbol: string;
  baseStrategy: string;
  activeVersion: string; // e.g., "v2.1" or "v1.0"
  promoted: boolean;
  diagnosis: string;
  hypothesis: string;
  baseReport: StrategyBacktestReport | null;
  activeReport: StrategyBacktestReport | null;
  /** Live active BUY CE / BUY PE trade AFTER applying the promoted v2.1 safety filters */
  validatedActiveTrade: BacktestTrade | null;
  experiments: ExperimentRow[];
  summary: string;
}

const EXP_STORAGE_KEY = 'sp_self_improve_experiments_v1';
const EVENT_LOG_KEY = 'sp_agent_event_timeline_v1';
const MEMO_CACHE = new Map<string, SelfImprovementReport>();

const fmtIstClock = () =>
  new Date().toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

export function getAgentEventTimeline(): AgentEventLogItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(EVENT_LOG_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function pushAgentEventLog(
  type: AgentEventLogItem['type'],
  symbol: string,
  detail: string
) {
  if (typeof window === 'undefined') return;
  try {
    const cur = getAgentEventTimeline();
    const top = cur[0];
    // Avoid duplicate spam for identical event in consecutive updates
    if (top && top.symbol === symbol && top.type === type && top.detail === detail) {
      return;
    }
    const next: AgentEventLogItem[] = [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timeIst: fmtIstClock(),
        type,
        symbol,
        detail,
      },
      ...cur,
    ].slice(0, 60);
    localStorage.setItem(EVENT_LOG_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function getStoredExperiments(): Record<string, ExperimentRow[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(EXP_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveExperimentTable(key: string, rows: ExperimentRow[]) {
  if (typeof window === 'undefined') return;
  try {
    const all = getStoredExperiments();
    all[key] = rows.slice(0, 12); // per-symbol max 12 experiment rows
    const keys = Object.keys(all);
    // Max 25 symbols — oldest keys first (Object.keys insertion order)
    if (keys.length > 25) {
      for (const k of keys.slice(0, keys.length - 25)) delete all[k];
    }
    localStorage.setItem(EXP_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}

function wrapStrategyFilter(
  baseFn: StrategyFn,
  predicate: (f: FeatureFrame, i: number) => boolean
): StrategyFn {
  return (f: FeatureFrame) => {
    const { signal, stop } = baseFn(f);
    return {
      signal: signal.map((s, i) => s && predicate(f, i)),
      stop,
    };
  };
}

function diagnoseFailures(
  baseReport: StrategyBacktestReport,
  fBull: FeatureFrame
): { diagnosis: string; hypothesis: string } {
  const losses = baseReport.trades.filter((t) => t.status === 'CLOSED' && t.netR < 0);
  if (losses.length === 0) {
    return {
      diagnosis: 'No closed losses in current sample — checking if volatility/trend guard improves R',
      hypothesis: 'Test ATR + EMA/ADX filter to ensure robustness against chop',
    };
  }

  let highVolCount = 0;
  let lateCount = 0;
  let weakTrendCount = 0;

  for (const t of losses) {
    const i = Math.max(0, Math.min(fBull.n - 1, t.entryIdx - 1));
    const atrPct = fBull.c[i] !== 0 ? Math.abs(fBull.atr[i] / fBull.c[i]) : 0;
    if (atrPct >= 0.0085) highVolCount++;
    if (fBull.mins[i] > 810) lateCount++; // After 13:30 IST
    if (fBull.adx[i] < 18) weakTrendCount++;
  }

  if (highVolCount >= lateCount && highVolCount >= weakTrendCount && highVolCount > 0) {
    return {
      diagnosis: `Underperforms in high volatility (${highVolCount}/${losses.length} losses during ATR spikes)`,
      hypothesis: 'Add ATR volatility ceiling filter to avoid wide stop-outs',
    };
  }
  if (lateCount >= weakTrendCount && lateCount > 0) {
    return {
      diagnosis: `Late-session decay (${lateCount}/${losses.length} losses triggered after 13:30 IST)`,
      hypothesis: 'Block late entries after 13:30 IST (keep morning/midday momentum)',
    };
  }
  if (weakTrendCount > 0) {
    return {
      diagnosis: `Sideways chop losses (${weakTrendCount}/${losses.length} losses with ADX < 18)`,
      hypothesis: 'Add EMA9/21 + ADX > 18 trend filter before triggering options',
    };
  }

  return {
    diagnosis: `${losses.length} stop-outs detected across mixed market regimes`,
    hypothesis: 'Test combined ATR + Trend + Session cutoff (v2.1)',
  };
}

/**
 * AGENT 10 (CONTROLLED 7-STEP SELF-IMPROVEMENT LOOP):
 * 1. Observe -> 2. Diagnose -> 3. Hypothesize -> 4. Experiment (v1.1..v2.1)
 * -> 5. Validate -> 6. Keep or Revert -> 7. Store & Learn
 */
export function runSelfImprovementAgent(params: {
  symbol: string;
  candles: LabCandle[];
  baseReport: StrategyBacktestReport | null;
  mode?: 'intraday' | 'swing';
  tfMin?: number;
  exitMode?: ExitMode;
}): SelfImprovementReport {
  const sym = params.symbol.toUpperCase().trim();
  const mode = params.mode ?? 'intraday';
  const tfMin = params.tfMin ?? (mode === 'swing' ? 1440 : 5);
  const exitMode: ExitMode = params.exitMode ?? (mode === 'swing' ? 'rr3' : 'rr2');
  const pool = mode === 'swing' ? ALL_SWING_STRATEGIES : ALL_INTRADAY_STRATEGIES;
  const base = params.baseReport;

  if (!base || !pool[base.strategy] || params.candles.length < 25) {
    return {
      agent: 'EVOLVE',
      symbol: sym,
      baseStrategy: base?.strategy || 'None',
      activeVersion: 'v1.0',
      promoted: false,
      diagnosis: 'Observing live candle data (minimum 25 bars needed for v2.1 evolution)',
      hypothesis: 'Using baseline v1.0 rules safely',
      baseReport: base,
      activeReport: base,
      validatedActiveTrade: base?.latestActiveTrade ?? null,
      experiments: [],
      summary: 'v1.0 Baseline active (awaiting 25+ candles for v2.1 validation)',
    };
  }

  const lastBarT = params.candles[params.candles.length - 1]?.time || 0;
  const memoKey = `${sym}|${mode}|${tfMin}|${exitMode}|${base.strategy}|${params.candles.length}|${lastBarT}`;
  const cached = MEMO_CACHE.get(memoKey);
  if (cached) return cached;

  const baseFn = pool[base.strategy];
  const fBull = buildFeatures(params.candles, tfMin, 1);
  const fBear = buildFeatures(mirrorCandles(params.candles), tfMin, -1);

  // Step 1 & 2: Observe & Diagnose failure patterns on v1.0
  const { diagnosis, hypothesis } = diagnoseFailures(base, fBull);

  // Step 3 & 4: Define Hypothesis Versions (v1.1 -> v2.1)
  const variants: Array<{ version: string; change: string; fn: StrategyFn }> = [
    {
      version: 'v1.1',
      change: 'Add ATR Volatility Filter',
      fn: wrapStrategyFilter(
        baseFn,
        (f, i) => Math.abs(f.atr[i] / Math.max(Math.abs(f.c[i]), 1e-9)) < 0.011
      ),
    },
    {
      version: 'v1.2',
      change: 'Add 13:30 IST Time Cutoff',
      fn: wrapStrategyFilter(
        baseFn,
        (f, i) => mode === 'swing' || f.mins[i] <= 810
      ),
    },
    {
      version: 'v2.0',
      change: 'Add EMA9/21 + ADX>18 Filter',
      fn: wrapStrategyFilter(
        baseFn,
        (f, i) => f.ema9[i] >= f.ema21[i] * 0.999 && f.adx[i] >= 18
      ),
    },
    {
      version: 'v2.1',
      change: 'ATR + Trend + Session Guard',
      fn: wrapStrategyFilter(
        baseFn,
        (f, i) =>
          Math.abs(f.atr[i] / Math.max(Math.abs(f.c[i]), 1e-9)) < 0.011 &&
          f.ema9[i] >= f.ema21[i] * 0.999 &&
          (mode === 'swing' || f.mins[i] <= 810)
      ),
    },
  ];

  const experiments: ExperimentRow[] = [
    {
      version: 'v1.0',
      change: 'Base Strategy',
      tradesCount: base.closedCount,
      winRate: base.winRate,
      totalR: base.totalR,
      maxDrawdownR: base.maxDrawdownR,
      status: 'BASELINE',
    },
  ];

  let bestVersion = 'v1.0';
  let bestReport: StrategyBacktestReport = base;
  let promoted = false;

  // Step 5 & 6: Validate every variant & Keep ONLY if strictly better than v1.0
  for (const v of variants) {
    const rep = runStrategyBacktest(sym, `${base.strategy} (${v.version})`, v.fn, fBull, fBear, {
      isIntraday: mode === 'intraday',
      exitMode,
      maxCostR: 0.25,
      requireTrendAlignment: mode === 'intraday',
    });

    const hasSample = rep.closedCount >= Math.max(2, Math.floor(base.closedCount * 0.5));
    const beatsTotalR = rep.totalR > bestReport.totalR + 0.15;
    const beatsDdWithProfit =
      rep.totalR >= bestReport.totalR - 0.05 &&
      rep.totalR > 0 &&
      rep.maxDrawdownR < bestReport.maxDrawdownR - 0.3;

    const isImprovement = hasSample && (beatsTotalR || beatsDdWithProfit);

    experiments.push({
      version: v.version,
      change: v.change,
      tradesCount: rep.closedCount,
      winRate: rep.winRate,
      totalR: rep.totalR,
      maxDrawdownR: rep.maxDrawdownR,
      status: isImprovement ? 'PROMOTED' : 'REJECTED',
    });

    if (isImprovement) {
      bestVersion = v.version;
      bestReport = rep;
      promoted = true;
    }
  }

  // Ensure only the final winning version carries PROMOTED badge in table
  if (promoted) {
    for (const row of experiments) {
      if (row.version !== bestVersion && row.status === 'PROMOTED') {
        row.status = 'REJECTED';
      }
    }
  }

  // Step 7: Store & Learn (Save Experiment Table & Event Log)
  saveExperimentTable(`${sym}:${base.strategy}`, experiments);

  if (promoted) {
    pushAgentEventLog(
      'PROMOTED',
      sym,
      `Promoted ${base.strategy} ${bestVersion} (${bestReport.totalR >= 0 ? '+' : ''}${bestReport.totalR}R vs v1.0 ${base.totalR >= 0 ? '+' : ''}${base.totalR}R)`
    );
  } else if (base.latestActiveTrade) {
    pushAgentEventLog(
      'SIGNAL',
      sym,
      `Signal ${base.latestActiveTrade.side} via ${base.strategy} v1.0 (${base.winRate}% win)`
    );
  }

  const summary = promoted
    ? `Promoted ${bestVersion} (${experiments.find((e) => e.version === bestVersion)?.change}): ${
        bestReport.totalR >= 0 ? '+' : ''
      }${bestReport.totalR}R vs v1.0 ${base.totalR >= 0 ? '+' : ''}${base.totalR}R`
    : `Kept v1.0 Baseline (${base.totalR >= 0 ? '+' : ''}${base.totalR}R) — candidate tweaks reverted`;

  const result: SelfImprovementReport = {
    agent: 'EVOLVE',
    symbol: sym,
    baseStrategy: base.strategy,
    activeVersion: bestVersion,
    promoted,
    diagnosis,
    hypothesis,
    baseReport: base,
    activeReport: bestReport,
    validatedActiveTrade: bestReport.latestActiveTrade ?? base.latestActiveTrade ?? null,
    experiments,
    summary,
  };

  if (MEMO_CACHE.size > 150) MEMO_CACHE.clear();
  MEMO_CACHE.set(memoKey, result);
  return result;
}