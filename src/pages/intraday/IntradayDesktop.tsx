// src/pages/intraday/IntradayDesktop.tsx
import React from 'react';
import { Cpu, Zap } from 'lucide-react';
import type { MasterTradeSetup } from '../../strategies/masterSetupEngine';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import type { IntradayViewProps } from './IntradayBooster';
import { MoverRowCard, type MoverEntry } from './MoverRowCard';
import { OptionSetupCard } from './OptionSetupCard';

const SLOTS = [0, 1, 2, 3, 4];

export const IntradayDesktop: React.FC<IntradayViewProps> = ({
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
            onOpenChart={onOpenStock}
            onInspectAi={onInspectAi}
          />
        );
      })}
    </div>
  );

  const SetupColumn = ({
    title,
    side,
    list,
  }: {
    title: string;
    side: 'CE' | 'PE';
    list: MasterTradeSetup[];
  }) => (
    <div
      className={`rounded-2xl p-4 space-y-2.5 ${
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
          <span className="text-sm font-black uppercase tracking-wide text-white">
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
            onOpenChart={onOpenStock}
            onInspectAi={onInspectAi}
          />
        ))
      )}
    </div>
  );

  return (
    <div className="px-4 py-5 space-y-6 select-none max-w-[1400px] mx-auto">
      {/* Top Hero */}
      <div
        className="relative overflow-hidden rounded-2xl border border-emerald-500/30 px-5 py-4"
        style={{
          background:
            'linear-gradient(135deg, rgba(16,185,129,0.15) 0%, rgba(8,12,22,0.95) 45%, rgba(244,63,94,0.08) 100%)',
          boxShadow: '0 0 40px -12px rgba(16,185,129,0.35)',
        }}
      >
        <div className="flex items-center justify-between gap-3 relative z-10">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span
                className={`w-2 h-2 rounded-full animate-pulse ${
                  isMarketOpen
                    ? 'bg-emerald-400 shadow-[0_0_10px_#10b981]'
                    : 'bg-amber-400 shadow-[0_0_10px_#f59e0b]'
                }`}
              />
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300/90">
                10 AI Agents · 39 Intraday Strategies · {isMarketOpen ? 'Live Session' : 'After Hours'}
              </span>
            </div>
            <h1 className="text-2xl font-black uppercase tracking-[0.14em] text-white">
              Intraday Booster
            </h1>
            <p className="text-[11px] text-slate-400 mt-1">
              Auto-scanned F&amp;O stocks · ATM option premiums · Self-improving v2.1 rules
            </p>
          </div>
          <span className="text-xs font-mono font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 rounded-full shrink-0">
            {totalTracked} stocks
          </span>
        </div>
      </div>

      {/* 0. 1-GLANCE AI TOP PICKS RIGHT NOW */}
      <section className="rounded-2xl border border-cyan-500/30 bg-[#080f1d] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap size={15} className="text-cyan-400" />
            <h2 className="text-sm font-black uppercase tracking-wider text-white">
              1-Glance Ready Setups (Highest AI Confidence)
            </h2>
          </div>
          <span className="text-[11px] font-mono text-cyan-300">
            {topReadySetups.length > 0
              ? `${topReadySetups.length} top pick${topReadySetups.length > 1 ? 's' : ''} ready`
              : 'Scanning top movers…'}
          </span>
        </div>

        {topReadySetups.length === 0 ? (
          <div className="text-xs text-slate-400 py-3 px-4 rounded-xl bg-black/30 border border-dashed border-slate-800">
            Scanning 213 F&amp;O stocks &amp; 39 intraday strategies — only high-confidence setups will surface here automatically.
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-3">
            {topReadySetups.map((s) => {
              const isCE = s.type === 'CE';
              return (
                <div
                  key={`ready-${s.id}`}
                  onClick={() => onInspectAi(s.symbol, s.name, s)}
                  className={`rounded-xl border p-3 cursor-pointer transition-all hover:scale-[1.01] ${
                    isCE
                      ? 'bg-emerald-950/25 border-emerald-500/40 hover:border-emerald-400'
                      : 'bg-rose-950/25 border-rose-500/40 hover:border-rose-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <StockLogoBadge symbol={s.symbol} />
                      <span className="text-sm font-black text-white truncate">
                        {s.symbol}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-black ${
                        isCE
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      BUY {s.type} · {s.aiConfidencePct}%
                    </span>
                  </div>
                  <div className="mt-1.5 text-[11px] font-mono text-amber-300 truncate">
                    {s.optionContractLabel} · ₹{s.entryPrice.toFixed(1)}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-slate-400">
                    <span className="truncate">
                      ★ {s.autoPickedStrategy} ({s.strategyVersion})
                    </span>
                    <Cpu size={11} className="text-cyan-300 shrink-0" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 1. MARKET MOVERS (TOP GAINERS / LOSERS) */}
      <section className="grid grid-cols-2 gap-4">
        <div className="sp-card-bull overflow-hidden p-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800/70 mb-3">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 text-[10px] font-black flex items-center justify-center">
                GA
              </span>
              <span className="text-sm font-black uppercase tracking-wider text-white">
                Top Gainers
              </span>
            </div>
            <span className="text-[11px] font-mono font-bold text-emerald-400">
              {topGainers.length || 0} active
            </span>
          </div>
          {renderMoverRows(topGainers, 'up', maxGainerPct)}
        </div>

        <div className="sp-card-bear overflow-hidden p-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800/70 mb-3">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/35 text-[10px] font-black flex items-center justify-center">
                LO
              </span>
              <span className="text-sm font-black uppercase tracking-wider text-white">
                Top Losers
              </span>
            </div>
            <span className="text-[11px] font-mono font-bold text-rose-400">
              {topLosers.length || 0} active
            </span>
          </div>
          {renderMoverRows(topLosers, 'down', maxLoserPct)}
        </div>
      </section>

      {/* 2. STOCK INSTITUTIONAL */}
      <section className="space-y-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <h2 className="sp-section-title text-lg font-black uppercase tracking-[0.1em] text-white">
              Institutional Inflow &amp; Outflow
            </h2>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Stock F&amp;O · Auto-Picked #1 Strategy · ATM Option Premium Entry / SL / Targets
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <SetupColumn
            title="Stock Inflow · Buy CE"
            side="CE"
            list={institutionalSetups.inflow}
          />
          <SetupColumn
            title="Stock Outflow · Buy PE"
            side="PE"
            list={institutionalSetups.outflow}
          />
        </div>
      </section>

      {/* 3. INDEX OPTIONS */}
      <section className="space-y-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
            <h2 className="sp-section-title text-lg font-black uppercase tracking-[0.1em] text-cyan-100">
              Index Options
            </h2>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            NIFTY (lot 65) · BANKNIFTY (lot 30) · SENSEX (lot 20) — ATM Option PREMIUM only
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <SetupColumn
            title="Index CE · Buy Call"
            side="CE"
            list={indexOptionSetups.inflow}
          />
          <SetupColumn
            title="Index PE · Buy Put"
            side="PE"
            list={indexOptionSetups.outflow}
          />
        </div>
      </section>
    </div>
  );
};