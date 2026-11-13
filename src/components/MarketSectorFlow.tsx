/**
 * MARKET TAB (MarketSectorFlow) — Institutional High-Frequency Flow
 * - Full-screen edge-to-edge canvas
 * - Vertical T-junction rails, T-pulse scanner, data-packet pulses
 * - Double-dotted OB / FVG zones
 *
 * PERFORMANCE: the heavy static picture (grid, rails, ~200 zig-zag lines, boxes) is painted ONCE into an
 * off-screen canvas and re-painted only when data / size / selection change. Each animation frame then only
 * copies that bitmap and draws the moving dots (scanner + pulses). Frames are capped at ~30fps.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const HIST = 96;
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;
const FRAME_MS = 1000 / 30;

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

/** Zig-zag path starting strictly from the 0-point, always ending at the real %. */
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

/* ---------- geometry shared by the static painter and the animated overlay ---------- */
function geom(W: number, H: number) {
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
    return zeroY + Math.pow(Math.min(-v, maxDn) / maxDn, 0.65) * (H - 36 - zeroY);
  };
  return { whiteRailX, colorRailX, chartLeft, chartRight, cw, zeroY, topY, botY, yOf };
}

type StockRow = { symbol: string; sectorId: string; pct: number };

/* ---------- STATIC LAYER: painted once per data/size/selection change ---------- */
function paintStatic(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  stocks: StockRow[],
  hist: Record<string, number[]>,
  configs: Record<string, any>,
  selected: string | null
) {
  const { whiteRailX, colorRailX, chartLeft, chartRight, cw, zeroY, topY, botY, yOf } = geom(W, H);
  ctx.clearRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';

  // faint zones at the extremes
  ctx.fillStyle = 'rgba(0, 245, 155, 0.015)';
  ctx.fillRect(chartLeft, topY, cw, 80);
  ctx.fillStyle = 'rgba(255, 46, 99, 0.015)';
  ctx.fillRect(chartLeft, botY - 80, cw, 80);

  // grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  [-2, -1.5, -1, -0.5, 0.5, 1, 2, 3, 3.5].forEach((p) => {
    const y = yOf(p);
    if (y > topY && y < botY) {
      ctx.moveTo(chartLeft, y);
      ctx.lineTo(chartRight, y);
    }
  });
  ctx.stroke();

  // left white rail
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(whiteRailX, 15);
  ctx.lineTo(whiteRailX, H - 20);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  ctx.beginPath();
  ctx.arc(whiteRailX, 15, 3.5, 0, Math.PI * 2);
  ctx.arc(whiteRailX, H - 20, 3.5, 0, Math.PI * 2);
  ctx.fill();

  // green / red bar
  ctx.fillStyle = 'rgba(34, 197, 94, 0.85)';
  ctx.fillRect(colorRailX - 2, topY, 4, zeroY - topY);
  ctx.fillStyle = 'rgba(244, 63, 94, 0.85)';
  ctx.fillRect(colorRailX - 2, zeroY, 4, botY - zeroY);

  // horizontal centreline
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(whiteRailX, zeroY);
  ctx.lineTo(chartRight, zeroY);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(colorRailX, zeroY, 3, 0, Math.PI * 2);
  ctx.fill();

  // OB / FVG boxes
  stocks.forEach((st) => {
    const conf = configs[st.symbol];
    if (!conf || !conf.hasBox) return;
    if (selected && st.sectorId !== selected) return;
    const path = hist[st.symbol];
    if (!path) return;

    const isUp = st.pct >= 0;
    const idx = conf.boxIdx;
    const val = path[Math.min(idx, path.length - 1)];
    if (Math.abs(val) < 0.08) return;

    const x = chartLeft + (idx / (HIST - 1)) * cw;
    const curY = yOf(val);
    const bw = conf.boxW;
    const bh = conf.boxH;
    const leftX = x - bw / 2;
    const rightX = x + bw / 2;
    const topYBox = curY - bh / 2;
    const botYBox = curY + bh / 2;
    const endTrailX = Math.min(chartRight, rightX + conf.trailLen);

    const fillCol = conf.isFvg
      ? isUp ? 'rgba(14, 165, 233, 0.08)' : 'rgba(234, 179, 8, 0.08)'
      : isUp ? 'rgba(34, 197, 94, 0.08)' : 'rgba(244, 63, 94, 0.08)';
    const strokeCol = conf.isFvg
      ? isUp ? 'rgba(56, 189, 248, 0.45)' : 'rgba(251, 146, 60, 0.45)'
      : isUp ? 'rgba(34, 197, 94, 0.45)' : 'rgba(244, 63, 94, 0.45)';
    const trailCol = conf.isFvg
      ? isUp ? 'rgba(56, 189, 248, 0.35)' : 'rgba(251, 146, 60, 0.35)'
      : isUp ? 'rgba(34, 197, 94, 0.35)' : 'rgba(244, 63, 94, 0.35)';

    ctx.fillStyle = fillCol;
    ctx.fillRect(leftX, topYBox, bw, bh);
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1;
    ctx.strokeRect(leftX, topYBox, bw, bh);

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

  // zig-zag lines (foreground)
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineJoin = 'round';
  stocks.forEach((st) => {
    const path = hist[st.symbol];
    if (!path) return;
    const isUp = st.pct >= 0;
    const inSel = !selected || st.sectorId === selected;
    const alpha = inSel ? (Math.abs(st.pct) > 1.0 ? 0.65 : 0.4) : 0.08;
    ctx.strokeStyle = isUp ? `rgba(34, 197, 94, ${alpha})` : `rgba(244, 63, 94, ${alpha})`;
    ctx.lineWidth = selected && inSel ? 1.6 : 1.1;
    ctx.beginPath();
    path.forEach((v, i) => {
      const x = chartLeft + (i / (path.length - 1)) * cw;
      const y = i === 0 ? zeroY : yOf(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  });
  ctx.globalCompositeOperation = 'source-over';

  // glowing diamond on the right edge
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(chartRight, zeroY - 6);
  ctx.lineTo(chartRight + 6, zeroY);
  ctx.lineTo(chartRight, zeroY + 6);
  ctx.lineTo(chartRight - 6, zeroY);
  ctx.fill();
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
  const cacheRef = useRef<HTMLCanvasElement | null>(null);
  const dirtyRef = useRef(true);

  const histRef = useRef<Record<string, number[]>>({});
  const configsRef = useRef<Record<string, any>>({});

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
    const out: StockRow[] = [];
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

  // permanent random config per stock (so shapes never jitter)
  useEffect(() => {
    stocks.forEach((st) => {
      if (!configsRef.current[st.symbol]) {
        const hash = hashString(st.symbol);
        const r = mulberry(hash);
        const secIndex = sectors.findIndex((s) => s.id === st.sectorId);
        const isExtremeTop = secIndex < 3;
        const isExtremeBot = secIndex >= sectors.length - 3;
        const hasBox = isExtremeTop || isExtremeBot ? true : hash % 2 === 0;
        const boxIdx = isExtremeTop || isExtremeBot ? 65 + Math.floor(r() * 25) : 15 + Math.floor(r() * 65);
        configsRef.current[st.symbol] = {
          hasBox,
          boxIdx,
          boxW: 12 + Math.floor(r() * 20),
          boxH: 5 + Math.floor(r() * 4),
          trailLen: 28 + Math.floor(r() * 50),
          isFvg: hash % 5 === 0,
          pulseOffset: Math.floor(r() * 500),
          pulseSpeed: 0.5 + r() * 0.8,
        };
      }
    });
    dirtyRef.current = true;
  }, [stocks, sectors]);

  // history is updated when DATA changes (every ~1.5s), not inside the animation loop
  const stocksRef = useRef(stocks);
  stocksRef.current = stocks;
  useEffect(() => {
    const hist = histRef.current;
    for (const st of stocks) {
      const a = hist[st.symbol];
      if (!a) {
        hist[st.symbol] = seedPath(st.pct, st.symbol, HIST);
      } else if (Math.abs(a[a.length - 1] - st.pct) > 0.015) {
        hist[st.symbol] = seedPath(st.pct, st.symbol, HIST);
      } else {
        a[a.length - 1] = st.pct;
      }
    }
    dirtyRef.current = true;
  }, [stocks]);

  useEffect(() => {
    dirtyRef.current = true;
  }, [size, selectedId]);

  // -------------------------------------------------------------
  // ANIMATION LOOP — copies the cached bitmap + draws moving dots
  // -------------------------------------------------------------
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    if (!cacheRef.current) cacheRef.current = document.createElement('canvas');
    const cache = cacheRef.current;
    const cctx = cache.getContext('2d');
    if (!cctx) return;

    let animId = 0;
    let last = 0;

    const render = (now: number) => {
      animId = requestAnimationFrame(render);
      if (now - last < FRAME_MS) return; // ~30fps cap
      last = now;

      const W = size.w;
      const H = size.h;
      if (W < 50 || H < 50) return;

      // cap bitmap size so big screens never get a huge canvas
      const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.4e6 / (W * H))));
      const pw = Math.floor(W * dpr);
      const ph = Math.floor(H * dpr);
      if (c.width !== pw || c.height !== ph) {
        c.width = pw;
        c.height = ph;
        dirtyRef.current = true;
      }
      if (cache.width !== pw || cache.height !== ph) {
        cache.width = pw;
        cache.height = ph;
        dirtyRef.current = true;
      }

      const stocksNow = stocksRef.current;
      const selected = selectedIdRef.current;
      const hist = histRef.current;

      // 1) rebuild the heavy static picture only when something changed
      if (dirtyRef.current) {
        cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintStatic(cctx, W, H, stocksNow, hist, configsRef.current, selected);
        dirtyRef.current = false;
      }

      // 2) cheap: blit cached bitmap
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(cache, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const { whiteRailX, chartLeft, chartRight, cw, zeroY, yOf } = geom(W, H);
      const f = now / 16.667; // time-based "frame" so speed is the same at any fps

      // 3) T-scanner (soft halo instead of shadowBlur)
      const tCycle = f % 250;
      const dot = (x: number, y: number, r: number) => {
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.beginPath();
        ctx.arc(x, y, r * 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      };
      if (tCycle < 80) {
        const p = tCycle / 80;
        dot(whiteRailX, 15 + (zeroY - 15) * p, 2.5);
        dot(whiteRailX, H - 20 - (H - 20 - zeroY) * p, 2.5);
      } else if (tCycle < 220) {
        const p = (tCycle - 80) / 140;
        dot(whiteRailX + (chartRight - whiteRailX) * p, zeroY, 3.5);
      }

      // 4) data pulses travelling along the lines — batched into 2 fills
      ctx.globalCompositeOperation = 'lighter';
      const upPath = new Path2D();
      const dnPath = new Path2D();
      for (const st of stocksNow) {
        const conf = configsRef.current[st.symbol];
        const path = hist[st.symbol];
        if (!conf || !path) continue;
        if (selected && st.sectorId !== selected) continue;

        const prog = ((f * conf.pulseSpeed + conf.pulseOffset) % 300) / 300;
        if (prog <= 0 || prog >= 1) continue;
        const exact = prog * (HIST - 1);
        const i1 = Math.floor(exact);
        const i2 = Math.min(HIST - 1, Math.ceil(exact));
        const fr = exact - i1;
        const y1 = i1 === 0 ? zeroY : yOf(path[i1]);
        const y2 = i2 === 0 ? zeroY : yOf(path[i2] ?? path[i1]);
        const cy = y1 + (y2 - y1) * fr;
        const cx = chartLeft + (i1 / (HIST - 1)) * cw + ((i2 - i1) / (HIST - 1)) * cw * fr;
        const target = st.pct >= 0 ? upPath : dnPath;
        target.moveTo(cx + 2, cy);
        target.arc(cx, cy, 2, 0, Math.PI * 2);
      }
      ctx.fillStyle = '#00f59b';
      ctx.fill(upPath);
      ctx.fillStyle = '#ff2e63';
      ctx.fill(dnPath);
      ctx.globalCompositeOperation = 'source-over';
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [size]);

  // labels
  const ups = sectors.filter((s) => s.pct >= 0).sort((a, b) => b.pct - a.pct);
  const downs = sectors.filter((s) => s.pct < 0).sort((a, b) => b.pct - a.pct);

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
  const txtShadow = '0 1px 3px rgba(0,0,0,.9)'; // cheap replacement for CSS drop-shadow filter

  return (
    <div
      ref={outerRef}
      onClick={() => {
        if (selectedId !== null) setSelectedId(null);
      }}
      className={`relative w-full overflow-hidden rounded-xl bg-[#03060b] text-slate-100 border border-slate-800/90 select-none ${
        selectedId ? 'cursor-pointer' : ''
      }`}
      style={{ height: boxH ?? 'calc(100dvh - 100px)', minHeight: 480 }}
    >
      {/* TOP HEADER BAR */}
      <div className="absolute top-2 left-3 right-3 z-30 flex items-center justify-between pointer-events-none">
        <div className="flex items-center gap-2">
          <span className="text-sm sm:text-base font-black tracking-[0.22em] text-white uppercase">FLOW</span>
          <span className="text-[10px] sm:text-xs font-mono font-semibold text-slate-500">
            {hhmm(OPEN_MIN)} → {hhmm(nowMin)}
          </span>
        </div>

        {/* solid background (no backdrop-blur: blur over a moving canvas is very costly on phones) */}
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-slate-700/60 bg-[#070d18] px-3 py-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-black text-emerald-400">▲</span>
            <span className="font-mono text-xs sm:text-sm font-black text-emerald-300">{bullCount}</span>
          </div>
          <div className="h-4 w-px bg-slate-700" />
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-black text-rose-400">▼</span>
            <span className="font-mono text-xs sm:text-sm font-black text-rose-300">{bearCount}</span>
          </div>
        </div>
      </div>

      {/* CANVAS */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />

      {/* SECTOR LABELS */}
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
              className={`absolute left-0 w-full flex items-center justify-between py-0.5 px-1 rounded text-left pointer-events-auto -translate-y-1/2 ${
                isSelected ? 'bg-white/15' : 'hover:bg-slate-800/40 bg-transparent'
              } ${sec.live ? 'opacity-100' : 'opacity-40'}`}
              style={{ top: `${yPos}px`, transition: 'top 0.4s cubic-bezier(0.22, 1, 0.36, 1)' }}
            >
              <span
                className={`truncate text-[9.5px] sm:text-[10.5px] font-bold tracking-tight uppercase ${
                  isSelected ? 'text-white' : 'text-slate-300'
                }`}
                style={{ textShadow: txtShadow }}
              >
                {sec.name}
              </span>
              <span
                className={`shrink-0 font-mono text-[9.5px] sm:text-[10.5px] font-black ml-1.5 ${
                  isUp ? 'text-emerald-400' : 'text-rose-400'
                }`}
                style={{ textShadow: txtShadow }}
              >
                {sec.live ? fmt(sec.pct) : '--'}
              </span>
            </button>
          );
        })}
      </div>

      {/* BOTTOM TIME STAMPS */}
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
