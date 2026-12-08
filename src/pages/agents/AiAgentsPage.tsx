// src/pages/agents/AiAgentsPage.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../../data/instruments';
import { useMarketStore } from '../../store/useMarketStore';
import { signalEngine } from '../../services/signalEngine';
import { upstoxFeed } from '../../services/upstoxFeed';
import { fetchHistoryCandles } from '../../services/candleApi';
import { getStoredJournal } from '../../services/journalDb';
import {
  istYmdOf,
  mapRawCandles,
  resolveInstrumentKey,
} from '../../utils/nova/novaChartHelpers';
import {
  runAiTradingDesk,
  AiTradingDeskReport,
  fnoUniverseSyncAgent,
  systemHealthDoctorAgent,
  recordAgentOutcomeFeedback,
} from '../../ai-agents/agentDeskCoordinator';
import type { FnoSyncAgentStatus } from '../../ai-agents/fnoUniverseSyncAgent';
import type { SystemDoctorReport } from '../../ai-agents/systemHealthDoctorAgent';
import {
  getAgentEventTimeline,
  getStoredExperiments,
  type AgentEventLogItem,
  type ExperimentRow,
} from '../../ai-agents/selfImprovementAgent';
import {
  getAllStrategyMemory,
  type StrategyMemoryStats,
} from '../../ai-agents/carbonJudgeAgent';
import {
  loadUserRiskProfile,
  saveUserRiskProfile,
  type UserRiskProfile,
} from '../../ai-agents/riskManagerAgent';
import {
  autoSelectBestStrategy,
  type AutoSelectionResult,
} from '../../strategies/autoStrategySelector';
import {
  generateCompanyResearchNote,
  type StockResearchNote,
} from '../../strategies/companyResearchNote';
import type { LabCandle } from '../../strategies/featureBuilder';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { StockJournal } from '../../components/StockJournal';
import { AiAgentsDesktop } from './AiAgentsDesktop';
import { AiAgentsMobile } from './AiAgentsMobile';

export type AgentsSubTab = 'GRID' | 'DESK' | 'EVOLVE' | 'SWING' | 'RESEARCH' | 'SYSTEM';

export interface AiAgentsViewProps {
  selectedSymbol: string;
  searchQuery: string;
  quickSymbols: Array<{ symbol: string; name: string }>;
  searchMatches: Array<{ symbol: string; name: string }>;
  activeTab: AgentsSubTab;
  report: AiTradingDeskReport;
  research: StockResearchNote;
  swingResult: AutoSelectionResult | null;
  swingLoading: boolean;
  swingError: string | null;
  syncStatus: FnoSyncAgentStatus;
  doctorReport: SystemDoctorReport;
  timeline: AgentEventLogItem[];
  storedExperiments: Record<string, ExperimentRow[]>;
  strategyMemory: Record<string, StrategyMemoryStats>;
  riskProfile: UserRiskProfile;
  journalCount: number;
  feedbackBanner: string | null;
  onSearchChange: (q: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onTabChange: (tab: AgentsSubTab) => void;
  onOpenChart: (symbol: string, name?: string) => void;
  onPaperFeedback: (outcome: 'WIN' | 'LOSS') => void;
  onSaveRiskProfile: (next: UserRiskProfile) => void;
  onRunSyncNow: () => void;
  onRunDoctorScan: () => void;
  onOpenJournal: () => void;
  onReloadSwing: () => void;
}

const CORE_QUICK = [
  { symbol: 'NIFTY', name: 'Nifty 50' },
  { symbol: 'BANKNIFTY', name: 'Bank Nifty' },
  { symbol: 'SENSEX', name: 'Sensex' },
  { symbol: 'FINNIFTY', name: 'FinNifty' },
];

export const AiAgentsPage: React.FC = () => {
  const isMobile = useMediaQuery('(max-width: 768px)');
  const quotes = useMarketStore((s) => s.quotes);
  const focus = useMarketStore((s) => s.focus);
  const setFocus = useMarketStore((s) => s.setFocus);
  const openChart = useMarketStore((s) => s.openChart);

  // Default tab 'GRID' (11-Agent overview) rakha gaya hai
  const [selectedSymbol, setSelectedSymbol] = useState<string>(() => focus || 'NIFTY');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<AgentsSubTab>('GRID');
  const [seedTick, setSeedTick] = useState(0);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [showJournal, setShowJournal] = useState(false);

  // Background Agents States
  const [syncStatus, setSyncStatus] = useState<FnoSyncAgentStatus>(() => fnoUniverseSyncAgent.getStatus());
  const [doctorReport, setDoctorReport] = useState<SystemDoctorReport>(() => systemHealthDoctorAgent.getReport());
  const [riskProfile, setRiskProfile] = useState<UserRiskProfile>(() => loadUserRiskProfile());

  // Swing Lab (Daily Data) States
  const [dailyCandles, setDailyCandles] = useState<LabCandle[]>([]);
  const [swingLoading, setSwingLoading] = useState(false);
  const [swingError, setSwingError] = useState<string | null>(null);
  const [swingNonce, setSwingNonce] = useState(0);

  // Subscribe to background agents
  useEffect(() => {
    const unsubSync = fnoUniverseSyncAgent.subscribe(setSyncStatus);
    const unsubDoc = systemHealthDoctorAgent.subscribe(setDoctorReport);
    return () => {
      unsubSync();
      unsubDoc();
    };
  }, []);

  // Ensure intraday (5m) candle seed for the active symbol
  useEffect(() => {
    let alive = true;
    setFeedbackBanner(null);
    void signalEngine.seedSymbol(selectedSymbol).then(() => {
      if (alive) setSeedTick((v) => v + 1);
    });
    return () => {
      alive = false;
    };
  }, [selectedSymbol]);

  // Load Daily Candles ONLY when Swing tab is open
  useEffect(() => {
    if (activeTab !== 'SWING') return undefined;
    const ac = new AbortController();
    const sym = selectedSymbol.toUpperCase().trim();
    const instKey = resolveInstrumentKey(sym);
    const toDate = istYmdOf(Date.now());
    const fromDate = istYmdOf(Date.now() - 400 * 86400_000);

    setSwingLoading(true);
    setSwingError(null);

    fetchHistoryCandles(instKey, 'day', toDate, fromDate, ac.signal)
      .then((res) => {
        if (ac.signal.aborted) return;
        if (!res.ok || !Array.isArray(res.candles) || res.candles.length === 0) {
          setDailyCandles([]);
          setSwingError(res.error || 'Daily candles unavailable right now');
          return;
        }
        const mapped: LabCandle[] = mapRawCandles(res.candles).map((c) => ({
          time: c.t,
          open: c.o,
          high: c.h,
          low: c.l,
          close: c.c,
          volume: c.v,
        }));
        setDailyCandles(mapped);
      })
      .catch((err: any) => {
        if (err?.name !== 'AbortError') {
          setSwingError(err?.message || 'Daily history fetch failed');
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setSwingLoading(false);
      });

    return () => ac.abort();
  }, [activeTab, selectedSymbol, swingNonce]);

  // Data processing memoizations
  const quickSymbols = useMemo(() => {
    const movers = TRACKED_STOCKS.filter((s) => (quotes[s.symbol]?.ltp ?? 0) > 0)
      .sort((a, b) => Math.abs(quotes[b.symbol]?.changePct ?? 0) - Math.abs(quotes[a.symbol]?.changePct ?? 0))
      .slice(0, 6)
      .map((s) => ({ symbol: s.symbol, name: s.name }));
    return [...CORE_QUICK, ...movers];
  }, [quotes]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return [...TRACKED_INDICES, ...TRACKED_STOCKS]
      .filter((item) => item.symbol.toLowerCase().includes(q) || item.name.toLowerCase().includes(q))
      .slice(0, 10)
      .map((x) => ({ symbol: x.symbol, name: x.name }));
  }, [searchQuery]);

  const intradayCandles = useMemo(() => {
    void seedTick;
    return signalEngine.getCandles(selectedSymbol);
  }, [selectedSymbol, quotes, seedTick]);

  const report = useMemo(() => {
    const liveAtm = upstoxFeed.getAtmPremium(selectedSymbol);
    return runAiTradingDesk({
      symbol: selectedSymbol,
      quotes,
      candles: intradayCandles,
      liveAtm,
      mode: 'intraday',
      tfMin: 5,
      exitMode: 'rr2',
      riskProfile,
    });
  }, [selectedSymbol, quotes, intradayCandles, riskProfile, seedTick]);

  const research = useMemo(() => generateCompanyResearchNote(selectedSymbol, quotes, intradayCandles), [selectedSymbol, quotes, intradayCandles]);

  const swingResult = useMemo(() => {
    if (activeTab !== 'SWING' || dailyCandles.length < 25) return null;
    return autoSelectBestStrategy(selectedSymbol, dailyCandles, { mode: 'swing', tfMin: 1440, exitMode: 'rr3' });
  }, [activeTab, selectedSymbol, dailyCandles]);

  const timeline = useMemo(() => { void seedTick; return getAgentEventTimeline(); }, [report, seedTick]);
  const storedExperiments = useMemo(() => { void seedTick; return getStoredExperiments(); }, [report, seedTick]);
  const strategyMemory = useMemo(() => { void seedTick; return getAllStrategyMemory(); }, [seedTick]);

  // User Actions
  const handleSelectSymbol = (sym: string) => {
    const clean = sym.toUpperCase().trim();
    setSelectedSymbol(clean);
    setFocus(clean);
    setSearchQuery('');
  };

  const handleOpenChart = (sym: string, name?: string) => {
    const clean = sym.toUpperCase().trim();
    setFocus(clean);
    openChart({ name: name || clean, symbol: clean, exchange: 'NSE' });
  };

  const handlePaperFeedback = (outcome: 'WIN' | 'LOSS') => {
    const strat = report.evolve.baseStrategy;
    const stats = recordAgentOutcomeFeedback(strat, outcome, outcome === 'WIN' ? 2.0 : -1.0);
    setSeedTick((v) => v + 1);
    setFeedbackBanner(`Logged ${outcome} (${stats.wins}W-${stats.losses}L · Trust ${stats.trustAdjustment >= 0 ? '+' : ''}${stats.trustAdjustment}%)`);
  };

  const handleSaveRiskProfile = (next: UserRiskProfile) => {
    saveUserRiskProfile(next);
    setRiskProfile(next);
    setFeedbackBanner(`Saved Risk Budget: ₹${next.capitalInr.toLocaleString('en-IN')} (${next.maxRiskPerTradePct}% Risk)`);
  };

  const viewProps: AiAgentsViewProps = {
    selectedSymbol, searchQuery, quickSymbols, searchMatches, activeTab,
    report, research, swingResult, swingLoading, swingError,
    syncStatus, doctorReport, timeline, storedExperiments, strategyMemory, riskProfile,
    journalCount: getStoredJournal().length, feedbackBanner,
    onSearchChange: setSearchQuery, onSelectSymbol: handleSelectSymbol, onTabChange: setActiveTab,
    onOpenChart: handleOpenChart, onPaperFeedback: handlePaperFeedback, onSaveRiskProfile: handleSaveRiskProfile,
    onRunSyncNow: () => void fnoUniverseSyncAgent.runSyncNow(true),
    onRunDoctorScan: () => void systemHealthDoctorAgent.runScanNow(),
    onOpenJournal: () => setShowJournal(true),
    onReloadSwing: () => setSwingNonce((v) => v + 1),
  };

  return (
    <>
      {isMobile ? <AiAgentsMobile {...viewProps} /> : <AiAgentsDesktop {...viewProps} />}
      {showJournal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
          <div className="w-full max-w-4xl">
            <StockJournal onClose={() => setShowJournal(false)} />
          </div>
        </div>
      )}
    </>
  );
};

export default AiAgentsPage;