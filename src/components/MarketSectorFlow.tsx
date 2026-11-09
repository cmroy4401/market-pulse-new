/**
 * MARKET TAB (MarketSectorFlow)
 * LEFT  : grey scrub line + green/red bar + sector labels + ticks (gainers above 0, losers below, by daily %)
 * MIDDLE: every stock's % path from open → now, fanning out from the origin dot (green up / red down)
 * Same y-scale for sector ticks and stock lines, so a line ends level with where its % sits on the rail.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const UP = '#22c55e';
const DOWN = '#f43f5e';
const PAD_T = 70;
const PAD_B = 34;
const HIST = 64;
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;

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

/** Starting shape of a stock line until real ticks build up. Always ends at the real current %. */
function seedPath(end: number, seed: string, n = HIST): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 33 + seed.charCodeAt(i)) % 1009;
  const a = Math.abs(end);
  const p = 1.3 + (h % 5) * 0.35; // how fast the line rises early on
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const base = end * (1 - Math.pow(1 - t, p));
    const env = Math.sin(Math.PI * t); // 0 at both ends, so it starts at 0 and ends at the real %
    const wob = Math.sin(t * 7 + h) * a * 0.08 + Math.sin(t * 19 + h * 0.3) * a * 0.04;
    pts.push(base + wob * env);
  }
  pts[n - 1] = end;
  return pts;
}

function istMinutes(): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(new Date());
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    return hh * 60 + mm;
  } catch {
    return CLOSE_MIN;
  }
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const outerRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<Record<string, number[]>>({});
  const [boxH, setBoxH] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 360, h: 640 });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // fit the screen exactly: container height = what is left below its own top edge
  useLayoutEffect(() => {
    const fit = () => {
      const el = outerRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setBoxH(Math.max(440, Math.floor(window.innerHeight - top - 8)));
    };
    fit();
    window.addEventListener('resize', fit);
    const t = window.setTimeout(fit, 300);
    return () => {
      window.removeEventListener('resize', fit);
      window.clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const m = () => setSize({ w: el.clientWidth || 360, h: el.clientHeight || 640 });
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, [boxH]);

  const stockPct = (sym: string): number | null => {
    const q = quotes[sym];
    if (!q || !(q.ltp > 0)) return null;
    const prev = q.prevClose > 0 ? q.prevClose : q.ltp;
    const v = typeof q.changePct === 'number' && q.changePct !== 0 ? q.changePct : ((q.ltp - prev) / prev) * 100;
    return Number.isFinite(v) ? v : null;
  };

  const stocks = useMemo(() => {
    const out: { symbol: string; sectorId: string; pct: number }[] = [];
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        const p = stockPct(st.symbol);
        if (p !== null) out.push({ symbol: st.symbol, sectorId: sec.id, pct: p });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes]);

  const sectors = useMemo(() => {
    return INITIAL_SECTORS_DATA.map((sec) => {
      const idx = sec.indexSymbol ? quotes[sec.indexSymbol] : undefined;
      let pct: number | null = null;
      if (idx && idx.ltp > 0) {
        pct =
          typeof idx.changePct === 'number' && idx.changePct !== 0
            ? idx.changePct
            : idx.prevClose > 0 ? ((idx.ltp - idx.prevClose) / idx.prevClose) * 100 : 0;
      } else {
        const vals = stocks.filter((s) => s.sectorId === sec.id).map((s) => s.pct);
        if (vals.length) pct = vals.reduce((a, b) => a + b, 0) / vals.length;
      }
      const ok = pct !== null && Number.isFinite(pct);
      return { id: sec.id, name: sec.name, pct: ok ? (pct as number) : 0, live: ok };
    });
  }, [quotes, stocks]);

  const L = useMemo(() => {
    const { w, h } = size;
    const s = Math.min(1.6, Math.max(1, w / 420)); // scale up on wide screens
    const ups = sectors.filter((x) => x.pct >= 0).sort((a, b) => a.pct - b.pct);
    const downs = sectors.filter((x) => !(x.pct >= 0)).sort((a, b) => b.pct - a.pct);
    const top = PAD_T;
    const bot = h - PAD_B;
    const avail = bot - top;
    const rowH = Math.max(15, Math.min(24 * s, avail / (sectors.length + 1.3)));
    const maxUp = Math.max(0.25, ...ups.map((x) => x.pct));
    const maxDn = Math.max(0.25, ...downs.map((x) => -x.pct));
    let zeroY = top + (avail * maxUp) / (maxUp + maxDn);
    const lo = top + ups.length * rowH + rowH * 0.65;
    const hi = bot - downs.length * rowH - rowH * 0.65;
    if (lo <= hi) zeroY = Math.min(hi, Math.max(lo, zeroY));
    const upScale = (zeroY - top) / maxUp;
    const dnScale = (bot - zeroY) / maxDn;
    const upT = ups.map((x) => zeroY - x.pct * upScale);
    const dnT = downs.map((x) => zeroY - x.pct * dnScale);
    const upL = placeSide(upT, zeroY, rowH, -1, top + rowH / 2);
    const dnL = placeSide(dnT, zeroY, rowH, 1, bot - rowH / 2);

    const xGrey = 14 * s;
    const xBar = 32 * s;
    const xLabelL = 42 * s;
    const xLabelR = 172 * s;
    const xTick1 = 176 * s;
    const originX = 190 * s;
    const xEnd = Math.max(originX + 90, w * 0.84);
    const endX = Math.max(xEnd + 24, w - Math.max(16, w * 0.04));
    return {
      w, h, s, top, bot, zeroY, rowH, upScale, dnScale,
      xGrey, xBar, xLabelL, xLabelR, xTick1, originX, xEnd, endX,
      items: [
        ...ups.map((x, i) => ({ s: x, tickY: upT[i], labelY: upL[i], up: true })),
        ...downs.map((x, i) => ({ s: x, tickY: dnT[i], labelY: dnL[i], up: false })),
      ],
    };
  }, [sectors, size]);

  const yOf = (v: number) => {
    const y = v >= 0 ? L.zeroY - v * L.upScale : L.zeroY - v * L.dnScale;
    return Math.min(L.bot, Math.max(L.top, y));
  };

  // keep per-stock history + draw the flow lines
  useEffect(() => {
    const hist = histRef.current;
    for (const st of stocks) {
      let a = hist[st.symbol];
      if (!a) {
        a = seedPath(st.pct, st.symbol);
        hist[st.symbol] = a;
      } else {
        const last = a[a.length - 1];
        if (Math.abs(last - st.pct) > 0.015) {
          a.push(st.pct);
          if (a.length > 200) a.splice(1, 1);
        } else {
          a[a.length - 1] = st.pct;
        }
      }
    }

    const c = canvasRef.current;
    if (!c) return;
    const cw = Math.max(10, L.xEnd - L.originX);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = cw * dpr;
    c.height = L.h * dpr;
    c.style.width = `${cw}px`;
    c.style.height = `${L.h}px`;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, L.h);

    // highlight line of the selected sector
    const sel = selectedId ? L.items.find((i) => i.s.id === selectedId) : null;
    if (sel) {
      const g = ctx.createLinearGradient(0, 0, cw, 0);
      g.addColorStop(0, 'rgba(59,130,246,0)');
      g.addColorStop(0.5, 'rgba(59,130,246,0.75)');
      g.addColorStop(1, 'rgba(59,130,246,0.2)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, sel.tickY);
      ctx.lineTo(cw, sel.tickY);
      ctx.stroke();
    }

    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    const draw = (inSel: boolean) => {
      for (const st of stocks) {
        if (selectedId && (st.sectorId === selectedId) !== inSel) continue;
        const path = hist[st.symbol];
        if (!path) continue;
        const up = st.pct >= 0;
        let alpha = 0.16 + Math.min(0.5, Math.abs(st.pct) * 0.12);
        if (selectedId) alpha = inSel ? Math.min(0.95, alpha * 1.8) : alpha * 0.28;
        ctx.strokeStyle = up ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`;
        ctx.lineWidth = selectedId && inSel ? 1.6 : 1;
        ctx.shadowColor = up ? UP : DOWN;
        ctx.shadowBlur = selectedId && !inSel ? 0 : 3;
        ctx.beginPath();
        path.forEach((v, i) => {
          const x = (i / (path.length - 1)) * cw;
          const y = yOf(v);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    };
    draw(false);
    if (selectedId) draw(true);
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowBlur = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stocks, L, selectedId]);

  // time axis
  const nowMin = Math.min(CLOSE_MIN, Math.max(OPEN_MIN + 30, istMinutes()));
  const span = nowMin - OPEN_MIN;
  const timeTicks = useMemo(() => {
    const ticks: { x: number; label: string }[] = [{ x: L.originX, label: hhmm(OPEN_MIN) }];
    for (const m of [11 * 60, 13 * 60, 15 * 60]) {
      if (m < nowMin - 25) ticks.push({ x: L.originX + ((m - OPEN_MIN) / span) * (L.xEnd - L.originX), label: hhmm(m) });
    }
    ticks.push({ x: L.xEnd, label: hhmm(nowMin) });
    return ticks;
  }, [L.originX, L.xEnd, nowMin, span]);

  const s = L.s;
  const fs = 9 * s;

  return (
    <div
      ref={outerRef}
      className="relative w-full overflow-hidden rounded-xl bg-[#03060b] text-slate-100"
      style={{ height: boxH ?? 'calc(100dvh - 96px)', minHeight: 440 }}
    >
      <style>{`@keyframes mfReveal{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}`}</style>

      {/* header */}
      <div className="absolute left-0 right-0 top-0 z-10 flex items-center pr-4 pt-3" style={{ paddingLeft: L.xGrey + 14 }}>
        <span className="font-black tracking-[0.25em] text-white" style={{ fontSize: 18 * Math.min(s, 1.2) }}>FLOW</span>
        <span className="ml-3 font-mono text-slate-500" style={{ fontSize: 10 * Math.min(s, 1.2) }}>
          {hhmm(OPEN_MIN)} → {hhmm(nowMin)}
        </span>
        <div className="ml-3 h-px flex-1 bg-slate-700/50" />
      </div>

      <div ref={wrapRef} className="absolute inset-0">
        {/* flow lines */}
        <canvas
          ref={canvasRef}
          className="absolute top-0"
          style={{ left: L.originX, animation: 'mfReveal 1.1s ease-out' }}
        />

        <svg width={L.w} height={L.h} className="absolute inset-0 pointer-events-none">
          <defs>
            <linearGradient id="mfUp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={UP} /><stop offset="1" stopColor={UP} stopOpacity=".55" />
            </linearGradient>
            <linearGradient id="mfDn" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={DOWN} stopOpacity=".55" /><stop offset="1" stopColor={DOWN} />
            </linearGradient>
          </defs>

          {/* grey scrub line + diamond at zero */}
          <line x1={L.xGrey} x2={L.xGrey} y1={8} y2={L.h - 14} stroke="rgba(148,163,184,.55)" strokeWidth={2} />
          <ellipse cx={L.xGrey} cy={8} rx={6} ry={3} fill="#f1f5f9" />
          <circle cx={L.xGrey} cy={L.h - 14} r={6} fill="#f1f5f9" />
          <rect x={L.xGrey - 6} y={L.zeroY - 6} width={12} height={12} fill="#f8fafc" transform={`rotate(45 ${L.xGrey} ${L.zeroY})`} />

          {/* green / red bar */}
          <rect x={L.xBar - 2} y={L.top} width={4} height={Math.max(0, L.zeroY - L.top)} rx={2} fill="url(#mfUp)" />
          <rect x={L.xBar - 2} y={L.zeroY} width={4} height={Math.max(0, L.bot - L.zeroY)} rx={2} fill="url(#mfDn)" />
          <line x1={L.xBar - 6} x2={L.xBar + 6} y1={L.zeroY} y2={L.zeroY} stroke="#e2e8f0" strokeWidth={1.5} />

          {/* ticks */}
          {L.items.map(({ s: sec, tickY, labelY, up }) => (
            <g key={sec.id} opacity={sec.live ? (selectedId && selectedId !== sec.id ? 0.35 : 0.9) : 0.25}>
              <line x1={L.xTick1} x2={L.originX} y1={tickY} y2={tickY} stroke={up ? UP : DOWN} strokeWidth={selectedId === sec.id ? 2 : 1.2} />
              {Math.abs(tickY - labelY) > 1 && (
                <path d={`M${L.xTick1} ${tickY} L${L.xTick1 - 3} ${labelY}`} stroke={up ? UP : DOWN} strokeWidth={0.6} opacity={0.5} />
              )}
            </g>
          ))}

          {/* time axis */}
          {timeTicks.map((t) => (
            <g key={t.label}>
              <line x1={t.x} x2={t.x} y1={L.bot + 4} y2={L.bot + 9} stroke="rgba(148,163,184,.6)" />
              <text x={t.x} y={L.bot + 21} textAnchor="middle" fontSize={8 * s} fill="#64748b" fontFamily="ui-monospace, monospace">
                {t.label}
              </text>
            </g>
          ))}

          {/* vertical "now" line + zero line + end dot */}
          <line x1={L.xEnd} x2={L.xEnd} y1={L.top} y2={L.bot} stroke="rgba(248,250,252,.85)" strokeWidth={1.5} />
          <line x1={L.originX} x2={L.endX} y1={L.zeroY} y2={L.zeroY} stroke="#f8fafc" strokeWidth={2} />
          <circle cx={L.originX} cy={L.zeroY} r={5} fill="#fff" />
          <rect x={L.xEnd - 5} y={L.zeroY - 5} width={10} height={10} fill="#f8fafc" transform={`rotate(45 ${L.xEnd} ${L.zeroY})`} />
          <circle cx={L.endX} cy={L.zeroY} r={8} fill="#fff" />
        </svg>

        {/* sector labels */}
        {L.items.map(({ s: sec, labelY, up }) => (
          <button
            key={sec.id}
            type="button"
            onClick={() => setSelectedId((p) => (p === sec.id ? null : sec.id))}
            className={`absolute flex items-center justify-between gap-1 rounded-sm text-left ${
              selectedId === sec.id ? 'bg-white/10' : ''
            } ${sec.live ? '' : 'opacity-35'}`}
            style={{
              left: L.xLabelL,
              width: L.xLabelR - L.xLabelL,
              height: L.rowH,
              top: labelY - L.rowH / 2,
              transition: 'top .45s cubic-bezier(.22,1,.36,1)',
            }}
          >
            <span className="truncate font-black uppercase tracking-tight text-slate-200" style={{ fontSize: fs }}>
              {sec.name}
            </span>
            <span className="shrink-0 font-mono font-bold" style={{ fontSize: fs, color: up ? UP : DOWN }}>
              {sec.live ? fmt(sec.pct) : '--'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

export default MarketSectorFlow;
