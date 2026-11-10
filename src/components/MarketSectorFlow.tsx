/**
 * MARKET TAB (MarketSectorFlow) — optimized
 * Lag fixes:
 * - ~20 FPS (not 60) for animation
 * - no ctx.shadowBlur (mobile killer)
 * - seedPath only once; only last point updates
 * - skip redraw when tab hidden
 * - fewer pulse particles
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const UP = '#00f59b';
const DOWN = '#ff2e63';
const HIST = 64; // was 96 — fewer points = less lag
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;
const TARGET_FPS = 18; // smooth enough, ~3x lighter than 60
const FRAME_MS = 1000 / TARGET_FPS;

const fmt = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

function mulberry(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string) {
  let h = 7;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function seedPath(end: number, seedStr: string, n = HIST): number[] {
  let h = 7;
  for (let i = 0; i < seedStr.length; i++) h = (h * 31 + seedStr.charCodeAt(i)) | 0;
  const r = mulberry(h);
  const vol = Math.max(0.08, Math.abs(end) * 0.28);
  const slow: number[] = [0];
  const fast: number[] = [0];
  for (let i = 1; i < n; i++) {
    slow.push(slow[i - 1] + (r() - 0.5) * 2 * vol * 0.35);
    fast.push(fast[i - 1] + (r() - 0.5) * 2 * vol * 0.7);
  }
  const q = 0.6 + r() * 0.3;
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const g = Math.pow(t, 1 / q);
    const sBridge = slow[i] - t * slow[n - 1];
    const fBridge = fast[i] - t * fast[n - 1];
    const mid = Math.sin(Math.PI * t);
    const noise = (sBridge * 0.55 + fBridge * 0.35) * mid;
    let v = end * g + noise;
    if (end >= 0 && v < 0) v = 0;
    if (end < 0 && v > 0) v = 0;
    pts.push(v);
  }
  pts[0] = 0;
  pts[n - 1] = end;
  return pts;
}

function istMinutes(): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    return hh * 60 + mm;
  } catch {
    return CLOSE_MIN;
  }
}
const hhmm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export const MarketSectorFlow: React.FC = () => {
  const [quotes, setQuotes] = useState(() => useMarketStore.getState().quotes);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const q = useMarketStore.getState().quotes;
      setQuotes((prev) => (prev === q ? prev : q));
    }, 2000); // 2s is enough for sector flow
    return () => window.clearInterval(id);
  }, []);

  const outerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<Record<string, number[]>>({});
  const configsRef = useRef<Record<string, {
    hasBox: boolean;
    boxIdx: number;
    boxW: number;
    boxH: number;
    trailLen: number;
    isFvg: boolean;
    pulseOffset: number;
    pulseSpeed: number;
  }>>({});
  const frameRef = useRef(0);
  const lastDrawRef = useRef(0);

  const [boxH, setBoxH] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 360, h: 640 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;

  useLayoutEffect(() => {
    const fit = () => {
      const el = outerRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const next = Math.max(440, Math.floor(window.innerHeight - top - 8));
      setBoxH((p) => (p !== null && Math.abs(p - next) < 4 ? p : next));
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
    const el = outerRef.current;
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
    const v =
      typeof q.changePct === 'number' && q.changePct !== 0
        ? q.changePct
        : ((q.ltp - prev) / prev) * 100;
    return Number.isFinite(v) ? v : null;
  };

  const stocks = useMemo(() => {
    const out: { symbol: string; sectorId: string; pct: number }[] = [];
    const seen = new Set<string>();
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        if (seen.has(st.symbol)) continue;
        seen.add(st.symbol);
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
            : idx.prevClose > 0
              ? ((idx.ltp - idx.prevClose) / idx.prevClose) * 100
              : 0;
      } else {
        const vals = stocks.filter((s) => s.sectorId === sec.id).map((s) => s.pct);
        if (vals.length) pct = vals.reduce((a, b) => a + b, 0) / vals.length;
      }
      const ok = pct !== null && Number.isFinite(pct);
      return { id: sec.id, name: sec.name, pct: ok ? (pct as number) : 0, live: ok };
    });
  }, [quotes, stocks]);

  // permanent per-stock pulse config (once)
  useEffect(() => {
    for (const st of stocks) {
      if (configsRef.current[st.symbol]) continue;
      const hash = hashString(st.symbol);
      const r = mulberry(hash);
      configsRef.current[st.symbol] = {
        hasBox: false,
        boxIdx: 0,
        boxW: 0,
        boxH: 0,
        trailLen: 0,
        isFvg: false,
        pulseOffset: Math.floor(r() * 400),
        pulseSpeed: 0.45 + r() * 0.5,
      };
    }
  }, [stocks]);

  const stocksRef = useRef(stocks);
  stocksRef.current = stocks;

  // ── Animation loop (throttled) ──
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d', { alpha: false });
    if (!ctx) return;

    let animId = 0;
    let stopped = false;

    const render = (now: number) => {
      if (stopped) return;
      animId = requestAnimationFrame(render);
      if (document.hidden) return;
      if (now - lastDrawRef.current < FRAME_MS) return;
      lastDrawRef.current = now;
      frameRef.current++;

      const W = size.w;
      const H = size.h;
      if (W < 50 || H < 50) return;

      // DPR capped at 1.5 on mobile for speed
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const tw = Math.floor(W * dpr);
      const th = Math.floor(H * dpr);
      if (c.width !== tw || c.height !== th) {
        c.width = tw;
        c.height = th;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#03060b';
      ctx.fillRect(0, 0, W, H);

      const currentStocks = stocksRef.current;
      const currentSelected = selectedIdRef.current;
      const hist = histRef.current;

      // update paths — ONLY last point (never full seedPath in loop)
      for (const st of currentStocks) {
        let a = hist[st.symbol];
        if (!a) {
          hist[st.symbol] = seedPath(st.pct, st.symbol, HIST);
        } else {
          a[a.length - 1] = st.pct;
        }
      }

      const whiteRailX = 14;
      const colorRailX = 26;
      const chartLeft = colorRailX;
      const chartRight = W - 14;
      const cw = chartRight - chartLeft;
      const zeroY = H * 0.52;
      const topY = 48;
      const botY = H - 36;
      const maxUp = 4.2;
      const maxDn = 2.4;
      const yOf = (v: number) => {
        if (v >= 0) return zeroY - Math.pow(Math.min(v, maxUp) / maxUp, 0.65) * (zeroY - 48);
        return zeroY + Math.pow(Math.min(-v, maxDn) / maxDn, 0.65) * (botY - zeroY);
      };

      // grid (light)
      ctx.strokeStyle = 'rgba(255,255,255,0.03)';
      ctx.lineWidth = 1;
      for (const p of [-2, -1, 1, 2, 3]) {
        const y = yOf(p);
        if (y > topY && y < botY) {
          ctx.beginPath();
          ctx.moveTo(chartLeft, y);
          ctx.lineTo(chartRight, y);
          ctx.stroke();
        }
      }

      // left white rail
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(whiteRailX, 15);
      ctx.lineTo(whiteRailX, H - 20);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(whiteRailX, 15, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(whiteRailX, H - 20, 3.5, 0, Math.PI * 2);
      ctx.fill();

      // green / red bar
      ctx.fillStyle = 'rgba(34,197,94,0.85)';
      ctx.fillRect(colorRailX - 2, topY, 4, zeroY - topY);
      ctx.fillStyle = 'rgba(244,63,94,0.85)';
      ctx.fillRect(colorRailX - 2, zeroY, 4, botY - zeroY);

      // zero line
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(whiteRailX, zeroY);
      ctx.lineTo(chartRight, zeroY);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(colorRailX, zeroY, 3, 0, Math.PI * 2);
      ctx.fill();

      // T-scan pulse — NO shadowBlur
      const tCycle = frameRef.current % 90; // ~5s at 18fps
      ctx.fillStyle = '#ffffff';
      if (tCycle < 28) {
        const progress = tCycle / 28;
        const curTopY = 15 + (zeroY - 15) * progress;
        const curBotY = H - 20 - (H - 20 - zeroY) * progress;
        ctx.beginPath();
        ctx.arc(whiteRailX, curTopY, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(whiteRailX, curBotY, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (tCycle < 80) {
        const progress = (tCycle - 28) / 52;
        const curX = whiteRailX + (chartRight - whiteRailX) * progress;
        ctx.beginPath();
        ctx.arc(curX, zeroY, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Permanent heat rows (Order-Block style dotted trails) — no OB boxes
      ctx.setLineDash([1.5, 2.5]);
      ctx.lineWidth = 1;
      for (const st of currentStocks) {
        const inSel = !currentSelected || st.sectorId === currentSelected;
        if (currentSelected && !inSel) continue;
        if (Math.abs(st.pct) < 0.05) continue;
        const y = yOf(st.pct);
        // start heat ~40% across chart so origin stays clean
        const x0 = chartLeft + cw * 0.38;
        let a = currentSelected ? (inSel ? 0.45 : 0.06) : 0.22;
        a = Math.min(0.55, a + Math.abs(st.pct) * 0.05);
        ctx.strokeStyle = st.pct >= 0 ? `rgba(34,197,94,${a})` : `rgba(244,63,94,${a})`;
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(chartRight, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // soft blue rails for a few major levels
      ctx.lineWidth = 1.5;
      for (const p of [1.5, 0.75, -0.75, -1.5]) {
        const y = yOf(p);
        if (y <= topY || y >= botY) continue;
        const g = ctx.createLinearGradient(chartLeft, 0, chartRight, 0);
        g.addColorStop(0, 'rgba(59,130,246,0)');
        g.addColorStop(0.4, 'rgba(59,130,246,0.25)');
        g.addColorStop(1, 'rgba(59,130,246,0.08)');
        ctx.strokeStyle = g;
        ctx.beginPath();
        ctx.moveTo(chartLeft, y);
        ctx.lineTo(chartRight, y);
        ctx.stroke();
      }

      // stock lines
      ctx.lineJoin = 'round';
      for (const st of currentStocks) {
        const path = hist[st.symbol];
        if (!path) continue;
        const isUp = st.pct >= 0;
        const inSel = !currentSelected || st.sectorId === currentSelected;
        const alpha = inSel ? (Math.abs(st.pct) > 1 ? 0.6 : 0.35) : 0.07;
        ctx.strokeStyle = isUp ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`;
        ctx.lineWidth = currentSelected && inSel ? 1.5 : 1;
        ctx.beginPath();
        for (let i = 0; i < path.length; i++) {
          const x = chartLeft + (i / (path.length - 1)) * cw;
          const y = i === 0 ? zeroY : yOf(path[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // line pulses — only top movers (max 24)
      const pulseList = currentSelected
        ? currentStocks.filter((s) => s.sectorId === currentSelected).slice(0, 24)
        : [...currentStocks].sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, 24);
      for (const st of pulseList) {
        const conf = configsRef.current[st.symbol];
        const path = hist[st.symbol];
        if (!conf || !path) continue;
        const pulseProg = ((frameRef.current * conf.pulseSpeed + conf.pulseOffset) % 200) / 200;
        const exactIdx = pulseProg * (HIST - 1);
        const i1 = Math.floor(exactIdx);
        const i2 = Math.min(HIST - 1, i1 + 1);
        const fract = exactIdx - i1;
        const y1 = i1 === 0 ? zeroY : yOf(path[i1]);
        const y2 = i2 === 0 ? zeroY : yOf(path[i2] ?? path[i1]);
        const curY = y1 + (y2 - y1) * fract;
        const x1 = chartLeft + (i1 / (HIST - 1)) * cw;
        const x2 = chartLeft + (i2 / (HIST - 1)) * cw;
        const curX = x1 + (x2 - x1) * fract;
        ctx.fillStyle = st.pct >= 0 ? UP : DOWN;
        ctx.beginPath();
        ctx.arc(curX, curY, 2, 0, Math.PI * 2);
        ctx.fill();
      }

      // right diamond
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(chartRight, zeroY - 6);
      ctx.lineTo(chartRight + 6, zeroY);
      ctx.lineTo(chartRight, zeroY + 6);
      ctx.lineTo(chartRight - 6, zeroY);
      ctx.fill();
    };

    animId = requestAnimationFrame(render);
    return () => {
      stopped = true;
      cancelAnimationFrame(animId);
    };
  }, [size]);

  const ups = sectors.filter((s) => s.pct >= 0).sort((a, b) => b.pct - a.pct);
  const downs = sectors.filter((s) => s.pct < 0).sort((a, b) => a.pct - b.pct);
  const zeroYPos = size.h * 0.52;
  const topPad = 48;
  const botPad = size.h - 36;
  const upSpan = zeroYPos - 12 - topPad;
  const dnSpan = botPad - (zeroYPos + 12);

  const getLabelY = (sec: { id: string; pct: number }) => {
    if (sec.pct >= 0) {
      const i = ups.findIndex((u) => u.id === sec.id);
      return topPad + (i / Math.max(1, ups.length - 1)) * upSpan;
    }
    const i = downs.findIndex((d) => d.id === sec.id);
    return zeroYPos + 12 + (i / Math.max(1, downs.length - 1)) * dnSpan;
  };

  const nowMin = Math.min(CLOSE_MIN, Math.max(OPEN_MIN + 30, istMinutes()));
  const bullCount = stocks.filter((x) => x.pct >= 0).length;
  const bearCount = stocks.filter((x) => x.pct < 0).length;

  return (
    <div
      ref={outerRef}
      onClick={() => {
        if (selectedId !== null) setSelectedId(null);
      }}
      className={`relative w-full select-none overflow-hidden rounded-xl border border-slate-800/90 bg-[#03060b] text-slate-100 shadow-2xl ${
        selectedId ? 'cursor-pointer' : ''
      }`}
      style={{ height: boxH ?? 'calc(100dvh - 100px)', minHeight: 480 }}
    >
      {/* TOP HEADER */}
      <div className="pointer-events-none absolute left-3 right-3 top-2 z-30 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm font-black uppercase tracking-[0.22em] text-white sm:text-base">FLOW</span>
          <span className="font-mono text-[10px] font-semibold text-slate-500 sm:text-xs">
            {hhmm(OPEN_MIN)} → {hhmm(nowMin)}
          </span>
        </div>
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-slate-700/60 bg-[#070d18]/95 px-3 py-1.5 shadow-lg">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-black text-emerald-400">▲</span>
            <span className="font-mono text-xs font-black text-emerald-300 sm:text-sm">{bullCount}</span>
          </div>
          <div className="h-4 w-px bg-slate-700" />
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-black text-rose-400">▼</span>
            <span className="font-mono text-xs font-black text-rose-300 sm:text-sm">{bearCount}</span>
          </div>
        </div>
      </div>

      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* sector labels */}
      <div className="pointer-events-none absolute bottom-0 left-[14px] top-0 z-10 w-[145px]">
        {sectors.map((sec) => {
          const isUp = sec.pct >= 0;
          const isSelected = selectedId === sec.id;
          const yPos = getLabelY(sec);
          return (
            <button
              key={sec.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedId((prev) => (prev === sec.id ? null : sec.id));
              }}
              className={`pointer-events-auto absolute left-0 flex w-full -translate-y-1/2 items-center justify-between rounded px-1 py-0.5 text-left transition-all ${
                isSelected ? 'bg-white/15 shadow-sm' : 'bg-transparent hover:bg-slate-800/40'
              } ${sec.live ? 'opacity-100' : 'opacity-40'}`}
              style={{ top: `${yPos}px`, transition: 'top 0.4s cubic-bezier(0.22, 1, 0.36, 1)' }}
            >
              <span
                className={`truncate text-[9.5px] font-bold uppercase tracking-tight drop-shadow-md sm:text-[10.5px] ${
                  isSelected ? 'text-white' : 'text-slate-300'
                }`}
              >
                {sec.name}
              </span>
              <span
                className={`ml-1.5 shrink-0 font-mono text-[9.5px] font-black drop-shadow-md sm:text-[10.5px] ${
                  isUp ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {sec.live ? fmt(sec.pct) : '--'}
              </span>
            </button>
          );
        })}
      </div>

      <div className="pointer-events-none absolute bottom-1.5 left-4 right-4 z-20 flex justify-between font-mono text-[9px] text-slate-500 sm:text-[10px]">
        <span>09:15</span>
        <span>11:00</span>
        <span>13:00</span>
        <span>15:30</span>
      </div>
    </div>
  );
};

export default MarketSectorFlow;
