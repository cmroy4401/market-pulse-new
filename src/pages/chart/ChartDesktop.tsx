// src/pages/chart/ChartDesktop.tsx
import React, { type ReactNode } from 'react';
import { DARK_CSS, RANGES, TF_LIST, type ChartType } from '../../utils/nova/novaChartHelpers';

export interface ChartShellProps {
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  symbol: string;
  name?: string;
  ltp: number;
  changePct: number;
  loading: boolean;
  loadingOlder: boolean;
  error: string | null;
  onClose?: () => void;
  timeframe: string;
  pickTf: (tf: string) => void;
  chartType: ChartType;
  setChartType: (t: ChartType) => void;
  indCount: number;
  onOpenInds: () => void;
  showNova: boolean;
  setShowNova: React.Dispatch<React.SetStateAction<boolean>>;
  showPOI: boolean;
  setShowPOI: React.Dispatch<React.SetStateAction<boolean>>;
  showTrail: boolean;
  setShowTrail: React.Dispatch<React.SetStateAction<boolean>>;
  showPivots: boolean;
  setShowPivots: React.Dispatch<React.SetStateAction<boolean>>;
  showHUD: boolean;
  setShowHUD: React.Dispatch<React.SetStateAction<boolean>>;
  showTL: boolean;
  setShowTL: React.Dispatch<React.SetStateAction<boolean>>;
  showFib: boolean;
  setShowFib: React.Dispatch<React.SetStateAction<boolean>>;
  showStrat: boolean;
  setShowStrat: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenResearch: () => void;
  hasUnsavedPrefs: boolean;
  justSaved: boolean;
  onSavePrefs: () => void;
  activeRange: string | null;
  pickRange: (r: (typeof RANGES)[number]) => void;
  barCount: number;
  canvasArea: ReactNode;
  modalSlot: ReactNode;
}

export const ChartDesktop: React.FC<ChartShellProps> = ({
  theme,
  toggleTheme,
  symbol,
  name,
  ltp,
  changePct,
  loading,
  loadingOlder,
  error,
  onClose,
  timeframe,
  pickTf,
  chartType,
  setChartType,
  indCount,
  onOpenInds,
  showNova,
  setShowNova,
  showPOI,
  setShowPOI,
  showTrail,
  setShowTrail,
  showPivots,
  setShowPivots,
  showHUD,
  setShowHUD,
  showTL,
  setShowTL,
  showFib,
  setShowFib,
  showStrat,
  setShowStrat,
  onOpenResearch,
  hasUnsavedPrefs,
  justSaved,
  onSavePrefs,
  activeRange,
  pickRange,
  barCount,
  canvasArea,
  modalSlot,
}) => (
  <div
    data-nova={theme}
    data-view="pc"
    className="flex h-full w-full flex-col overflow-hidden bg-white text-slate-800"
  >
    <style>{DARK_CSS}</style>
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold text-amber-500">⚡</span>
        <span className="text-sm font-bold text-slate-900">NovaQuant V6.9, The Price Pilot</span>
        <span
          className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${
            changePct >= 0 ? 'bg-teal-100 text-teal-800' : 'bg-rose-100 text-rose-800'
          }`}
        >
          {name || symbol}: ₹{ltp ? ltp.toFixed(2) : '—'}
        </span>
        {loading && <span className="text-[10px] text-slate-400">Loading…</span>}
        {loadingOlder && <span className="text-[10px] text-slate-400">purani history…</span>}
        {error && <span className="text-[10px] text-rose-500">{error}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {TF_LIST.map((tf) => (
          <button
            key={tf}
            type="button"
            onClick={() => pickTf(tf)}
            className={`rounded px-2 py-0.5 text-xs font-semibold ${
              timeframe === tf ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {tf}
          </button>
        ))}
        <select
          value={chartType}
          onChange={(e) => setChartType(e.target.value as ChartType)}
          className="rounded bg-slate-100 px-1 py-0.5 text-xs font-semibold text-slate-700"
          aria-label="Chart type"
        >
          <option value="candle">Candles</option>
          <option value="ha">Heikin Ashi</option>
          <option value="line">Line</option>
          <option value="area">Area</option>
        </select>
        <button
          type="button"
          onClick={onOpenInds}
          className="rounded bg-sky-600 px-2 py-0.5 text-xs font-bold text-white"
        >
          ƒx Indicators{indCount ? ` (${indCount})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setShowTL((v) => !v)}
          title="Auto Trendlines, Channels & Sideways Box"
          className={`rounded px-2 py-0.5 text-xs font-bold ${
            showTL ? 'bg-cyan-600 text-white' : 'bg-slate-100'
          }`}
        >
          TL
        </button>
        <button
          type="button"
          onClick={() => setShowFib((v) => !v)}
          title="Auto Fibonacci Retracement & Golden Pocket"
          className={`rounded px-2 py-0.5 text-xs font-bold ${
            showFib ? 'bg-purple-600 text-white' : 'bg-slate-100'
          }`}
        >
          FIB
        </button>
        <button
          type="button"
          onClick={() => setShowPivots((v) => !v)}
          title="Standard Floor Pivots (PP, R1-R3, S1-S3)"
          className={`rounded px-2 py-0.5 text-xs font-bold ${
            showPivots ? 'bg-violet-600 text-white' : 'bg-slate-100'
          }`}
        >
          PIV
        </button>
        <button
          type="button"
          onClick={() => setShowNova((v) => !v)}
          title="SMC Structure, ★ BUY/SELL & Trade Plan"
          className={`rounded px-2 py-0.5 text-xs font-bold ${
            showNova ? 'bg-amber-500 text-white' : 'bg-slate-100'
          }`}
        >
          NOVA
        </button>
        <button
          type="button"
          onClick={() => setShowPOI((v) => !v)}
          title="Order Blocks, FVG & Liquidity Zones"
          className={`rounded px-2 py-0.5 text-xs font-semibold ${
            showPOI ? 'bg-indigo-600 text-white' : 'bg-slate-100'
          }`}
        >
          POI
        </button>
        <button
          type="button"
          onClick={() => setShowTrail((v) => !v)}
          title="Step Trailing Stop Line"
          className={`rounded px-2 py-0.5 text-xs font-semibold ${
            showTrail ? 'bg-red-600 text-white' : 'bg-slate-100'
          }`}
        >
          TRAIL
        </button>
        <button
          type="button"
          onClick={() => setShowHUD((v) => !v)}
          title="MTF Heat Map & RSI/ADX HUD"
          className={`rounded px-2 py-0.5 text-xs font-semibold ${
            showHUD ? 'bg-emerald-600 text-white' : 'bg-slate-100'
          }`}
        >
          HUD
        </button>
        <button
          type="button"
          onClick={() => setShowStrat((v) => !v)}
          title="Auto-Picked Strategy Backtest Trades & R:R Boxes"
          className={`rounded px-2 py-0.5 text-xs font-bold ${
            showStrat ? 'bg-teal-600 text-white' : 'bg-slate-100'
          }`}
        >
          STRAT
        </button>
        <button
          type="button"
          onClick={onOpenResearch}
          title="Company Research Note, Valuation, Drivers & SWOT"
          className="rounded bg-blue-600 px-2 py-0.5 text-xs font-bold text-white"
        >
          INFO
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold"
        >
          {theme === 'dark' ? '☀ Light' : '☾ Dark'}
        </button>
        <button
          type="button"
          onClick={onSavePrefs}
          title="Save current chart buttons, timeframe & theme as default"
          className={`rounded px-2.5 py-0.5 text-xs font-bold transition-colors ${
            justSaved
              ? 'bg-emerald-600 text-white'
              : hasUnsavedPrefs
                ? 'bg-amber-500 text-slate-950 animate-pulse'
                : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
          }`}
        >
          {justSaved ? 'Saved ✓' : hasUnsavedPrefs ? 'Save*' : 'Save'}
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="ml-1 rounded p-1 text-slate-400 hover:bg-slate-100"
          >
            ✕
          </button>
        )}
      </div>
    </header>
    {canvasArea}
    <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-t border-slate-200 bg-white px-2 py-1">
      {RANGES.map((r) => (
        <button
          key={r.k}
          type="button"
          onClick={() => pickRange(r)}
          className={`shrink-0 rounded px-2.5 py-0.5 text-[11px] font-bold ${
            activeRange === r.k ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {r.k}
        </button>
      ))}
      <span className="ml-auto shrink-0 pl-2 text-[10px] text-slate-400">{barCount} bars</span>
    </div>
    {modalSlot}
  </div>
);