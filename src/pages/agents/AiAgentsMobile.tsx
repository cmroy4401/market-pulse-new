// src/pages/agents/AiAgentsMobile.tsx
import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart2,
  BookOpen,
  Cpu,
  FileText,
  HeartPulse,
  Moon,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  TrendingUp,
} from 'lucide-react';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import { AgentBentoGrid } from './AgentBentoGrid';
import type { AiAgentsViewProps, AgentsSubTab } from './AiAgentsPage';

const TABS: Array<{ id: AgentsSubTab; label: string; icon: React.ReactNode }> = [
  { id: 'GRID', label: '11-Agent Bento', icon: <Activity size={13} /> },
  { id: 'DESK', label: 'Desk', icon: <Cpu size={13} /> },
  { id: 'EVOLVE', label: 'Evolve', icon: <Sparkles size={13} /> },
  { id: 'SWING', label: 'Swing', icon: <TrendingUp size={13} /> },
  { id: 'RESEARCH', label: 'Research', icon: <BookOpen size={13} /> },
  { id: 'SYSTEM', label: 'System', icon: <HeartPulse size={13} /> },
];

export const AiAgentsMobile: React.FC<AiAgentsViewProps> = (props) => {
  const {
    selectedSymbol,
    searchQuery,
    quickSymbols,
    searchMatches,
    activeTab,
    report,
    research,
    swingResult,
    swingLoading,
    swingError,
    syncStatus,
    doctorReport,
    riskProfile,
    journalCount,
    feedbackBanner,
    onSearchChange,
    onSelectSymbol,
    onTabChange,
    onOpenChart,
    onPaperFeedback,
    onSaveRiskProfile,
    onRunSyncNow,
    onRunDoctorScan,
    onOpenJournal,
    onReloadSwing,
  } = props;

  const [draftRisk, setDraftRisk] = useState(riskProfile);
  useEffect(() => setDraftRisk(riskProfile), [riskProfile]);

  const [isLight, setIsLight] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sp_agents_bento_theme') !== 'dark';
    } catch {
      return true;
    }
  });

  const toggleBentoTheme = () => {
    setIsLight((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sp_agents_bento_theme', next ? 'light' : 'dark');
      } catch {}
      return next;
    });
  };

  const { scanner, flow, news, evolve, backtest, committee, judge } = report;
  const isCE =
    judge.actionSide === 'CE' || (judge.actionSide === 'NONE' && report.optionPlan.side === 'CE');

  return (
    <div className="p-2.5 text-white space-y-3 select-none pb-24">
      {/* Top Hero Card */}
      <div className="bg-[#0b1220] border border-emerald-500/30 rounded-2xl p-3 space-y-2.5 shadow-lg">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <StockLogoBadge symbol={selectedSymbol} rounded="full" />
            <div className="min-w-0">
              <div className="text-sm font-black uppercase truncate flex items-center gap-1.5 font-mono">
                {selectedSymbol}
                <span className="text-[10px] text-cyan-300 bg-cyan-900/40 px-1.5 rounded">
                  {judge.confidencePct}%
                </span>
              </div>
              <div
                className={`text-[10px] font-mono mt-0.5 px-1.5 py-0.5 rounded truncate inline-block border ${
                  judge.verdict === 'SKIP'
                    ? 'text-amber-300 border-amber-500/30 bg-amber-500/10'
                    : isCE
                      ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
                      : 'text-rose-300 border-rose-500/30 bg-rose-500/10'
                }`}
              >
                {judge.headline}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleBentoTheme}
              className={`px-2 py-1 rounded-lg border text-[10px] font-mono font-bold flex items-center gap-1 ${
                isLight
                  ? 'bg-white text-slate-900 border-slate-300'
                  : 'bg-slate-900 text-emerald-300 border-emerald-500/40'
              }`}
            >
              {isLight ? <Sun size={11} className="text-amber-500" /> : <Moon size={11} />}
              <span>{isLight ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenJournal}
              className="px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-bold flex items-center gap-1"
            >
              <FileText size={11} /> <span>{journalCount}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenChart(selectedSymbol, research.name)}
              className="px-2 py-1 rounded-lg bg-emerald-600 text-[10px] font-bold flex items-center gap-1"
            >
              <BarChart2 size={11} /> <span>Chart</span>
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search symbol (NIFTY, HAL)..."
            className="w-full bg-[#070b13] border border-slate-700 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white font-mono"
          />
          {searchMatches.length > 0 && (
            <div className="absolute left-0 right-0 top-9 z-30 bg-[#0b1220] border border-slate-700 rounded-xl shadow-2xl max-h-48 overflow-y-auto">
              {searchMatches.map((m) => (
                <button
                  type="button"
                  key={m.symbol}
                  onClick={() => onSelectSymbol(m.symbol)}
                  className="w-full text-left px-3 py-2 text-xs hover:bg-slate-800 flex justify-between"
                >
                  <span className="font-bold">{m.symbol}</span>
                  <span className="text-slate-400 truncate max-w-[140px]">{m.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Quick Pills */}
        <div className="flex gap-1.5 overflow-x-auto scrollbar-hide pb-0.5">
          {quickSymbols.map((q) => (
            <button
              type="button"
              key={q.symbol}
              onClick={() => onSelectSymbol(q.symbol)}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold shrink-0 border ${
                selectedSymbol === q.symbol
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
                  : 'bg-slate-900 text-slate-400 border-slate-800'
              }`}
            >
              {q.symbol}
            </button>
          ))}
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex gap-1.5 overflow-x-auto scrollbar-hide border-b border-slate-800 pb-2">
        {TABS.map((t) => (
          <button
            type="button"
            key={t.id}
            onClick={() => onTabChange(t.id)}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 shrink-0 border ${
              activeTab === t.id
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-[#0b1220] text-slate-400 border-slate-800'
            }`}
          >
            {t.icon} <span>{t.label}</span>
          </button>
        ))}
      </div>

      {feedbackBanner && (
        <div className="text-[10px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 px-2.5 py-1.5 rounded-lg text-center">
          {feedbackBanner}
        </div>
      )}

      {/* TAB: GRID (Full 11-Agent Bento Grid + Terminal Dock) */}
      {activeTab === 'GRID' && <AgentBentoGrid props={props} isLight={isLight} />}

      {/* TAB: DESK */}
      {activeTab === 'DESK' && (
        <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
          <div className="font-bold text-amber-300 flex justify-between">
            <span>Debate: {committee.scoreLabel}</span>
            <span>{committee.winner !== 'SPLIT' ? `Favors ${committee.winner}` : 'Split'}</span>
          </div>
          <div className="text-[11px] text-slate-300">{scanner.thesis}</div>
          <div className="text-[11px] text-cyan-300">{flow.summary}</div>
          <div className="text-[11px] text-slate-400">{news.summary}</div>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => onPaperFeedback('WIN')}
              className="flex-1 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[11px] font-bold"
            >
              ✓ Paper Win
            </button>
            <button
              type="button"
              onClick={() => onPaperFeedback('LOSS')}
              className="flex-1 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/35 text-[11px] font-bold"
            >
              ✗ Paper Loss
            </button>
          </div>
        </div>
      )}

      {/* TAB: EVOLVE */}
      {activeTab === 'EVOLVE' && (
        <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-1.5 text-xs">
          <div className="font-bold text-cyan-300">
            {evolve.baseStrategy} ({evolve.activeVersion})
          </div>
          <div className="text-[11px] text-slate-300">
            <b>Diag:</b> {evolve.diagnosis}
          </div>
          <div className="text-[11px] text-slate-300">
            <b>Hypo:</b> {evolve.hypothesis}
          </div>
          <div className="text-[11px] text-emerald-300 font-bold">{evolve.summary}</div>
          <div className="text-[10px] text-slate-400 pt-1">
            Backtest: {backtest.gatesPassed}/5 Gates · {backtest.winRate}% Win
          </div>
        </div>
      )}

      {/* TAB: SWING */}
      {activeTab === 'SWING' && (
        <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold">23 Swing Strategies (1D)</span>
            <button
              type="button"
              onClick={onReloadSwing}
              className="px-2 py-1 rounded bg-slate-800 text-[10px] font-bold flex items-center gap-1"
            >
              <RefreshCw size={10} className={swingLoading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
          {swingError && <div className="text-rose-400 text-[11px]">{swingError}</div>}
          {swingResult &&
            swingResult.rankedReports.slice(0, 12).map((r) => (
              <div
                key={r.strategy}
                className="flex justify-between text-[11px] border-b border-slate-800/60 pb-1"
              >
                <span className="truncate max-w-[160px]">{r.strategy}</span>
                <span className="font-mono">
                  {r.winRate}% · {r.totalR >= 0 ? '+' : ''}
                  {r.totalR}R
                </span>
              </div>
            ))}
        </div>
      )}

      {/* TAB: RESEARCH */}
      {activeTab === 'RESEARCH' && (
        <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
          <div className="flex justify-between items-start">
            <div>
              <div className="font-black text-sm">{research.name}</div>
              <div className="text-[10px] text-slate-400">{research.sectorName}</div>
            </div>
            <div className="text-lg font-black font-mono text-emerald-400">
              {research.score}/100
            </div>
          </div>
          {research.summaryLines.map((l, i) => (
            <p key={i} className="text-[11px] text-slate-300">
              {l}
            </p>
          ))}
        </div>
      )}

      {/* TAB: SYSTEM */}
      {activeTab === 'SYSTEM' && (
        <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
          <div className="flex justify-between items-center">
            <span className="font-bold">
              Doctor: {doctorReport.healthScore}% · Heals: {doctorReport.autoHealsToday}
            </span>
            <button
              type="button"
              onClick={onRunDoctorScan}
              className="px-2.5 py-1 rounded bg-emerald-600 text-[10px] font-bold"
            >
              Scan
            </button>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-slate-300">{syncStatus.totalStocks} F&amp;O Synced</span>
            <button
              type="button"
              onClick={onRunSyncNow}
              className="px-2.5 py-1 rounded bg-cyan-600 text-[10px] font-bold"
            >
              Sync
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1">
            <input
              type="number"
              value={draftRisk.capitalInr}
              onChange={(e) =>
                setDraftRisk({ ...draftRisk, capitalInr: Number(e.target.value) || 100000 })
              }
              className="bg-black/40 border border-slate-700 rounded px-2 py-1 font-mono text-xs"
            />
            <input
              type="number"
              step={0.5}
              value={draftRisk.maxRiskPerTradePct}
              onChange={(e) =>
                setDraftRisk({ ...draftRisk, maxRiskPerTradePct: Number(e.target.value) || 2 })
              }
              className="bg-black/40 border border-slate-700 rounded px-2 py-1 font-mono text-xs"
            />
            <input
              type="number"
              step={5}
              value={draftRisk.maxPositionCapPct}
              onChange={(e) =>
                setDraftRisk({ ...draftRisk, maxPositionCapPct: Number(e.target.value) || 25 })
              }
              className="bg-black/40 border border-slate-700 rounded px-2 py-1 font-mono text-xs"
            />
          </div>
          <button
            type="button"
            onClick={() => onSaveRiskProfile(draftRisk)}
            className="w-full py-1.5 rounded-lg bg-emerald-600 font-bold"
          >
            Save Risk
          </button>
        </div>
      )}
    </div>
  );
};