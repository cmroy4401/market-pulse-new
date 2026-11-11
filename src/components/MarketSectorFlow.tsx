/**
 * MARKET TAB (MarketSectorFlow) — lag-optimized + OB-style bull/bear header
 * Pulse: white top+bottom → center meet → ONE burst on all lines → white rides right → repeat
 * Sector labels sit BETWEEN color rail and chart (not outside white rail)
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const UP = '#00f59b';
const DOWN = '#ff2e63';
const HIST = 48;
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;
const TARGET_FPS = 14;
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
    let v = end * g + (sBridge * 0.55 + fBridge * 0.35) * mid;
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
    }, 2500);
    return () => window.clearInterval(id);
  }, []);

  const outerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<Record<string, number[]>>({});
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

  const stocksRef = useRef(stocks);
  stocksRef.current = stocks;

  // mini spark bars for header (from sector pcts)
  const spark = useMemo(() => {
    const sorted = [...sectors].sort((a, b) => a.pct - b.pct);
    return sorted.map((s) => s.pct);
  }, [sectors]);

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

      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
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

      for (const st of currentStocks) {
        let a = hist[st.symbol];
        if (!a) hist[st.symbol] = seedPath(st.pct, st.symbol, HIST);
        else a[a.length - 1] = st.pct;
      }

      // layout: labels | rails | chart | right density box
      const labelW = Math.min(132, W * 0.34);
      const whiteRailX = labelW + 8;
      const colorRailX = whiteRailX + 12;
      const chartLeft = colorRailX + 6;
      const panelW = Math.max(36, Math.min(56, W * 0.12)); // right white density box
      const panelLeft = W - panelW - 6;
      const chartRight = panelLeft - 4;
      const cw = Math.max(40, chartRight - chartLeft);
      const zeroY = H * 0.52;
      const topY = 52;
      const botY = H - 36;
      const maxUp = 4.2;
      const maxDn = 2.4;
      const yOf = (v: number) => {
        if (v >= 0) return zeroY - Math.pow(Math.min(v, maxUp) / maxUp, 0.65) * (zeroY - topY);
        return zeroY + Math.pow(Math.min(-v, maxDn) / maxDn, 0.65) * (botY - zeroY);
      };

      // heat rows (permanent background)
      ctx.setLineDash([1.4, 2.4]);
      ctx.lineWidth = 1;
      for (const st of currentStocks) {
        const inSel = !currentSelected || st.sectorId === currentSelected;
        if (currentSelected && !inSel) continue;
        if (Math.abs(st.pct) < 0.06) continue;
        const y = yOf(st.pct);
        const a = currentSelected ? 0.4 : Math.min(0.35, 0.15 + Math.abs(st.pct) * 0.06);
        ctx.strokeStyle = st.pct >= 0 ? `rgba(34,197,94,${a})` : `rgba(244,63,94,${a})`;
        ctx.beginPath();
        ctx.moveTo(chartLeft + cw * 0.4, y);
        ctx.lineTo(chartRight, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // rails
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(whiteRailX, 18);
      ctx.lineTo(whiteRailX, H - 22);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.arc(whiteRailX, 18, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(whiteRailX, H - 22, 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(34,197,94,0.9)';
      ctx.fillRect(colorRailX - 2, topY, 4, zeroY - topY);
      ctx.fillStyle = 'rgba(244,63,94,0.9)';
      ctx.fillRect(colorRailX - 2, zeroY, 4, botY - zeroY);

      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(whiteRailX, zeroY);
      ctx.lineTo(chartRight, zeroY);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(colorRailX, zeroY, 3, 0, Math.PI * 2);
      ctx.fill();

      // White T-scan: top+bottom → center → right (loop ~5s)
      const CYCLE = 70; // ~5s at 14fps
      const t = frameRef.current % CYCLE;
      ctx.fillStyle = '#ffffff';
      if (t < 18) {
        const progress = t / 18;
        const curTopY = 18 + (zeroY - 18) * progress;
        const curBotY = H - 22 - (H - 22 - zeroY) * progress;
        ctx.beginPath();
        ctx.arc(whiteRailX, curTopY, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(whiteRailX, curBotY, 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (t < 22) {
        ctx.beginPath();
        ctx.arc(whiteRailX, zeroY, 5, 0, Math.PI * 2);
        ctx.fill();
      } else if (t < 55) {
        const progress = (t - 22) / 33;
        const curX = whiteRailX + (chartRight - whiteRailX) * progress;
        ctx.beginPath();
        ctx.arc(curX, zeroY, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // stock paths (static-ish)
      for (const st of currentStocks) {
        const path = hist[st.symbol];
        if (!path) continue;
        const isUp = st.pct >= 0;
        const inSel = !currentSelected || st.sectorId === currentSelected;
        const alpha = inSel ? (Math.abs(st.pct) > 1 ? 0.55 : 0.32) : 0.06;
        ctx.strokeStyle = isUp ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`;
        ctx.lineWidth = currentSelected && inSel ? 1.4 : 1;
        ctx.beginPath();
        for (let i = 0; i < path.length; i++) {
          const x = chartLeft + (i / (path.length - 1)) * cw;
          const y = i === 0 ? zeroY : yOf(path[i]);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Data pulse on ALL lines — staggered, full cycle ~5s
      // each stock has fixed phase offset from symbol hash so they don't sync-ugly
      for (const st of currentStocks) {
        const inSel = !currentSelected || st.sectorId === currentSelected;
        if (currentSelected && !inSel) continue;
        const path = hist[st.symbol];
        if (!path) continue;
        let h = 7;
        for (let i = 0; i < st.symbol.length; i++) h = (h * 31 + st.symbol.charCodeAt(i)) | 0;
        const offset = Math.abs(h) % 70;
        const speed = 0.85 + (Math.abs(h) % 30) / 100; // slight speed variance
        const prog = ((frameRef.current * speed + offset) % 70) / 70;
        const exactIdx = prog * (HIST - 1);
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
        ctx.arc(curX, curY, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // ── RIGHT density box (Order-Block style vertical panel) ──
      // Build histogram of current stock % levels into bins
      const bins = 48;
      const binH = (botY - topY) / bins;
      const counts = new Array(bins).fill(0);
      let bullN = 0;
      let bearN = 0;
      for (const st of currentStocks) {
        const inSel = !currentSelected || st.sectorId === currentSelected;
        if (currentSelected && !inSel) continue;
        const y = yOf(st.pct);
        const bi = Math.max(0, Math.min(bins - 1, Math.floor((y - topY) / binH)));
        counts[bi]++;
        if (st.pct >= 0) bullN++;
        else bearN++;
      }
      const maxC = Math.max(1, ...counts);

      // panel background
      ctx.fillStyle = 'rgba(8,12,20,0.55)';
      ctx.fillRect(panelLeft, topY, panelW, botY - topY);

      // soft density bars (green above zero, red below)
      for (let bi = 0; bi < bins; bi++) {
        const c = counts[bi];
        if (c <= 0) continue;
        const y = topY + bi * binH;
        const midY = y + binH / 2;
        const wBar = 4 + (c / maxC) * (panelW - 10);
        const isUp = midY <= zeroY;
        ctx.fillStyle = isUp
          ? `rgba(0,245,155,${0.25 + (c / maxC) * 0.55})`
          : `rgba(255,46,99,${0.25 + (c / maxC) * 0.55})`;
        ctx.fillRect(panelLeft + 4, y + 0.5, wBar, Math.max(1.2, binH - 1));
      }

      // top solid glow block (bullish cluster)
      ctx.fillStyle = 'rgba(0,245,155,0.12)';
      ctx.fillRect(panelLeft, topY, panelW, Math.max(8, zeroY - topY) * 0.22);
      // bottom solid glow block (bearish cluster)
      ctx.fillStyle = 'rgba(255,46,99,0.12)';
      ctx.fillRect(panelLeft, botY - Math.max(8, (botY - zeroY) * 0.22), panelW, Math.max(8, (botY - zeroY) * 0.22));

      // white frame around panel
      ctx.strokeStyle = 'rgba(248,250,252,0.75)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(panelLeft + 0.5, topY + 0.5, panelW - 1, botY - topY - 1);

      // zero crosshair through panel
      ctx.strokeStyle = 'rgba(248,250,252,0.9)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(panelLeft, zeroY);
      ctx.lineTo(panelLeft + panelW, zeroY);
      ctx.stroke();

      // counts near zero
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillStyle = 'rgba(0,245,155,0.95)';
      ctx.textAlign = 'center';
      ctx.fillText(String(bullN), panelLeft + panelW / 2, zeroY - 6);
      ctx.fillStyle = 'rgba(255,46,99,0.95)';
      ctx.fillText(String(bearN), panelLeft + panelW / 2, zeroY + 12);

      // diamond at chart→panel join
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(chartRight, zeroY - 5);
      ctx.lineTo(chartRight + 5, zeroY);
      ctx.lineTo(chartRight, zeroY + 5);
      ctx.lineTo(chartRight - 5, zeroY);
      ctx.fill();

      // expose layout for labels via canvas dataset
      c.dataset.labelW = String(labelW);
      c.dataset.whiteX = String(whiteRailX);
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
  const topPad = 52;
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
  const labelW = Math.min(132, size.w * 0.34);

  // histogram bars for header (sorted bearish → bullish)
  const sparkBars = useMemo(() => {
    if (!spark.length) return [];
    const max = Math.max(0.4, ...spark.map((v) => Math.abs(v)));
    return spark.map((v) => ({
      h: Math.max(8, (Math.abs(v) / max) * 100),
      up: v >= 0,
    }));
  }, [spark]);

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
      {/* TOP: FLOW + histogram + stacked BULLISH / BEARISH */}
      <div className="pointer-events-none absolute left-2 right-2 top-1 z-30 flex items-center gap-2">
        <div className="flex shrink-0 flex-col leading-none">
          <span className="text-sm font-black uppercase tracking-[0.22em] text-white">FLOW</span>
          <span className="mt-0.5 font-mono text-[8px] text-slate-500">
            {hhmm(OPEN_MIN)} → {hhmm(nowMin)}
          </span>
        </div>

        <div className="mx-1 flex h-[28px] min-w-0 flex-1 items-end gap-[1px] overflow-hidden rounded border border-white/5 bg-black/30 px-1 py-0.5">
          {sparkBars.map((b, i) => (
            <div
              key={i}
              className="min-w-[2px] flex-1 rounded-[1px]"
              style={{
                height: `${b.h}%`,
                background: b.up ? '#00f59b' : '#ff2e63',
                opacity: 0.55 + (b.h / 100) * 0.45,
                boxShadow: b.up ? '0 0 4px rgba(0,245,155,0.45)' : '0 0 4px rgba(255,46,99,0.4)',
              }}
            />
          ))}
        </div>

        <div className="flex shrink-0 items-stretch gap-2 rounded-md border border-slate-700/60 bg-[#070d18]/90 px-2 py-1">
          <div className="flex flex-col items-end leading-none">
            <span className="text-[8px] font-black uppercase tracking-[0.14em] text-emerald-400">▲ Bullish</span>
            <span className="font-mono text-xl font-black leading-none text-emerald-300 tabular-nums">{bullCount}</span>
          </div>
          <div className="w-px self-stretch bg-slate-700" />
          <div className="flex flex-col items-end leading-none">
            <span className="text-[8px] font-black uppercase tracking-[0.14em] text-rose-400">▼ Bearish</span>
            <span className="font-mono text-xl font-black leading-none text-rose-300 tabular-nums">{bearCount}</span>
          </div>
        </div>
      </div>

      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* sector labels — left of white rail, inside labelW */}
      <div
        className="pointer-events-none absolute bottom-0 top-0 z-10"
        style={{ left: 4, width: labelW }}
      >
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
              className={`pointer-events-auto absolute left-0 flex w-full -translate-y-1/2 items-center justify-between rounded px-0.5 py-0.5 text-left ${
                isSelected ? 'bg-white/15' : ''
              } ${sec.live ? 'opacity-100' : 'opacity-40'}`}
              style={{ top: `${yPos}px`, transition: 'top 0.35s cubic-bezier(0.22, 1, 0.36, 1)' }}
            >
              <span
                className={`truncate text-[9px] font-bold uppercase tracking-tight sm:text-[10px] ${
                  isSelected ? 'text-white' : 'text-slate-300'
                }`}
              >
                {sec.name}
              </span>
              <span
                className={`ml-1 shrink-0 font-mono text-[9px] font-black sm:text-[10px] ${
                  isUp ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {sec.live ? fmt(sec.pct) : '--'}
              </span>
            </button>
          );
        })}
      </div>

      <div className="pointer-events-none absolute bottom-1.5 left-2 right-2 z-20 flex justify-between font-mono text-[9px] text-slate-500">
        <span>09:15</span>
        <span>11:00</span>
        <span>13:00</span>
        <span>15:30</span>
      </div>
    </div>
  );
};

export default MarketSectorFlow;
