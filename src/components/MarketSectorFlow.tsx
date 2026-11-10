/**
 * MARKET TAB (MarketSectorFlow) — Institutional High-Frequency Flow
 * Features:
 * - 100% Full Screen Edge-to-Edge Spread
 * - Vertical T-Junction Rails (White & Green/Red)
 * - T-Pulse Scanner & Data Packet Animations
 * - Double-Dotted OB / FVG Zones across extreme & mid zones
 * - Zero Lag (60 FPS Optimized without CSS Filters)
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const UP = '#00f59b';
const DOWN = '#ff2e63';
const HIST = 96;
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;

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

// Deterministic string hash for consistent random properties per stock
function hashString(str: string) {
  let h = 7;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/** 
 * Generates Zig-Zag paths originating strictly from a single 0-point 
 */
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
  const q = 0.60 + r() * 0.30;
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const g = Math.pow(t, 1 / q);
    const sBridge = slow[i] - t * slow[n - 1];
    const fBridge = fast[i] - t * fast[n - 1];
    const mid = Math.sin(Math.PI * t);
    const noise = (sBridge * 0.55 + fBridge * 0.35) * mid;
    let v = end * g + noise;
    // Strict clamp so gainers don't cross into loser territory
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
    }, 1500);
    return () => window.clearInterval(id);
  }, []);

  const outerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  
  // Persistent refs for animation to avoid re-renders
  const histRef = useRef<Record<string, number[]>>({});
  const configsRef = useRef<Record<string, any>>({});
  const frameRef = useRef<number>(0);

  const [boxH, setBoxH] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 360, h: 640 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId; // Sync for animation loop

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

  // Pre-calculate permanent random config for each stock so they don't jitter
  useEffect(() => {
    stocks.forEach((st) => {
      if (!configsRef.current[st.symbol]) {
        const hash = hashString(st.symbol);
        const r = mulberry(hash);
        
        // Find if this sector is historically a top/bottom extreme in our initial run
        const secIndex = sectors.findIndex(s => s.id === st.sectorId);
        const isExtremeTop = secIndex < 3;
        const isExtremeBot = secIndex >= sectors.length - 3;

        const hasBox = isExtremeTop || isExtremeBot ? true : (hash % 2 === 0);
        const boxIdx = isExtremeTop || isExtremeBot ? (65 + Math.floor(r() * 25)) : (15 + Math.floor(r() * 65));
        
        configsRef.current[st.symbol] = {
          hasBox,
          boxIdx,
          boxW: 12 + Math.floor(r() * 20),
          boxH: 5 + Math.floor(r() * 4),
          trailLen: 28 + Math.floor(r() * 50),
          isFvg: hash % 5 === 0,
          pulseOffset: Math.floor(r() * 500),
          pulseSpeed: 0.5 + r() * 0.8
        };
      }
    });
  }, [stocks, sectors]);

  // Keep a ref of latest stocks for the un-tied animation loop
  const stocksRef = useRef(stocks);
  stocksRef.current = stocks;

  // -------------------------------------------------------------
  // ANIMATION LOOP (CANVAS RENDERER)
  // -------------------------------------------------------------
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    let animId: number;

    const render = () => {
      frameRef.current++;
      const W = size.w;
      const H = size.h;
      if (W < 50 || H < 50) {
        animId = requestAnimationFrame(render);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (c.width !== Math.floor(W * dpr) || c.height !== Math.floor(H * dpr)) {
        c.width = Math.floor(W * dpr);
        c.height = Math.floor(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const currentStocks = stocksRef.current;
      const currentSelected = selectedIdRef.current;

      // Update Historical paths if pct drifts
      const hist = histRef.current;
      for (const st of currentStocks) {
        let a = hist[st.symbol];
        if (!a) {
          a = seedPath(st.pct, st.symbol, HIST);
          hist[st.symbol] = a;
        } else {
          const last = a[a.length - 1];
          if (Math.abs(last - st.pct) > 0.015) {
            hist[st.symbol] = seedPath(st.pct, st.symbol, HIST);
          } else {
            a[a.length - 1] = st.pct;
          }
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
        else return zeroY + Math.pow(Math.min(-v, maxDn) / maxDn, 0.65) * ((H - 36) - zeroY);
      };

      // ─────────────────────────────────────────────────────────────
      // BACKGROUND TEXTURE (EXTREME ZONES & GRID)
      // ─────────────────────────────────────────────────────────────
      ctx.globalCompositeOperation = "source-over";
      
      // Faint background fills for top and bottom limits
      ctx.fillStyle = "rgba(0, 245, 155, 0.015)";
      ctx.fillRect(chartLeft, topY, cw, 80);
      ctx.fillStyle = "rgba(255, 46, 99, 0.015)";
      ctx.fillRect(chartLeft, botY - 80, cw, 80);

      // Grid Lines
      ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
      ctx.lineWidth = 1;
      [-2, -1.5, -1, -0.5, 0.5, 1, 2, 3, 3.5].forEach(p => {
        const y = yOf(p);
        if (y > topY && y < botY) {
          ctx.beginPath();
          ctx.moveTo(chartLeft, y);
          ctx.lineTo(chartRight, y);
          ctx.stroke();
        }
      });

      // ─────────────────────────────────────────────────────────────
      // 1. LEFT WHITE VERTICAL RAIL (THICKER)
      // ─────────────────────────────────────────────────────────────
      ctx.strokeStyle = "rgba(255, 255, 255, 0.4)";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(whiteRailX, 15);
      ctx.lineTo(whiteRailX, H - 20);
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
      ctx.beginPath(); ctx.arc(whiteRailX, 15, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(whiteRailX, H - 20, 3.5, 0, Math.PI * 2); ctx.fill();

      // ─────────────────────────────────────────────────────────────
      // 2. GREEN / RED VERTICAL BAR
      // ─────────────────────────────────────────────────────────────
      ctx.fillStyle = "rgba(34, 197, 94, 0.85)";
      ctx.fillRect(colorRailX - 2, topY, 4, zeroY - topY);
      ctx.fillStyle = "rgba(244, 63, 94, 0.85)";
      ctx.fillRect(colorRailX - 2, zeroY, 4, botY - zeroY);

      // ─────────────────────────────────────────────────────────────
      // 3. HORIZONTAL CENTERLINE (CONNECTS TO WHITE RAIL)
      // ─────────────────────────────────────────────────────────────
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(whiteRailX, zeroY); 
      ctx.lineTo(chartRight, zeroY);
      ctx.stroke();
      
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(colorRailX, zeroY, 3, 0, Math.PI * 2); ctx.fill();

      // ─────────────────────────────────────────────────────────────
      // 4. ANIMATED WHITE SCANNER PULSE (T-SHAPE FLOW)
      // ─────────────────────────────────────────────────────────────
      const tCycle = frameRef.current % 250;
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "#ffffff";
      ctx.shadowBlur = 8;
      
      if (tCycle < 80) {
        const progress = tCycle / 80;
        const curTopY = 15 + (zeroY - 15) * progress;
        const curBotY = (H - 20) - ((H - 20) - zeroY) * progress;
        ctx.beginPath(); ctx.arc(whiteRailX, curTopY, 2.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(whiteRailX, curBotY, 2.5, 0, Math.PI * 2); ctx.fill();
      } else if (tCycle >= 80 && tCycle < 220) {
        const progress = (tCycle - 80) / 140;
        const curX = whiteRailX + (chartRight - whiteRailX) * progress;
        ctx.beginPath(); ctx.arc(curX, zeroY, 3.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.shadowBlur = 0;

      // ─────────────────────────────────────────────────────────────
      // 5. BLURRED OB/FVG BOXES (Optimized Soft Boxes)
      // ─────────────────────────────────────────────────────────────
      ctx.globalCompositeOperation = "source-over";
      
      currentStocks.forEach(st => {
        const conf = configsRef.current[st.symbol];
        if (!conf || !conf.hasBox) return;
        const inSel = !currentSelected || st.sectorId === currentSelected;
        if (currentSelected && !inSel) return;

        const path = hist[st.symbol];
        if (!path) return;
        
        const isUp = st.pct >= 0;
        const idx = conf.boxIdx;
        const val = path[Math.min(idx, path.length - 1)];
        if (Math.abs(val) < 0.08) return; // Avoid crowding zero line

        const x = chartLeft + (idx / (HIST - 1)) * cw;
        const curY = yOf(val);
        const boxW = conf.boxW;
        const boxH = conf.boxH;
        const leftX = x - boxW / 2;
        const rightX = x + boxW / 2;
        const topYBox = curY - boxH / 2;
        const botYBox = curY + boxH / 2;
        const endTrailX = Math.min(chartRight, rightX + conf.trailLen);

        // Soft colors simulating blur
        const fillCol = conf.isFvg ? (isUp ? "rgba(14, 165, 233, 0.08)" : "rgba(234, 179, 8, 0.08)") : (isUp ? "rgba(34, 197, 94, 0.08)" : "rgba(244, 63, 94, 0.08)");
        const strokeCol = conf.isFvg ? (isUp ? "rgba(56, 189, 248, 0.45)" : "rgba(251, 146, 60, 0.45)") : (isUp ? "rgba(34, 197, 94, 0.45)" : "rgba(244, 63, 94, 0.45)");
        const trailCol = conf.isFvg ? (isUp ? "rgba(56, 189, 248, 0.35)" : "rgba(251, 146, 60, 0.35)") : (isUp ? "rgba(34, 197, 94, 0.35)" : "rgba(244, 63, 94, 0.35)");

        ctx.fillStyle = fillCol;
        ctx.fillRect(leftX, topYBox, boxW, boxH);
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 1.0;
        ctx.strokeRect(leftX, topYBox, boxW, boxH);

        // Double Dotted Trail Lines
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = trailCol;
        ctx.beginPath();
        ctx.moveTo(rightX, topYBox);
        ctx.lineTo(endTrailX, topYBox);
        ctx.moveTo(rightX, botYBox);
        ctx.lineTo(endTrailX, botYBox);
        ctx.stroke();
        ctx.setLineDash([]);
      });

      // ─────────────────────────────────────────────────────────────
      // 6. SHARP ZIG-ZAG LINES (Foreground layer)
      // ─────────────────────────────────────────────────────────────
      ctx.globalCompositeOperation = "lighter";
      ctx.lineJoin = "round";

      currentStocks.forEach(st => {
        const path = hist[st.symbol];
        if (!path) return;

        const isUp = st.pct >= 0;
        const inSel = !currentSelected || st.sectorId === currentSelected;
        const alpha = inSel ? (Math.abs(st.pct) > 1.0 ? 0.65 : 0.4) : 0.08;

        ctx.strokeStyle = isUp ? `rgba(34, 197, 94, ${alpha})` : `rgba(244, 63, 94, ${alpha})`;
        ctx.lineWidth = currentSelected && inSel ? 1.6 : 1.1;

        ctx.beginPath();
        path.forEach((v, i) => {
          const x = chartLeft + (i / (path.length - 1)) * cw;
          const y = i === 0 ? zeroY : yOf(v);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      });

      // ─────────────────────────────────────────────────────────────
      // 7. ANIMATED LINE PULSES (Data flowing through network)
      // ─────────────────────────────────────────────────────────────
      currentStocks.forEach(st => {
        const conf = configsRef.current[st.symbol];
        const path = hist[st.symbol];
        if (!conf || !path) return;

        const isUp = st.pct >= 0;
        const inSel = !currentSelected || st.sectorId === currentSelected;
        if (currentSelected && !inSel) return; 
        
        const pulseProg = ((frameRef.current * conf.pulseSpeed + conf.pulseOffset) % 300) / 300;
        
        if (pulseProg > 0 && pulseProg < 1) {
          const exactIdx = pulseProg * (HIST - 1);
          const i1 = Math.floor(exactIdx);
          const i2 = Math.ceil(exactIdx);
          const fract = exactIdx - i1;
          
          const y1 = i1 === 0 ? zeroY : yOf(path[i1]);
          const y2 = i2 === 0 ? zeroY : yOf(path[i2] || path[i1]);
          const curY = y1 + (y2 - y1) * fract;
          
          const x1 = chartLeft + (i1 / (HIST - 1)) * cw;
          const x2 = chartLeft + (i2 / (HIST - 1)) * cw;
          const curX = x1 + (x2 - x1) * fract;

          ctx.fillStyle = isUp ? "#00f59b" : "#ff2e63";
          ctx.beginPath();
          ctx.arc(curX, curY, 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      ctx.globalCompositeOperation = "source-over";

      // Glowing Diamond on right edge
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.moveTo(chartRight, zeroY - 6);
      ctx.lineTo(chartRight + 6, zeroY);
      ctx.lineTo(chartRight, zeroY + 6);
      ctx.lineTo(chartRight - 6, zeroY);
      ctx.fill();

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [size]);

  // Labels positioning
  const ups = sectors.filter(s => s.pct >= 0).sort((a, b) => b.pct - a.pct);
  const downs = sectors.filter(s => s.pct < 0).sort((a, b) => b.pct - a.pct);
  
  const zeroYPos = size.h * 0.52;
  const topPad = 48;
  const botPad = size.h - 36;
  const upSpan = (zeroYPos - 12) - topPad;
  const dnSpan = botPad - (zeroYPos + 12);

  const getLabelY = (sec: any) => {
    if (sec.pct >= 0) {
      const i = ups.findIndex(u => u.id === sec.id);
      return topPad + (i / Math.max(1, ups.length - 1)) * upSpan;
    } else {
      const i = downs.findIndex(d => d.id === sec.id);
      return (zeroYPos + 12) + (i / Math.max(1, downs.length - 1)) * dnSpan;
    }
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
      className={`relative w-full overflow-hidden rounded-xl bg-[#03060b] text-slate-100 border border-slate-800/90 shadow-2xl select-none ${
        selectedId ? 'cursor-pointer' : ''
      }`}
      style={{ height: boxH ?? 'calc(100dvh - 100px)', minHeight: 480 }}
    >
      {/* ── TOP HEADER BAR ── */}
      <div className="absolute top-2 left-3 right-3 z-30 flex items-center justify-between pointer-events-none">
        <div className="flex items-center gap-2">
          <span className="text-sm sm:text-base font-black tracking-[0.22em] text-white uppercase">
            FLOW
          </span>
          <span className="text-[10px] sm:text-xs font-mono font-semibold text-slate-500">
            {hhmm(OPEN_MIN)} → {hhmm(nowMin)}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-slate-700/60 bg-[#070d18]/90 px-3 py-1.5 shadow-lg backdrop-blur-md">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-black text-emerald-400">▲</span>
            <span className="font-mono text-xs sm:text-sm font-black text-emerald-300">
              {bullCount}
            </span>
          </div>
          <div className="h-4 w-px bg-slate-700" />
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-black text-rose-400">▼</span>
            <span className="font-mono text-xs sm:text-sm font-black text-rose-300">
              {bearCount}
            </span>
          </div>
        </div>
      </div>

      {/* ── CANVAS ── */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
      />

      {/* ── SECTOR LABELS (Strictly positioned via React State) ── */}
      <div className="absolute top-0 bottom-0 left-[14px] w-[145px] z-10 pointer-events-none">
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
              className={`absolute left-0 w-full flex items-center justify-between py-0.5 px-1 rounded transition-all text-left pointer-events-auto -translate-y-1/2 ${
                isSelected
                  ? 'bg-white/15 shadow-sm'
                  : 'hover:bg-slate-800/40 bg-transparent'
              } ${sec.live ? 'opacity-100' : 'opacity-40'}`}
              style={{ top: `${yPos}px`, transition: 'top 0.4s cubic-bezier(0.22, 1, 0.36, 1)' }}
            >
              <span
                className={`truncate text-[9.5px] sm:text-[10.5px] font-bold tracking-tight uppercase ${
                  isSelected ? 'text-white' : 'text-slate-300'
                } drop-shadow-md`}
              >
                {sec.name}
              </span>
              <span
                className={`shrink-0 font-mono text-[9.5px] sm:text-[10.5px] font-black ml-1.5 ${
                  isUp ? 'text-emerald-400' : 'text-rose-400'
                } drop-shadow-md`}
              >
                {sec.live ? fmt(sec.pct) : '--'}
              </span>
            </button>
          );
        })}
      </div>

      {/* ── BOTTOM TIME STAMPS ── */}
      <div className="absolute bottom-1.5 left-4 right-4 z-20 flex justify-between text-[9px] sm:text-[10px] font-mono text-slate-500 pointer-events-none">
        <span>09:15</span>
        <span>11:00</span>
        <span>13:00</span>
        <span>14:05</span>
        <span>15:30</span>
      </div>
    </div>
  );
};

export default MarketSectorFlow;
