// src/pages/agents/AiAgentsMobile.tsx
import React from 'react';
import { Activity, FileText, HeartPulse, TrendingUp } from 'lucide-react';
import { AgentBentoGrid } from './AgentBentoGrid';
import type { AiAgentsViewProps } from './AiAgentsPage';

export const AiAgentsMobile: React.FC<AiAgentsViewProps> = (props) => {
  const {
    activeTab,
    swingResult,
    doctorReport,
    syncStatus,
    journalCount,
    onTabChange,
    onRunDoctorScan,
    onRunSyncNow,
    onOpenJournal,
  } = props;

  return (
    <div className="p-2 text-white space-y-2.5 select-none pb-24 font-mono">
      {/* Compact Terminal Bar */}
      <div className="flex items-center justify-between gap-1.5 overflow-x-auto scrollbar-hide">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onTabChange('GRID')}
            className={`px-2.5 py-1 rounded text-[10px] font-bold flex items-center gap-1 border shrink-0 ${
              activeTab === 'GRID'
                ? 'bg-emerald-500 text-black border-emerald-400'
                : 'bg-[#07090d] text-slate-400 border-white/15'
            }`}
          >
            <Activity size={11} />
            <span>12-AI TERMINAL</span>
          </button>

          <button
            type="button"
            onClick={() => onTabChange('SWING')}
            className={`px-2.5 py-1 rounded text-[10px] font-bold flex items-center gap-1 border shrink-0 ${
              activeTab === 'SWING'
                ? 'bg-emerald-500 text-black border-emerald-400'
                : 'bg-[#07090d] text-slate-400 border-white/15'
            }`}
          >
            <TrendingUp size={11} />
            <span>SWING (23)</span>
          </button>

          <button
            type="button"
            onClick={() => onTabChange('SYSTEM')}
            className={`px-2.5 py-1 rounded text-[10px] font-bold flex items-center gap-1 border shrink-0 ${
              activeTab === 'SYSTEM'
                ? 'bg-emerald-500 text-black border-emerald-400'
                : 'bg-[#07090d] text-slate-400 border-white/15'
            }`}
          >
            <HeartPulse size={11} />
            <span>DOCTOR</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenJournal}
          className="px-2.5 py-1 rounded bg-[#07090d] border border-white/15 text-[10px] font-bold flex items-center gap-1 shrink-0"
        >
          <FileText size={11} className="text-emerald-400" />
          <span>{journalCount}</span>
        </button>
      </div>

      {/* Main Live Animated 12-AI-Agent Video Terminal */}
      {(activeTab === 'GRID' ||
        activeTab === 'DESK' ||
        activeTab === 'EVOLVE' ||
        activeTab === 'RESEARCH') && <AgentBentoGrid props={props} />}

      {/* Swing View */}
      {activeTab === 'SWING' && (
        <div className="bg-[#050608] border border-white/15 rounded p-3 space-y-2 text-xs">
          <div className="font-bold text-emerald-400">23 SWING STRATEGIES (1D)</div>
          {swingResult &&
            swingResult.rankedReports.slice(0, 15).map((r) => (
              <div
                key={r.strategy}
                className="flex justify-between text-[11px] border-b border-white/10 pb-1"
              >
                <span className="truncate max-w-[170px]">{r.strategy}</span>
                <span>
                  {r.winRate}% · {r.totalR >= 0 ? '+' : ''}
                  {r.totalR}R
                </span>
              </div>
            ))}
        </div>
      )}

      {/* System Doctor View */}
      {activeTab === 'SYSTEM' && (
        <div className="bg-[#050608] border border-white/15 rounded p-3 space-y-2.5 text-xs">
          <div className="flex justify-between items-center">
            <span>
              system_doctor.ai: {doctorReport.healthScore}% · Heals: {doctorReport.autoHealsToday}
            </span>
            <button
              type="button"
              onClick={onRunDoctorScan}
              className="px-2.5 py-1 rounded bg-emerald-500 text-black text-[10px] font-bold"
            >
              Scan
            </button>
          </div>
          <div className="flex justify-between items-center">
            <span>universe_graph.ai: {syncStatus.totalStocks} F&amp;O</span>
            <button
              type="button"
              onClick={onRunSyncNow}
              className="px-2.5 py-1 rounded bg-cyan-500 text-black text-[10px] font-bold"
            >
              Sync
            </button>
          </div>
        </div>
      )}
    </div>
  );
};