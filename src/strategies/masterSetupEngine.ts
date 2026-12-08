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
  /** Fields used by IntradayBooster & OptionSetupCard */
  autoPickedStrategy: string;
  strategyVersion: string;
  strategyWinRate: number;
  strategyNetR: number;
  strategyGatesPassed: number;
  optionContractLabel: string;
  optionLotSize: number;
  optionCapitalInr: number;
  optionMaxRiskInr: number;
  aiVerdictHeadline: string;
  aiConfidencePct: number;
  isLiveOptionPremium: boolean;
  /** Optional extended metadata from multi-strategy engine */
  autoStrategyName?: string;
  strategiesTested?: number;
  strategiesPassed?: number;
  strategiesFailed?: number;
  winRate?: number;
  netR?: number;
  walkForwardLabel?: string;
  optionPlan?: OptionBuyingPlan;
  topReports?: StrategyBacktestReport[];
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

function calcDisplacement(q: Quote): number {
  const open = q.open || q.prevClose || q.ltp;
  if (!(open > 0) || !(q.ltp > 0)) return 0;
  const fromOpenPct = ((q.ltp - open) / open) * 100;
  const dayRangePct = Math.max(0.6, ((q.high - q.low) / open) * 100);
  return Number((fromOpenPct / Math.max(1.2, dayRangePct * 0.6)).toFixed(2));
}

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

    const selection = autoSelectBestStrategy(sym, candles, {
      mode: 'intraday',
      tfMin: 5,
      exitMode: 'rr2',
    });

    const activeTrade = selection.activeTrade;
    const bestStrat = selection.bestStrategy;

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

      const spotRiskPts = activeT
        ? Math.abs(activeT.entryPrice - activeT.stopPrice)
        : undefined;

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

      const entryPrice =
        existing?.entryPrice && existing.entryPrice > 0.5 && stage !== 'WAITING_RETEST'
          ? existing.entryPrice
          : optionPlan.entryPremium;

      const sl =
        existing?.stopLoss && existing.stopLoss > 0 && stage !== 'WAITING_RETEST'
          ? existing.stopLoss
          : optionPlan.stopLossPremium;

      const t1 =
        existing?.target1 && existing.target1 > 0 && stage !== 'WAITING_RETEST'
          ? existing.target1
          : optionPlan.target1Premium;

      const t2 =
        existing?.target2 && existing.target2 > 0 && stage !== 'WAITING_RETEST'
          ? existing.target2
          : optionPlan.target2Premium;

      const t3 =
        existing?.target3 && existing.target3 > 0 && stage !== 'WAITING_RETEST'
          ? existing.target3
          : optionPlan.target3Premium;

      const livePremNow =
        side === 'CE' ? liveAtm?.ceLtp ?? 0 : liveAtm?.peLtp ?? 0;
      const markPrice = livePremNow > 0.5 ? livePremNow : optionPlan.entryPremium;

      const riskUnit = Math.max(0.5, entryPrice - sl);
      const diff = markPrice - entryPrice;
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
      const wfPassed = best?.walkForwardPassed ?? 0;
      const wfLabel = best ? `${wfPassed}/${best.walkForwardTotal} WF` : 'Live Scan';
      const gatesPassed = best ? Math.min(5, (best.passed ? 4 : 2) + (wfPassed >= 2 ? 1 : 0)) : 2;
      const confidence = Math.max(
        40,
        Math.min(95, Math.round(50 + (c.isLiveTriggered ? 20 : 0) + (best?.passed ? 15 : 0) + wfPassed * 3))
      );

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
        autoPickedStrategy: autoStratName,
        strategyVersion: 'v1.0',
        strategyWinRate: winRate,
        strategyNetR: netR,
        strategyGatesPassed: gatesPassed,
        optionContractLabel: optionPlan.contractLabel,
        optionLotSize: optionPlan.lotSize,
        optionCapitalInr: optionPlan.capitalPerLot,
        optionMaxRiskInr: optionPlan.maxRiskPerLot,
        aiVerdictHeadline:
          stage === 'TRIGGERED'
            ? side === 'CE'
              ? '▲ BUY CE'
              : '▼ BUY PE'
            : '⏸ WATCHING',
        aiConfidencePct: confidence,
        isLiveOptionPremium: optionPlan.isLivePremium,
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