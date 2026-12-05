// src/pages/intraday/IntradayMobile.tsx
import React, { useState } from 'react';
import type { ActionableTradeSetup } from '../../types/signal.types';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';
import type { IntradayViewProps, MoverEntry } from './IntradayBooster';

type MoversTab = 'GAINERS' | 'LOSERS';
type InstTab = 'INFLOW' | 'OUTFLOW';
type IndexTab = 'CE' | 'PE';

const SLOTS = [0, 1, 2, 3, 4];

export const IntradayMobile: React.FC<IntradayViewProps> = ({
  totalTracked,
  topGainers,
  topLosers,
  institutionalSetups,
  indexOptionSetups,
  focus,
  onOpenStock,
}) => {
  const [activeMoverTab, setActiveMoverTab] = useState<MoversTab>('GAINERS');
  const [activeInstTab, setActiveInstTab] = useState<InstTab>('INFLOW');
  const [activeIndexTab, setActiveIndexTab] = useState<IndexTab>('CE');

  const renderMoverRows = (list: MoverEntry[], side: 'up' | 'down') => (
    <div className="space-y-2">
      {SLOTS.map((index) => {
        const entry = list[index];
        const hasData = Boolean(entry && entry.quote);
        const isFocused = hasData && focus === entry.item.symbol;
        const pct = hasData ? entry.quote.changePct ?? 0 : 0;
        const ltp = hasData ? entry.quote.ltp ?? 0 : 0;
        const prevClose = hasData ? entry.quote.prevClose ?? 0 : 0;
        const chg = hasData ? (prevClose > 0 ? ltp - prevClose : (ltp * pct) / 100) : 0;

        return (
          <div
            key={`${side}-${index}`}
            onClick={() => hasData && onOpenStock(entry.item.symbol, entry.item.name)}
            className={`relative flex items-center justify-between px-3 py-2.5 rounded-xl border select-none ${
              isFocused
                ? 'sp-row-active bg-emerald-950/30 border-emerald-500/45'
                : side === 'up'
                ? 'sp-row bg-[#0a0f1a] border-emerald-500/20'
                : 'sp-row bg-[#0a0f1a] border-rose-500/20'
            } ${hasData ? 'cursor-pointer' : 'opacity-50'}`}
          >
            <div className="relative z-10 flex items-center gap-2">
              <span className="text-[11px] font-mono font-bold text-slate-500 w-4">{index + 1}.</span>
              {hasData ? (
                <StockLogoBadge symbol={entry.item.symbol} />
              ) : (
                <span className="w-5 h-5 rounded-md bg-slate-800 border border-slate-700 text-[9px] text-slate-500 flex items-center justify-center">
                  --
                </span>
              )}
              <span className="text-xs font-bold tracking-wide text-slate-100">
                {hasData ? entry.item.symbol : '--'}
              </span>
            </div>
            <div className="relative z-10 text-right">
              <div className="text-xs font-mono font-bold text-white">{hasData ? ltp.toFixed(2) : '--'}</div>
              <div className={`text-[10px] font-mono font-bold ${side === 'up' ? 'text-emerald-400' : 'text-rose-400'}`}>
                {hasData ? `${side === 'up' ? '+' : ''}${chg.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)` : '--'}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderSetupList = (title: string, side: 'CE' | 'PE', list: ActionableTradeSetup[]) => (
    <div className={`rounded-2xl p-3 space-y-2.5 ${side === 'CE' ? 'sp-card-bull' : 'sp-card-bear'}`}>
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
          <span className="text-xs font-black uppercase tracking-wide text-white">{title}</span>
        </div>
        <span className="text-[10px] font-mono text-slate-500">{list.length ? `${list.length} setups` : 'watching'}</span>
      </div>

      {list.length === 0 ? (
        <div className="text-xs text-slate-600 py-8 text-center border border-dashed border-slate-800 rounded-xl">
          Waiting for confirmed setups…
        </div>
      ) : (
        list.map((card, idx) => {
          const isWait = card.stage === 'WAITING_RETEST';
          const isBull = side === 'CE';
          return (
            <div
              key={card.id || `${side}-${idx}`}
              className={`rounded-xl border p-3 ${
                isWait
                  ? 'bg-[#080d16] border-slate-800'
                  : isBull
                  ? 'bg-emerald-950/20 border-emerald-500/30'
                  : 'bg-rose-950/20 border-rose-500/30'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-mono text-slate-500">#{idx + 1}</span>
                  <StockLogoBadge symbol={card.symbol} />
                  <div className="min-w-0">
                    <div className="text-sm font-black text-white tracking-wide truncate">{card.symbol}</div>
                    <div className="text-[10px] text-amber-300/90 font-mono">{card.timestamp}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-black border ${
                      isWait
                        ? 'bg-slate-900 text-slate-400 border-slate-700'
                        : isBull
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                        : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                    }`}
                  >
                    {isWait ? 'WAIT' : `BUY ${side}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenStock(card.symbol, card.name)}
                    className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-600/50"
                  >
                    Chart
                  </button>
                </div>
              </div>

              {isWait ? (
                <p className="mt-2 text-[11px] text-slate-400">{card.setupTag || 'Retest watch'} — confirm ke baad promote</p>
              ) : (
                <div className="mt-2.5 grid grid-cols-5 gap-1 text-center font-mono text-[10px] bg-black/35 rounded-lg p-2 border border-slate-800/80">
                  <div><div className="text-slate-500 text-[9px]">Entry</div><div className="font-bold text-white">{card.entryPrice > 0 ? card.entryPrice.toFixed(1) : '--'}</div></div>
                  <div><div className="text-rose-400 text-[9px]">SL</div><div className="font-bold text-rose-400">{card.stopLoss > 0 ? card.stopLoss.toFixed(1) : '--'}</div></div>
                  <div><div className="text-emerald-400 text-[9px]">T1</div><div className="font-bold text-emerald-400">{card.target1 > 0 ? card.target1.toFixed(1) : '--'}</div></div>
                  <div><div className="text-emerald-400 text-[9px]">T2</div><div className="font-bold text-emerald-400">{card.target2 > 0 ? card.target2.toFixed(1) : '--'}</div></div>
                  <div><div className="text-emerald-300 text-[9px]">T3</div><div className="font-bold text-emerald-300">{card.target3 > 0 ? card.target3.toFixed(1) : '--'}</div></div>
                </div>
              )}
              {card.setupTag && !isWait && <div className="mt-1.5 text-[10px] text-slate-500">{card.setupTag}</div>}
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div className="px-2 py-3 space-y-5 select-none">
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
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300/90">Live · Mobile</span>
            </div>
            <h1 className="text-lg font-black uppercase tracking-[0.14em] text-white">Market Movers</h1>
          </div>
          <span className="text-[10px] font-mono font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-full shrink-0">
            {totalTracked} stocks
          </span>
        </div>
      </div>

      {/* 1. MOVERS */}
      <section>
        <div className="mb-2 grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveMoverTab('GAINERS')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeMoverTab === 'GAINERS' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'text-slate-500'
            }`}
          >
            Top Gainers
          </button>
          <button
            type="button"
            onClick={() => setActiveMoverTab('LOSERS')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeMoverTab === 'LOSERS' ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30' : 'text-slate-500'
            }`}
          >
            Top Losers
          </button>
        </div>

        {activeMoverTab === 'GAINERS' ? (
          <div className="sp-card-bull overflow-hidden p-3">{renderMoverRows(topGainers, 'up')}</div>
        ) : (
          <div className="sp-card-bear overflow-hidden p-3">{renderMoverRows(topLosers, 'down')}</div>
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
              activeInstTab === 'INFLOW' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'text-slate-500'
            }`}
          >
            Inflow (CE)
          </button>
          <button
            type="button"
            onClick={() => setActiveInstTab('OUTFLOW')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeInstTab === 'OUTFLOW' ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30' : 'text-slate-500'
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
        <h2 className="sp-section-title text-base font-black uppercase tracking-[0.1em] text-cyan-100">Index Options</h2>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveIndexTab('CE')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeIndexTab === 'CE' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'text-slate-500'
            }`}
          >
            Index CE
          </button>
          <button
            type="button"
            onClick={() => setActiveIndexTab('PE')}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeIndexTab === 'PE' ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30' : 'text-slate-500'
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