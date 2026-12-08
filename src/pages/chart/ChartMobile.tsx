// src/pages/chart/ChartMobile.tsx
import React from 'react';
import { DARK_CSS, RANGES, TF_LIST, type ChartType } from '../../utils/nova/novaChartHelpers';
import type { ChartShellProps } from './ChartDesktop';

export const ChartMobile: React.FC<ChartShellProps> = ({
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
    data-view="mobile"
    className="flex h-full w-full flex-col overflow-hidden bg-white text-slate-800"
  >
    <style>{DARK_CSS}</style>
    <header className="flex shrink-0 flex-col border-b border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="font-bold text-amber-500">⚡</span>
          <span className="truncate text-xs font-bold text-slate-900">{name || symbol}</span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
              changePct >= 0 ? 'bg-teal-100 text-teal-800' : 'bg-rose-100 text-rose-800'
            }`}
          >
            ₹{ltp ? ltp.toFixed(2) : '—'}
          </span>
          {loading && <span className="text-[10px] text-slate-400">…</span>}
          {loadingOlder && <span className="text-[10px] text-slate-400">history…</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onOpenResearch}
            className="rounded bg-blue-600 px-2 py-1 text-[11px] font-bold text-white"
          >
            INFO
          </button>
          <button
            type="button"
            onClick={onSavePrefs}
            className={`rounded px-2 py-1 text-[11px] font-bold transition-colors ${
              justSaved
                ? 'bg-emerald-600 text-white'
                : hasUnsavedPrefs
                  ? 'bg-amber-500 text-slate-950 animate-pulse'
                  : 'bg-slate-200 text-slate-700'
            }`}
          >
            {justSaved ? 'Saved ✓' : hasUnsavedPrefs ? 'Save*' : 'Save'}
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold"
          >
            {theme === 'dark' ? '☀' : '☾'}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100"
            >
              ✕
            </button>
          )}
        </div>
      </div>
      {error && (
        <div className="bg-rose-100 px-2.5 py-0.5 text-[10px] font-semibold text-rose-800">
          {error}
        </div>
      )}
      <div className="flex items-center gap-1 overflow-x-auto border-t border-slate-200/70 px-2 py-1 scrollbar-hide">
        {TF_LIST.map((tf) => (
          <button
            key={tf}
            type="button"
            onClick={() => pickTf(tf)}
            className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold ${
              timeframe === tf ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {tf}
          </button>
        ))}
        <select
          value={chartType}
          onChange={(e) => setChartType(e.target.value as ChartType)}
          className="shrink-0 rounded bg-slate-100 px-1 py-0.5 text-[11px] font-semibold text-slate-700"
          aria-label="Chart type"
        >
          <option value="candle">Candle</option>
          <option value="ha">HA</option>
          <option value="line">Line</option>
          <option value="area">Area</option>
        </select>
        <button
          type="button"
          onClick={onOpenInds}
          className="shrink-0 rounded bg-sky-600 px-2 py-0.5 text-[11px] font-bold text-white"
        >
          ƒx{indCount ? ` (${indCount})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setShowTL((v) => !v)}
          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-bold ${
            showTL ? 'bg-cyan-600 text-white' : 'bg-slate-100'
          }`}
        >
          TL
        </button>
        <button
          type="button"
          onClick={() => setShowFib((v) => !v)}
          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-bold ${
            showFib ? 'bg-purple-600 text-white' : 'bg-slate-100'
          }`}
        >
          FIB
        </button>
        <button
          type="button"
          onClick={() => setShowPivots((v) => !v)}
          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-bold ${
            showPivots ? 'bg-violet-600 text-white' : 'bg-slate-100'
          }`}
        >
          PIV
        </button>
        <button
          type="button"
          onClick={() => setShowNova((v) => !v)}
          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-bold ${
            showNova ? 'bg-amber-500 text-white' : 'bg-slate-100'
          }`}
        >
          NOVA
        </button>
        <button
          type="button"
          onClick={() => setShowPOI((v) => !v)}
          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold ${
            showPOI ? 'bg-indigo-600 text-white' : 'bg-slate-100'
          }`}
        >
          POI
        </button>
        <button
          type="button"
          onClick={() => setShowTrail((v) => !v)}
          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold ${
            showTrail ? 'bg-red-600 text-white' : 'bg-slate-100'
          }`}
        >
          TRAIL
        </button>
        <button
          type="button"
          onClick={() => setShowHUD((v) => !v)}
          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold ${
            showHUD ? 'bg-emerald-600 text-white' : 'bg-slate-100'
          }`}
        >
          HUD
        </button>
        <button
          type="button"
          onClick={() => setShowStrat((v) => !v)}
          className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-bold ${
            showStrat ? 'bg-teal-600 text-white' : 'bg-slate-100'
          }`}
        >
          STRAT
        </button>
      </div>
    </header>
    {canvasArea}
    <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-t border-slate-200 bg-white px-2 py-1 scrollbar-hide">
      {RANGES.map((r) => (
        <button
          key={r.k}
          type="button"
          onClick={() => pickRange(r)}
          className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold ${
            activeRange === r.k ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {r.k}
        </button>
      ))}
      <span className="ml-auto shrink-0 pl-2 text-[10px] text-slate-400">{barCount}</span>
    </div>
    {modalSlot}
  </div>
);