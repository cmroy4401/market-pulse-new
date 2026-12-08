// src/pages/chart/ChartHudOverlay.tsx
import React from 'react';
import type { IndInst, IndOut } from '../../types/nova.types';
import { fmtIndNum as fmtNum, indTitle } from '../../utils/nova/novaIndicators';
import type { MtfHudStats } from '../../utils/nova/novaMath';
import type { AutoDrawing, TlStoreEntry } from '../../utils/nova/novaTrendlines';

interface ChartHudOverlayProps {
  timeframe: string;
  loading: boolean;
  candleCount: number;
  isManualY: boolean;
  viewOff: number;
  showTL: boolean;
  selectedDrawing: AutoDrawing | null;
  tlStore: TlStoreEntry;
  inds: IndInst[];
  indOuts: Array<{ inst: IndInst; pane: boolean; out: IndOut }>;
  legIdx: number;
  showHUD: boolean;
  hudStats: MtfHudStats;
  totalVol: number;
  onPinDrawing: (d: AutoDrawing) => void;
  onHideDrawing: (id: string) => void;
  onClearSelectedDrawing: () => void;
  onRestoreHiddenDrawings: () => void;
  onPatchInd: (uid: string, patch: Partial<IndInst>) => void;
  onEditInd: (uid: string) => void;
  onRemoveInd: (uid: string) => void;
  onResetY: () => void;
  onResetView: () => void;
  onReloadChart: () => void;
}

export const ChartHudOverlay: React.FC<ChartHudOverlayProps> = ({
  timeframe,
  loading,
  candleCount,
  isManualY,
  viewOff,
  showTL,
  selectedDrawing,
  tlStore,
  inds,
  indOuts,
  legIdx,
  showHUD,
  hudStats,
  totalVol,
  onPinDrawing,
  onHideDrawing,
  onClearSelectedDrawing,
  onRestoreHiddenDrawings,
  onPatchInd,
  onEditInd,
  onRemoveInd,
  onResetY,
  onResetView,
  onReloadChart,
}) => {
  const legendValue = (o: IndOut | undefined) => {
    if (!o || legIdx < 0) return [] as { text: string; color: string }[];
    const vals = o.lines.slice(0, 3).map((l) => ({
      text: fmtNum(l.v[legIdx]),
      color: l.color,
    }));
    if (o.hist && vals.length < 3 && Number.isFinite(o.hist.v[legIdx])) {
      vals.push({ text: fmtNum(o.hist.v[legIdx]), color: '#64748b' });
    }
    return vals;
  };

  return (
    <>
      {/* Selected Auto Trendline / Channel / Sideways Box floating action bar */}
      {showTL && selectedDrawing && (
        <div className="absolute right-24 top-2 z-20 flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/95 px-2.5 py-1 text-[11px] font-bold text-white shadow-xl backdrop-blur-sm">
          <span
            className={`h-2 w-2 rounded-full ${
              selectedDrawing.kind === 'box'
                ? 'bg-amber-400'
                : selectedDrawing.kind === 'channel'
                  ? selectedDrawing.dir === 'up'
                    ? 'bg-emerald-400'
                    : 'bg-rose-400'
                  : selectedDrawing.role === 'support'
                    ? 'bg-emerald-400'
                    : 'bg-rose-400'
            }`}
          />
          <span className="max-w-[140px] truncate">{selectedDrawing.label}</span>
          <button
            type="button"
            onClick={() => onPinDrawing(selectedDrawing)}
            className={`rounded px-2 py-0.5 text-[10px] font-bold transition-colors ${
              selectedDrawing.pinned
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
            title={
              selectedDrawing.pinned
                ? 'Unpin saved drawing'
                : 'Save / Pin permanently on this timeframe'
            }
          >
            {selectedDrawing.pinned ? '📌 Saved' : '📌 Save'}
          </button>
          <button
            type="button"
            onClick={() => onHideDrawing(selectedDrawing.id)}
            className="rounded bg-rose-600/90 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500"
            title="Remove this line/box (saved in localStorage)"
          >
            🗑 Remove
          </button>
          <button
            type="button"
            onClick={onClearSelectedDrawing}
            className="rounded px-1 text-slate-400 hover:text-white"
            aria-label="Close selection"
          >
            ✕
          </button>
        </div>
      )}

      {/* Restore hidden TL button */}
      {showTL && !selectedDrawing && tlStore.hiddenIds.length > 0 && (
        <button
          type="button"
          onClick={onRestoreHiddenDrawings}
          className="absolute right-24 top-2 z-20 rounded-md border border-slate-700 bg-slate-900/90 px-2 py-0.5 text-[10px] font-bold text-cyan-300 shadow hover:bg-slate-800"
          title="Restore removed auto trendlines/channels/boxes"
        >
          ↺ Restore TL ({tlStore.hiddenIds.length})
        </button>
      )}

      {/* Active Indicator Legends */}
      {inds.length > 0 && (
        <div className="pointer-events-none absolute left-1 top-7 z-10 flex max-w-[78%] flex-col gap-0.5">
          {inds.map((i) => {
            const o = indOuts.find((x) => x.inst.uid === i.uid)?.out;
            const vals = i.visible ? legendValue(o) : [];
            return (
              <div
                key={i.uid}
                className="pointer-events-auto flex w-fit items-center gap-1 rounded bg-white/85 px-1 py-px text-[10px] font-semibold text-slate-700"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: i.color, opacity: i.visible ? 1 : 0.3 }}
                />
                <span className={`truncate ${i.visible ? '' : 'text-slate-400 line-through'}`}>
                  {indTitle(i)}
                </span>
                {vals.map((v, k) => (
                  <span key={k} className="font-mono" style={{ color: v.color }}>
                    {v.text}
                  </span>
                ))}
                {o?.error && <span className="text-rose-500">⚠ {o.error}</span>}
                <button
                  type="button"
                  className="px-0.5 text-slate-500"
                  onClick={() => onPatchInd(i.uid, { visible: !i.visible })}
                >
                  {i.visible ? '👁' : '◌'}
                </button>
                <button
                  type="button"
                  className="px-0.5 text-slate-500"
                  onClick={() => onEditInd(i.uid)}
                >
                  ⚙
                </button>
                <button
                  type="button"
                  className="px-0.5 text-rose-500"
                  onClick={() => onRemoveInd(i.uid)}
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      )}

      {loading && candleCount > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-full bg-slate-900/80 px-3 py-1 text-[10px] font-semibold text-white">
          Loading {timeframe}…
        </div>
      )}

      {/* MTF Heat Map HUD */}
      {showHUD && candleCount > 0 && (
        <div className="pointer-events-none absolute bottom-7 left-2 right-20 z-10 flex flex-col items-center gap-1">
          <div className="max-w-full overflow-hidden rounded-lg border border-slate-700/80 bg-[#0b101b]/95 text-[9px] text-white shadow-xl backdrop-blur-sm">
            <div className="flex flex-wrap items-center justify-center gap-1 border-b border-slate-700/70 px-2 py-0.5 font-mono">
              <span className="mr-1 font-bold text-slate-300">
                VOL <b className="text-white">{totalVol.toLocaleString()}</b>
              </span>
              <span
                className={`rounded px-1.5 py-px font-bold ${
                  hudStats.rsi >= 55
                    ? 'bg-emerald-600/90'
                    : hudStats.rsi <= 45
                      ? 'bg-rose-600/90'
                      : 'bg-slate-600'
                } text-white`}
              >
                RSI {hudStats.rsi}
              </span>
              <span
                className={`rounded px-1.5 py-px font-bold ${
                  hudStats.diPlus >= hudStats.diMinus
                    ? 'bg-emerald-600/80 text-white'
                    : 'bg-slate-700 text-slate-300'
                }`}
              >
                DI+ {hudStats.diPlus}
              </span>
              <span
                className={`rounded px-1.5 py-px font-bold ${
                  hudStats.diMinus > hudStats.diPlus
                    ? 'bg-rose-600/80 text-white'
                    : 'bg-slate-700 text-slate-300'
                }`}
              >
                DI- {hudStats.diMinus}
              </span>
              <span
                className={`rounded px-1.5 py-px font-bold ${
                  hudStats.adx >= 20
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-700 text-slate-300'
                }`}
              >
                ADX {hudStats.adx}
              </span>
            </div>
            <div className="flex items-center justify-center gap-0.5 overflow-x-auto px-2 py-1">
              {hudStats.cells.map((c) => (
                <div key={c.tf} className="flex min-w-[20px] flex-col items-center gap-0.5">
                  <span className="text-[8px] font-bold text-slate-400">{c.tf}</span>
                  <span
                    className={`h-2 w-2 rounded-full ${
                      c.bias === 1
                        ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                        : c.bias === -1
                          ? 'bg-rose-500 shadow-[0_0_6px_#f43f5e]'
                          : 'bg-slate-600'
                    }`}
                  />
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-center gap-1.5 rounded-md border border-slate-700/80 bg-[#0b101b]/95 px-2.5 py-0.5 text-[9px] font-bold text-white shadow-lg">
            <span className="text-slate-300">Heat Map</span>
            <span className="rounded bg-slate-800 px-1 py-px font-mono text-amber-300">
              {hudStats.heatScore}
            </span>
            <div className="flex h-2.5 w-20 overflow-hidden rounded-sm bg-slate-800">
              <div
                className="bg-emerald-500 transition-all"
                style={{
                  width: `${Math.round(
                    (hudStats.bullCount / Math.max(1, hudStats.bullCount + hudStats.bearCount)) *
                      100
                  )}%`,
                }}
              />
              <div
                className="bg-rose-500 transition-all"
                style={{
                  width: `${Math.round(
                    (hudStats.bearCount / Math.max(1, hudStats.bullCount + hudStats.bearCount)) *
                      100
                  )}%`,
                }}
              />
            </div>
            <span className="font-mono text-emerald-400">{hudStats.bullCount}</span>
            <span className="text-slate-500">/</span>
            <span className="font-mono text-rose-400">{hudStats.bearCount}</span>
          </div>
        </div>
      )}

      {/* Bottom-right controls: AUTO, Jump-to-latest (»), Reload (↻) */}
      <div className="absolute bottom-7 right-24 z-10 flex items-center gap-1.5">
        {isManualY && (
          <button
            type="button"
            onClick={onResetY}
            className="rounded-md border border-slate-700 bg-slate-900/90 px-2 py-1 text-[10px] font-bold text-white shadow hover:bg-slate-800"
          >
            AUTO
          </button>
        )}
        {viewOff < -3 && (
          <button
            type="button"
            onClick={onResetView}
            className="rounded-md border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-[11px] font-bold text-white shadow hover:bg-slate-800"
            title="Latest candle par jao"
          >
            »
          </button>
        )}
        <button
          type="button"
          onClick={onReloadChart}
          disabled={loading}
          className="flex items-center justify-center rounded-md border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-xs font-bold text-cyan-300 shadow hover:bg-slate-800 active:scale-95 disabled:opacity-50"
          title="Reload Chart Data & Reset View"
          aria-label="Reload Chart"
        >
          <span className={loading ? 'inline-block animate-spin' : ''}>↻</span>
        </button>
      </div>
    </>
  );
};