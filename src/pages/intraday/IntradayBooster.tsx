// src/pages/intraday/IntradayBooster.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../../data/instruments';
import { useMarketStore } from '../../store/useMarketStore';
import type { ConnectionStatus, Quote } from '../../types/market.types';
import { isMarketSessionTime, marketParts } from '../../lib/marketSession';
import type { SetupStage } from '../../types/signal.types';
import { signalEngine } from '../../services/signalEngine';
import { getStoredJournal, saveJournalRecord } from '../../services/journalDb';
import { upstoxFeed } from '../../services/upstoxFeed';
import { runAiTradingDesk } from '../../ai-agents/agentDeskCoordinator';
import { buildOptionBuyingPlan } from '../../strategies/optionPremiumCalc';
import type { MasterTradeSetup } from '../../strategies/masterSetupEngine';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { MoverEntry } from './MoverRowCard';
import { IntradayDesktop } from './IntradayDesktop';
import { IntradayMobile } from './IntradayMobile';
import { StrategyInspectorModal } from './StrategyInspectorModal';

export interface IntradayViewProps {
  totalTracked: number;
  topGainers: MoverEntry[];
  topLosers: MoverEntry[];
  maxGainerPct: number;
  maxLoserPct: number;
  topReadySetups: MasterTradeSetup[];
  institutionalSetups: { inflow: MasterTradeSetup[]; outflow: MasterTradeSetup[] };
  indexOptionSetups: { inflow: MasterTradeSetup[]; outflow: MasterTradeSetup[] };
  focus: string;
  isMarketOpen: boolean;
  connectionStatus: ConnectionStatus;
  lastTickAt: number | null;
  loading: boolean;
  onOpenStock: (symbol: string, name?: string) => void;
  onInspectAi: (symbol: string, name?: string, setup?: MasterTradeSetup) => void;
}

const CORE_INDEX_INFOS = TRACKED_INDICES.filter(
  (x) => x.symbol === 'NIFTY' || x.symbol === 'BANKNIFTY' || x.symbol === 'SENSEX'
);

const formatIstClock = (tsSecOrMs?: number): string => {
  const ms = tsSecOrMs
    ? tsSecOrMs > 1e12
      ? tsSecOrMs
      : tsSecOrMs * 1000
    : Date.now();
  const str = new Date(ms).toLocaleTimeString('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  return `@ ${str}`;
};

const hasRealClockTime = (ts?: string): boolean =>
  Boolean(ts && /\d{1,2}:\d{2}/.test(ts));

function useThrottledQuotes<T>(value: T, ms: number): T {
  const [held, setHeld] = useState(value);
  const last = useRef(0);
  const latest = useRef(value);
  latest.current = value;

  useEffect(() => {
    if (Object.is(value, held)) return undefined;
    const wait = Math.max(0, last.current + ms - Date.now());
    const timer = window.setTimeout(() => {
      last.current = Date.now();
      setHeld(latest.current);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [value, held, ms]);

  return held;
}

function buildAiSetupForSymbol(
  symbol: string,
  name: string,
  side: 'CE' | 'PE',
  quotes: Record<string, Quote>,
  todayStr: string,
  journalMap: Map<string, ReturnType<typeof getStoredJournal>[number]>,
  isIndexSymbol = false
): { setup: MasterTradeSetup; sortScore: number } | null {
  const quote = quotes[symbol];
  if (!quote || !(quote.ltp > 0)) return null;

  const id = `${symbol}-${todayStr}-${side}`;
  const candles = signalEngine.getCandles(symbol);
  const liveAtm = upstoxFeed.getAtmPremium(symbol);

  // First run unforced desk on indices so an index has ONE true dominant direction (CE or PE)
  const unforcedDesk = isIndexSymbol
    ? runAiTradingDesk({
        symbol,
        quotes,
        candles,
        liveAtm,
        mode: 'intraday',
        tfMin: 5,
        exitMode: 'rr2',
      })
    : null;

  // Then run side-specific desk so the card shows the #1 strategy for this column's side ('CE' or 'PE')
  const desk = runAiTradingDesk({
    symbol,
    quotes,
    candles,
    liveAtm,
    mode: 'intraday',
    tfMin: 5,
    exitMode: 'rr2',
    preferredSide: side,
  });

  const existing = journalMap.get(id);
  const { judge, scanner, evolve, backtest, risk } = desk;

  // Determine the symbol's dominant intraday direction so CE and PE never both show @ Running simultaneously
  const dominantSide: 'CE' | 'PE' = unforcedDesk
    ? unforcedDesk.judge.actionSide !== 'NONE'
      ? unforcedDesk.judge.actionSide
      : unforcedDesk.committee.winner !== 'SPLIT'
        ? unforcedDesk.committee.winner
        : (quote.changePct ?? 0) >= 0
          ? 'CE'
          : 'PE'
    : judge.actionSide !== 'NONE'
      ? judge.actionSide
      : (quote.changePct ?? 0) >= 0
        ? 'CE'
        : 'PE';

  const sideAlignedWithDominant = dominantSide === side;

  const activeTrade = evolve.validatedActiveTrade ?? scanner.selection.activeTrade;
  const lastDayTrade =
    evolve.activeReport?.latestDayTrade ?? scanner.selection.bestStrategy?.latestDayTrade ?? null;
  const matchingTrade =
    activeTrade && activeTrade.side === side
      ? activeTrade
      : lastDayTrade && lastDayTrade.side === side
        ? lastDayTrade
        : null;
  const hasTrigger = Boolean(matchingTrade);

  const spotRiskPts = matchingTrade
    ? Math.abs(matchingTrade.entryPrice - matchingTrade.stopPrice)
    : undefined;

  const optionPlan =
    desk.optionPlan.side === side
      ? desk.optionPlan
      : buildOptionBuyingPlan({
          symbol,
          side,
          spotLtp: Math.max(1, quote.ltp),
          spotChangePct: quote.changePct ?? 0,
          spotRiskPts,
          liveAtm,
        });

  // Only valid option premium records in journal are reused (ignore old spot-price records)
  const validExisting =
    existing &&
    existing.entryPrice > 0.5 &&
    existing.entryPrice < optionPlan.entryPremium * 2.4 &&
    existing.stopLoss < existing.entryPrice
      ? existing
      : undefined;

  let stage: SetupStage = 'WAITING_RETEST';
  if (
    sideAlignedWithDominant &&
    (judge.verdict === 'BUY_CE_FULL' ||
      judge.verdict === 'BUY_PE_FULL' ||
      (hasTrigger && backtest.status !== 'FAIL') ||
      (!isIndexSymbol && Math.abs(quote.changePct ?? 0) >= 1.5 && judge.confidencePct >= 55))
  ) {
    stage = 'TRIGGERED';
  } else if (
    validExisting?.stage === 'TRIGGERED' &&
    sideAlignedWithDominant
  ) {
    stage = 'TRIGGERED';
  }

  const entryPrice =
    validExisting?.entryPrice && stage !== 'WAITING_RETEST'
      ? validExisting.entryPrice
      : optionPlan.entryPremium;
  const sl =
    validExisting?.stopLoss && stage !== 'WAITING_RETEST'
      ? validExisting.stopLoss
      : optionPlan.stopLossPremium;
  const t1 =
    validExisting?.target1 && stage !== 'WAITING_RETEST'
      ? validExisting.target1
      : optionPlan.target1Premium;
  const t2 =
    validExisting?.target2 && stage !== 'WAITING_RETEST'
      ? validExisting.target2
      : optionPlan.target2Premium;
  const t3 =
    validExisting?.target3 && stage !== 'WAITING_RETEST'
      ? validExisting.target3
      : optionPlan.target3Premium;

  const liveSideLtp =
    liveAtm && (side === 'CE' ? liveAtm.ceLtp : liveAtm.peLtp) > 0.5
      ? side === 'CE'
        ? liveAtm.ceLtp
        : liveAtm.peLtp
      : 0;
  const markPrice = liveSideLtp > 0.5 ? liveSideLtp : entryPrice;

  const riskUnit = Math.max(0.05, Math.abs(entryPrice - sl));
  const diff = markPrice - entryPrice;
  const currentRR = Number((diff / riskUnit).toFixed(1));
  const pnlPct = entryPrice > 0 ? Number(((diff / entryPrice) * 100).toFixed(2)) : 0;

  let exitReason = validExisting?.exitReason;
  let completedAt = validExisting?.completedAt;
  if (stage === 'TRIGGERED' && liveSideLtp > 0.5 && validExisting) {
    const nowClock = () =>
      new Date().toLocaleTimeString('en-US', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    if (markPrice <= sl) {
      stage = 'SL_HIT';
      exitReason = 'Option SL Hit';
      completedAt = completedAt || nowClock();
    } else if (markPrice >= t3) {
      stage = 'TARGET_HIT';
      exitReason = 'Option T3 Achieved';
      completedAt = completedAt || nowClock();
    }
  }

  const confirmedAt = signalEngine.getConfirmedTime(`${symbol}-${side}`);
  const tradeClock = matchingTrade?.entryTime ? formatIstClock(matchingTrade.entryTime) : null;

  let timestamp = '@ Watching';
  if (stage !== 'WAITING_RETEST') {
    if (tradeClock) {
      timestamp = tradeClock;
    } else if (hasRealClockTime(validExisting?.timestamp)) {
      timestamp = validExisting!.timestamp;
    } else if (hasRealClockTime(confirmedAt)) {
      timestamp = confirmedAt!;
    } else {
      timestamp = formatIstClock(Date.now());
    }
    if (hasRealClockTime(timestamp)) {
      signalEngine.setConfirmedTime(`${symbol}-${side}`, timestamp);
    }
  }

  const isLiveTrade = stage === 'TRIGGERED' || stage === 'TARGET_HIT' || stage === 'SL_HIT';
  const highestRR = Math.max(
    validExisting?.highestRR ?? (isLiveTrade ? currentRR : 0),
    isLiveTrade ? currentRR : 0
  );

  const setup: MasterTradeSetup = {
    id,
    symbol,
    name,
    type: side,
    stage,
    rank: 1,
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
    setupTag: `${evolve.baseStrategy} (${evolve.activeVersion}) · ${judge.headline}`,
    buildup: desk.scanner.selection.bestStrategy ? desk.flow.summary : 'Neutral',
    volumeSurgeRatio: quote.volumeSurgeRatio ?? 1.0,
    exitReason,
    completedAt,
    autoPickedStrategy: evolve.baseStrategy,
    strategyVersion: evolve.activeVersion,
    strategyWinRate: backtest.winRate,
    strategyNetR: backtest.totalR,
    strategyGatesPassed: backtest.gatesPassed,
    optionContractLabel: optionPlan.contractLabel,
    optionLotSize: optionPlan.lotSize,
    optionCapitalInr: optionPlan.capitalPerLot || risk.capitalRequiredInr,
    optionMaxRiskInr: optionPlan.maxRiskPerLot || risk.maxLossInr,
    aiVerdictHeadline: judge.headline,
    aiConfidencePct: judge.confidencePct,
    isLiveOptionPremium: optionPlan.isLivePremium,
    autoStrategyName: evolve.baseStrategy,
    strategiesTested: scanner.totalTested,
    strategiesPassed: scanner.passedCount,
    strategiesFailed: scanner.failedCount,
    winRate: backtest.winRate,
    netR: backtest.totalR,
    walkForwardLabel: backtest.walkForwardLabel,
    optionPlan,
    topReports: scanner.selection.rankedReports.slice(0, 12),
  };

  const triggerWeight = stage === 'TRIGGERED' ? 220 : hasTrigger ? 90 : 0;
  const sortScore =
    triggerWeight +
    (sideAlignedWithDominant ? 80 : 0) +
    judge.confidencePct +
    backtest.winRate * 0.4 +
    Math.min(35, Math.abs(quote.changePct ?? 0) * 6);

  return { setup, sortScore };
}

export const IntradayBooster: React.FC = () => {
  const isMobile = useMediaQuery('(max-width: 768px)');
  const rawQuotes = useMarketStore((s) => s.quotes);
  const quotes = useThrottledQuotes(rawQuotes, 1500);
  const focus = useMarketStore((s) => s.focus);
  const setFocus = useMarketStore((s) => s.setFocus);
  const openChart = useMarketStore((s) => s.openChart);
  const connectionStatus = useMarketStore((s) => s.connectionStatus);
  const lastTickAt = useMarketStore((s) => s.lastTickAt);
  const [seedVersion, setSeedVersion] = useState(0);

  const [inspectorTarget, setInspectorTarget] = useState<{
    symbol: string;
    name?: string;
    setup?: MasterTradeSetup | null;
  } | null>(null);

  const { topGainers, topLosers, bullCandidates, bearCandidates, maxGainerPct, maxLoserPct } =
    useMemo(() => {
      const activeList: MoverEntry[] = [];
      for (const stock of TRACKED_STOCKS) {
        const q = quotes[stock.symbol];
        if (q && q.ltp > 0) activeList.push({ item: stock, quote: q });
      }
      if (activeList.length === 0) {
        return {
          topGainers: [],
          topLosers: [],
          bullCandidates: [],
          bearCandidates: [],
          maxGainerPct: 1,
          maxLoserPct: 1,
        };
      }

      const allGainers = [...activeList]
        .filter((x) => (x.quote.changePct ?? 0) >= 0)
        .sort((a, b) => (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0));

      const allLosers = [...activeList]
        .filter((x) => (x.quote.changePct ?? 0) < 0)
        .sort((a, b) => (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0));

      const gainers = allGainers.slice(0, 5);
      const losers = allLosers.slice(0, 5);

      const maxG = gainers.length
        ? Math.max(...gainers.map((g) => Math.abs(g.quote.changePct ?? 0)), 0.01)
        : 1;
      const maxL = losers.length
        ? Math.max(...losers.map((l) => Math.abs(l.quote.changePct ?? 0)), 0.01)
        : 1;

      return {
        topGainers: gainers,
        topLosers: losers,
        bullCandidates: allGainers.slice(0, 12),
        bearCandidates: allLosers.slice(0, 12),
        maxGainerPct: maxG,
        maxLoserPct: maxL,
      };
    }, [quotes]);

  // Seed multi-day 5m candles in background for top gainers/losers + core indices
  useEffect(() => {
    let alive = true;
    const syms = [
      ...CORE_INDEX_INFOS.map((i) => i.symbol),
      ...bullCandidates.slice(0, 8).map((g) => g.item.symbol),
      ...bearCandidates.slice(0, 8).map((l) => l.item.symbol),
    ];
    Promise.all(syms.map((s) => signalEngine.seedSymbol(s))).then(() => {
      if (alive) setSeedVersion((v) => v + 1);
    });
    return () => {
      alive = false;
    };
  }, [bullCandidates, bearCandidates]);

  const isMarketOpen = isMarketSessionTime(Date.now());

  const { institutionalSetups, indexOptionSetups, topReadySetups } = useMemo(() => {
    void seedVersion;
    const todayStr = marketParts(Date.now()).dateKey;
    const journal = getStoredJournal();
    const journalMap = new Map(journal.map((j) => [j.id, j]));

    const pickSideSetups = (
      pool: Array<{ symbol: string; name: string }>,
      side: 'CE' | 'PE',
      limit: number,
      isIndexPool = false
    ): MasterTradeSetup[] => {
      const scored: Array<{ setup: MasterTradeSetup; sortScore: number }> = [];
      for (const item of pool) {
        const built = buildAiSetupForSymbol(
          item.symbol,
          item.name,
          side,
          quotes,
          todayStr,
          journalMap,
          isIndexPool
        );
        if (built) scored.push(built);
      }
      scored.sort((a, b) => b.sortScore - a.sortScore);
      return scored.slice(0, limit).map((x, idx) => ({ ...x.setup, rank: idx + 1 }));
    };

    const bullPool = bullCandidates.map((g) => ({ symbol: g.item.symbol, name: g.item.name }));
    const bearPool = bearCandidates.map((l) => ({ symbol: l.item.symbol, name: l.item.name }));

    const stockCE = pickSideSetups(bullPool, 'CE', 3, false);
    const stockPE = pickSideSetups(bearPool, 'PE', 3, false);

    const idxPool = CORE_INDEX_INFOS.map((i) => ({ symbol: i.symbol, name: i.name }));
    const idxCE = pickSideSetups(idxPool, 'CE', 3, true);
    const idxPE = pickSideSetups(idxPool, 'PE', 3, true);

    const ready = [...stockCE, ...stockPE, ...idxCE, ...idxPE]
      .filter((s) => s.stage === 'TRIGGERED' || s.aiConfidencePct >= 65)
      .sort(
        (a, b) =>
          (b.stage === 'TRIGGERED' ? 100 : 0) +
          b.aiConfidencePct -
          ((a.stage === 'TRIGGERED' ? 100 : 0) + a.aiConfidencePct)
      )
      .slice(0, 4);

    return {
      institutionalSetups: { inflow: stockCE, outflow: stockPE },
      indexOptionSetups: { inflow: idxCE, outflow: idxPE },
      topReadySetups: ready,
    };
  }, [quotes, bullCandidates, bearCandidates, seedVersion]);

  useEffect(() => {
    const all = [
      ...institutionalSetups.inflow,
      ...institutionalSetups.outflow,
      ...indexOptionSetups.inflow,
      ...indexOptionSetups.outflow,
    ];
    for (const s of all) {
      if (s.stage === 'TRIGGERED' || s.stage === 'TARGET_HIT' || s.stage === 'SL_HIT') {
        saveJournalRecord(s);
      }
    }
  }, [institutionalSetups, indexOptionSetups]);

  const onOpenStock = (symbol: string, name?: string) => {
    setFocus(symbol);
    openChart({ name: name || symbol, symbol, exchange: 'NSE' });
  };

  const onInspectAi = (symbol: string, name?: string, setup?: MasterTradeSetup) => {
    setFocus(symbol);
    setInspectorTarget({ symbol, name, setup });
  };

  const viewProps: IntradayViewProps = {
    totalTracked: TRACKED_STOCKS.length,
    topGainers,
    topLosers,
    maxGainerPct,
    maxLoserPct,
    topReadySetups,
    institutionalSetups,
    indexOptionSetups,
    focus,
    isMarketOpen,
    connectionStatus,
    lastTickAt,
    loading: Object.keys(quotes).length === 0,
    onOpenStock,
    onInspectAi,
  };

  return (
    <>
      {isMobile ? <IntradayMobile {...viewProps} /> : <IntradayDesktop {...viewProps} />}

      {inspectorTarget && (
        <StrategyInspectorModal
          symbol={inspectorTarget.symbol}
          name={inspectorTarget.name}
          setup={inspectorTarget.setup}
          onClose={() => setInspectorTarget(null)}
          onOpenChart={onOpenStock}
        />
      )}
    </>
  );
};

export default IntradayBooster;