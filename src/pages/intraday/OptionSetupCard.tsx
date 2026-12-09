// src/pages/intraday/OptionSetupCard.tsx
import React from 'react';
import { Cpu, TrendingUp, TrendingDown } from 'lucide-react';
import type { MasterTradeSetup } from '../../strategies/masterSetupEngine';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';

interface OptionSetupCardProps {
  setup: MasterTradeSetup;
  index: number;
  side: 'CE' | 'PE';
  compact?: boolean;
  onOpenChart: (symbol: string, name?: string) => void;
  onInspectAi: (symbol: string, name?: string, setup?: MasterTradeSetup) => void;
}

export const OptionSetupCard: React.FC<OptionSetupCardProps> = React.memo(
  ({ setup, index, side, compact = false, onOpenChart, onInspectAi }) => {
    const isWait = setup.stage === 'WAITING_RETEST';
    const isBull = side === 'CE';

    return (
      <div
        className={`rounded-xl border ${compact ? 'p-2.5' : 'p-3'} transition-all ${
          isWait
            ? 'bg-[#080d16] border-slate-800'
            : isBull
              ? 'bg-emerald-950/20 border-emerald-500/30 shadow-[0_0_20px_-12px_rgba(16,185,129,0.4)]'
              : 'bg-rose-950/20 border-rose-500/30 shadow-[0_0_20px_-12px_rgba(244,63,94,0.35)]'
        }`}
      >
        {/* Top Row: Symbol + Badges + Action Buttons */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-mono text-slate-500 shrink-0">
              #{index + 1}
            </span>
            <StockLogoBadge symbol={setup.symbol} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-sm font-black text-white tracking-wide truncate">
                  {setup.symbol}
                </span>
                <span
                  className={`text-[10px] font-mono font-bold px-1.5 py-px rounded ${
                    setup.aiConfidencePct >= 70
                      ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                      : 'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}
                >
                  {setup.aiConfidencePct}% AI
                </span>
              </div>

              {/* Exact Trigger Time (@ HH:MM AM/PM) + @ Running Status + Contract Label */}
              <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-[10px] font-mono">
                <span className="px-1.5 py-px rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold">
                  {setup.timestamp}
                </span>
                {setup.stage === 'TRIGGERED' && (
                  <span className="px-1.5 py-px rounded bg-blue-500/20 text-blue-300 border border-blue-500/40 font-bold">
                    @ Running
                  </span>
                )}
                {setup.stage === 'TARGET_HIT' && (
                  <span className="px-1.5 py-px rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold">
                    ✓ Target Hit {setup.completedAt ? `@ ${setup.completedAt}` : ''}
                  </span>
                )}
                {setup.stage === 'SL_HIT' && (
                  <span className="px-1.5 py-px rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold">
                    ✗ SL Hit {setup.completedAt ? `@ ${setup.completedAt}` : ''}
                  </span>
                )}
                <span className="text-slate-300 truncate">{setup.optionContractLabel}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isWait ? (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-900 text-slate-400 border border-slate-700">
                WAIT
              </span>
            ) : (
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-black tracking-wider border flex items-center gap-1 ${
                  isBull
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                }`}
              >
                {isBull ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                <span>BUY {side}</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => onInspectAi(setup.symbol, setup.name, setup)}
              title="Open AI Committee, Self-Improvement & 39 Strategies"
              className="px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/35 hover:bg-cyan-500/25 flex items-center gap-1"
            >
              <Cpu size={10} />
              <span>AI</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenChart(setup.symbol, setup.name)}
              className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-600/50 hover:border-emerald-500/40 hover:text-emerald-300"
            >
              Chart
            </button>
          </div>
        </div>

        {/* Auto-Picked Winning Strategy Strip */}
        <div className="mt-2 flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono bg-slate-900/60 rounded-lg px-2.5 py-1 border border-slate-800/80">
          <span className="text-emerald-300 font-semibold truncate">
            ★ {setup.autoPickedStrategy} ({setup.strategyVersion})
          </span>
          <span className="text-slate-300 shrink-0">
            {setup.strategyWinRate}% Win ·{' '}
            <b className={setup.strategyNetR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {setup.strategyNetR >= 0 ? '+' : ''}
              {setup.strategyNetR}R
            </b>{' '}
            · {setup.strategyGatesPassed}/5 Gates
          </span>
        </div>

        {/* Premium Levels Box */}
        {isWait && setup.entryPrice <= 0 ? (
          <p className="mt-2 text-[11px] text-slate-400">
            {setup.setupTag || 'Retest watch'} — confirm ke baad promote
          </p>
        ) : (
          <>
            <div
              className={`mt-2 grid grid-cols-5 gap-1 text-center font-mono ${
                compact ? 'text-[10px] p-1.5' : 'text-xs p-2'
              } bg-black/35 rounded-lg border border-slate-800/80`}
            >
              <div>
                <div className="text-slate-500 text-[9px]">Entry</div>
                <div className="font-bold text-white">
                  {setup.entryPrice > 0 ? `₹${setup.entryPrice.toFixed(1)}` : '--'}
                </div>
              </div>
              <div>
                <div className="text-rose-400 text-[9px]">SL</div>
                <div className="font-bold text-rose-400">
                  {setup.stopLoss > 0 ? `₹${setup.stopLoss.toFixed(1)}` : '--'}
                </div>
              </div>
              <div>
                <div className="text-emerald-400 text-[9px]">T1</div>
                <div className="font-bold text-emerald-400">
                  {setup.target1 > 0 ? `₹${setup.target1.toFixed(1)}` : '--'}
                </div>
              </div>
              <div>
                <div className="text-emerald-400 text-[9px]">T2</div>
                <div className="font-bold text-emerald-400">
                  {setup.target2 > 0 ? `₹${setup.target2.toFixed(1)}` : '--'}
                </div>
              </div>
              <div>
                <div className="text-emerald-300 text-[9px]">T3</div>
                <div className="font-bold text-emerald-300">
                  {setup.target3 > 0 ? `₹${setup.target3.toFixed(1)}` : '--'}
                </div>
              </div>
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-2 text-[9.5px] font-mono text-slate-400">
              <span className="text-cyan-400/90 font-semibold">
                {setup.isLiveOptionPremium ? 'Live ATM Premium' : 'ATM Premium'} · Lot{' '}
                {setup.optionLotSize} · Cap ₹{setup.optionCapitalInr.toLocaleString('en-IN')}
              </span>
              <span className="text-rose-300/90">
                Max SL ₹{setup.optionMaxRiskInr.toLocaleString('en-IN')}
              </span>
            </div>
          </>
        )}
      </div>
    );
  }
);
OptionSetupCard.displayName = 'OptionSetupCard';