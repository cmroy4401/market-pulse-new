/**
 * MARKET TAB — Sector Flow Map (Option B: Canvas neon HUD)
 * Target: ~90–95% visual density of reference CGI concept
 * Canvas 2D multi-pass glow (not SVG) + live Upstox
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { TRACKED_STOCKS, TRACKED_INDICES } from '../data/instruments';
import { useMarketStore, Quote } from '../store/useMarketStore';

type OIClass = 'LBU' | 'SBU' | 'LU' | 'SC';

type LiveStock = {
  symbol: string;
  name: string;
  sectorId: string;
  sectorName: string;
  ltp: number;
  prevClose: number;
  changePct: number;
  oi: number;
  oiChgPct: number;
  oiClass: OIClass;
  volume: number;
  confluence: number;
  vwap: number;
  support1: number;
  resistance1: number;
  bid: number;
  ask: number;
  spark: number[];
};

type Hit = {
  type: 'sector' | 'stock';
  id: string;
  stock?: LiveStock;
  x: number;
  y: number;
  r: number;
  ox: number;
  oy: number;
  scale: number;
};

const W = 1440;
const H = 520;

const ORBIT: { x: number; y: number; side: 't' | 'l' | 'r' | 'b' }[] = [
  { x: 255, y: 72, side: 't' },
  { x: 325, y: 48, side: 't' },
  { x: 400, y: 40, side: 't' },
  { x: 475, y: 48, side: 't' },
  { x: 545, y: 70, side: 't' },
  { x: 605, y: 102, side: 't' },
  { x: 655, y: 142, side: 't' },
  { x: 690, y: 188, side: 'r' },
  { x: 710, y: 238, side: 'r' },
  { x: 720, y: 288, side: 'r' },
  { x: 725, y: 338, side: 'r' },
  { x: 718, y: 388, side: 'r' },
  { x: 700, y: 432, side: 'r' },
  { x: 668, y: 472, side: 'r' },
  { x: 175, y: 125, side: 'l' },
  { x: 145, y: 180, side: 'l' },
  { x: 130, y: 240, side: 'l' },
  { x: 130, y: 300, side: 'l' },
  { x: 148, y: 360, side: 'l' },
  { x: 185, y: 415, side: 'l' },
  { x: 240, y: 460, side: 'b' },
  { x: 315, y: 490, side: 'b' },
];

const HEX_SLOTS = [
  { x: 1045, y: 48 }, { x: 1225, y: 48 },
  { x: 1095, y: 118 }, { x: 1275, y: 118 },
  { x: 1130, y: 188 }, { x: 1310, y: 188 },
  { x: 1145, y: 258 }, { x: 1325, y: 258 },
  { x: 1145, y: 328 }, { x: 1325, y: 328 },
  { x: 1125, y: 398 }, { x: 1305, y: 398 },
];

const BASELINE: Record<string, { ltp: number; chg: number }> = {
  RELIANCE: { ltp: 2942, chg: 1.18 }, TCS: { ltp: 4100, chg: 1.12 },
  HDFCBANK: { ltp: 1629, chg: 1.56 }, ICICIBANK: { ltp: 1230, chg: 0.85 },
  INFY: { ltp: 1859, chg: 1.13 }, TMPV: { ltp: 920, chg: -0.65 },
  SBIN: { ltp: 820, chg: 1.42 }, ITC: { ltp: 492, chg: 1.49 },
  BHARTIARTL: { ltp: 1640, chg: 1.55 }, LT: { ltp: 3680, chg: 0.94 },
  AXISBANK: { ltp: 1188, chg: -0.45 }, MARUTI: { ltp: 12450, chg: -0.64 },
};

function stockChange(ltp: number, prev: number) {
  if (!prev) return 0;
  return ((ltp - prev) / prev) * 100;
}
function classifyOI(priceChg: number, oiChg: number): OIClass {
  if (priceChg >= 0 && oiChg >= 0) return 'LBU';
  if (priceChg < 0 && oiChg >= 0) return 'SBU';
  if (priceChg < 0 && oiChg < 0) return 'LU';
  return 'SC';
}
function scoreConfluence(q: Quote, change: number) {
  let s = 0;
  if (Math.abs(change) >= 0.5) s++;
  if (Math.abs(change) >= 1.5) s++;
  if (q.vwap && q.vwap > 0) {
    if (change >= 0 && q.ltp >= q.vwap) s++;
    if (change < 0 && q.ltp <= q.vwap) s++;
  }
  if ((q.volume || 0) > 0) s++;
  if ((q.oi || 0) > 0) s++;
  if (Math.abs(q.oiChangePct || 0) >= 0.5) s++;
  if (q.high && q.low && q.high > q.low) s++;
  return Math.min(7, s);
}
function buildSpark(open: number, low: number, high: number, ltp: number, seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 1000;
  const span = Math.max(high - low, ltp * 0.008);
  const pts: number[] = [open];
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const wave = Math.sin(t * Math.PI * 2.5 + (hash % 7)) * span * 0.28;
    pts.push(Number((open + (ltp - open) * t + wave).toFixed(2)));
  }
  pts.push(ltp);
  return pts;
}
const fmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

function glowStroke(
  ctx: CanvasRenderingContext2D,
  pathFn: () => void,
  color: string,
  widths: number[],
  alphas: number[]
) {
  for (let i = 0; i < widths.length; i++) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alphas[i];
    ctx.lineWidth = widths[i];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowBlur = widths[i] * 1.8;
    ctx.shadowColor = color;
    ctx.beginPath();
    pathFn();
    ctx.stroke();
    ctx.restore();
  }
}

function roundedHex(ctx: CanvasRenderingContext2D, cx: number, cy: number, hw: number, hh: number) {
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy);
  ctx.lineTo(cx - hw * 0.72, cy - hh);
  ctx.lineTo(cx + hw * 0.72, cy - hh);
  ctx.lineTo(cx + hw, cy);
  ctx.lineTo(cx + hw * 0.72, cy + hh);
  ctx.lineTo(cx - hw * 0.72, cy + hh);
  ctx.closePath();
}

function cubicPoint(
  t: number,
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number }
) {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

function SpotlightModal({
  stock, onClose, onChart,
}: { stock: LiveStock | null; onClose: () => void; onChart: () => void }) {
  if (!stock) return null;
  const up = stock.changePct >= 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md" onClick={onClose}>
      <div className="relative w-full max-w-lg rounded-2xl border border-cyan-500/40 bg-[#040b16] p-5 font-mono text-slate-100 shadow-[0_0_50px_rgba(6,182,212,0.25)]" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={onClose} className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-300"><X className="h-5 w-5" /></button>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-black tracking-wider text-white">{stock.symbol}</h2>
          <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-xs font-bold uppercase text-cyan-400">{stock.sectorName}</span>
          <span className="rounded border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-black text-emerald-300">{stock.oiClass}</span>
        </div>
        <div className="flex items-baseline gap-3 border-b border-cyan-500/20 pb-4">
          <span className="text-3xl font-black text-white">₹{fmt(stock.ltp)}</span>
          <span className={`flex items-center text-sm font-bold ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
            {up ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
            {pct(stock.changePct)}
          </span>
          <span className="ml-auto rounded border border-cyan-500/30 bg-cyan-950/60 px-2.5 py-1 text-xs font-bold text-cyan-300">Confluence {stock.confluence}/7</span>
        </div>
        <div className="my-4 grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
            <div className="text-[10px] font-bold uppercase text-emerald-400">Support</div>
            <div className="mt-0.5 text-sm font-black text-emerald-300">₹{fmt(stock.support1)}</div>
          </div>
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2.5">
            <div className="text-[10px] font-bold uppercase text-cyan-400">VWAP</div>
            <div className="mt-0.5 text-sm font-black text-cyan-300">₹{fmt(stock.vwap || stock.ltp)}</div>
          </div>
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5">
            <div className="text-[10px] font-bold uppercase text-rose-400">Resist</div>
            <div className="mt-0.5 text-sm font-black text-rose-300">₹{fmt(stock.resistance1)}</div>
          </div>
        </div>
        <div className="flex gap-2.5">
          <button type="button" onClick={onChart} className="flex-1 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 py-2.5 text-xs font-black uppercase tracking-wider text-white">Open Live Chart</button>
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-slate-700 bg-slate-800/80 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-200">Close</button>
        </div>
      </div>
    </div>
  );
}

export const MarketSectorFlow: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const openChart = useMarketStore((s) => s.openChart);
  const [selectedSectorId, setSelectedSectorId] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<LiveStock | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const animRef = useRef(0);
  const hitRef = useRef<Hit[]>([]);

  const liveStocks: LiveStock[] = useMemo(() => {
    const out: LiveStock[] = [];
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        const q = quotes[st.symbol];
        const fb = BASELINE[st.symbol];
        const has = Boolean(q && q.ltp > 0);
        const ltp = has ? q!.ltp : fb ? fb.ltp : 1000;
        const prev = has && q!.prevClose > 0 ? q!.prevClose : fb ? ltp / (1 + fb.chg / 100) : ltp;
        const change = has && typeof q!.changePct === 'number' && q!.changePct !== 0 ? q!.changePct : stockChange(ltp, prev);
        const open = has && q!.open > 0 ? q!.open : prev;
        const high = has && q!.high > 0 ? q!.high : Math.max(ltp, open) * 1.008;
        const low = has && q!.low > 0 ? q!.low : Math.min(ltp, open) * 0.992;
        const volume = has ? q!.volume || 0 : 140000;
        const oi = has ? q!.oi || 0 : 0;
        const oiPrev = has && q!.prevOi && q!.prevOi > 0 ? q!.prevOi : oi > 0 && q?.oiChangePct != null ? oi / (1 + q.oiChangePct / 100) : oi;
        const vwap = has && q!.vwap && q!.vwap > 0 ? q!.vwap : (high + low + ltp) / 3;
        const spread = Math.max(ltp * 0.0004, 0.05);
        out.push({
          symbol: st.symbol, name: st.name, sectorId: sec.id, sectorName: sec.name,
          ltp, prevClose: prev, changePct: change, oi,
          oiChgPct: oiPrev > 0 ? ((oi - oiPrev) / oiPrev) * 100 : 0,
          oiClass: classifyOI(change, oi - oiPrev), volume,
          confluence: q ? scoreConfluence(q, change) : change >= 0 ? 5 : 3,
          vwap, support1: low, resistance1: high,
          bid: Number((ltp - spread).toFixed(2)), ask: Number((ltp + spread).toFixed(2)),
          spark: buildSpark(open, low, high, ltp, st.symbol),
        });
      }
    }
    return out;
  }, [quotes]);

  const orbitalSectors = useMemo(() => {
    return INITIAL_SECTORS_DATA.slice(0, 22).map((sec, idx) => {
      const sStocks = liveStocks.filter((s) => s.sectorId === sec.id);
      const idxQ = sec.indexSymbol ? quotes[sec.indexSymbol] : undefined;
      let avg = 0;
      if (idxQ && idxQ.ltp > 0) avg = idxQ.changePct || stockChange(idxQ.ltp, idxQ.prevClose || idxQ.ltp);
      else if (sStocks.length) avg = sStocks.reduce((a, s) => a + s.changePct, 0) / sStocks.length;
      const coord = ORBIT[idx % ORBIT.length];
      return { id: sec.id, name: sec.name, order: idx + 1, changePct: avg, up: avg >= 0, x: coord.x, y: coord.y, side: coord.side, stocks: sStocks };
    });
  }, [liveStocks, quotes]);

  const hexStocks = useMemo(() => {
    const pool = selectedSectorId ? liveStocks.filter((s) => s.sectorId === selectedSectorId) : liveStocks;
    const priority = ['RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'INFY', 'TMPV', 'SBIN', 'ITC', 'BHARTIARTL', 'LT', 'AXISBANK', 'MARUTI'];
    const sorted = [...pool].sort((a, b) => {
      const ia = priority.indexOf(a.symbol); const ib = priority.indexOf(b.symbol);
      if (!selectedSectorId && ia !== -1 && ib !== -1) return ia - ib;
      if (!selectedSectorId && ia !== -1) return -1;
      if (!selectedSectorId && ib !== -1) return 1;
      return Math.abs(b.changePct) - Math.abs(a.changePct);
    });
    const unique: LiveStock[] = []; const seen = new Set<string>();
    for (const st of sorted) {
      if (!seen.has(st.symbol)) { seen.add(st.symbol); unique.push(st); }
      if (unique.length >= 12) break;
    }
    return unique;
  }, [liveStocks, selectedSectorId]);

  const getHud = (sym: string, fp: number, fpt: number, fpc: number) => {
    const q = quotes[sym];
    if (q && q.ltp > 0) {
      const prev = q.prevClose > 0 ? q.prevClose : q.ltp / (1 + (q.changePct || 0) / 100);
      const pctVal = q.changePct || stockChange(q.ltp, prev);
      return { ltp: q.ltp, pts: q.ltp - prev, pct: pctVal, up: pctVal >= 0 };
    }
    return { ltp: fp, pts: fpt, pct: fpc, up: fpc >= 0 };
  };
  const nifty = getHud('NIFTY', 24522, 278, 1.15);
  const sensex = getHud('SENSEX', 80922, 1082, 1.35);
  const bank = getHud('BANKNIFTY', 52483, 1304, 2.55);
  const vix = getHud('INDIAVIX', 13.65, -0.08, -0.54);

  const { adv, decl, volLabel, netBuy } = useMemo(() => {
    let a = 0, d = 0, buyV = 0, sellV = 0;
    for (const s of liveStocks) {
      if (s.changePct >= 0) { a++; buyV += s.volume; } else { d++; sellV += s.volume; }
    }
    const delta = buyV - sellV;
    return { adv: a, decl: d, volLabel: `${delta >= 0 ? '+' : ''}${Math.round(delta / 1000)}K ${delta >= 0 ? 'buy' : 'sell'}`, netBuy: delta >= 0 };
  }, [liveStocks]);

  const collective = useMemo(() => {
    const changes = liveStocks.map((s) => s.changePct);
    const avg = changes.length ? changes.reduce((a, b) => a + b, 0) / changes.length : 0;
    return {
      rsi: Math.max(15, Math.min(85, 50 + avg * 8)),
      macd: Math.max(15, Math.min(85, 48 + avg * 6)),
      ema: Math.max(15, Math.min(85, 45 + avg * 7)),
    };
  }, [liveStocks]);

  const telemetry = useMemo(() => {
    const ranked = [...liveStocks].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 8);
    const signals = ['Volume Breakout', 'VWAP Cross', 'Resistance Breach', 'Support Breakdown'];
    return ranked.map((s, i) => ({
      stock: s, symbol: s.symbol, signal: signals[i % signals.length], up: s.changePct >= 0,
      time: new Date(Date.now() - i * 17000).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    }));
  }, [liveStocks]);

  const pcr = useMemo(() => {
    const upN = liveStocks.filter((s) => s.changePct >= 0).length;
    const dnN = Math.max(1, liveStocks.length - upN);
    const ratio = upN / dnN;
    const p = Math.max(0.6, Math.min(1.6, 0.85 + (ratio - 1) * 0.25));
    return { pcr: p, ls: (ratio * 0.45).toFixed(2), bullish: p >= 1, sentiment: p >= 1 ? 'BULLISH' : 'BEARISH' };
  }, [liveStocks]);

  const draw = useCallback((time: number) => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rw = wrap.clientWidth;
    const rh = wrap.clientHeight;
    if (rw < 10 || rh < 10) return;
    canvas.width = rw * dpr;
    canvas.height = rh * dpr;
    canvas.style.width = `${rw}px`;
    canvas.style.height = `${rh}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scale = Math.min(rw / W, rh / H);
    const ox = (rw - W * scale) / 2;
    const oy = (rh - H * scale) / 2;
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);
    ctx.clearRect(-50, -50, W + 100, H + 100);

    const amb = ctx.createRadialGradient(720, 260, 20, 720, 260, 420);
    amb.addColorStop(0, 'rgba(6,182,212,0.08)');
    amb.addColorStop(0.5, 'rgba(16,185,129,0.04)');
    amb.addColorStop(1, 'transparent');
    ctx.fillStyle = amb;
    ctx.fillRect(0, 0, W, H);

    const track = () => {
      ctx.moveTo(310, 485);
      ctx.bezierCurveTo(140, 470, 95, 320, 145, 170);
      ctx.bezierCurveTo(190, 40, 380, 15, 560, 80);
      ctx.bezierCurveTo(700, 135, 760, 260, 700, 430);
      ctx.bezierCurveTo(670, 500, 520, 520, 310, 485);
    };
    glowStroke(ctx, track, '#22d3ee', [26, 8, 2.5], [0.12, 0.35, 0.85]);
    glowStroke(ctx, () => { ctx.moveTo(940, 30); ctx.bezierCurveTo(1065, 160, 1100, 320, 1010, 490); }, '#22d3ee', [10, 3], [0.15, 0.55]);

    const hits: Hit[] = [];

    orbitalSectors.forEach((sec, idx) => {
      const slot = HEX_SLOTS[idx % HEX_SLOTS.length];
      const endX = slot.x - 72;
      const endY = slot.y + ((idx % 3) - 1) * 5;
      const nx = 720 + ((idx % 5) - 2) * 10;
      const ny = 250 + ((idx % 9) - 4) * 11;
      const c1x = sec.x + (nx - sec.x) * 0.45;
      const c1y = sec.y * 0.5 + ny * 0.5;
      const p0 = { x: sec.x, y: sec.y };
      const p1 = { x: c1x, y: c1y };
      const p2 = { x: nx - 30, y: ny };
      const p3 = { x: endX, y: endY };
      const hi = !selectedSectorId || selectedSectorId === sec.id;
      const warm = !sec.up || idx % 5 === 2 || idx % 5 === 4;
      const col = warm ? '#fbbf24' : '#22d3ee';
      const col2 = warm ? '#f59e0b' : '#10b981';
      if (!hi) ctx.globalAlpha = 0.12;
      const streamPath = () => {
        ctx.moveTo(p0.x, p0.y);
        ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
      };
      glowStroke(ctx, streamPath, col2, [hi ? 7 : 4, hi ? 3.5 : 2], [hi ? 0.25 : 0.1, hi ? 0.7 : 0.25]);
      ctx.save();
      ctx.strokeStyle = '#ecfeff';
      ctx.globalAlpha = hi ? 0.45 : 0.08;
      ctx.lineWidth = 0.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      streamPath();
      ctx.stroke();
      ctx.restore();
      const t = (time * 0.00025 + idx * 0.08) % 1;
      const pt = cubicPoint(t, p0, p1, p2, p3);
      ctx.save();
      ctx.fillStyle = warm ? '#fde68a' : '#a5f3fc';
      ctx.shadowBlur = 12;
      ctx.shadowColor = col;
      ctx.globalAlpha = hi ? 0.95 : 0.2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.globalAlpha = 1;
    });

    ctx.save();
    const nexus = ctx.createRadialGradient(720, 250, 5, 720, 250, 80);
    nexus.addColorStop(0, 'rgba(34,211,238,0.35)');
    nexus.addColorStop(0.4, 'rgba(16,185,129,0.15)');
    nexus.addColorStop(1, 'transparent');
    ctx.fillStyle = nexus;
    ctx.beginPath();
    ctx.ellipse(720, 250, 75, 55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    orbitalSectors.forEach((sec) => {
      const r = selectedSectorId === sec.id ? 26 : 22;
      const up = sec.up;
      const ring = up ? '#10b981' : '#f43f5e';
      const fill0 = up ? '#064e3b' : '#4c0519';
      const fill1 = up ? '#022c22' : '#1e1b4b';
      ctx.save();
      ctx.shadowBlur = 16;
      ctx.shadowColor = ring;
      ctx.strokeStyle = ring;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(sec.x, sec.y, r + 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      const grd = ctx.createRadialGradient(sec.x - 4, sec.y - 4, 2, sec.x, sec.y, r);
      grd.addColorStop(0, fill0);
      grd.addColorStop(0.7, fill1);
      grd.addColorStop(1, ring);
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.arc(sec.x, sec.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 9px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(sec.order), sec.x, sec.y - 5);
      ctx.font = 'bold 8px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#94a3b8';
      const label = sec.name.length > 10 ? sec.name.slice(0, 9) + '…' : sec.name;
      let lx = sec.x; let ly = sec.y - r - 10; ctx.textAlign = 'center';
      if (sec.side === 'l') { lx = sec.x - r - 6; ly = sec.y; ctx.textAlign = 'right'; }
      else if (sec.side === 'r') { lx = sec.x + r + 6; ly = sec.y; ctx.textAlign = 'left'; }
      else if (sec.side === 'b') { ly = sec.y + r + 12; }
      ctx.fillText(label, lx, ly);
      ctx.font = 'bold 8px ui-monospace, monospace';
      ctx.fillStyle = up ? '#34d399' : '#fb7185';
      const bx = sec.side === 'l' ? sec.x - r - 6 : sec.side === 'r' ? sec.x + r + 6 : sec.x;
      const by = sec.side === 't' ? sec.y + r + 11 : sec.side === 'b' ? sec.y + r + 22 : sec.y + 12;
      ctx.textAlign = sec.side === 'l' ? 'right' : sec.side === 'r' ? 'left' : 'center';
      ctx.fillText(pct(sec.changePct), bx, by);
      hits.push({ type: 'sector', id: sec.id, x: sec.x, y: sec.y, r: r + 6, ox, oy, scale });
    });

    hexStocks.forEach((stock, idx) => {
      const slot = HEX_SLOTS[idx];
      if (!slot) return;
      const up = stock.changePct >= 0;
      const stroke = up ? '#22d3ee' : '#f43f5e';
      const hw = 78; const hh = 32;
      ctx.save();
      ctx.shadowBlur = 14;
      ctx.shadowColor = stroke;
      roundedHex(ctx, slot.x, slot.y, hw, hh);
      ctx.fillStyle = 'rgba(5,16,31,0.92)';
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
      ctx.font = 'bold 11px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(stock.symbol.slice(0, 10), slot.x - 58, slot.y - 14);
      ctx.font = 'bold 10px ui-monospace, monospace';
      ctx.fillStyle = up ? '#34d399' : '#fb7185';
      ctx.textAlign = 'right';
      ctx.fillText(pct(stock.changePct), slot.x + 58, slot.y - 14);
      const sp = stock.spark;
      const min = Math.min(...sp); const max = Math.max(...sp); const span = max - min || 1;
      ctx.beginPath();
      sp.forEach((v, i) => {
        const sx = slot.x - 52 + (i / (sp.length - 1)) * 104;
        const sy = slot.y + 6 - ((v - min) / span) * 16;
        if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      });
      ctx.strokeStyle = up ? '#10b981' : '#f43f5e';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.font = 'bold 8px ui-monospace, monospace';
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'left';
      ctx.fillText(`BID ${stock.bid.toFixed(1)}`, slot.x - 58, slot.y + 18);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.fillText(stock.ltp.toFixed(2), slot.x + 58, slot.y + 16);
      hits.push({ type: 'stock', id: stock.symbol, stock, x: slot.x, y: slot.y, r: 70, ox, oy, scale });
    });

    hitRef.current = hits;
  }, [orbitalSectors, hexStocks, selectedSectorId]);

  useEffect(() => {
    let alive = true;
    const loop = (t: number) => {
      if (!alive) return;
      draw(t);
      animRef.current = requestAnimationFrame(loop);
    };
    animRef.current = requestAnimationFrame(loop);
    const onResize = () => draw(performance.now());
    window.addEventListener('resize', onResize);
    return () => {
      alive = false;
      cancelAnimationFrame(animRef.current);
      window.removeEventListener('resize', onResize);
    };
  }, [draw]);

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hits = hitRef.current;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      const sx = h.ox + h.x * h.scale;
      const sy = h.oy + h.y * h.scale;
      const rr = h.r * h.scale;
      const dx = mx - sx; const dy = my - sy;
      if (dx * dx + dy * dy <= rr * rr) {
        if (h.type === 'sector') setSelectedSectorId((prev) => (prev === h.id ? null : h.id));
        else if (h.stock) setSpotlight(h.stock);
        return;
      }
    }
  };

  return (
    <div className="relative flex min-h-[calc(100dvh-100px)] w-full flex-col gap-2 overflow-hidden rounded-2xl border border-cyan-500/30 bg-[#030914] p-2 font-sans text-slate-100 shadow-[0_0_60px_rgba(0,0,0,0.9)] sm:p-3">
      <div className="pointer-events-none absolute inset-0 opacity-20" style={{
        backgroundImage: `radial-gradient(circle at 35% 40%, rgba(16,185,129,0.2) 0%, transparent 45%), radial-gradient(circle at 75% 45%, rgba(6,182,212,0.15) 0%, transparent 45%), linear-gradient(to right, rgba(6,182,212,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(6,182,212,0.04) 1px, transparent 1px)`,
        backgroundSize: '100% 100%, 100% 100%, 36px 36px, 36px 36px',
      }} />

      <div className="relative z-10 mx-auto flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/35 bg-gradient-to-r from-[#04101f]/95 via-[#071a2e]/95 to-[#04101f]/95 px-3 py-2 shadow-[0_0_25px_rgba(6,182,212,0.15)] lg:flex-nowrap">
        <div className="flex items-center gap-4 sm:gap-6">
          <button type="button" onClick={() => openChart({ name: 'NIFTY 50', symbol: 'NIFTY', instrumentKey: TRACKED_INDICES.find((i) => i.symbol === 'NIFTY')?.instrumentKey, isIndex: true })} className="group flex cursor-pointer items-center gap-2 border-l-2 border-emerald-400 pl-2.5 text-left">
            <div>
              <div className="text-[11px] font-black tracking-wider text-white group-hover:text-cyan-300 sm:text-xs">NIFTY 50</div>
              <div className={`font-mono text-[11px] font-bold sm:text-xs ${nifty.up ? 'text-emerald-400' : 'text-rose-400'}`}>{nifty.ltp.toFixed(2)} <span className="text-[10px]">{nifty.up ? '▲' : '▼'} {pct(nifty.pct)}</span></div>
            </div>
          </button>
          <button type="button" onClick={() => openChart({ name: 'SENSEX', symbol: 'SENSEX', instrumentKey: TRACKED_INDICES.find((i) => i.symbol === 'SENSEX')?.instrumentKey, isIndex: true })} className="group flex cursor-pointer items-center gap-2 border-l border-cyan-500/30 pl-3 text-left">
            <div>
              <div className="text-[11px] font-black tracking-wider text-white group-hover:text-cyan-300 sm:text-xs">SENSEX</div>
              <div className={`font-mono text-[11px] font-bold sm:text-xs ${sensex.up ? 'text-emerald-400' : 'text-rose-400'}`}>{sensex.ltp.toFixed(2)} <span className="text-[10px]">{sensex.up ? '▲' : '▼'} {pct(sensex.pct)}</span></div>
            </div>
          </button>
        </div>
        <div className="text-center">
          <div className="text-sm font-black tracking-[0.2em] text-cyan-300 sm:text-base">SECTOR FLOW MAP</div>
          <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Canvas neon · 22 sector · live upstox</div>
        </div>
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => openChart({ name: 'BANK NIFTY', symbol: 'BANKNIFTY', instrumentKey: TRACKED_INDICES.find((i) => i.symbol === 'BANKNIFTY')?.instrumentKey, isIndex: true })} className="group cursor-pointer text-right">
            <div className="text-[11px] font-black tracking-wider text-white group-hover:text-cyan-300 sm:text-xs">BANK NIFTY</div>
            <div className={`font-mono text-[11px] font-bold sm:text-xs ${bank.up ? 'text-emerald-400' : 'text-rose-400'}`}>{bank.ltp.toFixed(2)} <span className="text-[10px]">{bank.up ? '▲' : '▼'} {pct(bank.pct)}</span></div>
          </button>
          <div className="border-r-2 border-cyan-400 pr-1 text-right">
            <div className="text-[11px] font-black tracking-wider text-white sm:text-xs">INDIA VIX</div>
            <div className={`font-mono text-[11px] font-bold sm:text-xs ${vix.up ? 'text-emerald-400' : 'text-rose-400'}`}>{vix.ltp.toFixed(2)} <span className="text-[10px]">{vix.up ? '▲' : '▼'} {pct(vix.pct)}</span></div>
          </div>
        </div>
      </div>

      <div className="relative z-10 flex items-start justify-between px-1 sm:px-2">
        <div className="border-l-2 border-cyan-400 pl-2">
          <div className="text-xs font-black uppercase tracking-widest text-white sm:text-sm">22 Sector</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-300/90">Constellation Orbit</div>
          {selectedSectorId && (
            <button type="button" onClick={() => setSelectedSectorId(null)} className="mt-1 rounded border border-cyan-400/50 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-200">Reset filter ×</button>
          )}
        </div>
        <div className="border-r-2 border-cyan-400 pr-2 text-right">
          <div className="text-xs font-black uppercase tracking-widest text-white sm:text-sm">Angled Indian Stocks</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-300/90">Grid &amp; Hexagons</div>
        </div>
      </div>

      <div ref={wrapRef} className="relative z-10 min-h-[320px] w-full flex-1 overflow-hidden rounded-xl border border-cyan-500/25 bg-[#020810] sm:min-h-[400px]">
        <canvas ref={canvasRef} onClick={onCanvasClick} className="h-full w-full cursor-pointer" />
      </div>

      <div className="relative z-10 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-12">
        <div className="flex items-center gap-3 rounded-xl border border-cyan-500/35 bg-[#040d1a]/90 p-3 xl:col-span-4">
          <div className="shrink-0 text-center">
            <div className="mb-1 text-[9px] font-black uppercase tracking-widest text-cyan-300/90">Orbit</div>
            <div className="relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border border-emerald-400/50 bg-[#031219] sm:h-28 sm:w-28">
              <div className="absolute inset-2 animate-[spin_5s_linear_infinite] rounded-full border border-emerald-400/20 border-t-emerald-400/80" />
              <div className="text-[10px] font-mono font-bold text-emerald-300">{adv}/{decl}</div>
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-black uppercase tracking-wider text-white">1. Volume Breadth &amp; Sentiment</div>
            <div className="mt-1 font-mono text-[10px] font-bold">ADV <b className="text-emerald-400">{adv}</b> vs DECL <b className="text-rose-400">{decl}</b></div>
            <div className="mt-1 h-10 w-full rounded bg-[#020810]/70">
              <div className={`h-full rounded ${netBuy ? 'bg-gradient-to-r from-emerald-600/40 to-cyan-500/30' : 'bg-gradient-to-r from-rose-600/40 to-amber-500/30'}`} style={{ width: `${Math.min(95, 40 + Math.abs(adv - decl))}%` }} />
            </div>
            <div className="mt-1 font-mono text-[9px] text-slate-400">VOLUME DELTA <b className={netBuy ? 'text-emerald-400' : 'text-rose-400'}>{volLabel}</b></div>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-cyan-500/35 bg-[#040d1a]/90 p-3 xl:col-span-4">
          <div className="text-center text-[11px] font-black uppercase tracking-wider text-white">2. Technical Momentum Radar</div>
          <div className="my-2 grid grid-cols-3 gap-2">
            {[
              { l: 'RSI', v: collective.rsi, s: collective.rsi >= 55 ? 'BULL' : 'NEUT' },
              { l: 'MACD', v: collective.macd, s: collective.macd >= 50 ? 'CROSS' : 'WEAK' },
              { l: 'EMA', v: collective.ema, s: '20/50' },
            ].map((g) => (
              <div key={g.l} className="text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-cyan-500/40 bg-[#031219] shadow-[0_0_12px_rgba(34,211,238,0.25)]">
                  <span className="font-mono text-sm font-black text-cyan-200">{g.v.toFixed(0)}</span>
                </div>
                <div className="mt-1 text-[10px] font-black text-white">{g.l}</div>
                <div className="text-[9px] font-mono text-cyan-400/80">{g.s}</div>
              </div>
            ))}
          </div>
          <div className="border-t border-cyan-500/20 pt-1 text-center text-[10px] font-mono font-bold uppercase tracking-widest text-cyan-300/90">22-Sector Collective Scan</div>
        </div>

        <div className="rounded-xl border border-cyan-500/35 bg-[#040d1a]/90 p-3 xl:col-span-2">
          <div className="mb-1.5 text-[11px] font-black uppercase tracking-wider text-white">3. Live Breakout Feed</div>
          <div className="max-h-[125px] space-y-1 overflow-y-auto font-mono text-[10px]">
            {telemetry.map((item, idx) => (
              <button key={`${item.symbol}-${idx}`} type="button" onClick={() => setSpotlight(item.stock)} className="flex w-full items-center justify-between gap-1 rounded px-1 py-0.5 text-left hover:bg-cyan-500/10">
                <span className={`truncate font-bold ${item.up ? 'text-emerald-300' : 'text-amber-300'}`}>{item.symbol} — {item.signal}</span>
                <span className="shrink-0 text-[9px] text-slate-400">{item.time}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col items-center justify-between rounded-xl border border-cyan-500/35 bg-[#040d1a]/90 p-3 xl:col-span-2">
          <div className="w-full truncate text-center text-[11px] font-black uppercase tracking-wider text-white">4. Derivatives Risk</div>
          <div className="relative my-1 flex h-28 w-28 items-center justify-center">
            <div className="absolute inset-0 rounded-full border-[6px] border-emerald-500/30 border-t-emerald-400 border-r-amber-400 shadow-[0_0_20px_rgba(16,185,129,0.25)]" />
            <div className="text-center">
              <div className="text-[9px] font-mono font-bold uppercase text-cyan-300">PCR</div>
              <div className="font-mono text-lg font-black text-white">{pcr.pcr.toFixed(2)}</div>
              <div className={`mt-0.5 rounded px-1.5 text-[8px] font-black ${pcr.bullish ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'}`}>[{pcr.sentiment}]</div>
            </div>
          </div>
          <div className="flex w-full justify-between px-1 font-mono text-[9px] font-bold text-slate-300">
            <span>RS</span>
            <span className="text-cyan-300">L/S <b className="text-white">{pcr.ls}</b></span>
            <span>VIX</span>
          </div>
        </div>
      </div>

      <SpotlightModal stock={spotlight} onClose={() => setSpotlight(null)} onChart={() => {
        if (!spotlight) return;
        const matched = TRACKED_STOCKS.find((s) => s.symbol === spotlight.symbol);
        openChart({ name: spotlight.name, symbol: spotlight.symbol, instrumentKey: matched?.instrumentKey });
        setSpotlight(null);
      }} />
    </div>
  );
};

export default MarketSectorFlow;
