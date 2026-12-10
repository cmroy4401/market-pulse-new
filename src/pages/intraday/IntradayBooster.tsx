// src/pages/intraday/IntradayBooster.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../../data/instruments';
import { useMarketStore } from '../../store/useMarketStore';
import type { ConnectionStatus, Quote } from '../../types/market.types';
import { isMarketSessionTime, marketParts } from '../../lib/marketSession';
import type { ActionableTradeSetup, SetupStage } from '../../types/signal.types';
import { signalEngine, type Candle as EngineCandle } from '../../services/signalEngine';
import { getStoredJournal, saveJournalRecord } from '../../services/journalDb';
import { upstoxFeed, type AtmOptionPremium } from '../../services/upstoxFeed';
import { fetchMarket } from '../../features/market-flow/feed';
import {
  nearSeries,
} from '../../features/market-flow/marketFlowModel';
import type {
  ContractMarket,
  ContractQuote,
  ContractSeries,
} from '../../features/options-scanner/contractScanModel';
import { runAiTradingDesk } from '../../ai-agents/agentDeskCoordinator';
import { masterUniverse } from '../../data/masterUniverse';
import type { OptionBuyingPlan } from '../../strategies/optionPremiumCalc';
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

const INDEX_OPTION_SET = new Set([
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'FINNIFTY',
  'MIDCPNIFTY',
]);

const REENTRY_COOLDOWN_MS = 10 * 60_000;
const MAX_ATTEMPTS_PER_SIDE_DAY = 2;

interface TrailTrackerState {
  strike: number;
  peakPremium: number;
  trailStop: number;
  lastClosedAtMs: number;
}

const liveTrailTracker = new Map<string, TrailTrackerState>();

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

const parseIstClockTodayMs = (ts?: string): number | null => {
  if (!ts) return null;
  const m = ts.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const ampm = m[3].toUpperCase();
  if (ampm === 'PM' && h < 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  const dateKey = marketParts(Date.now()).dateKey;
  const parsed = Date.parse(
    `${dateKey}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:00+05:30`
  );
  return Number.isFinite(parsed) ? parsed : null;
};

function calcSpotAtr5m(candles: EngineCandle[]): number {
  if (!candles || candles.length < 3) return 0;
  const recent = candles.slice(-20);
  let sum = 0;
  let cnt = 0;
  for (let i = 1; i < recent.length; i++) {
    const tr = Math.max(
      recent[i].high - recent[i].low,
      Math.abs(recent[i].high - recent[i - 1].close),
      Math.abs(recent[i].low - recent[i - 1].close)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      cnt++;
    }
  }
  return cnt > 0 ? sum / cnt : 0;
}

interface RealOptionSelection {
  strike: number;
  ltp: number;
  delta: number | null;
  iv: number | null;
  spreadPct: number | null;
  wallStrike: number | null;
  moneynessTag: '1-ITM' | 'ATM';
}

function pickRealOptionContract(
  symbol: string,
  side: 'CE' | 'PE',
  spotLtp: number,
  series: ContractSeries | null,
  liveAtm: AtmOptionPremium | null,
  lockedStrike?: number
): RealOptionSelection | null {
  const isIndex = INDEX_OPTION_SET.has(symbol);
  const maxSpread = isIndex ? 3.5 : 4.5;
  const liveAny = liveAtm as (AtmOptionPremium & Record<string, unknown>) | null;

  let chosenQuote: ContractQuote | null = null;
  let moneynessTag: '1-ITM' | 'ATM' = isIndex ? '1-ITM' : 'ATM';
  let wallStrike: number | null = null;

  if (series && series.quotes.length > 0) {
    const sideQuotes = series.quotes.filter((q) => q.side === side && q.ltp > 0.5);

    // Find OI wall on the target side (Call wall >= spot for CE, Put wall <= spot for PE)
    const wallCandidates = sideQuotes
      .filter((q) => (side === 'CE' ? q.strike >= spotLtp : q.strike <= spotLtp) && q.oi > 0)
      .sort((a, b) => b.oi - a.oi);
    wallStrike = wallCandidates[0]?.strike ?? null;

    if (lockedStrike && lockedStrike > 0) {
      chosenQuote = sideQuotes.find((q) => q.strike === lockedStrike) ?? null;
    } else if (sideQuotes.length > 0) {
      if (isIndex) {
        // Index: 1-Step ITM (CE: highest strike < spot, PE: lowest strike > spot)
        const itmList = sideQuotes
          .filter((q) => (side === 'CE' ? q.strike < spotLtp : q.strike > spotLtp))
          .sort((a, b) => (side === 'CE' ? b.strike - a.strike : a.strike - b.strike));
        if (itmList.length > 0) {
          chosenQuote = itmList[0];
          moneynessTag = '1-ITM';
        } else {
          const sortedAtm = [...sideQuotes].sort(
            (a, b) => Math.abs(a.strike - spotLtp) - Math.abs(b.strike - spotLtp)
          );
          chosenQuote = sortedAtm[0] ?? null;
          moneynessTag = 'ATM';
        }
      } else {
        // Stocks: ATM (nearest strike to spot)
        const sortedAtm = [...sideQuotes].sort(
          (a, b) => Math.abs(a.strike - spotLtp) - Math.abs(b.strike - spotLtp)
        );
        chosenQuote = sortedAtm[0] ?? null;
        moneynessTag = 'ATM';
      }
    }
  }

  // Spread & liquidity check when bid/ask exist
  let spreadPct: number | null = null;
  if (chosenQuote && chosenQuote.bid > 0 && chosenQuote.ask >= chosenQuote.bid) {
    const mid = (chosenQuote.ask + chosenQuote.bid) / 2;
    if (mid > 0) {
      spreadPct = ((chosenQuote.ask - chosenQuote.bid) / mid) * 100;
      if (spreadPct > maxSpread) return null;
    }
  }

  // Check faster live /api/options/atm feed for matching strike
  if (chosenQuote) {
    let fastLtp = chosenQuote.ltp;
    if (!isIndex && liveAtm && liveAtm.strike === chosenQuote.strike) {
      const candidateLtp = side === 'CE' ? liveAtm.ceLtp : liveAtm.peLtp;
      if (candidateLtp > 0.5) fastLtp = candidateLtp;
    } else if (isIndex && liveAny) {
      const itmStrikeKey = side === 'CE' ? 'itmCeStrike' : 'itmPeStrike';
      const itmLtpKey = side === 'CE' ? 'itmCeLtp' : 'itmPeLtp';
      if (Number(liveAny[itmStrikeKey]) === chosenQuote.strike && Number(liveAny[itmLtpKey]) > 0.5) {
        fastLtp = Number(liveAny[itmLtpKey]);
      } else if (liveAtm && liveAtm.strike === chosenQuote.strike) {
        const candidateLtp = side === 'CE' ? liveAtm.ceLtp : liveAtm.peLtp;
        if (candidateLtp > 0.5) fastLtp = candidateLtp;
      }
    }

    const realDelta =
      chosenQuote.delta != null && Number.isFinite(chosenQuote.delta)
        ? Math.abs(chosenQuote.delta)
        : null;

    return {
      strike: chosenQuote.strike,
      ltp: fastLtp,
      delta: realDelta,
      iv: chosenQuote.iv,
      spreadPct,
      wallStrike,
      moneynessTag,
    };
  }

  // If /api/market is still warming up, use fast /api/options/atm ONLY when exact strike matches (no guessed prices!)
  if (liveAtm) {
    if (isIndex && liveAny) {
      const itmStrike = Number(liveAny[side === 'CE' ? 'itmCeStrike' : 'itmPeStrike']);
      const itmLtp = Number(liveAny[side === 'CE' ? 'itmCeLtp' : 'itmPeLtp']);
      if (itmStrike > 0 && itmLtp > 0.5 && (!lockedStrike || lockedStrike === itmStrike)) {
        return {
          strike: itmStrike,
          ltp: itmLtp,
          delta: null,
          iv: null,
          spreadPct: null,
          wallStrike: null,
          moneynessTag: '1-ITM',
        };
      }
    }
    if (!isIndex) {
      const atmLtp = side === 'CE' ? liveAtm.ceLtp : liveAtm.peLtp;
      if (
        liveAtm.strike > 0 &&
        atmLtp > 0.5 &&
        (!lockedStrike || lockedStrike === liveAtm.strike)
      ) {
        return {
          strike: liveAtm.strike,
          ltp: atmLtp,
          delta: null,
          iv: null,
          spreadPct: null,
          wallStrike: null,
          moneynessTag: 'ATM',
        };
      }
    }
  }

  return null;
}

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

function extractStrikeFromRecord(record?: ActionableTradeSetup): number | undefined {
  if (!record) return undefined;
  const anyRec = record as ActionableTradeSetup & { strike?: number; optionContractLabel?: string };
  if (typeof anyRec.strike === 'number' && anyRec.strike > 0) return anyRec.strike;
  const text = anyRec.optionContractLabel || record.setupTag || '';
  const m = text.match(/(\d+(?:\.\d+)?)\s*(?:CE|PE)\b/i);
  if (m) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val > 0) return val;
  }
  return undefined;
}

function buildAiSetupForSymbol(
  symbol: string,
  name: string,
  side: 'CE' | 'PE',
  quotes: Record<string, Quote>,
  todayStr: string,
  journalMap: Map<string, ActionableTradeSetup>,
  series: ContractSeries | null,
  isIndexSymbol = false
): { setup: MasterTradeSetup; sortScore: number } | null {
  const quote = quotes[symbol];
  if (!quote || !(quote.ltp > 0)) return null;

  const candles = signalEngine.getCandles(symbol);
  // Zero ★ None / unbacked setups: require minimum 15 candles before emitting any setup
  if (candles.length < 15) return null;

  const liveAtm = upstoxFeed.getAtmPremium(symbol);

  // Determine attempt slot (#1 or controlled Re-Entry #2)
  const id1 = `${symbol}-${todayStr}-${side}-1`;
  const legacyId = `${symbol}-${todayStr}-${side}`;
  const id2 = `${symbol}-${todayStr}-${side}-2`;

  const existing1 = journalMap.get(id1) ?? journalMap.get(legacyId);
  const existing2 = journalMap.get(id2);

  let attemptNo = 1;
  let activeId = id1;
  let existing: ActionableTradeSetup | undefined = existing1;

  if (existing2) {
    if (existing2.stage === 'TARGET_HIT' || existing2.stage === 'SL_HIT') {
      // Both attempts finished today — do not overtrade
      return null;
    }
    attemptNo = 2;
    activeId = id2;
    existing = existing2;
  } else if (existing1 && (existing1.stage === 'SL_HIT' || existing1.stage === 'TARGET_HIT')) {
    if (existing1.stage === 'TARGET_HIT') {
      // Attempt 1 already won cleanly today
      return null;
    }
    // Attempt 1 hit SL: check cooldown before allowing Attempt #2 Re-Entry
    const tracker = liveTrailTracker.get(id1);
    const closedMs =
      tracker?.lastClosedAtMs ?? parseIstClockTodayMs(existing1.completedAt) ?? 0;
    if (closedMs > 0 && Date.now() - closedMs < REENTRY_COOLDOWN_MS) {
      return null;
    }
    attemptNo = 2;
    activeId = id2;
    existing = undefined;
  }

  if (attemptNo > MAX_ATTEMPTS_PER_SIDE_DAY) return null;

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

  const { judge, scanner, evolve, backtest } = desk;
  const strategyName = evolve.baseStrategy;

  // Never surface ★ None / unvalidated placeholder setups
  if (
    !strategyName ||
    strategyName === 'None' ||
    strategyName === 'No Active Trigger'
  ) {
    return null;
  }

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

  // For Re-Entry #2, require a fresh confirmed trigger that started AFTER Attempt #1 closed
  if (attemptNo === 2) {
    if (!activeTrade || activeTrade.side !== side || judge.confidencePct < 58) {
      return null;
    }
    const prevClosedMs =
      liveTrailTracker.get(id1)?.lastClosedAtMs ??
      parseIstClockTodayMs(existing1?.completedAt) ??
      0;
    const newEntryMs =
      activeTrade.entryTime > 1e12 ? activeTrade.entryTime : activeTrade.entryTime * 1000;
    if (prevClosedMs > 0 && newEntryMs <= prevClosedMs) {
      return null;
    }
  }

  const lockedStrike = extractStrikeFromRecord(existing);
  const realOpt = pickRealOptionContract(
    symbol,
    side,
    quote.ltp,
    series,
    liveAtm,
    lockedStrike
  );

  // Zero guessed fallback: if real Option Chain / Live ATM price isn't available or spread is bad, skip!
  if (!realOpt) return null;

  const spotAtr = calcSpotAtr5m(candles);
  const techRiskPts = matchingTrade
    ? Math.abs(matchingTrade.entryPrice - matchingTrade.stopPrice)
    : 0;
  const spotRiskPts = Math.max(techRiskPts, spotAtr * 1.8);

  const effectiveDelta =
    realOpt.delta != null && realOpt.delta >= 0.15
      ? realOpt.delta
      : realOpt.moneynessTag === '1-ITM'
        ? 0.62
        : 0.52;

  const minFloorPct = isIndexSymbol ? 0.18 : 0.22;
  const maxCapPct = 0.30;

  let stage: SetupStage = existing?.stage ?? 'WAITING_RETEST';
  if (stage === 'WAITING_RETEST') {
    if (
      sideAlignedWithDominant &&
      (judge.verdict === 'BUY_CE_FULL' ||
        judge.verdict === 'BUY_PE_FULL' ||
        (hasTrigger && backtest.status !== 'FAIL') ||
        (!isIndexSymbol && Math.abs(quote.changePct ?? 0) >= 1.5 && judge.confidencePct >= 55))
    ) {
      stage = 'TRIGGERED';
    }
  }

  const validExisting =
    existing &&
    existing.entryPrice > 0.5 &&
    existing.stopLoss > 0 &&
    existing.stopLoss < existing.entryPrice
      ? existing
      : undefined;

  const entryPrice =
    validExisting && stage !== 'WAITING_RETEST'
      ? validExisting.entryPrice
      : Number(realOpt.ltp.toFixed(2));

  const rawOptRisk =
    spotRiskPts > 0 ? spotRiskPts * effectiveDelta : entryPrice * minFloorPct;
  const clampedOptRisk = Math.max(
    entryPrice * minFloorPct,
    Math.min(entryPrice * maxCapPct, rawOptRisk)
  );
  const initialSl = Number(Math.max(0.5, entryPrice - clampedOptRisk).toFixed(2));

  const slInit =
    validExisting && stage !== 'WAITING_RETEST'
      ? Math.min(validExisting.stopLoss, entryPrice - 0.5)
      : initialSl;

  const riskDist = Math.max(0.5, entryPrice - (validExisting ? initialSl : slInit));
  const t1 =
    validExisting && stage !== 'WAITING_RETEST'
      ? validExisting.target1
      : Number((entryPrice + riskDist * 1.2).toFixed(2));
  const t2 =
    validExisting && stage !== 'WAITING_RETEST'
      ? validExisting.target2
      : Number((entryPrice + riskDist * 2.2).toFixed(2));
  const t3 =
    validExisting && stage !== 'WAITING_RETEST'
      ? validExisting.target3
      : Number((entryPrice + riskDist * 3.2).toFixed(2));

  const markPrice = Number(realOpt.ltp.toFixed(2));
  let activeSl = slInit;

  // Live Peak - 1.8 × ATR & T1 -> Cost / T2 -> T1 Trailing SL (only on locked strike!)
  let exitReason = validExisting?.exitReason;
  let completedAt = validExisting?.completedAt;

  if (stage === 'TRIGGERED' && (!lockedStrike || lockedStrike === realOpt.strike)) {
    const prevTrack = liveTrailTracker.get(activeId);
    const peakPremium = Math.max(
      prevTrack?.peakPremium ?? entryPrice,
      entryPrice,
      markPrice
    );
    const optAtrMove = Math.max(
      riskDist * 0.65,
      spotAtr > 0 ? spotAtr * 1.8 * effectiveDelta : riskDist
    );

    let trailStop = prevTrack?.trailStop ?? activeSl;
    if (peakPremium >= t2) {
      trailStop = Math.max(trailStop, t1, peakPremium - optAtrMove);
    } else if (peakPremium >= t1) {
      trailStop = Math.max(trailStop, entryPrice, peakPremium - optAtrMove);
    }
    activeSl = Number(Math.min(peakPremium, Math.max(activeSl, trailStop)).toFixed(2));

    liveTrailTracker.set(activeId, {
      strike: realOpt.strike,
      peakPremium,
      trailStop: activeSl,
      lastClosedAtMs: prevTrack?.lastClosedAtMs ?? 0,
    });

    const nowClock = () =>
      new Date().toLocaleTimeString('en-US', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

    if (markPrice >= t3) {
      stage = 'TARGET_HIT';
      exitReason = 'Option T3 Achieved';
      completedAt = completedAt || nowClock();
      liveTrailTracker.set(activeId, {
        strike: realOpt.strike,
        peakPremium,
        trailStop: activeSl,
        lastClosedAtMs: Date.now(),
      });
    } else if (markPrice <= activeSl) {
      if (peakPremium >= t2) {
        stage = 'TARGET_HIT';
        exitReason = 'T1 Lock Trail Hit';
      } else if (peakPremium >= t1) {
        stage = 'TARGET_HIT';
        exitReason = 'BE Cost Trail Hit';
      } else {
        stage = 'SL_HIT';
        exitReason = 'Option SL Hit';
      }
      completedAt = completedAt || nowClock();
      liveTrailTracker.set(activeId, {
        strike: realOpt.strike,
        peakPremium,
        trailStop: activeSl,
        lastClosedAtMs: Date.now(),
      });
    }
  }

  const denomRisk = Math.max(0.5, entryPrice - initialSl);
  const diff = markPrice - entryPrice;
  const currentRR = Number((diff / denomRisk).toFixed(1));
  const pnlPct = entryPrice > 0 ? Number(((diff / entryPrice) * 100).toFixed(2)) : 0;

  const confirmKey = `${symbol}-${side}-${attemptNo}`;
  const confirmedAt = signalEngine.getConfirmedTime(confirmKey);
  const tradeClock = matchingTrade?.entryTime ? formatIstClock(matchingTrade.entryTime) : null;

  let timestamp = '@ Watching';
  if (stage !== 'WAITING_RETEST') {
    if (hasRealClockTime(validExisting?.timestamp)) {
      timestamp = validExisting!.timestamp;
    } else if (tradeClock) {
      timestamp = tradeClock;
    } else if (hasRealClockTime(confirmedAt)) {
      timestamp = confirmedAt!;
    } else {
      timestamp = formatIstClock(Date.now());
    }
    if (hasRealClockTime(timestamp)) {
      signalEngine.setConfirmedTime(confirmKey, timestamp);
    }
  }

  const isLiveTrade = stage === 'TRIGGERED' || stage === 'TARGET_HIT' || stage === 'SL_HIT';
  const highestRR = Math.max(
    validExisting?.highestRR ?? (isLiveTrade ? currentRR : 0),
    isLiveTrade ? currentRR : 0
  );

  const lotSize = series?.lot || masterUniverse.getLotSize(symbol);
  const contractLabel = `${symbol} ${realOpt.strike} ${side} (${realOpt.moneynessTag})`;
  const capitalPerLot = Math.round(entryPrice * lotSize);
  const maxRiskPerLot = Math.round(Math.max(0.5, entryPrice - activeSl) * lotSize);

  const optionPlan: OptionBuyingPlan = {
    symbol,
    side,
    isIndex: isIndexSymbol,
    strike: realOpt.strike,
    contractLabel,
    lotSize,
    entryPremium: entryPrice,
    stopLossPremium: activeSl,
    target1Premium: t1,
    target2Premium: t2,
    target3Premium: t3,
    capitalPerLot,
    maxRiskPerLot,
    isLivePremium: true,
  };

  const reEntryPrefix = attemptNo > 1 ? '↻ RE-ENTRY #2 · ' : '';
  const deltaInfo = realOpt.delta != null ? ` · Δ${realOpt.delta.toFixed(2)}` : '';

  const setup: MasterTradeSetup = {
    id: activeId,
    symbol,
    name,
    type: side,
    stage,
    rank: 1,
    timestamp,
    entryPrice,
    stopLoss: activeSl,
    target1: t1,
    target2: t2,
    target3: t3,
    currentLtp: markPrice,
    currentRR: isLiveTrade ? currentRR : 0,
    highestRR: isLiveTrade ? highestRR : 0,
    pnlPct: isLiveTrade ? pnlPct : 0,
    setupTag: `${reEntryPrefix}${strategyName} (${evolve.activeVersion}) · ${contractLabel}${deltaInfo}`,
    buildup: desk.scanner.selection.bestStrategy ? desk.flow.summary : 'Neutral',
    volumeSurgeRatio: quote.volumeSurgeRatio ?? 1.0,
    exitReason,
    completedAt,
    autoPickedStrategy: `${reEntryPrefix}${strategyName}`,
    strategyVersion: evolve.activeVersion,
    strategyWinRate: backtest.winRate,
    strategyNetR: backtest.totalR,
    strategyGatesPassed: backtest.gatesPassed,
    optionContractLabel: contractLabel,
    optionLotSize: lotSize,
    optionCapitalInr: capitalPerLot,
    optionMaxRiskInr: maxRiskPerLot,
    aiVerdictHeadline: judge.headline,
    aiConfidencePct: judge.confidencePct,
    isLiveOptionPremium: true,
    autoStrategyName: strategyName,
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
  const [marketData, setMarketData] = useState<ContractMarket | null>(null);
  const seedQueueBusy = useRef(false);

  const [inspectorTarget, setInspectorTarget] = useState<{
    symbol: string;
    name?: string;
    setup?: MasterTradeSetup | null;
  } | null>(null);

  // Fetch shared Option Chain + Greeks (/api/market) every 55s
  useEffect(() => {
    let active = true;
    const loadChain = async () => {
      try {
        const res = await fetchMarket();
        if (active && res) setMarketData(res);
      } catch {
        // Backend warming up or unreachable — keep previous real marketData
      }
    };
    void loadChain();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadChain();
    }, 55_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const seriesBySymbol = useMemo(() => {
    const m = new Map<string, ContractSeries>();
    if (!marketData) return m;
    const seen = new Set<string>();
    for (const s of marketData.series) {
      if (seen.has(s.symbol)) continue;
      const near = nearSeries(marketData, s.symbol);
      if (near) {
        m.set(s.symbol.toUpperCase(), near);
        seen.add(s.symbol);
      }
    }
    return m;
  }, [marketData]);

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

  // 2-Worker Rate-Limit Safe Seed Queue (no Promise.all burst!)
  useEffect(() => {
    if (seedQueueBusy.current) return;
    let alive = true;
    seedQueueBusy.current = true;

    const syms = Array.from(
      new Set([
        ...CORE_INDEX_INFOS.map((i) => i.symbol),
        ...bullCandidates.slice(0, 8).map((g) => g.item.symbol),
        ...bearCandidates.slice(0, 8).map((l) => l.item.symbol),
      ])
    ).filter((sym) => signalEngine.getCandles(sym).length < 60);

    if (syms.length === 0) {
      seedQueueBusy.current = false;
      return undefined;
    }

    let cursor = 0;
    const worker = async () => {
      while (cursor < syms.length && alive) {
        const sym = syms[cursor++];
        await signalEngine.seedSymbol(sym);
        await new Promise((r) => setTimeout(r, 220));
      }
    };

    void Promise.all([worker(), worker()])
      .then(() => {
        if (alive) setSeedVersion((v) => v + 1);
      })
      .finally(() => {
        seedQueueBusy.current = false;
      });

    return () => {
      alive = false;
      seedQueueBusy.current = false;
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
          seriesBySymbol.get(item.symbol.toUpperCase()) ?? null,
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
  }, [quotes, bullCandidates, bearCandidates, seriesBySymbol, seedVersion]);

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