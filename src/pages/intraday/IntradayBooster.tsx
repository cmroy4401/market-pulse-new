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
  completedIds: Set<string>,
  journalMap: Map<string, ReturnType<typeof getStoredJournal>[number]>
): { setup: MasterTradeSetup; sortScore: number } | null {
  const quote = quotes[symbol];
  if (!quote || !(quote.ltp > 0)) return null;

  const id = `${symbol}-${todayStr}-${side}`;
  if (completedIds.has(id)) return null;

  const candles = signalEngine.getCandles(symbol);
  const liveAtm = upstoxFeed.getAtmPremium(symbol);
  const desk = runAiTradingDesk({
    symbol,
    quotes,
    candles,
    liveAtm,
    mode: 'intraday',
    tfMin: 5,
    exitMode: 'rr2',
  });

  const existing = journalMap.get(id);
  const { judge, scanner, evolve, backtest, risk } = desk;
  const sideMatch = judge.actionSide === side;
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

  // Always build option plan for the requested column side ('CE' in CE column, 'PE' in PE column)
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

  let stage: SetupStage =
    existing?.stage === 'TRIGGERED' || existing?.stage === 'TARGET_HIT' || existing?.stage === 'SL_HIT'
      ? existing.stage
      : sideMatch && (judge.verdict === 'BUY_CE_FULL' || judge.verdict === 'BUY_PE_FULL' || hasTrigger)
        ? 'TRIGGERED'
        : hasTrigger && backtest.status !== 'FAIL'
          ? 'TRIGGERED'
          : 'WAITING_RETEST';

  const entryPrice =
    existing?.entryPrice && existing.entryPrice > 0.5 && existing.entryPrice < 5000
      ? existing.entryPrice
      : optionPlan.entryPremium;
  const sl =
    existing?.stopLoss && existing.stopLoss > 0.05 && existing.stopLoss < 5000
      ? existing.stopLoss
      : optionPlan.stopLossPremium;
  const t1 =
    existing?.target1 && existing.target1 > 0.5 && existing.target1 < 6000
      ? existing.target1
      : optionPlan.target1Premium;
  const t2 =
    existing?.target2 && existing.target2 > 0.5 && existing.target2 < 7000
      ? existing.target2
      : optionPlan.target2Premium;
  const t3 =
    existing?.target3 && existing.target3 > 0.5 && existing.target3 < 8000
      ? existing.target3
      : optionPlan.target3Premium;

  const markPrice =
    liveAtm && (side === 'CE' ? liveAtm.ceLtp : liveAtm.peLtp) > 0.5
      ? side === 'CE'
        ? liveAtm.ceLtp
        : liveAtm.peLtp
      : entryPrice;

  const riskUnit = Math.max(0.05, Math.abs(entryPrice - sl));
  const diff = markPrice - entryPrice;
  const currentRR = Number((diff / riskUnit).toFixed(1));
  const pnlPct = entryPrice > 0 ? Number(((diff / entryPrice) * 100).toFixed(2)) : 0;

  let exitReason = existing?.exitReason;
  let completedAt = existing?.completedAt;
  if (stage === 'TRIGGERED' && markPrice > 0) {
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

  // Exact Trigger Time (@ HH:MM AM/PM) — never leave "@ Live" on a triggered setup!
  const confirmedAt = signalEngine.getConfirmedTime(symbol);
  const tradeClock = matchingTrade?.entryTime ? formatIstClock(matchingTrade.entryTime) : null;

  let timestamp = '@ Watching';
  if (hasRealClockTime(existing?.timestamp)) {
    timestamp = existing!.timestamp;
  } else if (tradeClock) {
    timestamp = tradeClock;
  } else if (hasRealClockTime(confirmedAt)) {
    timestamp = confirmedAt!;
  } else if (stage !== 'WAITING_RETEST') {
    timestamp = formatIstClock(Date.now());
  }

  // Lock this exact time into signalEngine so it stays consistent everywhere
  if (stage !== 'WAITING_RETEST' && hasRealClockTime(timestamp)) {
    signalEngine.setConfirmedTime(symbol, timestamp);
  }

  const isLiveTrade = stage === 'TRIGGERED' || stage === 'TARGET_HIT' || stage === 'SL_HIT';
  const highestRR = Math.max(
    existing?.highestRR ?? (isLiveTrade ? currentRR : 0),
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

  const verdictWeight =
    sideMatch && (judge.verdict === 'BUY_CE_FULL' || judge.verdict === 'BUY_PE_FULL')
      ? 200
      : sideMatch && (judge.verdict === 'BUY_CE_SMALL' || judge.verdict === 'BUY_PE_SMALL')
        ? 120
        : 0;
  const sortScore =
    verdictWeight +
    (hasTrigger ? 70 : 0) +
    judge.confidencePct +
    Math.min(30, Math.abs(quote.changePct ?? 0) * 5);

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

  const [inspectorTarget, setInspectorTarget] = useState<{
    symbol: string;
    name?: string;
    setup?: MasterTradeSetup | null;
  } | null>(null);

  const { topGainers, topLosers, maxGainerPct, maxLoserPct } = useMemo(() => {
    const activeList: MoverEntry[] = [];
    for (const stock of TRACKED_STOCKS) {
      const q = quotes[stock.symbol];
      if (q && q.ltp > 0) activeList.push({ item: stock, quote: q });
    }
    if (activeList.length === 0) {
      return { topGainers: [], topLosers: [], maxGainerPct: 1, maxLoserPct: 1 };
    }

    const gainers = [...activeList]
      .filter((x) => (x.quote.changePct ?? 0) >= 0)
      .sort((a, b) => (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0))
      .slice(0, 5);

    const losers = [...activeList]
      .filter((x) => (x.quote.changePct ?? 0) < 0)
      .sort((a, b) => (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0))
      .slice(0, 5);

    const maxG = gainers.length
      ? Math.max(...gainers.map((g) => Math.abs(g.quote.changePct ?? 0)), 0.01)
      : 1;
    const maxL = losers.length
      ? Math.max(...losers.map((l) => Math.abs(l.quote.changePct ?? 0)), 0.01)
      : 1;

    return { topGainers: gainers, topLosers: losers, maxGainerPct: maxG, maxLoserPct: maxL };
  }, [quotes]);

  // Seed 5m candles in background for top gainers/losers + core indices
  useEffect(() => {
    const syms = [
      ...CORE_INDEX_INFOS.map((i) => i.symbol),
      ...topGainers.map((g) => g.item.symbol),
      ...topLosers.map((l) => l.item.symbol),
    ];
    syms.forEach((s) => {
      void signalEngine.seedSymbol(s);
    });
  }, [topGainers, topLosers]);

  const isMarketOpen = isMarketSessionTime(Date.now());

  const { institutionalSetups, indexOptionSetups, topReadySetups } = useMemo(() => {
    const todayStr = marketParts(Date.now()).dateKey;
    const journal = getStoredJournal();
    const journalMap = new Map(journal.map((j) => [j.id, j]));
    const completedIds = new Set(
      journal
        .filter((j) => j.stage === 'TARGET_HIT' || j.stage === 'SL_HIT')
        .map((j) => j.id)
    );

    const pickSideSetups = (
      pool: Array<{ symbol: string; name: string }>,
      side: 'CE' | 'PE',
      limit: number
    ): MasterTradeSetup[] => {
      const scored: Array<{ setup: MasterTradeSetup; sortScore: number }> = [];
      for (const item of pool) {
        const built = buildAiSetupForSymbol(
          item.symbol,
          item.name,
          side,
          quotes,
          todayStr,
          completedIds,
          journalMap
        );
        if (built) scored.push(built);
      }
      scored.sort((a, b) => b.sortScore - a.sortScore);
      return scored.slice(0, limit).map((x, idx) => ({ ...x.setup, rank: idx + 1 }));
    };

    const bullPool = topGainers.map((g) => ({ symbol: g.item.symbol, name: g.item.name }));
    const bearPool = topLosers.map((l) => ({ symbol: l.item.symbol, name: l.item.name }));

    const stockCE = pickSideSetups(bullPool, 'CE', 3);
    const stockPE = pickSideSetups(bearPool, 'PE', 3);

    const idxPool = CORE_INDEX_INFOS.map((i) => ({ symbol: i.symbol, name: i.name }));
    const idxCE = pickSideSetups(idxPool, 'CE', 3);
    const idxPE = pickSideSetups(idxPool, 'PE', 3);

    const ready = [...stockCE, ...stockPE, ...idxCE, ...idxPE]
      .filter((s) => s.stage === 'TRIGGERED' || s.aiConfidencePct >= 65)
      .sort((a, b) => b.aiConfidencePct - a.aiConfidencePct)
      .slice(0, 4);

    return {
      institutionalSetups: { inflow: stockCE, outflow: stockPE },
      indexOptionSetups: { inflow: idxCE, outflow: idxPE },
      topReadySetups: ready,
    };
  }, [quotes, topGainers, topLosers]);

  // Persist ONLY triggered/completed setups with real clock timestamps to Journal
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