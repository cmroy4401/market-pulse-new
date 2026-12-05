// src/pages/profile/ProfileMobile.tsx
import React from 'react';
import { Crosshair } from 'lucide-react';
import type { ProfileViewProps } from './Profile';

export const ProfileMobile: React.FC<ProfileViewProps> = ({ journalCount, onOpenJournal }) => (
  <div className="p-3.5 text-white space-y-4 pb-24">
    <div className="bg-[#0a0f1a] border border-slate-800 rounded-2xl p-4 shadow-xl flex items-center justify-between">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center font-black text-base text-white">
          RK
        </div>
        <div>
          <h2 className="text-base font-black text-white">Rinki Kumari</h2>
          <p className="text-[11px] text-slate-400">F&amp;O Intraday Trader</p>
        </div>
      </div>
      <span className="text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 px-2.5 py-0.5 rounded-full">
        Active
      </span>
    </div>

    <div
      onClick={onOpenJournal}
      className="bg-[#0a0f1a] border border-slate-800 active:scale-[0.99] rounded-2xl p-3.5 shadow-lg flex items-center justify-between select-none"
    >
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-blue-500/20 border border-slate-600/50 flex items-center justify-center text-emerald-400">
          <Crosshair size={18} />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-bold text-white">Stock Journal</h4>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-bold">
              {journalCount}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">Daily setups &amp; RR log</p>
        </div>
      </div>
      <span className="text-xs font-bold text-emerald-400">→</span>
    </div>
  </div>
);