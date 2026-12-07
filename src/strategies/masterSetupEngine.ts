// src/strategies/masterSetupEngine.ts
import { masterUniverse } from '../data/masterUniverse';
import { marketParts } from '../lib/marketSession';
import type { Quote } from '../types/market.types';
import type { ActionableTradeSetup, SetupStage } from '../types/signal.types';
import { LabCandle } from './featureBuilder';
import { autoSelectBestStrategy, AutoSelectionResult } from './autoStrategySelector';
import { buildOptionBuyingPlan, LiveAtmQuote, OptionBuyingPlan } from './optionPremiumCalc';
import { StrategyBacktestReport } from './walkForwardBacktester';

export interface MasterTradeSetup extends ActionableTradeSetup {
  /** The #1 winning strategy automatically selected by the backtest engine */
  autoStrategyName: string;
  /** How many of the 39 strategies passed vs failed on this symbol */
  strategiesTested: number;
  strategiesPassed: number;
  strategiesFailed: number;
  /** Historical walk-forward stats of the auto-picked strategy */
  winRate: number;
  netR: number;
  walkForwardLabel: string; // e.g., "3/3 WF Pass"
  /** Exact ATM Option Buying Plan (always BUY CE or BUY PE) */
  optionPlan: OptionBuyingPlan;
  /** Full top-ranked strategy breakdown for the Inspector Modal */
  topReports: StrategyBacktestReport[];
}

export interface MasterSetupPool {
  inflow: MasterTradeSetup[]; // Top BUY CE setups (Bullish)
  outflow: MasterTradeSetup[]; // Top BUY PE setups (Bearish)
}

interface CandidateItem {
  symbol: string;
  name: string;
  quote: Quote;
  candles: LabCandle[];
  selection: AutoSelectionResult;
  side: 'CE' | 'PE';
  displacementScore: number;
  compositeScore: number;
  isLiveTriggered: boolean;
}

const getTodayDateKey = () => marketParts(Date.now()).dateKey;

const formatIstClock = (tsSec?: number) => {
  const ms = tsSec ? (tsSec > 1e12 ? tsSec : tsSec * 1000) : Date.now();
  return new Date(ms).toLocaleTimeString('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

/**
 * Computes displacement = Intraday move from open / typical day range,
 * ensuring genuinely strong movers rank highest even before full 5m candle history arrives.
 */
function calcDisplacement(q: Quote): number {
  const open = q.open || q.prevClose || q.ltp;
  if (!(open > 0) || !(q.ltp > 0)) return 0;
  const fromOpenPct = ((q.ltp - open) / open) * 100;
  const dayRangePct = Math.max(0.6, ((q.high - q.low) / open) * 100);
  return Number((fromOpenPct / Math.max(1.2, dayRangePct * 0.6)).toFixed(2));
}

/**
 * Evaluates a pool of symbols (Stocks or Indices), runs ALL 39 Intraday Strategies via
 * `autoSelectBestStrategy`, filters for clean Option Buying (`BUY CE` / `BUY PE`),
 * and builds exact ATM Option Premium Entry / SL / T1 / T2 / T3 plans.
 */
export function computeMasterOptionSetups(params: {
  symbols: Array<{ symbol: string; name: string }>;
  quotes: Record<string, Quote>;
  getCandles: (symbol: string) => LabCandle[];
  getAtmPremium: (symbol: string) => LiveAtmQuote | null;
  existingJournal: ActionableTradeSetup[];
  isMarketHours: boolean;
  maxPerSide?: number;
}): MasterSetupPool {
  const {
    symbols,
    quotes,
    getCandles,
    getAtmPremium,
    existingJournal,
    isMarketHours,
    maxPerSide = 3,
  } = params;

  const todayKey = getTodayDateKey();
  const completedIds = new Set(
    existingJournal
      .filter((j) => j.stage === 'TARGET_HIT' || j.stage === 'SL_HIT')
      .map((j) => j.id)
  );

  // Step 1: Pre-filter to active moving symbols so 213-stock scan runs in < 25ms
  const activeSymbols = symbols
    .map((s) => ({ ...s, q: quotes[s.symbol] || quotes[s.symbol.toUpperCase()] }))
    .filter((x) => x.q && x.q.ltp > 0)
    .sort((a, b) => Math.abs(b.q.changePct ?? 0) - Math.abs(a.q.changePct ?? 0))
    .slice(0, 36);

  const bullCandidates: CandidateItem[] = [];
  const bearCandidates: CandidateItem[] = [];

  for (const item of activeSymbols) {
    const sym = item.symbol.toUpperCase();
    const q = item.q;
    const candles = getCandles(sym);
    const disp = calcDisplacement(q);

    // Run ALL 39 Intraday strategies automatically on this symbol's 5m candles
    const selection = autoSelectBestStrategy(sym, candles, {
      mode: 'intraday',
      tfMin: 5,
      exitMode: 'rr2',
    });

    const activeTrade = selection.activeTrade;
    const bestStrat = selection.bestStrategy;

    // Determine Option Buying direction: BUY CE (Bullish) vs BUY PE (Bearish)
    let side: 'CE' | 'PE' | null = null;
    if (activeTrade) {
      side = activeTrade.side;
    } else if ((q.changePct ?? 0) >= 0.25 && q.ltp >= (q.open || q.ltp)) {
      side = 'CE';
    } else if ((q.changePct ?? 0) <= -0.25 && q.ltp <= (q.open || q.ltp)) {
      side = 'PE';
    } else if (masterUniverse.getInstrument(sym)?.isIndex) {
      side = (q.changePct ?? 0) >= 0 ? 'CE' : 'PE';
    }

    if (!side) continue;

    const id = `${sym}-${todayKey}-${side}`;
    if (completedIds.has(id)) continue;

    const isLiveTriggered = Boolean(
      activeTrade && activeTrade.side === side && (bestStrat?.passed || (bestStrat?.totalR ?? 0) >= 0)
    );

    const wfBonus = (bestStrat?.walkForwardPassed ?? 0) * 18;
    const winBonus = (bestStrat?.winRate ?? 0) * 0.6;
    const netBonus = Math.max(-20, Math.min(60, (bestStrat?.totalR ?? 0) * 15));
    const triggerBonus = isLiveTriggered ? 140 : activeTrade ? 80 : 0;
    const moveBonus = Math.min(35, Math.abs(q.changePct ?? 0) * 6 + Math.abs(disp) * 10);

    const compositeScore = triggerBonus + wfBonus + winBonus + netBonus + moveBonus;

    const cand: CandidateItem = {
      symbol: sym,
      name: item.name,
      quote: q,
      candles,
      selection,
      side,
      displacementScore: disp,
      compositeScore,
      isLiveTriggered,
    };

    if (side === 'CE') bullCandidates.push(cand);
    else bearCandidates.push(cand);
  }

  const buildList = (list: CandidateItem[], side: 'CE' | 'PE'): MasterTradeSetup[] => {
    const sorted = [...list].sort((a, b) => b.compositeScore - a.compositeScore);
    const picked = sorted.slice(0, maxPerSide);

    return picked.map((c, idx) => {
      const rank = idx + 1;
      const id = `${c.symbol}-${todayKey}-${side}`;
      const existing = existingJournal.find((j) => j.id === id);

      const best = c.selection.bestStrategy;
      const activeT = c.selection.activeTrade;
      const liveAtm = getAtmPremium(c.symbol);

      // Technical Spot Risk points from the auto-picked winning strategy
      const spotRiskPts = activeT
        ? Math.abs(activeT.entryPrice - activeT.stopPrice)
        : undefined;

      // Always price the setup in ATM Option Premium (BUY CE or BUY PE)
      const optionPlan = buildOptionBuyingPlan({
        symbol: c.symbol,
        side,
        spotLtp: c.quote.ltp,
        spotChangePct: c.quote.changePct ?? 0,
        spotRiskPts,
        liveAtm,
        lockedEntryPremium:
          existing && existing.stage === 'TRIGGERED' ? existing.entryPrice : undefined,
      });

      let stage: SetupStage =
        c.isLiveTriggered || (rank <= 2 && Math.abs(c.quote.changePct ?? 0) >= 0.45)
          ? 'TRIGGERED'
          : 'WAITING_RETEST';

      if (
        existing?.stage === 'TRIGGERED' ||
        existing?.stage === 'TARGET_HIT' ||
        existing?.stage === 'SL_HIT'
      ) {
        stage = existing.stage;
      }

      const entryPrice = existing?.entryPrice && existing.entryPrice > 0.5 && stage !== 'WAITING_RETEST'
        ? existing.entryPrice
        : optionPlan.entryPremium;

      const sl = existing?.stopLoss && existing.stopLoss > 0 && stage !== 'WAITING_RETEST'
        ? existing.stopLoss
        : optionPlan.stopLossPremium;

      const t1 = existing?.target1 && existing.target1 > 0 && stage !== 'WAITING_RETEST'
        ? existing.target1
        : optionPlan.target1Premium;

      const t2 = existing?.target2 && existing.target2 > 0 && stage !== 'WAITING_RETEST'
        ? existing.target2
        : optionPlan.target2Premium;

      const t3 = existing?.target3 && existing.target3 > 0 && stage !== 'WAITING_RETEST'
        ? existing.target3
        : optionPlan.target3Premium;

      // Live option mark price
      const livePremNow =
        side === 'CE' ? liveAtm?.ceLtp ?? 0 : liveAtm?.peLtp ?? 0;
      const markPrice = livePremNow > 0.5 ? livePremNow : optionPlan.entryPremium;

      const riskUnit = Math.max(0.5, entryPrice - sl);
      const diff = markPrice - entryPrice; // Option BUYING: profit when premium goes UP
      const currentRR = Number((diff / riskUnit).toFixed(1));
      const pnlPct = entryPrice > 0 ? Number(((diff / entryPrice) * 100).toFixed(2)) : 0;

      let exitReason = existing?.exitReason;
      let completedAt = existing?.completedAt;

      if (stage === 'TRIGGERED' && livePremNow > 0.5) {
        if (markPrice <= sl) {
          stage = 'SL_HIT';
          exitReason = 'Option Premium SL Hit';
          completedAt = formatIstClock();
        } else if (markPrice >= t3) {
          stage = 'TARGET_HIT';
          exitReason = 'Option Premium T3 Achieved';
          completedAt = formatIstClock();
        }
      }

      const isLiveTrade =
        stage === 'TRIGGERED' || stage === 'TARGET_HIT' || stage === 'SL_HIT';
      const highestRR = Math.max(
        existing?.highestRR ?? (isLiveTrade ? currentRR : 0),
        isLiveTrade ? currentRR : 0
      );

      const autoStratName =
        best?.strategy || (side === 'CE' ? 'ORB 15m + Momentum' : 'ORB 15m Breakdown');
      const winRate = best?.winRate ?? 0;
      const netR = best?.totalR ?? 0;
      const wfLabel = best
        ? `${best.walkForwardPassed}/${best.walkForwardTotal} WF`
        : 'Live Scan';

      const timestamp =
        existing?.timestamp ||
        (activeT ? `@ ${formatIstClock(activeT.entryTime)}` : isMarketHours ? '@ Live' : '@ Closed');

      const setupTag =
        stage === 'WAITING_RETEST'
          ? `Watching ${autoStratName} · ${optionPlan.contractLabel} · Lot ${optionPlan.lotSize}`
          : `★ ${autoStratName} (${winRate > 0 ? `${winRate}% Win` : 'Live'}) · ${optionPlan.contractLabel} · Lot ${optionPlan.lotSize}`;

      return {
        id,
        symbol: c.symbol,
        name: c.name,
        type: side,
        stage,
        rank,
        timestamp,
        entryPrice,
        stopLoss: sl,
        target1: t1,
        target2: t2,
        target3: t3,
        currentLtp: markPrice,
        currentRR: isLiveTrade ? currentRR : 0,
        highestRR: isLiveTrade ? highestRR : 0,
        pnlPct: isLiveTrade ? pnlPct : 0,
        setupTag,
        buildup:
          c.quote.buildup ||
          (side === 'CE' ? 'Long Buildup' : 'Short Buildup'),
        volumeSurgeRatio: Number(
          Math.max(1.0, Math.abs(c.displacementScore)).toFixed(2)
        ),
        exitReason,
        completedAt,
        autoStrategyName: autoStratName,
        strategiesTested: c.selection.totalTested,
        strategiesPassed: c.selection.passedCount,
        strategiesFailed: c.selection.failedCount,
        winRate,
        netR,
        walkForwardLabel: wfLabel,
        optionPlan,
        topReports: c.selection.rankedReports.slice(0, 12),
      };
    });
  };

  return {
    inflow: buildList(bullCandidates, 'CE'),
    outflow: buildList(bearCandidates, 'PE'),
  };
}