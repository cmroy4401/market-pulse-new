// src/pages/intraday/IntradayMobile.tsx
import React, { useState } from 'react';
import { Cpu, Zap } from 'lucide-react';
import type { MasterTradeSetup } from '../../strategies/masterSetupEngine';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import type { IntradayViewProps } from './IntradayBooster';
import { MoverRowCard, type MoverEntry } from './MoverRowCard';
import { OptionSetupCard } from './OptionSetupCard';

type MoversTab = 'GAINERS' | 'LOSERS';
type InstTab = 'INFLOW' | 'OUTFLOW';
type IndexTab = 'CE' | 'PE';

const SLOTS = [0, 1, 2, 3, 4];

export const IntradayMobile: React.FC<IntradayViewProps> = ({
  totalTracked,
  topGainers,
  topLosers,
  maxGainerPct,
  maxLoserPct,
  topReadySetups,
  institutionalSetups,
  indexOptionSetups,
  focus,
  isMarketOpen,
  onOpenStock,
  onInspectAi,
}) => {
  const [activeMoverTab, setActiveMoverTab] = useState<MoversTab>('GAINERS');
  const [activeInstTab, setActiveInstTab] = useState<InstTab>('INFLOW');
  const [activeIndexTab, setActiveIndexTab] = useState<IndexTab>('CE');

  const renderMoverRows = (
    list: MoverEntry[],
    side: 'up' | 'down',
    maxPct: number
  ) => (
    <div className="space-y-2">
      {SLOTS.map((index) => {
        const entry = list[index];
        return (
          <MoverRowCard
            key={`${side}-${index}`}
            index={index}
            entry={entry}
            side={side}
            isFocused={Boolean(entry && focus === entry.item.symbol)}
            maxPct={maxPct}
            compact
            onOpenChart={onOpenStock}
            onInspectAi={onInspectAi}
          />
        );
      })}
    </div>
  );

  const renderSetupList = (
    title: string,
    side: 'CE' | 'PE',
    list: MasterTradeSetup[]
  ) => (
    <div
      className={`rounded-2xl p-3 space-y-2.5 ${
        side === 'CE' ? 'sp-card-bull' : 'sp-card-bear'
      }`}
    >
      <div className="flex items-center justify-between pb-2 border-b border-slate-800/60">
        <div className="flex items-center gap-2">
          <span
            className={`w-6 h-6 rounded-full text-[10px] font-black flex items-center justify-center border ${
              side === 'CE'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
            }`}
          >
            {side}
          </span>
          <span className="text-xs font-black uppercase tracking-wide text-white">
            {title}
          </span>
        </div>
        <span className="text-[10px] font-mono text-slate-400">
          {list.length ? `${list.length} setups` : 'watching'}
        </span>
      </div>

      {list.length === 0 ? (
        <div className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-800 rounded-xl">
          Waiting for confirmed setups…
        </div>
      ) : (
        list.map((setup, idx) => (
          <OptionSetupCard
            key={setup.id || `${side}-${idx}`}
            setup={setup}
            index={idx}
            side={side}
            compact
            onOpenChart={onOpenStock}
            onInspectAi={onInspectAi}
          />
        ))
      )}
    </div>
  );

  return (
    <div className="px-2 py-3 space-y-5 select-none pb-20">
      {/* Hero */}
      <div
        className="relative overflow-hidden rounded-2xl border border-emerald-500/30 px-4 py-3"
        style={{
          background:
            'linear-gradient(135deg, rgba(16,185,129,0.15) 0%, rgba(8,12,22,0.95) 45%, rgba(244,63,94,0.08) 100%)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span
                className={`w-2 h-2 rounded-full animate-pulse ${
                  isMarketOpen ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300/90">
                10 AI Agents · 39 Strats
              </span>
            </div>
            <h1 className="text-lg font-black uppercase tracking-[0.12em] text-white">
              Intraday Booster
            </h1>
          </div>
          <span className="text-[10px] font-mono font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-full shrink-0">
            {totalTracked} stocks
          </span>
        </div>
      </div>

      {/* 0. 1-GLANCE AI TOP PICKS */}
      <section className="rounded-2xl border border-cyan-500/30 bg-[#080f1d] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Zap size={14} className="text-cyan-400" />
            <h2 className="text-xs font-black uppercase tracking-wider text-white">
              1-Glance Ready Picks
            </h2>
          </div>
          <span className="text-[10px] font-mono text-cyan-300">
            {topReadySetups.length > 0 ? `${topReadySetups.length} ready` : 'Scanning…'}
          </span>
        </div>

        {topReadySetups.length === 0 ? (
          <div className="text-[11px] text-slate-400 py-2.5 px-3 rounded-xl bg-black/30 border border-dashed border-slate-800">
            Scanning 213 F&amp;O stocks &amp; 39 strategies — high-confidence trades will appear here automatically.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {topReadySetups.map((s) => {
              const isCE = s.type === 'CE';
              return (
                <div
                  key={`mob-ready-${s.id}`}
                  onClick={() => onInspectAi(s.symbol, s.name, s)}
                  className={`rounded-xl border p-2.5 active:scale-[0.98] transition-all ${
                    isCE
                      ? 'bg-emerald-950/25 border-emerald-500/40'
                      : 'bg-rose-950/25 border-rose-500/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <StockLogoBadge symbol={s.symbol} />
                      <span className="text-xs font-black text-white truncate">
                        {s.symbol}
                      </span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-black shrink-0 ${
                        isCE
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {s.type} {s.aiConfidencePct}%
                    </span>
                  </div>
                  <div className="mt-1 text-[10px] font-mono text-amber-300 truncate">
                    {s.optionContractLabel} · ₹{s.entryPrice.toFixed(1)}
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-[9px] font-mono text-slate-400">
                    <span className="truncate">★ {s.autoPickedStrategy}</span>
                    <Cpu size={10} className="text-cyan-300 shrink-0" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 1. MARKET MOVERS */}
      <section>
        <div className="mb-2 grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveMoverTab('GAINERS')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeMoverTab === 'GAINERS'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-500'
            }`}
          >
            Top Gainers
          </button>
          <button
            type="button"
            onClick={() => setActiveMoverTab('LOSERS')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeMoverTab === 'LOSERS'
                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                : 'text-slate-500'
            }`}
          >
            Top Losers
          </button>
        </div>

        {activeMoverTab === 'GAINERS' ? (
          <div className="sp-card-bull overflow-hidden p-3">
            {renderMoverRows(topGainers, 'up', maxGainerPct)}
          </div>
        ) : (
          <div className="sp-card-bear overflow-hidden p-3">
            {renderMoverRows(topLosers, 'down', maxLoserPct)}
          </div>
        )}
      </section>

      {/* 2. STOCK INSTITUTIONAL */}
      <section className="space-y-3">
        <h2 className="sp-section-title text-base font-black uppercase tracking-[0.1em] text-white">
          Institutional Inflow &amp; Outflow
        </h2>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveInstTab('INFLOW')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeInstTab === 'INFLOW'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-500'
            }`}
          >
            Inflow (CE)
          </button>
          <button
            type="button"
            onClick={() => setActiveInstTab('OUTFLOW')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeInstTab === 'OUTFLOW'
                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                : 'text-slate-500'
            }`}
          >
            Outflow (PE)
          </button>
        </div>
        {activeInstTab === 'INFLOW'
          ? renderSetupList('Stock Inflow · Buy CE', 'CE', institutionalSetups.inflow)
          : renderSetupList('Stock Outflow · Buy PE', 'PE', institutionalSetups.outflow)}
      </section>

      {/* 3. INDEX OPTIONS */}
      <section className="space-y-3">
        <h2 className="sp-section-title text-base font-black uppercase tracking-[0.1em] text-cyan-100">
          Index Options
        </h2>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveIndexTab('CE')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeIndexTab === 'CE'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-500'
            }`}
          >
            Index CE
          </button>
          <button
            type="button"
            onClick={() => setActiveIndexTab('PE')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeIndexTab === 'PE'
                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                : 'text-slate-500'
            }`}
          >
            Index PE
          </button>
        </div>
        {activeIndexTab === 'CE'
          ? renderSetupList('Index CE · Buy Call', 'CE', indexOptionSetups.inflow)
          : renderSetupList('Index PE · Buy Put', 'PE', indexOptionSetups.outflow)}
      </section>
    </div>
  );
};