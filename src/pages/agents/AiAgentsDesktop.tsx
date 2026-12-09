// src/pages/agents/AiAgentsDesktop.tsx
import React, { useEffect, useState } from 'react';
import {
  Activity,
  Database,
  FileText,
  HeartPulse,
  RefreshCw,
  Sliders,
  TrendingUp,
} from 'lucide-react';
import { AgentBentoGrid } from './AgentBentoGrid';
import type { AiAgentsViewProps } from './AiAgentsPage';

export const AiAgentsDesktop: React.FC<AiAgentsViewProps> = (props) => {
  const {
    activeTab,
    swingResult,
    swingLoading,
    swingError,
    syncStatus,
    doctorReport,
    riskProfile,
    journalCount,
    feedbackBanner,
    onTabChange,
    onSaveRiskProfile,
    onRunSyncNow,
    onRunDoctorScan,
    onOpenJournal,
    onReloadSwing,
  } = props;

  const [draftRisk, setDraftRisk] = useState(riskProfile);
  useEffect(() => setDraftRisk(riskProfile), [riskProfile]);

  return (
    <div className="p-2 sm:p-4 text-white max-w-[1480px] mx-auto space-y-3 select-none pb-24">
      {/* Minimal Terminal Utility Switcher (No single-stock NIFTY/BANKNIFTY bar!) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onTabChange('GRID')}
            className={`px-3 py-1 rounded text-xs font-mono font-bold flex items-center gap-1.5 border cursor-pointer ${
              activeTab === 'GRID'
                ? 'bg-emerald-500 text-black border-emerald-400'
                : 'bg-[#07090d] text-slate-400 border-white/15 hover:text-white'
            }`}
          >
            <Activity size={13} />
            <span>LIVE 12-AI AGENT TERMINAL</span>
          </button>

          <button
            type="button"
            onClick={() => onTabChange('SWING')}
            className={`px-3 py-1 rounded text-xs font-mono font-bold flex items-center gap-1.5 border cursor-pointer ${
              activeTab === 'SWING'
                ? 'bg-emerald-500 text-black border-emerald-400'
                : 'bg-[#07090d] text-slate-400 border-white/15 hover:text-white'
            }`}
          >
            <TrendingUp size={13} />
            <span>23 SWING LAB</span>
          </button>

          <button
            type="button"
            onClick={() => onTabChange('SYSTEM')}
            className={`px-3 py-1 rounded text-xs font-mono font-bold flex items-center gap-1.5 border cursor-pointer ${
              activeTab === 'SYSTEM'
                ? 'bg-emerald-500 text-black border-emerald-400'
                : 'bg-[#07090d] text-slate-400 border-white/15 hover:text-white'
            }`}
          >
            <HeartPulse size={13} />
            <span>DOCTOR &amp; RISK BUDGET</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {feedbackBanner && (
            <span className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 rounded">
              {feedbackBanner}
            </span>
          )}
          <button
            type="button"
            onClick={onOpenJournal}
            className="px-3 py-1 rounded bg-[#07090d] hover:bg-white/10 border border-white/15 text-xs font-mono font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <FileText size={12} className="text-emerald-400" />
            <span>PAPER JOURNAL ({journalCount})</span>
          </button>
        </div>
      </div>

      {/* MAIN VIEW: FULL-SCREEN VIDEO-STYLE ANIMATED 12-AI-AGENT TERMINAL */}
      {(activeTab === 'GRID' ||
        activeTab === 'DESK' ||
        activeTab === 'EVOLVE' ||
        activeTab === 'RESEARCH') && <AgentBentoGrid props={props} />}

      {/* OPTIONAL VIEW 2: 23 SWING STRATEGIES */}
      {activeTab === 'SWING' && (
        <div className="bg-[#050608] border border-white/15 rounded-lg p-4 space-y-3 font-mono">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-black uppercase text-white">
                SWING LAB · 23 INSTITUTIONAL DAILY STRATEGIES (1D)
              </h2>
              <p className="text-xs text-slate-400">
                VCP Tightening Break, 20/55-Day Turtle, Pocket Pivot, RS Leader — 3R target
              </p>
            </div>
            <button
              type="button"
              onClick={onReloadSwing}
              disabled={swingLoading}
              className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/15 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={swingLoading ? 'animate-spin' : ''} />
              <span>{swingLoading ? 'Scanning 1D…' : 'Rescan Swing'}</span>
            </button>
          </div>
          {swingError && <div className="text-xs text-rose-400">{swingError}</div>}
          {swingResult && (
            <div className="max-h-[460px] overflow-y-auto rounded border border-white/15">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-white/5 text-[10px] text-slate-400 uppercase sticky top-0">
                  <tr>
                    <th className="px-3 py-2.5">Swing Strategy</th>
                    <th className="px-3 py-2.5 text-right">Trades</th>
                    <th className="px-3 py-2.5 text-right">Win%</th>
                    <th className="px-3 py-2.5 text-right">Net R</th>
                    <th className="px-3 py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {swingResult.rankedReports.map((r) => (
                    <tr key={r.strategy}>
                      <td className="px-3 py-2 text-white">{r.strategy}</td>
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
          )}
        </div>
      )}

      {/* OPTIONAL VIEW 3: SYSTEM DOCTOR & RISK BUDGET */}
      {activeTab === 'SYSTEM' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 font-mono">
          <div className="bg-[#050608] border border-white/15 rounded-lg p-4 space-y-3">
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <HeartPulse size={16} className="text-emerald-400" />
                <h3 className="text-sm font-black uppercase text-white">
                  system_doctor.ai ({doctorReport.healthScore}%)
                </h3>
              </div>
              <button
                type="button"
                onClick={onRunDoctorScan}
                className="px-3 py-1 rounded bg-emerald-500 text-black text-xs font-bold cursor-pointer"
              >
                Scan Now
              </button>
            </div>
            <div className="max-h-60 overflow-y-auto space-y-2 text-xs">
              {doctorReport.logs.map((l) => (
                <div key={l.id} className="bg-black/60 rounded p-2.5 border border-white/10">
                  <div className="flex justify-between text-[10px] mb-1">
                    <span className="text-emerald-400">
                      [{l.severity}] {l.category}
                    </span>
                    <span className="text-slate-500">{l.timeIst}</span>
                  </div>
                  <div className="text-slate-200 font-bold">{l.issue}</div>
                  <div className="text-slate-400 text-[11px] mt-0.5">{l.actionTaken}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#050608] border border-white/15 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders size={16} className="text-amber-300" />
                <h3 className="text-sm font-black uppercase text-white">
                  risk_guardian.ai · Capital Budget
                </h3>
              </div>
              <button
                type="button"
                onClick={onRunSyncNow}
                className="px-3 py-1 rounded bg-cyan-500 text-black text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Database size={12} /> Sync F&amp;O ({syncStatus.totalStocks})
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-slate-400 block">Capital (₹)</span>
                <input
                  type="number"
                  value={draftRisk.capitalInr}
                  onChange={(e) =>
                    setDraftRisk({ ...draftRisk, capitalInr: Number(e.target.value) || 100000 })
                  }
                  className="w-full bg-black border border-white/20 rounded px-2.5 py-1.5 text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block">Max SL Risk (%)</span>
                <input
                  type="number"
                  step={0.5}
                  value={draftRisk.maxRiskPerTradePct}
                  onChange={(e) =>
                    setDraftRisk({ ...draftRisk, maxRiskPerTradePct: Number(e.target.value) || 2 })
                  }
                  className="w-full bg-black border border-white/20 rounded px-2.5 py-1.5 text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block">Position Cap (%)</span>
                <input
                  type="number"
                  step={5}
                  value={draftRisk.maxPositionCapPct}
                  onChange={(e) =>
                    setDraftRisk({ ...draftRisk, maxPositionCapPct: Number(e.target.value) || 25 })
                  }
                  className="w-full bg-black border border-white/20 rounded px-2.5 py-1.5 text-white"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => onSaveRiskProfile(draftRisk)}
              className="w-full py-2 rounded bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black cursor-pointer"
            >
              SAVE RISK GUARDIAN RULES
            </button>
          </div>
        </div>
      )}
    </div>
  );
};