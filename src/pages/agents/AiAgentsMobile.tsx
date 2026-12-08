// src/pages/agents/AiAgentsMobile.tsx
import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart2,
  BookOpen,
  Cpu,
  FileText,
  HeartPulse,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import type { AiAgentsViewProps, AgentsSubTab } from './AiAgentsPage';

const TABS: Array<{ id: AgentsSubTab; label: string; icon: React.ReactNode }> = [
  { id: 'GRID', label: '11-Agent Grid', icon: <Activity size={13} /> },
  { id: 'DESK', label: 'Desk', icon: <Cpu size={13} /> },
  { id: 'EVOLVE', label: 'Evolve', icon: <Sparkles size={13} /> },
  { id: 'SWING', label: 'Swing', icon: <TrendingUp size={13} /> },
  { id: 'RESEARCH', label: 'Research', icon: <BookOpen size={13} /> },
  { id: 'SYSTEM', label: 'System', icon: <HeartPulse size={13} /> },
];

export const AiAgentsMobile: React.FC<AiAgentsViewProps> = ({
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
}) => {
  const [draftRisk, setDraftRisk] = useState(riskProfile);
  useEffect(() => setDraftRisk(riskProfile), [riskProfile]);

  const { scanner, flow, news, evolve, backtest, committee, optionPlan, risk, judge } = report;
  const isCE = judge.actionSide === 'CE' || (judge.actionSide === 'NONE' && optionPlan.side === 'CE');

  // 11-Agent Grid Data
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
    <div className="p-2.5 text-white space-y-3 select-none pb-24">
      {/* 1. Top Hero Card */}
      <div className="bg-[#0b1220] border border-emerald-500/30 rounded-2xl p-3 space-y-3 shadow-lg">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <StockLogoBadge symbol={selectedSymbol} rounded="full" />
            <div className="min-w-0">
              <div className="text-sm font-black uppercase truncate flex items-center gap-1.5">
                {selectedSymbol} <span className="text-[10px] text-cyan-300 font-mono bg-cyan-900/40 px-1.5 rounded">{judge.confidencePct}%</span>
              </div>
              <div className={`text-[10px] font-mono mt-0.5 px-1.5 py-0.5 rounded truncate inline-block border ${judge.verdict === 'SKIP' ? 'text-amber-300 border-amber-500/30 bg-amber-500/10' : isCE ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' : 'text-rose-300 border-rose-500/30 bg-rose-500/10'}`}>
                {judge.headline}
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-1.5 shrink-0">
            <button type="button" onClick={onOpenJournal} className="px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-bold flex items-center gap-1">
              <FileText size={11} /> <span>{journalCount}</span>
            </button>
            <button type="button" onClick={() => onOpenChart(selectedSymbol, research.name)} className="px-2 py-1 rounded-lg bg-emerald-600 text-[10px] font-bold flex items-center gap-1">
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
            className="w-full bg-[#070b13] border border-slate-700 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500"
          />
          {searchMatches.length > 0 && (
            <div className="absolute left-0 right-0 top-9 z-30 bg-[#0b1220] border border-slate-700 rounded-xl shadow-2xl max-h-48 overflow-y-auto">
              {searchMatches.map((m) => (
                <button type="button" key={m.symbol} onClick={() => onSelectSymbol(m.symbol)} className="w-full text-left px-3 py-2 text-xs hover:bg-slate-800 flex justify-between">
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
              className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold shrink-0 border transition-all ${
                selectedSymbol === q.symbol ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45' : 'bg-slate-900 text-slate-400 border-slate-800'
              }`}
            >
              {q.symbol}
            </button>
          ))}
        </div>
      </div>

      {/* 2. Sub-Tabs */}
      <div className="flex gap-1.5 overflow-x-auto scrollbar-hide border-b border-slate-800 pb-2">
        {TABS.map((t) => (
          <button
            type="button"
            key={t.id}
            onClick={() => onTabChange(t.id)}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 shrink-0 border transition-all ${
              activeTab === t.id ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' : 'bg-[#0b1220] text-slate-400 border-slate-800'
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

      {/* TAB: GRID (11-Agent Grid Overview) */}
      {activeTab === 'GRID' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
            {agentStrip.map((a) => (
              <div key={a.name} className={`rounded-lg border px-2 py-2 text-center transition-colors ${a.ok ? 'bg-emerald-950/25 border-emerald-500/35' : 'bg-slate-900/70 border-slate-800'}`}>
                <div className="text-[9px] font-bold text-slate-400 tracking-wider truncate mb-1">{a.name}</div>
                <div className={`text-[10px] font-mono font-black truncate ${a.ok ? 'text-emerald-300' : 'text-amber-300'}`}>{a.status}</div>
              </div>
            ))}
          </div>
          
          <div className={`rounded-xl border p-3 ${isCE ? 'bg-emerald-950/20 border-emerald-500/35' : 'bg-rose-950/20 border-rose-500/35'}`}>
            <div className="flex items-center justify-between text-xs font-black mb-2">
              <span>BUY {optionPlan.contractLabel}</span>
              <span className="font-mono text-cyan-300">Lot {optionPlan.lotSize}</span>
            </div>
            <div className="grid grid-cols-5 gap-1 text-center font-mono text-[10px] bg-black/40 rounded-lg p-2 border border-slate-800">
              <div><div className="text-slate-400">E</div><b>₹{optionPlan.entryPremium.toFixed(0)}</b></div>
              <div><div className="text-rose-400">SL</div><b className="text-rose-400">₹{optionPlan.stopLossPremium.toFixed(0)}</b></div>
              <div><div className="text-emerald-400">T1</div><b className="text-emerald-400">₹{optionPlan.target1Premium.toFixed(0)}</b></div>
              <div><div className="text-emerald-400">T2</div><b className="text-emerald-400">₹{optionPlan.target2Premium.toFixed(0)}</b></div>
              <div><div className="text-emerald-300">T3</div><b className="text-emerald-300">₹{optionPlan.target3Premium.toFixed(0)}</b></div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: DESK */}
      {activeTab === 'DESK' && (
        <div className="space-y-3">
          <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
            <div className="font-bold text-amber-300 flex justify-between">
              <span>Debate: {committee.scoreLabel}</span>
              <span>{committee.winner !== 'SPLIT' ? `Favors ${committee.winner}` : 'Split'}</span>
            </div>
            <div className="text-[11px] text-slate-300 pb-2 border-b border-slate-800/60">{scanner.thesis}</div>
            <div className="text-[11px] text-cyan-300">{flow.summary}</div>
            <div className="text-[11px] text-slate-400">{news.summary}</div>
            <div className="text-[10px] text-cyan-300 font-mono bg-black/30 rounded-lg p-2 border border-slate-800 mt-2">
              <b>Judge:</b> {judge.selfLearningNote}
            </div>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => onPaperFeedback('WIN')} className="flex-1 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[11px] font-bold">✓ Paper Win</button>
              <button type="button" onClick={() => onPaperFeedback('LOSS')} className="flex-1 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/35 text-[11px] font-bold">✗ Paper Loss</button>
            </div>
          </div>
        </div>
      )}

      {/* TAB: EVOLVE */}
      {activeTab === 'EVOLVE' && (
        <div className="space-y-3 text-xs">
          <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div className="font-bold text-cyan-300">{evolve.baseStrategy} ({evolve.activeVersion})</div>
            <div className="text-[11px] text-slate-300"><b>Diag:</b> {evolve.diagnosis}</div>
            <div className="text-[11px] text-slate-300"><b>Hypo:</b> {evolve.hypothesis}</div>
            <div className="text-[11px] text-emerald-300 font-bold">{evolve.summary}</div>
            <div className="text-[10px] text-slate-400 pt-1">Backtest: {backtest.gatesPassed}/5 Gates · {backtest.winRate}% Win</div>
          </div>
          
          <div className="bg-[#0b1220] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-800 font-bold">Experiment Table (v1.0 → v2.1)</div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[10px] font-mono whitespace-nowrap">
                <thead className="bg-black/30 text-slate-400 uppercase">
                  <tr><th className="px-2 py-2">Ver</th><th className="px-2 py-2">Change</th><th className="px-2 py-2 text-right">Win%</th><th className="px-2 py-2 text-right">R</th><th className="px-2 py-2 text-right">Status</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {evolve.experiments.map((row) => (
                    <tr key={row.version}>
                      <td className="px-2 py-2 font-bold text-white">{row.version}</td>
                      <td className="px-2 py-2 font-sans text-slate-300 truncate max-w-[120px]">{row.change}</td>
                      <td className="px-2 py-2 text-right">{row.winRate}%</td>
                      <td className={`px-2 py-2 text-right font-bold ${row.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{row.totalR >= 0 ? '+' : ''}{row.totalR}</td>
                      <td className="px-2 py-2 text-right">
                        <span className={`px-1.5 py-0.5 rounded font-bold ${row.status === 'PROMOTED' ? 'bg-emerald-500/20 text-emerald-300' : row.status === 'BASELINE' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-500'}`}>{row.status.slice(0, 4)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          
          <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div className="font-bold text-white mb-2">Event Timeline</div>
            <div className="max-h-60 overflow-y-auto space-y-2">
              {timeline.slice(0, 15).map((ev) => (
                <div key={ev.id} className="border-b border-slate-800/60 pb-1 text-[10px]">
                  <span className="font-mono text-cyan-300">{ev.type}</span> <span className="text-slate-500">{ev.timeIst}</span>
                  <div className="text-slate-300">{ev.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB: SWING */}
      {activeTab === 'SWING' && (
        <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold">23 Swing Strategies (1D)</span>
            <button type="button" onClick={onReloadSwing} className="px-2 py-1 rounded bg-slate-800 text-[10px] font-bold flex items-center gap-1">
              <RefreshCw size={10} className={swingLoading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
          {swingError && <div className="text-rose-400 text-[11px]">{swingError}</div>}
          
          {swingResult && (
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-left text-[10px] font-mono whitespace-nowrap">
                <thead className="bg-black/30 text-slate-400 uppercase">
                  <tr><th className="px-2 py-2">Strategy</th><th className="px-2 py-2 text-right">Win%</th><th className="px-2 py-2 text-right">Net R</th><th className="px-2 py-2 text-right">Status</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {swingResult.rankedReports.slice(0, 15).map((r) => (
                    <tr key={r.strategy}>
                      <td className="px-2 py-2 font-sans font-semibold text-white truncate max-w-[130px]">{r.strategy}</td>
                      <td className="px-2 py-2 text-right">{r.winRate}%</td>
                      <td className={`px-2 py-2 text-right font-bold ${r.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{r.totalR >= 0 ? '+' : ''}{r.totalR}R</td>
                      <td className="px-2 py-2 text-right">
                        <span className={`px-1.5 py-0.5 rounded font-bold ${r.latestActiveTrade ? 'bg-emerald-500/20 text-emerald-300' : r.passed ? 'text-emerald-400' : 'text-slate-500'}`}>
                          {r.latestActiveTrade ? `BUY ${r.latestActiveTrade.side}` : r.passed ? 'PASS' : 'FAIL'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB: RESEARCH */}
      {activeTab === 'RESEARCH' && (
        <div className="space-y-3">
          <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
            <div className="flex justify-between items-start">
              <div>
                <div className="font-black text-sm">{research.name}</div>
                <div className="text-[10px] text-slate-400">{research.sectorName}</div>
              </div>
              <div className="text-right">
                <div className="text-lg font-black font-mono text-emerald-400">{research.score}/100</div>
                <div className="text-[9px] uppercase text-slate-400">{research.grade}</div>
              </div>
            </div>
            {research.summaryLines.slice(0, 2).map((l, i) => <p key={i} className="text-[11px] text-slate-300 leading-snug">{l}</p>)}
          </div>
          
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-emerald-950/20 border border-emerald-500/25 rounded-xl p-2.5">
              <div className="font-black text-emerald-400 uppercase mb-1 text-[10px]">Strengths</div>
              {research.swot.strengths.slice(0, 3).map((s, i) => <div key={i} className="text-[10px] text-slate-300 leading-snug">• {s}</div>)}
            </div>
            <div className="bg-rose-950/20 border border-rose-500/25 rounded-xl p-2.5">
              <div className="font-black text-rose-400 uppercase mb-1 text-[10px]">Weaknesses</div>
              {research.swot.weaknesses.slice(0, 3).map((w, i) => <div key={i} className="text-[10px] text-slate-300 leading-snug">• {w}</div>)}
            </div>
          </div>
        </div>
      )}

      {/* TAB: SYSTEM */}
      {activeTab === 'SYSTEM' && (
        <div className="space-y-3 text-xs">
          <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold">Doctor: {doctorReport.healthScore}% · Heals: {doctorReport.autoHealsToday}</span>
              <button type="button" onClick={onRunDoctorScan} className="px-2.5 py-1 rounded bg-emerald-600 text-[10px] font-bold">Scan</button>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-slate-300">{syncStatus.totalStocks} F&amp;O Synced</span>
              <button type="button" onClick={onRunSyncNow} className="px-2.5 py-1 rounded bg-cyan-600 text-[10px] font-bold">Sync</button>
            </div>
          </div>
          <div className="bg-[#0b1220] border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="font-bold">Risk Budget (₹ / % / Cap%)</div>
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={draftRisk.capitalInr} onChange={(e) => setDraftRisk({ ...draftRisk, capitalInr: Number(e.target.value) || 100000 })} className="bg-black/40 border border-slate-700 rounded px-2 py-1 font-mono text-xs w-full outline-none" />
              <input type="number" step={0.5} value={draftRisk.maxRiskPerTradePct} onChange={(e) => setDraftRisk({ ...draftRisk, maxRiskPerTradePct: Number(e.target.value) || 2 })} className="bg-black/40 border border-slate-700 rounded px-2 py-1 font-mono text-xs w-full outline-none" />
              <input type="number" step={5} value={draftRisk.maxPositionCapPct} onChange={(e) => setDraftRisk({ ...draftRisk, maxPositionCapPct: Number(e.target.value) || 25 })} className="bg-black/40 border border-slate-700 rounded px-2 py-1 font-mono text-xs w-full outline-none" />
            </div>
            <button type="button" onClick={() => onSaveRiskProfile(draftRisk)} className="w-full py-1.5 rounded-lg bg-emerald-600 font-bold mt-1">Save Risk</button>
          </div>
        </div>
      )}
    </div>
  );
};