/**
 * MARKET TAB (MarketSectorFlow) — Next-Gen Institutional Flow
 * Inspired by High-Frequency Algorithmic Tape & Order-Block Streams
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const COLOR_UP_PRIMARY = '#00f59b';
const COLOR_UP_ACCENT = '#22c55e';
const COLOR_DN_PRIMARY = '#ff2e63';
const COLOR_DN_ACCENT = '#f43f5e';
const COLOR_BLUE_BEAM = '#38bdf8';

const PAD_T = 44;
const PAD_B = 36;
const NUM_SEGMENTS = 72;
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;

const fmt = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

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

// Pseudo-random deterministic generator per stock
function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface StreamPath {
  symbol: string;
  sectorId: string;
  pct: number;
  points: { xNorm: number; yNorm: number }[];
  boxes: { xNorm: number; yNorm: number; w: number; h: number }[];
}

/**
 * Creates ultra-smooth organic fiber-optic stream coordinates
 * (S-curves expanding outward with subtle institutional waves + order blocks)
 */
function generateSmoothStream(
  symbol: string,
  targetPct: number,
  maxAbs: number
): StreamPath {
  const seed = hashString(symbol);
  const r1 = (seed % 1000) / 1000;
  const r2 = ((seed >> 8) % 1000) / 1000;
  const r3 = ((seed >> 16) % 1000) / 1000;

  const points: { xNorm: number; yNorm: number }[] = [];
  const startX = 0.05 + r1 * 0.08; // Cluster tightly at zero on left
  const waveFreq = 2.5 + r2 * 2;
  const wavePhase = r3 * Math.PI * 2;
  const waveAmp = (0.04 + r1 * 0.08) * Math.min(1.5, Math.abs(targetPct) / (maxAbs || 1));

  for (let i = 0; i <= NUM_SEGMENTS; i++) {
    const t = i / NUM_SEGMENTS; // 0 -> 1

    if (t < startX) {
      points.push({ xNorm: t, yNorm: 0 });
      continue;
    }

    const progress = (t - startX) / (1 - startX);
    // Smooth S-Curve (Sigmoid Hermite easing)
    const smoothT = progress * progress * (3 - 2 * progress);
    const naturalWiggle =
      Math.sin(progress * Math.PI * waveFreq + wavePhase) *
      waveAmp *
      Math.sin(progress * Math.PI); // Pinched at start and end

    const yNorm = (smoothT + naturalWiggle * (1 - smoothT * 0.5)) * targetPct;
    points.push({ xNorm: t, yNorm });
  }

  // Generate 1-2 Institutional Order Block rectangles along the inflection zone
  const boxes: { xNorm: number; yNorm: number; w: number; h: number }[] = [];
  if (Math.abs(targetPct) > 0.35 && (seed % 3 === 0 || seed % 5 === 0)) {
    const boxT = 0.22 + r2 * 0.45;
    const pt = points[Math.floor(boxT * NUM_SEGMENTS)] || points[points.length - 1];
    boxes.push({
      xNorm: pt.xNorm,
      yNorm: pt.yNorm,
      w: 12 + r1 * 8,
      h: 7 + r3 * 5,
    });
  }

  return { symbol, sectorId: '', pct: targetPct, points, boxes };
}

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
  const [boxH, setBoxH] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 360, h: 640 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const animFrameRef = useRef<number>(0);
  const phaseRef = useRef<number>(0);

  useLayoutEffect(() => {
    const fit = () => {
      const el = outerRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const next = Math.max(500, Math.floor(window.innerHeight - top - 12));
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

  const bullCount = stocks.filter((x) => x.pct >= 0).length;
  const bearCount = stocks.filter((x) => x.pct < 0).length;
  const nowMin = Math.min(CLOSE_MIN, Math.max(OPEN_MIN + 30, istMinutes()));

  // -------------------------------------------------------------
  // CANVAS RENDERER: Smooth Streams + Glow + Matrix Texture
  // -------------------------------------------------------------
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    let isRunning = true;

    const render = () => {
      if (!isRunning) return;
      phaseRef.current += 0.025;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = size.w;
      const H = size.h;
      if (W < 50 || H < 50) {
        animFrameRef.current = requestAnimationFrame(render);
        return;
      }

      if (cv.width !== Math.floor(W * dpr) || cv.height !== Math.floor(H * dpr)) {
        cv.width = Math.floor(W * dpr);
        cv.height = Math.floor(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Deep institutional dark background
      ctx.fillStyle = '#03060c';
      ctx.fillRect(0, 0, W, H);

      const topY = PAD_T;
      const botY = H - PAD_B;
      const zeroY = (topY + botY) / 2;
      const availH = (botY - topY) / 2;

      // Scaling factor
      const maxUp = Math.max(1.8, ...stocks.filter((s) => s.pct > 0).map((s) => s.pct));
      const maxDn = Math.max(1.8, ...stocks.filter((s) => s.pct < 0).map((s) => -s.pct));
      const scaleMax = Math.max(maxUp, maxDn, 2.5);

      const yOf = (pct: number) => {
        const norm = Math.max(-1, Math.min(1, pct / scaleMax));
        return zeroY - norm * (availH * 0.92);
      };

      const chartLeft = Math.min(180, Math.max(110, W * 0.28));
      const chartRight = W - 18;
      const chartWidth = chartRight - chartLeft;

      // 1. Subtle Horizontal Grid lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.lineWidth = 1;
      [-2, -1, 1, 2].forEach((level) => {
        const y = yOf(level);
        ctx.beginPath();
        ctx.moveTo(chartLeft, y);
        ctx.lineTo(chartRight, y);
        ctx.stroke();
      });

      // 2. Neon Blue Institutional Level Beams (As in target design)
      const blueBeamLevels = [1.2, -0.8];
      blueBeamLevels.forEach((lvl) => {
        const y = yOf(lvl);
        const grad = ctx.createLinearGradient(chartLeft, 0, chartRight, 0);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0)');
        grad.addColorStop(0.35, 'rgba(56, 189, 248, 0.45)');
        grad.addColorStop(0.85, 'rgba(56, 189, 248, 0.7)');
        grad.addColorStop(1, 'rgba(56, 189, 248, 0.15)');

        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.2;
        ctx.shadowColor = COLOR_BLUE_BEAM;
        ctx.shadowBlur = 9;
        ctx.beginPath();
        ctx.moveTo(chartLeft + chartWidth * 0.1, y);
        ctx.lineTo(chartRight, y);
        ctx.stroke();
        ctx.shadowBlur = 0;
      });

      // 3. Matrix Depth / Heat Density Texture (Right side cluster)
      const matrixStartX = chartLeft + chartWidth * 0.45;
      const numColumns = 28;
      const colStep = (chartRight - matrixStartX) / numColumns;

      for (let c = 0; c < numColumns; c++) {
        const xPos = matrixStartX + c * colStep;
        const progressX = c / numColumns;
        const colAlpha = 0.08 + progressX * 0.22;

        for (const st of stocks) {
          if (Math.abs(st.pct) < 0.2) continue;
          const isUp = st.pct >= 0;
          const y = yOf(st.pct);
          const jitter = Math.sin(c * 1.5 + hashString(st.symbol)) * 3;

          ctx.fillStyle = isUp
            ? `rgba(0, 245, 155, ${colAlpha})`
            : `rgba(255, 46, 99, ${colAlpha})`;
          ctx.fillRect(xPos, y + jitter, colStep * 0.65, 1.3);
        }
      }

      // 4. Generate & Draw Smooth Curves (Streams)
      stocks.forEach((st) => {
        const isUp = st.pct >= 0;
        const isSelected = selectedId === null || st.sectorId === selectedId;
        const stream = generateSmoothStream(st.symbol, st.pct, scaleMax);

        // Alpha based on selection
        let lineAlpha = isSelected ? (Math.abs(st.pct) > 1.2 ? 0.75 : 0.45) : 0.07;
        const strokeColor = isUp
          ? `rgba(0, 245, 155, ${lineAlpha})`
          : `rgba(255, 46, 99, ${lineAlpha})`;

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isSelected ? (Math.abs(st.pct) > 1.5 ? 1.8 : 1.2) : 0.7;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        ctx.beginPath();
        stream.points.forEach((pt, idx) => {
          const x = chartLeft + pt.xNorm * chartWidth;
          const y = yOf(pt.yNorm);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // 5. Draw Institutional Order Block Rectangles [ ] along the curves
        if (isSelected) {
          stream.boxes.forEach((box) => {
            const bx = chartLeft + box.xNorm * chartWidth;
            const by = yOf(box.yNorm);

            // Translucent glowing box fill
            ctx.fillStyle = isUp
              ? 'rgba(0, 245, 155, 0.15)'
              : 'rgba(255, 46, 99, 0.15)';
            ctx.fillRect(bx - box.w / 2, by - box.h / 2, box.w, box.h);

            // Crisp neon border
            ctx.strokeStyle = isUp
              ? 'rgba(0, 245, 155, 0.85)'
              : 'rgba(255, 46, 99, 0.85)';
            ctx.lineWidth = 1.3;
            ctx.strokeRect(bx - box.w / 2, by - box.h / 2, box.w, box.h);

            // Dotted projection tail
            ctx.setLineDash([2, 3]);
            ctx.strokeStyle = isUp
              ? 'rgba(0, 245, 155, 0.45)'
              : 'rgba(255, 46, 99, 0.45)';
            ctx.beginPath();
            ctx.moveTo(bx + box.w / 2, by);
            ctx.lineTo(bx + box.w / 2 + 18, by);
            ctx.stroke();
            ctx.setLineDash([]);
          });
        }
      });

      // 6. Solid Glowing White Zero Centerline with Diamond Node
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(chartLeft - 10, zeroY);
      ctx.lineTo(chartRight, zeroY);
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Center Diamond Node on the right end
      const dSize = 7;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(chartRight, zeroY - dSize);
      ctx.lineTo(chartRight + dSize, zeroY);
      ctx.lineTo(chartRight, zeroY + dSize);
      ctx.lineTo(chartRight - dSize, zeroY);
      ctx.closePath();
      ctx.fill();

      // Top-right Green Arrow ▲
      ctx.fillStyle = COLOR_UP_PRIMARY;
      ctx.beginPath();
      ctx.moveTo(chartRight, topY + 4);
      ctx.lineTo(chartRight - 5, topY + 12);
      ctx.lineTo(chartRight + 5, topY + 12);
      ctx.closePath();
      ctx.fill();

      // Bottom-right Red Arrow ▼
      ctx.fillStyle = COLOR_DN_PRIMARY;
      ctx.beginPath();
      ctx.moveTo(chartRight, botY - 4);
      ctx.lineTo(chartRight - 5, botY - 12);
      ctx.lineTo(chartRight + 5, botY - 12);
      ctx.closePath();
      ctx.fill();

      // Right Bracket ticks [ and ]
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(chartRight - 4, topY + 22);
      ctx.lineTo(chartRight, topY + 22);
      ctx.lineTo(chartRight, topY + 44);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(chartRight - 4, botY - 22);
      ctx.lineTo(chartRight, botY - 22);
      ctx.lineTo(chartRight, botY - 44);
      ctx.stroke();

      animFrameRef.current = requestAnimationFrame(render);
    };

    animFrameRef.current = requestAnimationFrame(render);
    return () => {
      isRunning = false;
      cancelAnimationFrame(animFrameRef.current);
    };
  }, [stocks, size, selectedId]);

  return (
    <div
      ref={outerRef}
      className="relative w-full overflow-hidden rounded-2xl bg-[#03060c] text-slate-100 border border-slate-800/90 shadow-2xl select-none"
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

        {/* Bullish / Bearish Counter */}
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

      {/* ── CANVAS (FIBER STREAMS & HEATMAP) ── */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
      />

      {/* ── LEFT SECTOR RAIL & PERCENTAGE TAGS ── */}
      <div
        className="absolute top-10 bottom-8 left-2 z-20 flex flex-col justify-between overflow-y-auto scrollbar-none pointer-events-auto pr-1"
        style={{ width: Math.min(170, Math.max(105, size.w * 0.28)) }}
      >
        {sectors.map((sec) => {
          const isUp = sec.pct >= 0;
          const isSelected = selectedId === sec.id;

          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => setSelectedId((prev) => (prev === sec.id ? null : sec.id))}
              className={`flex items-center justify-between py-0.5 px-1.5 rounded transition-all text-left group ${
                isSelected
                  ? 'bg-blue-600/30 border border-blue-400/50 shadow-sm'
                  : 'hover:bg-slate-800/40 border border-transparent'
              } ${sec.live ? 'opacity-100' : 'opacity-40'}`}
            >
              <span
                className={`truncate text-[10px] sm:text-xs font-bold tracking-tight uppercase ${
                  isSelected ? 'text-white' : 'text-slate-300 group-hover:text-white'
                }`}
              >
                {sec.name}
              </span>
              <span
                className={`shrink-0 font-mono text-[9.5px] sm:text-[11px] font-black ml-1.5 ${
                  isUp ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {sec.live ? fmt(sec.pct) : '--'}
              </span>
            </button>
          );
        })}
      </div>

      {/* ── BOTTOM TIME STAMPS ── */}
      <div className="absolute bottom-1.5 left-4 right-4 z-20 flex justify-between text-[9px] font-mono text-slate-500 pointer-events-none">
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
