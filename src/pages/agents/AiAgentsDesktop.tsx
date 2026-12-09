// src/pages/agents/AiAgentsDesktop.tsx
import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart2,
  BookOpen,
  Cpu,
  Database,
  FileText,
  HeartPulse,
  Moon,
  RefreshCw,
  Search,
  Sliders,
  Sparkles,
  Sun,
  TrendingUp,
} from 'lucide-react';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import { AgentBentoGrid } from './AgentBentoGrid';
import type { AiAgentsViewProps, AgentsSubTab } from './AiAgentsPage';

const TABS: Array<{ id: AgentsSubTab; label: string; icon: React.ReactNode }> = [
  { id: 'GRID', label: '11-Agent Bento Grid', icon: <Activity size={14} /> },
  { id: 'DESK', label: 'Trade Desk', icon: <Cpu size={14} /> },
  { id: 'EVOLVE', label: 'Self-Improve Lab', icon: <Sparkles size={14} /> },
  { id: 'SWING', label: 'Swing Lab (23)', icon: <TrendingUp size={14} /> },
  { id: 'RESEARCH', label: 'Research & SWOT', icon: <BookOpen size={14} /> },
  { id: 'SYSTEM', label: 'Health · Risk', icon: <HeartPulse size={14} /> },
];

export const AiAgentsDesktop: React.FC<AiAgentsViewProps> = (props) => {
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
    timeline,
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

  const { scanner, flow, news, evolve, backtest, committee, optionPlan, risk, judge } = report;
  const isCE =
    judge.actionSide === 'CE' || (judge.actionSide === 'NONE' && optionPlan.side === 'CE');

  return (
    <div className="p-4 md:p-6 text-white max-w-[1440px] mx-auto space-y-4 select-none pb-24">
      {/* 1. Compact Command Bar */}
      <section className="rounded-2xl border border-emerald-500/30 bg-[#080d17]/95 p-3.5 space-y-3 shadow-xl">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <StockLogoBadge symbol={selectedSymbol} rounded="full" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base md:text-lg font-black uppercase tracking-wider text-white font-mono">
                  CHATS · QUANT DESK // {selectedSymbol}
                </h1>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono font-black border ${
                    judge.verdict === 'SKIP'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : isCE
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
                        : 'bg-rose-500/20 text-rose-300 border-rose-500/45'
                  }`}
                >
                  {judge.headline} · {judge.confidencePct}%
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-mono">
                {research.name} · 11 Autonomous AI Agents · 39 Intraday &amp; 23 Swing Strategies
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Search Box */}
            <div className="relative w-full sm:w-60">
              <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search symbol (HAL, NIFTY)..."
                className="w-full bg-[#050811] border border-slate-700 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-mono"
              />
              {searchMatches.length > 0 && (
                <div className="absolute left-0 right-0 top-9 z-30 bg-[#0b1220] border border-slate-700 rounded-xl shadow-2xl overflow-hidden max-h-60 overflow-y-auto">
                  {searchMatches.map((m) => (
                    <button
                      type="button"
                      key={m.symbol}
                      onClick={() => onSelectSymbol(m.symbol)}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-slate-800 flex items-center justify-between"
                    >
                      <span className="font-bold text-white">{m.symbol}</span>
                      <span className="text-slate-400 truncate max-w-[140px]">{m.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* White Paper vs Dark Terminal Toggle */}
            <button
              type="button"
              onClick={toggleBentoTheme}
              className={`px-3 py-1.5 rounded-xl border text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                isLight
                  ? 'bg-white text-slate-900 border-slate-300 shadow'
                  : 'bg-slate-900 text-emerald-300 border-emerald-500/40'
              }`}
              title="Switch between White Bento Grid & Dark Terminal Grid"
            >
              {isLight ? <Sun size={13} className="text-amber-500" /> : <Moon size={13} />}
              <span>{isLight ? 'Paper White' : 'Terminal Dark'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenJournal}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5"
            >
              <FileText size={13} className="text-cyan-300" />
              <span>Journal ({journalCount})</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenChart(selectedSymbol, research.name)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5 shadow-lg"
            >
              <BarChart2 size={13} />
              <span>Open Chart</span>
            </button>
          </div>
        </div>

        {/* Quick Symbol Chips + Sub-Tabs in one row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
            {quickSymbols.map((item) => (
              <button
                type="button"
                key={item.symbol}
                onClick={() => onSelectSymbol(item.symbol)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition-all shrink-0 ${
                  selectedSymbol === item.symbol
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                    : 'bg-[#09101d] text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                {item.symbol}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
            {TABS.map((t) => (
              <button
                type="button"
                key={t.id}
                onClick={() => onTabChange(t.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shrink-0 ${
                  activeTab === t.id
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 shadow'
                    : 'bg-[#0b1220] text-slate-400 border border-slate-800 hover:text-white'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </div>

        {feedbackBanner && (
          <div className="text-[11px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 px-3 py-1.5 rounded-lg">
            {feedbackBanner}
          </div>
        )}
      </section>

      {/* 2. TAB 1: THE 11-AGENT BENTO GRID + TERMINAL DOCK */}
      {activeTab === 'GRID' && <AgentBentoGrid props={props} isLight={isLight} />}

      {/* 3. TAB 2: TRADE DESK */}
      {activeTab === 'DESK' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-4">
            <div
              className={`rounded-2xl border p-4 shadow-lg ${
                optionPlan.side === 'CE'
                  ? 'bg-emerald-950/20 border-emerald-500/35'
                  : 'bg-rose-950/20 border-rose-500/35'
              }`}
            >
              <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                <h2 className="text-base font-black text-white">
                  BUY {optionPlan.contractLabel} ({optionPlan.isLivePremium ? 'Live ATM' : 'Delta-Est'})
                </h2>
                <span className="text-xs font-mono font-bold text-slate-300">{risk.ruleLabel}</span>
              </div>
              <div className="grid grid-cols-5 gap-2 text-center font-mono bg-black/40 rounded-xl p-3 border border-slate-800">
                <div>
                  <div className="text-[10px] text-slate-400">Entry</div>
                  <div className="text-base font-black text-white">
                    ₹{optionPlan.entryPremium.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-rose-400">SL</div>
                  <div className="text-base font-black text-rose-400">
                    ₹{optionPlan.stopLossPremium.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-emerald-400">T1 (1.2R)</div>
                  <div className="text-base font-black text-emerald-400">
                    ₹{optionPlan.target1Premium.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-emerald-400">T2 (2.2R)</div>
                  <div className="text-base font-black text-emerald-400">
                    ₹{optionPlan.target2Premium.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-emerald-300">T3 (3.2R)</div>
                  <div className="text-base font-black text-emerald-300">
                    ₹{optionPlan.target3Premium.toFixed(1)}
                  </div>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between flex-wrap gap-2 text-xs text-slate-300">
                <span>
                  Capital: <b>₹{risk.capitalRequiredInr.toLocaleString('en-IN')}</b> ({risk.capitalPct}%) · Max SL:{' '}
                  <b className="text-rose-300">₹{risk.maxLossInr.toLocaleString('en-IN')}</b>
                </span>
                <span className="text-cyan-300 font-semibold">{risk.trailingAdvice}</span>
              </div>
            </div>

            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase text-white">
                  Committee Debate · {committee.scoreLabel}
                </h3>
                <span className="text-xs font-mono text-amber-300">{committee.summary}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="bg-emerald-950/20 border border-emerald-500/25 rounded-xl p-3 space-y-1">
                  <div className="font-bold text-emerald-400">
                    Bull Case (BUY CE) — {committee.bullVotes}
                  </div>
                  {committee.bullPoints.map((pt, i) => (
                    <div key={i} className="text-slate-300">
                      • {pt}
                    </div>
                  ))}
                </div>
                <div className="bg-rose-950/20 border border-rose-500/25 rounded-xl p-3 space-y-1">
                  <div className="font-bold text-rose-400">
                    Bear Case (BUY PE) — {committee.bearVotes}
                  </div>
                  {committee.bearPoints.map((pt, i) => (
                    <div key={i} className="text-slate-300">
                      • {pt}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="text-xs font-black uppercase text-emerald-300">
                Scanner Thesis ({scanner.autoPickedStrategy} · {evolve.activeVersion})
              </div>
              <p className="text-xs text-slate-300">{scanner.thesis}</p>
              <p className="text-xs text-cyan-300">{flow.summary}</p>
              <p className="text-xs text-amber-300">{news.summary}</p>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => onPaperFeedback('WIN')}
                  className="flex-1 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/35 text-xs font-bold"
                >
                  ✓ Paper Win
                </button>
                <button
                  type="button"
                  onClick={() => onPaperFeedback('LOSS')}
                  className="flex-1 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/35 text-xs font-bold"
                >
                  ✗ Paper Loss
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. TAB 3: EVOLVE */}
      {activeTab === 'EVOLVE' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-2">
              <div className="text-xs font-black uppercase text-cyan-300">
                7-Step Self-Improvement Loop · {evolve.baseStrategy}
              </div>
              <div className="text-xs text-slate-200">
                <b>Diagnosis:</b> {evolve.diagnosis}
              </div>
              <div className="text-xs text-slate-400">
                <b>Hypothesis:</b> {evolve.hypothesis}
              </div>
              <div className="text-xs text-emerald-300 font-mono">{evolve.summary}</div>
            </div>

            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 text-xs font-bold text-white">
                All {scanner.totalTested} Intraday Strategies Leaderboard
              </div>
              <div className="max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-black/30 text-[10px] text-slate-400 uppercase sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Strategy</th>
                      <th className="px-3 py-2 text-right">Trades</th>
                      <th className="px-3 py-2 text-right">Win%</th>
                      <th className="px-3 py-2 text-right">Net R</th>
                      <th className="px-3 py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {scanner.selection.rankedReports.map((r) => (
                      <tr key={r.strategy}>
                        <td className="px-3 py-2 font-sans text-white">{r.strategy}</td>
                        <td className="px-3 py-2 text-right">{r.closedCount}</td>
                        <td className="px-3 py-2 text-right">{r.winRate}%</td>
                        <td
                          className={`px-3 py-2 text-right font-bold ${
                            r.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {r.totalR >= 0 ? '+' : ''}
                          {r.totalR}R
                        </td>
                        <td className="px-3 py-2 text-right">
                          {r.latestActiveTrade
                            ? `BUY ${r.latestActiveTrade.side}`
                            : r.passed
                              ? 'PASS'
                              : 'FAIL'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4">
              <div className="text-xs font-black uppercase text-white mb-3">Event Timeline</div>
              <div className="max-h-96 overflow-y-auto space-y-2 text-xs">
                {timeline.map((ev) => (
                  <div
                    key={ev.id}
                    className="bg-black/30 border border-slate-800/70 rounded-xl p-2.5"
                  >
                    <div className="flex justify-between font-mono text-[10px]">
                      <span className="text-cyan-300 font-bold">
                        {ev.type} · {ev.symbol}
                      </span>
                      <span className="text-slate-500">{ev.timeIst}</span>
                    </div>
                    <div className="text-slate-300 mt-1">{ev.detail}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. TAB 4: SWING LAB (23) */}
      {activeTab === 'SWING' && (
        <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-black uppercase text-white">
                Swing Lab · 23 Strategies (1D)
              </h2>
              <p className="text-xs text-slate-400">
                VCP Tightening Break, 20/55-Day Turtle, Pocket Pivot, RS Leader — 3R target
              </p>
            </div>
            <button
              type="button"
              onClick={onReloadSwing}
              disabled={swingLoading}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center gap-1.5"
            >
              <RefreshCw size={14} className={swingLoading ? 'animate-spin' : ''} />
              <span>{swingLoading ? 'Loading 1D…' : 'Refresh Swing'}</span>
            </button>
          </div>
          {swingError && <div className="text-xs text-rose-400">{swingError}</div>}
          {swingResult && (
            <div className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-black/40 text-[10px] text-slate-400 uppercase sticky top-0">
                  <tr>
                    <th className="px-4 py-3">Swing Strategy</th>
                    <th className="px-4 py-3 text-right">Trades</th>
                    <th className="px-4 py-3 text-right">Win%</th>
                    <th className="px-4 py-3 text-right">Net R</th>
                    <th className="px-4 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {swingResult.rankedReports.map((r) => (
                    <tr key={r.strategy}>
                      <td className="px-4 py-2.5 font-sans font-semibold text-white">
                        {r.strategy}
                      </td>
                      <td className="px-4 py-2.5 text-right">{r.closedCount}</td>
                      <td className="px-4 py-2.5 text-right">{r.winRate}%</td>
                      <td
                        className={`px-4 py-2.5 text-right font-bold ${
                          r.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {r.totalR >= 0 ? '+' : ''}
                        {r.totalR}R
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {r.latestActiveTrade
                          ? `BUY ${r.latestActiveTrade.side}`
                          : r.passed
                            ? 'PASS'
                            : 'FAIL'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 6. TAB 5: RESEARCH & SWOT */}
      {activeTab === 'RESEARCH' && (
        <div className="space-y-4">
          <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 flex flex-col md:flex-row justify-between md:items-center gap-4">
            <div>
              <div className="text-xs text-slate-400 uppercase font-bold">
                {research.sectorName} · Lot {research.lotSize}
              </div>
              <h2 className="text-2xl font-black text-white">{research.name}</h2>
              <div className="space-y-1 text-xs text-slate-300 mt-2 max-w-2xl">
                {research.summaryLines.map((l, i) => (
                  <p key={i}>{l}</p>
                ))}
              </div>
            </div>
            <div className="text-right">
              <div className="text-4xl font-black font-mono text-emerald-400">
                {research.score}/100
              </div>
              <div className="text-sm font-bold uppercase text-slate-400">{research.grade}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="bg-emerald-950/20 border border-emerald-500/25 rounded-2xl p-4">
              <div className="font-black text-emerald-400 uppercase mb-2">Strengths</div>
              <ul className="space-y-1 text-slate-300 list-disc pl-4">
                {research.swot.strengths.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
            <div className="bg-rose-950/20 border border-rose-500/25 rounded-2xl p-4">
              <div className="font-black text-rose-400 uppercase mb-2">Weaknesses</div>
              <ul className="space-y-1 text-slate-300 list-disc pl-4">
                {research.swot.weaknesses.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
            <div className="bg-blue-950/20 border border-blue-500/25 rounded-2xl p-4">
              <div className="font-black text-blue-400 uppercase mb-2">Opportunities</div>
              <ul className="space-y-1 text-slate-300 list-disc pl-4">
                {research.swot.opportunities.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
            <div className="bg-amber-950/20 border border-amber-500/25 rounded-2xl p-4">
              <div className="font-black text-amber-300 uppercase mb-2">Threats</div>
              <ul className="space-y-1 text-slate-300 list-disc pl-4">
                {research.swot.threats.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* 7. TAB 6: SYSTEM & RISK */}
      {activeTab === 'SYSTEM' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <HeartPulse size={18} className="text-emerald-400" />
                <h3 className="text-base font-black uppercase text-white">
                  System Health Doctor ({doctorReport.healthScore}%)
                </h3>
              </div>
              <button
                type="button"
                onClick={onRunDoctorScan}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white"
              >
                Scan Now
              </button>
            </div>
            <div className="max-h-60 overflow-y-auto space-y-2 text-xs">
              {doctorReport.logs.map((l) => (
                <div key={l.id} className="bg-black/30 rounded-xl p-3 border border-slate-800/70">
                  <div className="flex justify-between font-mono text-[10px] mb-1">
                    <span className="text-cyan-300">
                      [{l.severity}] {l.category}
                    </span>
                    <span className="text-slate-500">{l.timeIst}</span>
                  </div>
                  <div className="text-slate-200 font-semibold">{l.issue}</div>
                  <div className="text-slate-400 text-[11px] mt-0.5">{l.actionTaken}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders size={18} className="text-amber-300" />
                <h3 className="text-base font-black uppercase text-white">
                  Risk &amp; Budget Manager
                </h3>
              </div>
              <button
                type="button"
                onClick={onRunSyncNow}
                className="px-3 py-1 rounded-lg bg-cyan-600 text-xs font-bold flex items-center gap-1"
              >
                <Database size={12} /> Sync F&amp;O ({syncStatus.totalStocks})
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-400 block font-bold">Capital (₹)</span>
                <input
                  type="number"
                  value={draftRisk.capitalInr}
                  onChange={(e) =>
                    setDraftRisk({ ...draftRisk, capitalInr: Number(e.target.value) || 100000 })
                  }
                  className="w-full bg-black/40 border border-slate-700 rounded-xl px-3 py-2 font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block font-bold">Max Risk / Trade (%)</span>
                <input
                  type="number"
                  step={0.5}
                  value={draftRisk.maxRiskPerTradePct}
                  onChange={(e) =>
                    setDraftRisk({ ...draftRisk, maxRiskPerTradePct: Number(e.target.value) || 2 })
                  }
                  className="w-full bg-black/40 border border-slate-700 rounded-xl px-3 py-2 font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block font-bold">Position Cap (%)</span>
                <input
                  type="number"
                  step={5}
                  value={draftRisk.maxPositionCapPct}
                  onChange={(e) =>
                    setDraftRisk({ ...draftRisk, maxPositionCapPct: Number(e.target.value) || 25 })
                  }
                  className="w-full bg-black/40 border border-slate-700 rounded-xl px-3 py-2 font-mono text-white"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => onSaveRiskProfile(draftRisk)}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white"
            >
              Save Risk Budget
            </button>
          </div>
        </div>
      )}
    </div>
  );
};