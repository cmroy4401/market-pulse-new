// src/pages/chart/ChartResearchModal.tsx
import React, { useMemo } from 'react';
import { X, TrendingUp, TrendingDown, BarChart2, Shield, Zap, AlertTriangle } from 'lucide-react';
import { useMarketStore } from '../../store/useMarketStore';
import { signalEngine } from '../../services/signalEngine';
import { generateCompanyResearchNote } from '../../strategies/companyResearchNote';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';

interface ChartResearchModalProps {
  open: boolean;
  symbol: string;
  onClose: () => void;
  onOpenPeerChart?: (symbol: string, name?: string) => void;
}

export const ChartResearchModal: React.FC<ChartResearchModalProps> = ({
  open,
  symbol,
  onClose,
  onOpenPeerChart,
}) => {
  const quotes = useMarketStore((s) => s.quotes);
  const sym = (symbol || 'NIFTY').toUpperCase().trim();

  const note = useMemo(() => {
    if (!open) return null;
    const candles = signalEngine.getCandles(sym).map((c) => ({
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    }));
    return generateCompanyResearchNote(sym, quotes, candles);
  }, [open, sym, quotes]);

  if (!open || !note) return null;

  const scoreColor =
    note.score >= 75
      ? '#10b981'
      : note.score >= 62
        ? '#84cc16'
        : note.score >= 48
          ? '#f59e0b'
          : '#f43f5e';

  const circ = 2 * Math.PI * 30;
  const dashOffset = circ * (1 - note.score / 100);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#080d16] border border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 bg-[#0b1220] border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <StockLogoBadge symbol={note.symbol} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-white uppercase tracking-wide">
                  {note.symbol}
                </h2>
                <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 font-semibold">
                  {note.sectorName}
                </span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-bold">
                  Lot {note.lotSize}
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">{note.name}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Score Ring + 5 Pillars */}
          <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-[120px_1fr] gap-4 items-center">
            <div className="flex flex-col items-center justify-center">
              <svg viewBox="0 0 76 76" className="w-20 h-20">
                <circle
                  cx="38"
                  cy="38"
                  r="30"
                  fill="none"
                  stroke="#1e293b"
                  strokeWidth="7"
                />
                <circle
                  cx="38"
                  cy="38"
                  r="30"
                  fill="none"
                  stroke={scoreColor}
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray={circ}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 38 38)"
                />
                <text
                  x="38"
                  y="41"
                  textAnchor="middle"
                  fontSize="18"
                  fontWeight="800"
                  fill={scoreColor}
                >
                  {note.score}
                </text>
              </svg>
              <span
                className="text-xs font-black uppercase tracking-wider mt-1"
                style={{ color: scoreColor }}
              >
                {note.grade}
              </span>
            </div>

            <div className="space-y-2">
              {note.pillars.map((p) => {
                const pct = Math.min(100, Math.max(0, p.score * 10));
                const col =
                  p.score >= 7 ? 'bg-emerald-500' : p.score >= 5 ? 'bg-amber-500' : 'bg-rose-500';
                return (
                  <div key={p.label} className="grid grid-cols-[130px_1fr_36px] items-center gap-2 text-xs">
                    <span className="text-slate-300 font-medium truncate">{p.label}</span>
                    <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${col}`} style={{ width: `${pct}%` }} />
                    </div>
                    <span className="font-mono font-bold text-right text-slate-200">
                      {p.score.toFixed(1)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* In Simple Words */}
          <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-4 space-y-2">
            <div className="text-[10px] font-black uppercase tracking-wider text-cyan-300">
              In Simple Words
            </div>
            {note.summaryLines.map((line, i) => (
              <p key={i} className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                {line}
              </p>
            ))}
          </div>

          {/* Key Technical Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono">
            <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 font-sans">Spot &amp; Today</div>
              <div className="text-sm font-black text-white mt-0.5">
                ₹{note.stats.ltp.toFixed(2)}
              </div>
              <div className={note.stats.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {note.stats.changePct >= 0 ? '+' : ''}
                {note.stats.changePct.toFixed(2)}%
              </div>
            </div>
            <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 font-sans">vs NIFTY 50</div>
              <div
                className={`text-sm font-black mt-0.5 ${
                  note.stats.relVsNiftyPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {note.stats.relVsNiftyPct >= 0 ? '+' : ''}
                {note.stats.relVsNiftyPct}%
              </div>
              <div className="text-[10px] text-slate-500 font-sans">Relative Strength</div>
            </div>
            <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 font-sans">20 / 50 EMA</div>
              <div className="text-sm font-black text-white mt-0.5">
                {note.stats.aboveEma20 ? '▲ >20' : '▼ <20'} ·{' '}
                {note.stats.aboveEma50 ? '▲ >50' : '▼ <50'}
              </div>
              <div className="text-[10px] text-slate-500 font-sans">ATR {note.stats.atrPct}%</div>
            </div>
            <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3">
              <div className="text-[10px] text-slate-400 font-sans">Volume Pace</div>
              <div className="text-sm font-black text-cyan-300 mt-0.5">
                {note.stats.volumePace}x
              </div>
              <div className="text-[10px] text-slate-500 font-sans">
                High dist {note.stats.distFromHighPct}%
              </div>
            </div>
          </div>

          {/* Economy Drivers + Peers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                What Moves This Business
              </div>
              {note.drivers.map((d) => (
                <div key={d.factor} className="border-b border-slate-800/70 pb-2 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-white">{d.factor}</span>
                    <span
                      className={
                        d.effect === 'positive'
                          ? 'text-emerald-400'
                          : d.effect === 'negative'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }
                    >
                      {d.effect === 'positive'
                        ? '▲ Tailwind'
                        : d.effect === 'negative'
                          ? '▼ Headwind'
                          : '⇄ Mixed'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">{d.why}</p>
                </div>
              ))}
            </div>

            <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="text-[10px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                <BarChart2 size={12} />
                <span>Sector Peers</span>
              </div>
              {note.peers.length === 0 ? (
                <div className="text-xs text-slate-500 py-4">No live peer quotes available yet.</div>
              ) : (
                <div className="space-y-1.5">
                  {note.peers.map((p) => (
                    <div
                      key={p.symbol}
                      onClick={() => onOpenPeerChart && onOpenPeerChart(p.symbol, p.name)}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-black/30 border border-slate-800/80 hover:border-cyan-500/40 cursor-pointer text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-white">{p.symbol}</span>
                        <span className="text-[10px] text-slate-500 ml-2 truncate">{p.name}</span>
                      </div>
                      <div className="font-mono shrink-0 text-right">
                        <span className="text-slate-200 mr-2">₹{p.ltp.toFixed(1)}</span>
                        <span className={p.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {p.changePct >= 0 ? '+' : ''}
                          {p.changePct.toFixed(2)}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 4-Box SWOT */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="bg-emerald-950/20 border border-emerald-500/30 rounded-xl p-3 space-y-1">
              <div className="font-black text-emerald-400 uppercase text-[10px] flex items-center gap-1">
                <TrendingUp size={12} /> Strengths
              </div>
              {note.swot.strengths.map((s, i) => (
                <div key={i} className="text-slate-300">• {s}</div>
              ))}
            </div>
            <div className="bg-rose-950/20 border border-rose-500/30 rounded-xl p-3 space-y-1">
              <div className="font-black text-rose-400 uppercase text-[10px] flex items-center gap-1">
                <TrendingDown size={12} /> Weaknesses
              </div>
              {note.swot.weaknesses.map((w, i) => (
                <div key={i} className="text-slate-300">• {w}</div>
              ))}
            </div>
            <div className="bg-cyan-950/20 border border-cyan-500/30 rounded-xl p-3 space-y-1">
              <div className="font-black text-cyan-400 uppercase text-[10px] flex items-center gap-1">
                <Zap size={12} /> Opportunities
              </div>
              {note.swot.opportunities.map((o, i) => (
                <div key={i} className="text-slate-300">• {o}</div>
              ))}
            </div>
            <div className="bg-amber-950/20 border border-amber-500/30 rounded-xl p-3 space-y-1">
              <div className="font-black text-amber-400 uppercase text-[10px] flex items-center gap-1">
                <AlertTriangle size={12} /> Threats
              </div>
              {note.swot.threats.map((t, i) => (
                <div key={i} className="text-slate-300">• {t}</div>
              ))}
            </div>
          </div>

          <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
            <Shield size={11} />
            <span>Rules-based research note from live quotes &amp; candles · Educational use only.</span>
          </div>
        </div>
      </div>
    </div>
  );
};