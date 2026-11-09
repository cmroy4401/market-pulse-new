/**
 * MARKET TAB (MarketSectorFlow) — Order-Block style FLOW
 * Left sector rail + spaghetti % paths + heat rows + scan pulse + bull/bear counts
 * Enhanced with Institutional Order Block (OB) boxes and FVG imbalance zones
 * Open-area click-to-reset feature enabled
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const UP = '#22c55e';
const DOWN = '#f43f5e';
const PAD_T = 70;
const PAD_B = 34;
const HIST = 96;
const GAMMA = 0.55;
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

function mulberry(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tight origin, then realistic wiggle — always ends at real %. */
function seedPath(end: number, seed: string, n = HIST): number[] {
  let h = 7;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const r = mulberry(h);
  const vol = Math.max(0.08, Math.abs(end) * 0.28);
  const slow: number[] = [0];
  const fast: number[] = [0];
  for (let i = 1; i < n; i++) {
    slow.push(slow[i - 1] + (r() - 0.5) * 2 * vol * 0.35);
    fast.push(fast[i - 1] + (r() - 0.5) * 2 * vol * 0.7);
  }
  const hold = 0.12 + r() * 0.06;
  const q = 0.55 + r() * 0.35;
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const t2 = t <= hold ? 0 : (t - hold) / (1 - hold);
    const g = Math.pow(t2, 1 / q);
    const sBridge = slow[i] - t * slow[n - 1];
    const fBridge = fast[i] - t * fast[n - 1];
    const mid = Math.sin(Math.PI * t2);
    const noise = t2 <= 0 ? 0 : (sBridge * 0.55 + fBridge * 0.35) * (0.35 + mid * 0.65);
    let v = end * g + noise;
    if (end >= 0 && v < 0) v = 0;
    if (end < 0 && v > 0) v = 0;
    if (i <= 2) v = 0;
    pts.push(v);
  }
  pts[0] = 0;
  pts[1] = 0;
  pts[2] = end * 0.003;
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
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<Record<string, number[]>>({});
  const [boxH, setBoxH] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 360, h: 640 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [paintTick, setPaintTick] = useState(0);

  // continuous pulse / scan clock
  useEffect(() => {
    const id = window.setInterval(() => setPaintTick((t) => (t + 1) % 100000), 80);
    return () => window.clearInterval(id);
  }, []);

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

  const L = useMemo(() => {
    const { w, h } = size;
    const sc = Math.min(1.6, Math.max(1, w / 420));
    const ups = sectors.filter((x) => x.pct >= 0).sort((a, b) => a.pct - b.pct);
    const downs = sectors.filter((x) => !(x.pct >= 0)).sort((a, b) => b.pct - a.pct);
    const top = PAD_T;
    const bot = h - PAD_B;
    const avail = bot - top;
    const rowH = Math.max(15, Math.min(24 * sc, avail / (sectors.length + 1.3)));
    const q = (arr: number[], f: number) => {
      if (!arr.length) return 0;
      const a2 = [...arr].sort((x, y) => x - y);
      return a2[Math.min(a2.length - 1, Math.floor(a2.length * f))];
    };
    const stUp = q(
      stocks.filter((x) => x.pct > 0).map((x) => x.pct),
      0.98
    );
    const stDn = q(
      stocks.filter((x) => x.pct < 0).map((x) => -x.pct),
      0.98
    );
    const maxUp = Math.max(0.25, stUp, ...ups.map((x) => x.pct));
    const maxDn = Math.max(0.25, stDn, ...downs.map((x) => -x.pct));
    const gUp = Math.pow(maxUp, GAMMA);
    const gDn = Math.pow(maxDn, GAMMA);
    let zeroY = top + (avail * gUp) / (gUp + gDn);
    const lo = top + ups.length * rowH + rowH * 0.65;
    const hi = bot - downs.length * rowH - rowH * 0.65;
    if (lo <= hi) zeroY = Math.min(hi, Math.max(lo, zeroY));
    const yOf = (v: number) =>
      v >= 0
        ? zeroY - Math.pow(Math.min(v, maxUp) / maxUp, GAMMA) * (zeroY - top)
        : zeroY + Math.pow(Math.min(-v, maxDn) / maxDn, GAMMA) * (bot - zeroY);
    const upT = ups.map((x) => yOf(x.pct));
    const dnT = downs.map((x) => yOf(x.pct));
    const upL = placeSide(upT, zeroY, rowH, -1, top + rowH / 2);
    const dnL = placeSide(dnT, zeroY, rowH, 1, bot - rowH / 2);
    const maxAbsSec = Math.max(0.25, ...sectors.map((x) => Math.abs(x.pct)));
    const niceVals = [0.25, 0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10];
    const axis = [
      ...niceVals.filter((v) => v <= maxUp).map((v) => ({ v, y: yOf(v) })),
      ...niceVals.filter((v) => v <= maxDn).map((v) => ({ v: -v, y: yOf(-v) })),
    ];
    const xGrey = 14 * sc;
    const xBar = 32 * sc;
    const xLabelL = 58 * sc;
    const xLabelR = 200 * sc;
    const xTick1 = 204 * sc;
    const originX = 218 * sc;
    const lineX0 = xGrey;
    const xEnd = Math.max(originX + 90, w * 0.84);
    const endX = Math.max(xEnd + 24, w - Math.max(16, w * 0.04));
    return {
      w,
      h,
      s: sc,
      top,
      bot,
      zeroY,
      rowH,
      yOf,
      axis,
      maxAbsSec,
      xGrey,
      xBar,
      xLabelL,
      xLabelR,
      xTick1,
      originX,
      lineX0,
      xEnd,
      endX,
      items: [
        ...ups.map((x, i) => ({ s: x, tickY: upT[i], labelY: upL[i], up: true })),
        ...downs.map((x, i) => ({ s: x, tickY: dnT[i], labelY: dnL[i], up: false })),
      ],
    };
  }, [sectors, stocks, size]);

  const yOf = L.yOf;

  // history + canvas draw (paths + heat + order block boxes + fvg boxes + pulse alpha)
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
    const pulse = 0.75 + 0.25 * (0.5 + 0.5 * Math.sin(Date.now() / 700));
    const cw = Math.max(10, L.xEnd - L.lineX0);
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.5e6 / (cw * L.h))));
    const fx = Math.max(0, L.originX - L.lineX0);
    c.width = cw * dpr;
    c.height = L.h * dpr;
    c.style.width = `${cw}px`;
    c.style.height = `${L.h}px`;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, L.h);

    // blue rails
    const bigIds = [...INITIAL_SECTORS_DATA]
      .sort((a2, b2) => b2.stocks.length - a2.stocks.length)
      .slice(0, 5)
      .map((x) => x.id);
    const blueRows = L.items.filter((i) => bigIds.includes(i.s.id) || i.s.id === selectedId);
    for (const row of blueRows) {
      const isSel = row.s.id === selectedId;
      const g = ctx.createLinearGradient(fx, 0, cw, 0);
      g.addColorStop(0, 'rgba(59,130,246,0)');
      g.addColorStop(0.35, `rgba(59,130,246,${isSel ? 0.95 : 0.55})`);
      g.addColorStop(1, `rgba(59,130,246,${isSel ? 0.35 : 0.14})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = isSel ? 2.8 : 2.0;
      ctx.shadowColor = '#3b82f6';
      ctx.shadowBlur = isSel ? 10 : 6;
      ctx.beginPath();
      ctx.moveTo(fx, row.tickY);
      ctx.lineTo(cw, row.tickY);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // heat glow
    for (const st of stocks) {
      const path = hist[st.symbol];
      if (!path || path.length < 2) continue;
      let k = path.findIndex((v) => Math.abs(v) >= Math.abs(st.pct) * 0.25);
      if (k < 0) k = Math.floor(path.length * 0.15);
      const y = yOf(st.pct);
      const x0 = Math.max(fx, (k / (path.length - 1)) * cw);
      let a = selectedId ? (st.sectorId === selectedId ? 0.22 : 0.04) : 0.14;
      a *= pulse;
      ctx.strokeStyle = st.pct >= 0 ? `rgba(34,197,94,${a})` : `rgba(244,63,94,${a})`;
      ctx.lineWidth = 3;
      ctx.shadowColor = st.pct >= 0 ? '#22c55e' : '#f43f5e';
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(cw, y);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // heat dots
    ctx.setLineDash([1.2, 2.2]);
    ctx.lineWidth = 1.15;
    for (const st of stocks) {
      const path = hist[st.symbol];
      if (!path || path.length < 2) continue;
      let k = path.findIndex((v) => Math.abs(v) >= Math.abs(st.pct) * 0.25);
      if (k < 0) k = Math.floor(path.length * 0.15);
      const y = yOf(st.pct);
      const x0 = Math.max(fx, (k / (path.length - 1)) * cw);
      let a = selectedId ? (st.sectorId === selectedId ? 0.72 : 0.08) : 0.38;
      a = Math.min(0.85, a + Math.abs(st.pct) * 0.06) * pulse;
      ctx.strokeStyle = st.pct >= 0 ? `rgba(34,197,94,${a})` : `rgba(244,63,94,${a})`;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(cw, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    for (const st of stocks) {
      if (Math.abs(st.pct) < 0.15) continue;
      const path = hist[st.symbol];
      if (!path || path.length < 2) continue;
      let k = path.findIndex((v) => Math.abs(v) >= Math.abs(st.pct) * 0.25);
      if (k < 0) k = Math.floor(path.length * 0.15);
      const y = yOf(st.pct);
      const x0 = Math.max(fx, (k / (path.length - 1)) * cw);
      let a = selectedId ? (st.sectorId === selectedId ? 0.55 : 0.06) : 0.28;
      a *= pulse;
      ctx.fillStyle = st.pct >= 0 ? `rgba(52,211,153,${a})` : `rgba(251,113,133,${a})`;
      for (let x = x0; x < cw; x += 5) ctx.fillRect(x, y - 0.6, 1.4, 1.2);
    }

    // ─────────────────────────────────────────────────────────────
    // ORDER BLOCK (OB) & FVG BOXES (Rectangles with dotted tails)
    // ─────────────────────────────────────────────────────────────
    for (const st of stocks) {
      if (Math.abs(st.pct) < 0.35) continue;
      const path = hist[st.symbol];
      if (!path || path.length < 15) continue;

      const isUp = st.pct >= 0;
      let hash = 0;
      for (let i = 0; i < st.symbol.length; i++) hash = (hash * 31 + st.symbol.charCodeAt(i)) | 0;
      const uHash = Math.abs(hash);

      const inSel = !selectedId || st.sectorId === selectedId;
      if (selectedId && !inSel) continue;

      // 1. Order Block (OB) Box
      if (uHash % 2 === 0 || inSel) {
        const obStep = 18 + (uHash % 45); // Point along curve
        const obVal = path[Math.min(path.length - 1, obStep)] || st.pct * 0.5;
        const obX = Math.max(fx + 25, (obStep / (path.length - 1)) * cw);
        const obY = yOf(obVal);
        const obW = 14 + (uHash % 8);
        const obH = 7 + (uHash % 5);

        // Semi-transparent box fill
        ctx.fillStyle = isUp ? 'rgba(0, 245, 155, 0.18)' : 'rgba(255, 46, 99, 0.18)';
        ctx.fillRect(obX - obW / 2, obY - obH / 2, obW, obH);

        // Crisp glowing border
        ctx.strokeStyle = isUp ? 'rgba(0, 245, 155, 0.85)' : 'rgba(255, 46, 99, 0.85)';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(obX - obW / 2, obY - obH / 2, obW, obH);

        // Trailing horizontal mitigation dashed line
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = isUp ? 'rgba(0, 245, 155, 0.45)' : 'rgba(255, 46, 99, 0.45)';
        ctx.beginPath();
        ctx.moveTo(obX + obW / 2, obY);
        ctx.lineTo(obX + obW / 2 + 16, obY);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 2. Fair Value Gap (FVG) Box
      if (uHash % 3 === 0 && Math.abs(st.pct) > 0.6) {
        const fvgStep = 45 + (uHash % 30);
        const fvgVal = path[Math.min(path.length - 1, fvgStep)] || st.pct * 0.75;
        const fvgX = Math.max(fx + 40, (fvgStep / (path.length - 1)) * cw);
        const fvgY = yOf(fvgVal);
        const fvgW = 22 + (uHash % 10);
        const fvgH = 6 + (uHash % 4);

        ctx.fillStyle = isUp ? 'rgba(14, 165, 233, 0.14)' : 'rgba(234, 179, 8, 0.14)';
        ctx.fillRect(fvgX - fvgW / 2, fvgY - fvgH / 2, fvgW, fvgH);

        ctx.strokeStyle = isUp ? 'rgba(56, 189, 248, 0.75)' : 'rgba(251, 146, 60, 0.75)';
        ctx.lineWidth = 1;
        ctx.strokeRect(fvgX - fvgW / 2, fvgY - fvgH / 2, fvgW, fvgH);
      }
    }

    // stock paths
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    const draw = (inSel: boolean) => {
      for (const st of stocks) {
        if (selectedId && (st.sectorId === selectedId) !== inSel) continue;
        const path = hist[st.symbol];
        if (!path) continue;
        const up = st.pct >= 0;
        let alpha = 0.2 + Math.min(0.45, Math.abs(st.pct) * 0.12);
        if (selectedId) alpha = inSel ? Math.min(0.95, alpha * 1.8) : alpha * 0.28;
        ctx.strokeStyle = up ? `rgba(34,197,94,${alpha})` : `rgba(244,63,94,${alpha})`;
        ctx.lineWidth = selectedId && inSel ? 1.6 : 1;
        ctx.beginPath();
        path.forEach((v, i) => {
          const x = (i / (path.length - 1)) * cw;
          const y = i <= 2 ? yOf(0) : yOf(v);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    };
    draw(false);
    if (selectedId) draw(true);
    ctx.globalCompositeOperation = 'source-over';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stocks, L, selectedId, paintTick]);

  const nowMin = Math.min(CLOSE_MIN, Math.max(OPEN_MIN + 30, istMinutes()));
  const span = nowMin - OPEN_MIN;
  const timeTicks = useMemo(() => {
    const ticks: { x: number; label: string }[] = [{ x: L.lineX0, label: hhmm(OPEN_MIN) }];
    for (const m of [11 * 60, 13 * 60, 15 * 60]) {
      if (m < nowMin - 25)
        ticks.push({
          x: L.lineX0 + ((m - OPEN_MIN) / span) * (L.xEnd - L.lineX0),
          label: hhmm(m),
        });
    }
    ticks.push({ x: L.xEnd, label: hhmm(nowMin) });
    return ticks;
  }, [L.lineX0, L.xEnd, nowMin, span]);

  const sc = L.s;
  const fs = 11.5 * sc;
  const bullCount = stocks.filter((x) => x.pct >= 0).length;
  const bearCount = stocks.filter((x) => x.pct < 0).length;
  const selectedSector = selectedId ? sectors.find((x) => x.id === selectedId) : null;

  // travelling white scan
  const scanT = ((paintTick * 80) % 3200) / 3200;
  const railTop = 8;
  const railBot = L.h - 14;
  let scanTopY = railTop;
  let scanBotY = railBot;
  let scanRightX = L.xGrey;
  let showVert = false;
  let showHoriz = false;
  let meetBloom = 0;
  if (scanT < 0.4) {
    const u = scanT / 0.4;
    showVert = true;
    scanTopY = railTop + (L.zeroY - railTop) * u;
    scanBotY = railBot + (L.zeroY - railBot) * u;
  } else if (scanT < 0.55) {
    const u = (scanT - 0.4) / 0.15;
    showVert = true;
    scanTopY = L.zeroY;
    scanBotY = L.zeroY;
    meetBloom = u;
  } else {
    const u = (scanT - 0.55) / 0.45;
    showHoriz = true;
    scanRightX = L.xGrey + (L.endX - L.xGrey) * u;
    meetBloom = 1 - u * 0.5;
  }

  // rail glow pulse
  const railPulse = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(Date.now() / 900));
  const barPulse = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(Date.now() / 1100));

  return (
    <div
      ref={outerRef}
      onClick={() => {
        // Open/empty area click resets selection and brings back all lines
        if (selectedId !== null) setSelectedId(null);
      }}
      className={`relative w-full overflow-hidden rounded-xl bg-[#03060b] text-slate-100 ${
        selectedId ? 'cursor-pointer' : ''
      }`}
      style={{ height: boxH ?? 'calc(100dvh - 96px)', minHeight: 440 }}
    >
      {/* FLOW title */}
      <div
        className="pointer-events-none absolute left-0 top-0 z-30 flex items-center gap-2 pt-2.5"
        style={{ paddingLeft: L.xGrey + 14 }}
      >
        <span className="font-black tracking-[0.25em] text-white" style={{ fontSize: 17 * Math.min(sc, 1.2) }}>
          FLOW
        </span>
        <span className="font-mono text-slate-500" style={{ fontSize: 10 * Math.min(sc, 1.15) }}>
          {hhmm(OPEN_MIN)} → {hhmm(nowMin)}
        </span>
      </div>

      {/* Bullish / Bearish — fixed top-right */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute right-2 top-2 z-30 flex items-center gap-3 rounded-lg border border-slate-600/80 bg-[#0a1018] px-2.5 py-1.5 shadow-lg pointer-events-auto"
      >
        <div className="flex flex-col items-end leading-none">
          <span className="text-[8px] font-black uppercase tracking-wider text-emerald-400">▲ Bullish</span>
          <span className="font-mono text-lg font-black text-emerald-300 tabular-nums">{bullCount}</span>
        </div>
        <div className="h-8 w-px bg-slate-600" />
        <div className="flex flex-col items-end leading-none">
          <span className="text-[8px] font-black uppercase tracking-wider text-rose-400">▼ Bearish</span>
          <span className="font-mono text-lg font-black text-rose-300 tabular-nums">{bearCount}</span>
        </div>
      </div>

      <div ref={wrapRef} className="absolute inset-0">
        <canvas ref={canvasRef} className="absolute top-0 pointer-events-none" style={{ left: L.lineX0 }} />

        <svg width={L.w} height={L.h} className="absolute inset-0 pointer-events-none">
          <defs>
            <linearGradient id="mfUp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={UP} />
              <stop offset="1" stopColor={UP} stopOpacity=".55" />
            </linearGradient>
            <linearGradient id="mfDn" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={DOWN} stopOpacity=".55" />
              <stop offset="1" stopColor={DOWN} />
            </linearGradient>
            <radialGradient id="mfScanGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="45%" stopColor="#e2e8f0" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* left rail */}
          <line
            x1={L.xGrey}
            x2={L.xGrey}
            y1={8}
            y2={L.h - 14}
            stroke={`rgba(248,250,252,${0.4 + railPulse * 0.5})`}
            strokeWidth={2.2}
          />
          <ellipse cx={L.xGrey} cy={8} rx={6} ry={3} fill="#f8fafc" opacity={railPulse} />
          <circle cx={L.xGrey} cy={L.h - 14} r={6} fill="#f8fafc" opacity={railPulse} />

          {/* green / red bar */}
          <rect
            x={L.xBar - 2}
            y={L.top}
            width={4}
            height={Math.max(0, L.zeroY - L.top)}
            rx={2}
            fill="url(#mfUp)"
            opacity={barPulse}
          />
          <rect
            x={L.xBar - 2}
            y={L.zeroY}
            width={4}
            height={Math.max(0, L.bot - L.zeroY)}
            rx={2}
            fill="url(#mfDn)"
            opacity={barPulse}
          />
          <line x1={L.xBar - 6} x2={L.xBar + 6} y1={L.zeroY} y2={L.zeroY} stroke="#e2e8f0" strokeWidth={1.5} />

          {L.axis.map((a2) => (
            <text
              key={a2.v}
              x={L.xBar + 6}
              y={a2.y + 2.5}
              fontSize={7 * sc}
              fill="#475569"
              fontFamily="ui-monospace, monospace"
            >
              {a2.v > 0 ? `+${a2.v}` : a2.v}
            </text>
          ))}

          {L.items.map(({ s: sec, tickY, labelY, up }) => (
            <g key={sec.id} opacity={sec.live ? (selectedId && selectedId !== sec.id ? 0.35 : 0.9) : 0.25}>
              <line
                x1={L.xTick1}
                x2={L.originX}
                y1={tickY}
                y2={tickY}
                stroke={up ? UP : DOWN}
                strokeWidth={selectedId === sec.id ? 2 : 1.2}
              />
              {Math.abs(tickY - labelY) > 1 && (
                <path
                  d={`M${L.xTick1} ${tickY} L${L.xTick1 - 3} ${labelY}`}
                  stroke={up ? UP : DOWN}
                  strokeWidth={0.6}
                  opacity={0.5}
                />
              )}
            </g>
          ))}

          {timeTicks.map((t) => (
            <g key={t.label}>
              <line x1={t.x} x2={t.x} y1={L.bot + 4} y2={L.bot + 9} stroke="rgba(148,163,184,.6)" />
              <text
                x={t.x + (t.x === L.lineX0 ? 10 : 0)}
                y={L.bot + 21}
                textAnchor={t.x === L.lineX0 ? 'start' : 'middle'}
                fontSize={8 * sc}
                fill="#64748b"
                fontFamily="ui-monospace, monospace"
              >
                {t.label}
              </text>
            </g>
          ))}

          {/* zero line + diamonds */}
          <line
            x1={L.xEnd}
            x2={L.xEnd}
            y1={L.top}
            y2={L.bot}
            stroke="rgba(248,250,252,.85)"
            strokeWidth={1.5}
          />
          <line
            x1={L.xGrey}
            x2={L.endX}
            y1={L.zeroY}
            y2={L.zeroY}
            stroke={`rgba(248,250,252,${0.5 + railPulse * 0.5})`}
            strokeWidth={2}
          />
          <rect
            x={L.xGrey - 6}
            y={L.zeroY - 6}
            width={12}
            height={12}
            fill="#f8fafc"
            opacity={0.7 + railPulse * 0.3}
            transform={`rotate(45 ${L.xGrey} ${L.zeroY})`}
          />
          <rect
            x={L.xEnd - 5}
            y={L.zeroY - 5}
            width={10}
            height={10}
            fill="#f8fafc"
            opacity={0.7 + railPulse * 0.3}
            transform={`rotate(45 ${L.xEnd} ${L.zeroY})`}
          />
          <circle cx={L.endX} cy={L.zeroY} r={8} fill="#fff" opacity={railPulse} />

          {/* SCAN: top↓ + bottom↑ → center → right */}
          {showVert && (
            <g>
              <circle cx={L.xGrey} cy={scanTopY} r={6 + meetBloom * 5} fill="url(#mfScanGlow)" />
              <circle cx={L.xGrey} cy={scanTopY} r={2.4} fill="#fff" />
              <circle cx={L.xGrey} cy={scanBotY} r={6 + meetBloom * 5} fill="url(#mfScanGlow)" />
              <circle cx={L.xGrey} cy={scanBotY} r={2.4} fill="#fff" />
            </g>
          )}
          {scanT >= 0.4 && scanT < 0.55 && (
            <circle cx={L.xGrey} cy={L.zeroY} r={12 + meetBloom * 16} fill="url(#mfScanGlow)" opacity={0.95} />
          )}
          {showHoriz && (
            <g>
              <circle cx={scanRightX} cy={L.zeroY} r={7} fill="url(#mfScanGlow)" />
              <circle cx={scanRightX} cy={L.zeroY} r={2.6} fill="#fff" />
              <line
                x1={L.xGrey}
                x2={scanRightX}
                y1={L.zeroY}
                y2={L.zeroY}
                stroke="rgba(248,250,252,0.4)"
                strokeWidth={2.5}
              />
            </g>
          )}
        </svg>

        {/* sector labels */}
        {L.items.map(({ s: sec, labelY, up }) => (
          <button
            key={sec.id}
            type="button"
            onClick={(e) => {
              // Stop propagation so clicking sector button doesn't trigger outer container reset
              e.stopPropagation();
              setSelectedId((p) => (p === sec.id ? null : sec.id));
            }}
            className={`absolute flex items-center justify-between gap-1 rounded-sm pb-[3px] text-left pointer-events-auto ${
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
            {L.rowH >= 19 && (
              <span
                className="absolute bottom-[2px] left-0 h-[2px] rounded-full"
                style={{
                  width: `${sec.live ? Math.max(6, Math.min(100, (Math.abs(sec.pct) / L.maxAbsSec) * 100)) : 0}%`,
                  background: `linear-gradient(90deg, ${up ? UP : DOWN}, ${up ? UP : DOWN}22)`,
                }}
              />
            )}
          </button>
        ))}

        {/* selected sector badge on chart */}
        {selectedSector && (
          <div
            className="pointer-events-none absolute z-20 flex items-center gap-2 rounded-md border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-1 shadow-[0_0_20px_rgba(34,211,238,0.3)]"
            style={{
              left: Math.min(L.w - 170, L.originX + 12),
              top: Math.max(48, (L.items.find((i) => i.s.id === selectedId)?.tickY ?? L.zeroY) - 14),
            }}
          >
            <span className="text-[11px] font-black uppercase tracking-wide text-cyan-100">
              {selectedSector.name}
            </span>
            <span className="font-mono text-[11px] font-bold" style={{ color: selectedSector.pct >= 0 ? UP : DOWN }}>
              {fmt(selectedSector.pct)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export default MarketSectorFlow;
