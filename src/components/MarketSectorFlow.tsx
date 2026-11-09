/**
 * MARKET TAB (MarketSectorFlow) — step 1: LEFT part only (matches reference screenshot).
 * [grey scrub line] [green/red bar] [sector labels] [ticks] ● origin ── zero line →
 * Gainers above the zero line, losers below, positioned by daily %.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const UP = '#22c55e';
const DOWN = '#f43f5e';
const PAD_T = 70; // space under header
const PAD_B = 28;
const X_GREY = 14;
const X_BAR = 32;
const X_LABEL_L = 42;
const X_LABEL_R = 172;
const X_TICK_1 = 176;
const X_TICK_2 = 190; // origin
const ROW_MAX = 24;

const fmt = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

function placeSide(targets: number[], zeroY: number, rowH: number, dir: -1 | 1, limit: number) {
  const n = targets.length;
  const ys: number[] = new Array(n);
  let prev = zeroY;
  let gap = rowH * 0.65;
  for (let k = 0; k < n; k++) {
    ys[k] = dir === -1 ? Math.min(targets[k], prev - gap) : Math.max(targets[k], prev + gap);
    prev = ys[k];
    gap = rowH;
  }
  for (let k = n - 1; k >= 0; k--) {
    const bound = k === n - 1 ? limit : ys[k + 1] - dir * rowH;
    ys[k] = dir === -1 ? Math.max(ys[k], bound) : Math.min(ys[k], bound);
  }
  return ys;
}

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 360, h: 640 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const m = () => setSize({ w: el.clientWidth || 360, h: el.clientHeight || 640 });
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // sector % — official sector index if available, else average of its stocks
  const sectors = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      const idx = sec.indexSymbol ? quotes[sec.indexSymbol] : undefined;
      let pct: number | null = null;
      if (idx && idx.ltp > 0) {
        pct = typeof idx.changePct === 'number' && idx.changePct !== 0
          ? idx.changePct
          : idx.prevClose > 0 ? ((idx.ltp - idx.prevClose) / idx.prevClose) * 100 : 0;
      } else {
        const vals: number[] = [];
        for (const st of sec.stocks) {
          const q = quotes[st.symbol];
          if (q && q.ltp > 0) {
            const p = q.prevClose > 0 ? q.prevClose : q.ltp;
            vals.push(typeof q.changePct === 'number' && q.changePct !== 0 ? q.changePct : ((q.ltp - p) / p) * 100);
          }
        }
        if (vals.length) pct = vals.reduce((a, b) => a + b, 0) / vals.length;
      }
      return { id: sec.id, name: sec.name, pct: pct ?? 0, live: pct !== null };
    });
  }, [quotes]);

  const L = useMemo(() => {
    const { h } = size;
    const ups = sectors.filter((s) => s.pct >= 0).sort((a, b) => a.pct - b.pct);
    const downs = sectors.filter((s) => s.pct < 0).sort((a, b) => b.pct - a.pct);
    const top = PAD_T;
    const bot = h - PAD_B;
    const avail = bot - top;
    const rowH = Math.max(15, Math.min(ROW_MAX, avail / (sectors.length + 1.3)));
    const maxUp = Math.max(0.25, ...ups.map((s) => s.pct));
    const maxDn = Math.max(0.25, ...downs.map((s) => -s.pct));
    let zeroY = top + (avail * maxUp) / (maxUp + maxDn);
    const lo = top + ups.length * rowH + rowH * 0.65;
    const hi = bot - downs.length * rowH - rowH * 0.65;
    if (lo <= hi) zeroY = Math.min(hi, Math.max(lo, zeroY));
    const upScale = (zeroY - top) / maxUp;
    const dnScale = (bot - zeroY) / maxDn;
    const upT = ups.map((s) => zeroY - s.pct * upScale);
    const dnT = downs.map((s) => zeroY - s.pct * dnScale);
    const upL = placeSide(upT, zeroY, rowH, -1, top + rowH / 2);
    const dnL = placeSide(dnT, zeroY, rowH, 1, bot - rowH / 2);
    return {
      top, bot, zeroY, rowH,
      items: [
        ...ups.map((s, i) => ({ s, tickY: upT[i], labelY: upL[i], up: true })),
        ...downs.map((s, i) => ({ s, tickY: dnT[i], labelY: dnL[i], up: false })),
      ],
    };
  }, [sectors, size]);

  const { top, bot, zeroY, rowH, items } = L;
  const w = size.w;

  return (
    <div className="relative w-full overflow-hidden rounded-xl bg-[#03060b] text-slate-100" style={{ height: 'calc(100dvh - 96px)', minHeight: 520 }}>
      {/* header */}
      <div className="absolute left-0 right-0 top-0 z-10 flex items-center justify-between px-4 pt-3">
        <div className="flex items-center gap-3">
          <span className="text-lg font-black tracking-[0.25em] text-white">FLOW</span>
          <span className="font-mono text-[10px] text-slate-500">OPEN → LIVE</span>
        </div>
        <div className="mx-3 h-px flex-1 bg-slate-700/50" />
      </div>

      <div ref={wrapRef} className="absolute inset-0">
        <svg width={w} height={size.h} className="absolute inset-0">
          <defs>
            <linearGradient id="mtUp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={UP} /><stop offset="1" stopColor={UP} stopOpacity=".55" />
            </linearGradient>
            <linearGradient id="mtDn" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={DOWN} stopOpacity=".55" /><stop offset="1" stopColor={DOWN} />
            </linearGradient>
          </defs>

          {/* grey scrub line with end dots + diamond at zero */}
          <line x1={X_GREY} x2={X_GREY} y1={8} y2={size.h - 14} stroke="rgba(148,163,184,.55)" strokeWidth={2} />
          <ellipse cx={X_GREY} cy={8} rx={6} ry={3} fill="#f1f5f9" />
          <circle cx={X_GREY} cy={size.h - 14} r={6} fill="#f1f5f9" />
          <rect x={X_GREY - 6} y={zeroY - 6} width={12} height={12} fill="#f8fafc" transform={`rotate(45 ${X_GREY} ${zeroY})`} />

          {/* green / red bar */}
          <rect x={X_BAR - 2} y={top} width={4} height={Math.max(0, zeroY - top)} rx={2} fill="url(#mtUp)" />
          <rect x={X_BAR - 2} y={zeroY} width={4} height={Math.max(0, bot - zeroY)} rx={2} fill="url(#mtDn)" />
          <line x1={X_BAR - 6} x2={X_BAR + 6} y1={zeroY} y2={zeroY} stroke="#e2e8f0" strokeWidth={1.5} />

          {/* ticks */}
          {items.map(({ s, tickY, labelY, up }) => (
            <g key={s.id} opacity={s.live ? 0.85 : 0.25}>
              <line x1={X_TICK_1} x2={X_TICK_2} y1={tickY} y2={tickY} stroke={up ? UP : DOWN} strokeWidth={1.2} />
              {Math.abs(tickY - labelY) > 1 && (
                <path d={`M${X_TICK_1} ${tickY} L${X_TICK_1 - 3} ${labelY}`} stroke={up ? UP : DOWN} strokeWidth={0.6} opacity={0.5} />
              )}
            </g>
          ))}

          {/* zero line + origin dot (middle part will start here) */}
          <line x1={X_TICK_2} x2={w - 6} y1={zeroY} y2={zeroY} stroke="#f8fafc" strokeWidth={2} />
          <circle cx={X_TICK_2} cy={zeroY} r={5} fill="#fff" />
        </svg>

        {/* sector labels, right-aligned against the ticks */}
        {items.map(({ s, labelY, up }) => (
          <div
            key={s.id}
            className={`absolute flex items-center justify-between gap-1 ${s.live ? '' : 'opacity-35'}`}
            style={{
              left: X_LABEL_L,
              width: X_LABEL_R - X_LABEL_L,
              height: rowH,
              top: labelY - rowH / 2,
              transition: 'top .45s cubic-bezier(.22,1,.36,1)',
            }}
          >
            <span className="truncate text-[9px] font-black uppercase tracking-tight text-slate-200">{s.name}</span>
            <span className="shrink-0 font-mono text-[9px] font-bold" style={{ color: up ? UP : DOWN }}>
              {s.live ? fmt(s.pct) : '--'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default MarketSectorFlow;
