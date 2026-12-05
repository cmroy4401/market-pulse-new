// src/pages/profile/ProfileDesktop.tsx
import React from 'react';
import { Crosshair } from 'lucide-react';
import type { ProfileViewProps } from './Profile';

export const ProfileDesktop: React.FC<ProfileViewProps> = ({ journalCount, onOpenJournal }) => (
  <div className="p-6 text-white max-w-4xl mx-auto space-y-5 pb-24">
    <div className="bg-[#0a0f1a] border border-slate-800 rounded-3xl p-5 shadow-xl flex items-center justify-between">
      <div className="flex items-center gap-3.5">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center font-black text-lg text-white shadow-lg">
          RK
        </div>
        <div>
          <h2 className="text-lg font-black tracking-wide text-white">Rinki Kumari</h2>
          <p className="text-xs text-slate-400 font-medium">F&amp;O Intraday Trader · Algorithmic Desk</p>
        </div>
      </div>
      <span className="text-xs font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 px-3 py-1 rounded-full">
        Active
      </span>
    </div>

    <div className="space-y-3">
      <h3 className="text-xs font-bold uppercase text-slate-400 tracking-wider">Account &amp; Trading Tools</h3>
      <div
        onClick={onOpenJournal}
        className="bg-[#0a0f1a] hover:bg-[#131e36] border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-4 transition-all cursor-pointer shadow-lg flex items-center justify-between group select-none"
      >
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-blue-500/20 border border-slate-600/50 flex items-center justify-center text-emerald-400 group-hover:scale-105 transition-all">
            <Crosshair size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-bold text-white">1. Stock Journal</h4>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800/80 text-slate-300 border border-slate-600/50 font-bold">
                {journalCount} Today
              </span>
            </div>
            <p className="text-xs text-slate-400 font-medium mt-0.5">
              Automated daily records of all triggered setups, RR outcomes &amp; completed targets.
            </p>
          </div>
        </div>
        <span className="text-xs font-bold text-emerald-400 group-hover:translate-x-1 transition-transform">
          Open Journal →
        </span>
      </div>
    </div>
  </div>
);