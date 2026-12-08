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
  Newspaper,
  RefreshCw,
  Search,
  Sliders,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import type { AiAgentsViewProps, AgentsSubTab } from './AiAgentsPage';

const TABS: Array<{ id: AgentsSubTab; label: string; icon: React.ReactNode }> = [
  { id: 'GRID', label: '11-Agent Grid', icon: <Activity size={14} /> },
  { id: 'DESK', label: 'Trade Desk', icon: <Cpu size={14} /> },
  { id: 'EVOLVE', label: 'Self-Improve Lab', icon: <Sparkles size={14} /> },
  { id: 'SWING', label: 'Swing Lab (23)', icon: <TrendingUp size={14} /> },
  { id: 'RESEARCH', label: 'Research & SWOT', icon: <BookOpen size={14} /> },
  { id: 'SYSTEM', label: 'Health · Risk', icon: <HeartPulse size={14} /> },
];

export const AiAgentsDesktop: React.FC<AiAgentsViewProps> = ({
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
  strategyMemory,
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
}) => {
  const [draftRisk, setDraftRisk] = useState(riskProfile);
  useEffect(() => setDraftRisk(riskProfile), [riskProfile]);

  const { scanner, flow, news, evolve, backtest, committee, optionPlan, risk, judge } = report;
  const isCE = judge.actionSide === 'CE' || (judge.actionSide === 'NONE' && optionPlan.side === 'CE');

  const agentStrip = [
    { name: '01 SCAN', status: `${scanner.passedCount}/${scanner.totalTested}`, ok: scanner.passedCount > 0 },
    { name: '02 FLOW', status: flow.sectorAligned ? 'ALIGNED' : 'MIXED', ok: flow.sectorAligned },
    { name: '03 NEWS', status: news.status, ok: news.status !== 'CAUTION' },
    { name: '04 EVOLVE', status: evolve.activeVersion, ok: evolve.promoted },
    { name: '05 REPLAY', status: `${backtest.gatesPassed}/${backtest.gatesTotal}`, ok: backtest.status === 'PASS' },
    { name: '06 DEBATE', status: committee.scoreLabel, ok: committee.winner !== 'SPLIT' },
    { name: '07 OPTION', status: `BUY ${optionPlan.side}`, ok: true },
    { name: '08 RISK', status: risk.status, ok: risk.status === 'SAFE' },
    { name: '09 JUDGE', status: `${judge.confidencePct}%`, ok: judge.verdict !== 'SKIP' },
    { name: '10 SYNC', status: `${syncStatus.totalStocks} F&O`, ok: syncStatus.state === 'SYNCED' },
    { name: '11 DOCTOR', status: `${doctorReport.healthScore}%`, ok: doctorReport.healthScore >= 85 },
  ];

  return (
    <div className="p-4 md:p-6 text-white max-w-[1400px] mx-auto space-y-5 select-none pb-24">
      {/* 1. Hero Header + Search + Telemetry Strip */}
      <section
        className="rounded-2xl border border-emerald-500/30 p-4 md:p-5 space-y-4 shadow-xl"
        style={{
          background:
            'linear-gradient(135deg, rgba(16,185,129,0.14) 0%, rgba(8,12,22,0.96) 50%, rgba(56,189,248,0.08) 100%)',
        }}
      >
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          {/* Left: Symbol Info & Verdict */}
          <div className="flex items-center gap-3">
            <StockLogoBadge symbol={selectedSymbol} rounded="full" />
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-lg md:text-xl font-black uppercase tracking-[0.1em] text-white">
                  AI Command Center · {selectedSymbol}
                </h1>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-black border shadow-sm ${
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
              <p className="text-[11px] md:text-xs text-slate-400 mt-0.5">
                {research.name} · 39 Intraday &amp; 23 Swing Strategies · Automated Option Desk
              </p>
            </div>
          </div>

          {/* Right: Search & Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative w-full sm:w-64">
              <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search symbol (HAL, RELIANCE)..."
                className="w-full bg-[#080d17] border border-slate-700 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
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

            <button
              type="button"
              onClick={onOpenJournal}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 transition-colors"
            >
              <FileText size={13} className="text-cyan-300" />
              <span>Journal ({journalCount})</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenChart(selectedSymbol, research.name)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5 transition-transform active:scale-95 shadow-lg"
            >
              <BarChart2 size={13} />
              <span>Open Chart</span>
            </button>
          </div>
        </div>

        {/* Quick Symbol Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide pb-1">
          {quickSymbols.map((item) => (
            <button
              type="button"
              key={item.symbol}
              onClick={() => onSelectSymbol(item.symbol)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition-all shrink-0 ${
                selectedSymbol === item.symbol
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50 shadow'
                  : 'bg-[#09101d] text-slate-400 border-slate-800 hover:text-white'
              }`}
            >
              {item.symbol}
            </button>
          ))}
        </div>

        {/* 11-Agent Telemetry Strip */}
        <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-11 gap-1.5">
          {agentStrip.map((a) => (
            <div
              key={a.name}
              className={`rounded-lg border px-2 py-1.5 text-center transition-colors ${
                a.ok
                  ? 'bg-emerald-950/25 border-emerald-500/35'
                  : 'bg-slate-900/70 border-slate-800'
              }`}
            >
              <div className="text-[9px] font-bold text-slate-400 tracking-wider truncate">
                {a.name}
              </div>
              <div
                className={`text-[10.5px] font-mono font-black truncate mt-0.5 ${
                  a.ok ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {a.status}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Sub-Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide border-b border-slate-800 pb-2">
        {TABS.map((t) => (
          <button
            type="button"
            key={t.id}
            onClick={() => onTabChange(t.id)}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all shrink-0 ${
              activeTab === t.id
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/45 shadow'
                : 'bg-[#0b1220] text-slate-400 border border-slate-800 hover:text-white'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
        {feedbackBanner && (
          <span className="ml-auto text-[11px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 px-3 py-1.5 rounded-lg shrink-0">
            {feedbackBanner}
          </span>
        )}
      </div>

      {/* 3. Tab Contents */}

      {/* TAB: GRID (Summary Overview) */}
      {activeTab === 'GRID' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
          <div
            className={`rounded-2xl border p-4 shadow-lg ${
              isCE
                ? 'bg-emerald-950/20 border-emerald-500/35'
                : 'bg-rose-950/20 border-rose-500/35'
            }`}
          >
            <h3 className="text-xs font-black uppercase tracking-wider mb-2">Option Entry Plan</h3>
            <div className="text-lg font-black text-white mb-3">
              BUY {optionPlan.contractLabel}
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs font-mono">
              <div className="bg-black/30 p-2 rounded-lg border border-slate-800">
                <div className="text-slate-400">Entry</div>
                <div className="font-bold text-white text-sm">
                  ₹{optionPlan.entryPremium.toFixed(1)}
                </div>
              </div>
              <div className="bg-black/30 p-2 rounded-lg border border-slate-800">
                <div className="text-rose-400">Stop Loss</div>
                <div className="font-bold text-rose-400 text-sm">
                  ₹{optionPlan.stopLossPremium.toFixed(1)}
                </div>
              </div>
              <div className="bg-black/30 p-2 rounded-lg border border-slate-800">
                <div className="text-emerald-400">Target 2 (2.2R)</div>
                <div className="font-bold text-emerald-400 text-sm">
                  ₹{optionPlan.target2Premium.toFixed(1)}
                </div>
              </div>
              <div className="bg-black/30 p-2 rounded-lg border border-slate-800">
                <div className="text-emerald-300">Target 3 (3.2R)</div>
                <div className="font-bold text-emerald-300 text-sm">
                  ₹{optionPlan.target3Premium.toFixed(1)}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 shadow-lg flex flex-col justify-between">
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-cyan-300 mb-2">
                AI Thesis &amp; Order Flow
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed mb-2">{scanner.thesis}</p>
              <p className="text-xs text-slate-400 leading-relaxed">{flow.summary}</p>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-800 flex justify-between items-center text-xs">
              <span className="font-bold text-white">Debate: {committee.scoreLabel}</span>
              <span className="text-amber-300 font-mono">
                {committee.winner !== 'SPLIT' ? `Favors BUY ${committee.winner}` : 'Split'}
              </span>
            </div>
          </div>

          <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 shadow-lg flex flex-col justify-between">
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-white mb-2">
                Self-Learning Memory
              </h3>
              <div className="text-xs font-mono text-cyan-300 bg-black/30 rounded-lg p-3 border border-slate-800 mb-4">
                {judge.selfLearningNote}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onPaperFeedback('WIN')}
                className="flex-1 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/35 text-xs font-bold transition-colors"
              >
                ✓ Paper Win
              </button>
              <button
                type="button"
                onClick={() => onPaperFeedback('LOSS')}
                className="flex-1 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/35 text-xs font-bold transition-colors"
              >
                ✗ Paper Loss
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB: DESK */}
      {activeTab === 'DESK' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Column */}
          <div className="lg:col-span-7 space-y-4">
            <div
              className={`rounded-2xl border p-4 shadow-lg ${
                optionPlan.side === 'CE'
                  ? 'bg-emerald-950/20 border-emerald-500/35'
                  : 'bg-rose-950/20 border-rose-500/35'
              }`}
            >
              <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  {optionPlan.side === 'CE' ? (
                    <TrendingUp size={18} className="text-emerald-400" />
                  ) : (
                    <TrendingDown size={18} className="text-rose-400" />
                  )}
                  <h2 className="text-base font-black text-white">
                    BUY {optionPlan.contractLabel}
                  </h2>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-black/40 text-cyan-300 border border-cyan-500/30">
                    {optionPlan.isLivePremium ? 'Live ATM Premium' : 'Delta-Est ATM Premium'}
                  </span>
                </div>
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
                  Capital:{' '}
                  <b className="text-white">
                    ₹{risk.capitalRequiredInr.toLocaleString('en-IN')}
                  </b>{' '}
                  ({risk.capitalPct}%) · Max SL:{' '}
                  <b className="text-rose-300">₹{risk.maxLossInr.toLocaleString('en-IN')}</b>
                </span>
                <span className="text-cyan-300 font-semibold">{risk.trailingAdvice}</span>
              </div>
            </div>

            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-3 shadow-lg">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-white">
                  Committee Debate · {committee.scoreLabel}
                </h3>
                <span className="text-xs font-mono text-amber-300">{committee.summary}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="bg-emerald-950/20 border border-emerald-500/25 rounded-xl p-3 space-y-1">
                  <div className="font-bold text-emerald-400 mb-2">
                    Bull Case (BUY CE) — {committee.bullVotes} Votes
                  </div>
                  {committee.bullPoints.length === 0 ? (
                    <div className="text-slate-500">No strong bullish points</div>
                  ) : (
                    committee.bullPoints.map((pt, i) => (
                      <div key={i} className="text-slate-300">
                        • {pt}
                      </div>
                    ))
                  )}
                </div>
                <div className="bg-rose-950/20 border border-rose-500/25 rounded-xl p-3 space-y-1">
                  <div className="font-bold text-rose-400 mb-2">
                    Bear Case (BUY PE) — {committee.bearVotes} Votes
                  </div>
                  {committee.bearPoints.length === 0 ? (
                    <div className="text-slate-500">No strong bearish points</div>
                  ) : (
                    committee.bearPoints.map((pt, i) => (
                      <div key={i} className="text-slate-300">
                        • {pt}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Right Column */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-3 shadow-lg">
              <div>
                <div className="text-[11px] font-black uppercase text-emerald-300">
                  Scanner Thesis ({scanner.autoPickedStrategy} · {evolve.activeVersion})
                </div>
                <p className="text-xs text-slate-300 mt-1">{scanner.thesis}</p>
              </div>
              <div className="border-t border-slate-800 pt-2.5">
                <div className="text-[11px] font-black uppercase text-cyan-300">
                  Order Flow &amp; Regime ({scanner.regime})
                </div>
                <p className="text-xs text-slate-300 mt-1">{flow.summary}</p>
              </div>
              <div className="border-t border-slate-800 pt-2.5">
                <div className="flex justify-between items-center">
                  <span className="text-[11px] font-black uppercase text-amber-300 flex items-center gap-1">
                    <Newspaper size={12} /> News &amp; Events
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-200">
                    {news.status}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">{news.summary}</p>
              </div>
            </div>

            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-3 shadow-lg">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-white">
                  Carbon Judge Reasoning
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onPaperFeedback('WIN')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/35 text-[10px] font-bold"
                  >
                    ✓ Paper Win
                  </button>
                  <button
                    type="button"
                    onClick={() => onPaperFeedback('LOSS')}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/35 text-[10px] font-bold"
                  >
                    ✗ Paper Loss
                  </button>
                </div>
              </div>
              <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                {judge.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
              <div className="text-[11px] text-cyan-300 font-mono bg-black/30 rounded-lg p-2 border border-slate-800">
                {judge.selfLearningNote}
              </div>
            </div>

            {Object.keys(strategyMemory).length > 0 && (
              <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-2 shadow-lg">
                <div className="text-xs font-black uppercase text-slate-300">
                  Live Self-Learning Strategy Trust
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto text-xs font-mono">
                  {Object.entries(strategyMemory).map(([name, st]) => (
                    <div
                      key={name}
                      className="flex items-center justify-between border-b border-slate-800/60 pb-1"
                    >
                      <span className="font-sans text-white truncate max-w-[190px]">{name}</span>
                      <span className="text-slate-300">
                        {st.wins}W-{st.losses}L · {st.netR >= 0 ? '+' : ''}
                        {st.netR}R ·{' '}
                        <b className={st.trustAdjustment >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {st.trustAdjustment >= 0 ? '+' : ''}
                          {st.trustAdjustment}%
                        </b>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: EVOLVE */}
      {activeTab === 'EVOLVE' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-2 shadow-lg">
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

            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl overflow-hidden shadow-lg">
              <div className="px-4 py-3 border-b border-slate-800 text-xs font-bold text-white">
                Experiment Ledger (v1.0 → v2.1)
              </div>
              {evolve.experiments.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">
                  Need 25+ candles to run evolution loop.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="bg-black/30 text-[10px] text-slate-400 uppercase">
                      <tr>
                        <th className="px-3 py-2">Ver</th>
                        <th className="px-3 py-2">Change</th>
                        <th className="px-3 py-2 text-right">Trades</th>
                        <th className="px-3 py-2 text-right">Win%</th>
                        <th className="px-3 py-2 text-right">Net R</th>
                        <th className="px-3 py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {evolve.experiments.map((row) => (
                        <tr key={row.version}>
                          <td className="px-3 py-2 font-bold text-white">{row.version}</td>
                          <td className="px-3 py-2 font-sans text-slate-300">{row.change}</td>
                          <td className="px-3 py-2 text-right">{row.tradesCount}</td>
                          <td className="px-3 py-2 text-right">{row.winRate}%</td>
                          <td
                            className={`px-3 py-2 text-right font-bold ${
                              row.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {row.totalR >= 0 ? '+' : ''}
                            {row.totalR}R
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                row.status === 'PROMOTED'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : row.status === 'BASELINE'
                                    ? 'bg-blue-500/20 text-blue-300'
                                    : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Strategy Leaderboard */}
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl overflow-hidden shadow-lg">
              <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-bold text-white">
                  All {scanner.totalTested} Intraday Strategies
                </span>
                <span className="font-mono text-emerald-400">
                  {scanner.passedCount} Pass · {scanner.failedCount} Fail
                </span>
              </div>
              <div className="max-h-72 overflow-y-auto">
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
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              r.latestActiveTrade
                                ? r.latestActiveTrade.side === 'CE'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-rose-500/20 text-rose-300'
                                : r.passed
                                  ? 'bg-emerald-500/10 text-emerald-400'
                                  : 'bg-slate-800 text-slate-500'
                            }`}
                          >
                            {r.latestActiveTrade
                              ? `BUY ${r.latestActiveTrade.side}`
                              : r.passed
                                ? 'PASS'
                                : 'FAIL'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 space-y-2 shadow-lg">
              <div className="text-xs font-black uppercase text-white flex justify-between">
                <span>5-Gate Walk-Forward</span>
                <span className="font-mono text-emerald-400">
                  {backtest.gatesPassed}/{backtest.gatesTotal} ({backtest.status})
                </span>
              </div>
              {backtest.checks.map((c) => (
                <div
                  key={c.gate}
                  className="flex justify-between text-xs border-b border-slate-800/60 pb-1.5 pt-1"
                >
                  <span className={c.passed ? 'text-emerald-300' : 'text-rose-300'}>
                    {c.passed ? '✓' : '✗'} {c.gate}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">{c.detail}</span>
                </div>
              ))}
            </div>

            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-4 shadow-lg">
              <div className="text-xs font-black uppercase text-white mb-3">Event Timeline</div>
              {timeline.length === 0 ? (
                <div className="text-xs text-slate-500">No events logged yet.</div>
              ) : (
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
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB: SWING */}
      {activeTab === 'SWING' && (
        <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black uppercase text-white">
                Swing Lab · 23 Strategies (1D)
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                VCP Tightening Break, 20/55-Day Turtle, Pocket Pivot, RS Leader — 3R target after
                delivery costs
              </p>
            </div>
            <button
              type="button"
              onClick={onReloadSwing}
              disabled={swingLoading}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 transition-colors"
            >
              <RefreshCw size={14} className={swingLoading ? 'animate-spin' : ''} />
              <span>{swingLoading ? 'Loading 1D…' : 'Refresh Swing'}</span>
            </button>
          </div>
          {swingError && (
            <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-xs text-rose-300">
              {swingError}
            </div>
          )}

          {swingResult && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                  <div className="text-slate-400">Tested</div>
                  <div className="text-xl font-black font-mono text-white">
                    {swingResult.totalTested}
                  </div>
                </div>
                <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                  <div className="text-slate-400">Passed</div>
                  <div className="text-xl font-black font-mono text-emerald-400">
                    {swingResult.passedCount}
                  </div>
                </div>
                <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                  <div className="text-slate-400">#1 Swing Pick</div>
                  <div className="text-sm font-black text-cyan-300 truncate mt-1">
                    {swingResult.bestStrategy?.strategy || '--'}
                  </div>
                </div>
                <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                  <div className="text-slate-400">Active Trigger</div>
                  <div className="text-sm font-black font-mono text-amber-300 mt-1">
                    {swingResult.activeTrade
                      ? `BUY ${swingResult.activeTrade.side} @ ₹${swingResult.activeTrade.entryPrice}`
                      : 'Watching'}
                  </div>
                </div>
              </div>

              <div className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-800">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-black/40 text-[10px] text-slate-400 uppercase sticky top-0">
                    <tr>
                      <th className="px-4 py-3">Swing Strategy</th>
                      <th className="px-4 py-3 text-right">Trades</th>
                      <th className="px-4 py-3 text-right">Win%</th>
                      <th className="px-4 py-3 text-right">Net R</th>
                      <th className="px-4 py-3 text-right">WF</th>
                      <th className="px-4 py-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {swingResult.rankedReports.map((r) => (
                      <tr key={r.strategy} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3 font-sans font-semibold text-white">
                          {r.strategy}
                        </td>
                        <td className="px-4 py-3 text-right">{r.closedCount}</td>
                        <td className="px-4 py-3 text-right">{r.winRate}%</td>
                        <td
                          className={`px-4 py-3 text-right font-bold ${
                            r.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {r.totalR >= 0 ? '+' : ''}
                          {r.totalR}R
                        </td>
                        <td className="px-4 py-3 text-right text-slate-400">
                          {r.walkForwardPassed}/{r.walkForwardTotal}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              r.latestActiveTrade
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : r.passed
                                  ? 'bg-emerald-500/10 text-emerald-400'
                                  : 'bg-slate-800 text-slate-500'
                            }`}
                          >
                            {r.latestActiveTrade
                              ? `BUY ${r.latestActiveTrade.side}`
                              : r.passed
                                ? 'PASS'
                                : 'FAIL'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB: RESEARCH */}
      {activeTab === 'RESEARCH' && (
        <div className="space-y-4">
          <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 flex flex-col md:flex-row justify-between md:items-center gap-4 shadow-xl">
            <div>
              <div className="text-xs text-slate-400 uppercase font-bold mb-1">
                {research.sectorName} · Lot {research.lotSize}
              </div>
              <h2 className="text-2xl font-black text-white">{research.name}</h2>
              <div className="space-y-1.5 text-xs text-slate-300 mt-3 max-w-2xl">
                {research.summaryLines.map((l, i) => (
                  <p key={i}>{l}</p>
                ))}
              </div>
            </div>
            <div className="text-left md:text-right shrink-0">
              <div className="text-4xl font-black font-mono text-emerald-400">
                {research.score}/100
              </div>
              <div className="text-sm font-bold uppercase text-slate-400 mt-1">
                {research.grade}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {research.pillars.map((p) => (
              <div
                key={p.label}
                className="bg-black/35 border border-slate-800 rounded-xl p-3 text-center"
              >
                <div className="text-[10px] text-slate-400 uppercase font-bold">{p.label}</div>
                <div className="text-base font-mono font-black text-white mt-1">
                  {p.score.toFixed(1)}/10
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-3 shadow-lg">
              <h3 className="text-sm font-black uppercase text-indigo-300 mb-2">
                Macro &amp; Sector Drivers
              </h3>
              {research.drivers.map((d) => (
                <div key={d.factor} className="text-xs border-b border-slate-800/60 pb-2">
                  <b className="text-white">{d.factor}</b>{' '}
                  <span
                    className={
                      d.effect === 'positive'
                        ? 'text-emerald-400'
                        : d.effect === 'negative'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                    }
                  >
                    ({d.effect})
                  </span>
                  <p className="text-slate-400 text-[11px] mt-1">{d.why}</p>
                </div>
              ))}
            </div>
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-3 shadow-lg">
              <h3 className="text-sm font-black uppercase text-cyan-300 mb-2">Sector Peers</h3>
              {research.peers.length === 0 ? (
                <div className="text-xs text-slate-500">Index has no peer list.</div>
              ) : (
                <div className="space-y-1">
                  {research.peers.map((pr) => (
                    <button
                      type="button"
                      key={pr.symbol}
                      onClick={() => onSelectSymbol(pr.symbol)}
                      className="w-full flex items-center justify-between text-xs py-2 px-3 rounded-lg hover:bg-slate-800 transition-colors"
                    >
                      <span className="font-bold text-white">{pr.symbol}</span>
                      <span className="font-mono">
                        ₹{pr.ltp.toFixed(1)}{' '}
                        <b className={pr.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          ({pr.changePct >= 0 ? '+' : ''}
                          {pr.changePct.toFixed(2)}%)
                        </b>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="bg-emerald-950/20 border border-emerald-500/25 rounded-2xl p-4 shadow-lg">
              <div className="font-black text-emerald-400 uppercase mb-2">Strengths</div>
              <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                {research.swot.strengths.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
            <div className="bg-rose-950/20 border border-rose-500/25 rounded-2xl p-4 shadow-lg">
              <div className="font-black text-rose-400 uppercase mb-2">Weaknesses</div>
              <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                {research.swot.weaknesses.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
            <div className="bg-blue-950/20 border border-blue-500/25 rounded-2xl p-4 shadow-lg">
              <div className="font-black text-blue-400 uppercase mb-2">Opportunities</div>
              <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                {research.swot.opportunities.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
            <div className="bg-amber-950/20 border border-amber-500/25 rounded-2xl p-4 shadow-lg">
              <div className="font-black text-amber-300 uppercase mb-2">Threats</div>
              <ul className="space-y-1.5 text-slate-300 list-disc pl-4">
                {research.swot.threats.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* TAB: SYSTEM (Health & Risk) */}
      {activeTab === 'SYSTEM' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <HeartPulse size={18} className="text-emerald-400" />
                <h3 className="text-base font-black uppercase text-white">System Health Doctor</h3>
              </div>
              <button
                type="button"
                onClick={onRunDoctorScan}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition-colors"
              >
                Scan Now
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3 font-mono text-xs">
              <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                <div className="text-slate-400 mb-1">Health Score</div>
                <div className="text-2xl font-black text-emerald-400">
                  {doctorReport.healthScore}%
                </div>
              </div>
              <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                <div className="text-slate-400 mb-1">Live Quotes</div>
                <div className="text-2xl font-black text-white">
                  {doctorReport.liveQuotesCount}
                </div>
              </div>
              <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                <div className="text-slate-400 mb-1">Auto-Heals</div>
                <div className="text-2xl font-black text-cyan-300">
                  {doctorReport.autoHealsToday}
                </div>
              </div>
            </div>
            <div className="max-h-60 overflow-y-auto space-y-2 text-xs pr-2">
              {doctorReport.logs.map((l) => (
                <div key={l.id} className="bg-black/30 rounded-xl p-3 border border-slate-800/70">
                  <div className="flex justify-between font-mono text-[10px] mb-1">
                    <span
                      className={
                        l.severity === 'ERROR'
                          ? 'text-rose-400'
                          : l.severity === 'HEALED'
                            ? 'text-emerald-400'
                            : 'text-cyan-300'
                      }
                    >
                      [{l.severity}] {l.category}
                    </span>
                    <span className="text-slate-500">{l.timeIst}</span>
                  </div>
                  <div className="text-slate-200 font-semibold">{l.issue}</div>
                  <div className="text-slate-400 text-[11px] mt-1">{l.actionTaken}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-3 shadow-xl">
              <div className="flex justify-between items-center">
                <div className="flex items-center gap-2">
                  <Database size={18} className="text-cyan-400" />
                  <h3 className="text-base font-black uppercase text-white">
                    Daily F&amp;O Sync Agent
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={onRunSyncNow}
                  className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white transition-colors"
                >
                  Sync Now
                </button>
              </div>
              <div className="text-sm text-slate-300">{syncStatus.message}</div>
              <div className="grid grid-cols-3 gap-3 text-xs font-mono">
                <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                  <div className="text-slate-400 mb-1">Stocks</div>
                  <div className="text-lg font-black text-white">{syncStatus.totalStocks}</div>
                </div>
                <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                  <div className="text-slate-400 mb-1">Sectors</div>
                  <div className="text-lg font-black text-white">{syncStatus.totalSectors}</div>
                </div>
                <div className="bg-black/35 rounded-xl p-3 border border-slate-800">
                  <div className="text-slate-400 mb-1">Indices</div>
                  <div className="text-lg font-black text-white">{syncStatus.totalIndices}</div>
                </div>
              </div>
            </div>

            <div className="bg-[#0b1220] border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
              <div className="flex items-center gap-2">
                <Sliders size={18} className="text-amber-300" />
                <h3 className="text-base font-black uppercase text-white">
                  Risk &amp; Budget Manager
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <label className="space-y-1.5">
                  <span className="text-slate-400 block font-bold uppercase">
                    Trading Capital (₹)
                  </span>
                  <input
                    type="number"
                    min={10000}
                    step={5000}
                    value={draftRisk.capitalInr}
                    onChange={(e) =>
                      setDraftRisk({ ...draftRisk, capitalInr: Number(e.target.value) || 100000 })
                    }
                    className="w-full bg-black/40 border border-slate-700 rounded-xl px-3 py-2 font-mono text-white text-sm focus:border-emerald-500 outline-none transition-colors"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-slate-400 block font-bold uppercase">
                    Max Risk / Trade (%)
                  </span>
                  <input
                    type="number"
                    min={0.5}
                    max={10}
                    step={0.5}
                    value={draftRisk.maxRiskPerTradePct}
                    onChange={(e) =>
                      setDraftRisk({
                        ...draftRisk,
                        maxRiskPerTradePct: Number(e.target.value) || 2,
                      })
                    }
                    className="w-full bg-black/40 border border-slate-700 rounded-xl px-3 py-2 font-mono text-white text-sm focus:border-emerald-500 outline-none transition-colors"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-slate-400 block font-bold uppercase">Position Cap (%)</span>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    step={5}
                    value={draftRisk.maxPositionCapPct}
                    onChange={(e) =>
                      setDraftRisk({
                        ...draftRisk,
                        maxPositionCapPct: Number(e.target.value) || 25,
                      })
                    }
                    className="w-full bg-black/40 border border-slate-700 rounded-xl px-3 py-2 font-mono text-white text-sm focus:border-emerald-500 outline-none transition-colors"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() => onSaveRiskProfile(draftRisk)}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white transition-colors shadow-lg active:scale-95"
              >
                Save Risk Budget
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};