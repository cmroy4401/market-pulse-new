/**
 * MARKET TAB — ORDER-BLOCK SPLIT MATRIX (live Upstox)
 * Drop-in replacement for src/components/MarketSectorFlow.tsx  (same export: MarketSectorFlow)
 *
 * Design: tumhare diye "Institutional Order-Block Split Matrix" code wala.
 * Left side: Money flow (sector-wise inflow/outflow, live). Right: Order-Block matrix (saare stocks).
 * Data: koi mock/demo nahi — sab kuch useMarketStore ke live quotes se.
 * Upstox feed me bid/ask depth nahi aata, isliye depth bars ki jagah live "pressure bars":
 *   MOVE / VWAP / RANGE / OI / VOLUME / GAP / FROM OPEN  (green = bullish evidence, red = bearish evidence)
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Waves, X, XCircle, Zap } from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

/* ───────────────────────── types ───────────────────────── */

type OIClass = 'LBU' | 'SBU' | 'LU' | 'SC';

type MatrixInput = {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  vwap: number;
  volume: number;
  turnover: number;
  oi: number;
  oiPrev: number;
  hasOI: boolean;
  changePct: number;
};

type Rule = { label: string; ok: boolean; note: string };
type Row = { label: string; bull: number; bear: number };

type MatrixStock = MatrixInput & {
  bullish: boolean;
  rules: Rule[];
  confluence: number; // rules passed (0..7)
  score: number; // 0..100
  rows: Row[];
  oiClass: OIClass | null;
  s1: number;
  obZone: [number, number];
  r1: number;
};

const FEATURED = 4; // har side ke top 4 bade cards

const SECTOR_SHORT: Record<string, string> = {
  pvt_bank: 'BANK', psu_bank: 'PSU BANK', auto: 'AUTO', it: 'IT', pharma: 'PHARMA', healthcare: 'HEALTH',
  metal: 'METAL', fmcg: 'FMCG', oil_gas: 'OIL & GAS', energy: 'ENERGY', financial_services: 'FINANCE',
  finsrv_25_50: 'FINANCE', realty: 'REALTY', consumer_durables: 'CONS DUR', consumption: 'CONSUMP',
  defence: 'DEFENCE', media: 'MEDIA', pse: 'PSE', manufacturing: 'MANUF', commodities: 'COMMOD',
  infra: 'INFRA', services: 'SERVICES',
};

/* ───────────────────────── helpers ───────────────────────── */

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const pctTxt = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

function formatInr(val: number) {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(val);
}

/** live quote fields se rules, score aur pressure bars */
function scoreStock(s: MatrixInput, maxTurn: number, medVol: number): MatrixStock {
  const bullish = s.changePct >= 0;
  const chg = s.changePct;
  const range = s.high - s.low;
  const pos = range > 0 ? clamp01((s.ltp - s.low) / range) : 0.5;
  const vdist = s.vwap > 0 ? ((s.ltp - s.vwap) / s.vwap) * 100 : 0;
  const oiChg = s.hasOI && s.oiPrev > 0 ? ((s.oi - s.oiPrev) / s.oiPrev) * 100 : 0;
  const oiClass: OIClass | null = s.hasOI ? (chg >= 0 ? (oiChg >= 0 ? 'LBU' : 'SC') : oiChg >= 0 ? 'SBU' : 'LU') : null;
  const oiAligned = oiClass != null && (bullish ? oiClass === 'LBU' || oiClass === 'SC' : oiClass === 'SBU' || oiClass === 'LU');
  const gap = s.prevClose > 0 && s.open > 0 ? ((s.open - s.prevClose) / s.prevClose) * 100 : 0;
  const fromOpen = s.open > 0 ? ((s.ltp - s.open) / s.open) * 100 : 0;
  const volK = maxTurn > 0 ? clamp01(Math.sqrt(s.turnover / maxTurn)) : 0;

  const rules: Rule[] = [
    { label: 'Price move ≥ 0.5% (direction me)', ok: Math.abs(chg) >= 0.5, note: pctTxt(chg) },
    { label: 'Price move ≥ 1.5% (strong)', ok: Math.abs(chg) >= 1.5, note: pctTxt(chg) },
    {
      label: bullish ? 'Price VWAP ke upar' : 'Price VWAP ke neeche',
      ok: s.vwap > 0 && (bullish ? s.ltp >= s.vwap : s.ltp <= s.vwap),
      note: s.vwap > 0 ? `${vdist >= 0 ? '+' : ''}${vdist.toFixed(2)}% vs VWAP` : 'VWAP nahi',
    },
    { label: 'Volume universe ke median se zyada', ok: medVol > 0 && s.volume >= medVol, note: s.volume > 0 ? `${(s.volume / 1e5).toFixed(1)}L shares` : '—' },
    { label: bullish ? 'OI build-up long side (LBU/SC)' : 'OI build-up short side (SBU/LU)', ok: oiAligned, note: oiClass ?? 'OI nahi' },
    { label: 'OI change ≥ 0.5%', ok: s.hasOI && Math.abs(oiChg) >= 0.5, note: s.hasOI ? pctTxt(oiChg) : 'OI nahi' },
    {
      label: bullish ? 'Day high ke paas (range ka upar 30%)' : 'Day low ke paas (range ka neeche 30%)',
      ok: range > 0 && (bullish ? pos >= 0.7 : pos <= 0.3),
      note: range > 0 ? `range me ${(pos * 100).toFixed(0)}%` : '—',
    },
  ];
  const confluence = rules.filter((r) => r.ok).length;
  const score = Math.round(
    Math.min(
      100,
      30 * clamp01(Math.abs(chg) / 3) + (confluence / 7) * 30 + (rules[2].ok ? 15 : 0) + 15 * (bullish ? pos : 1 - pos) + (oiAligned ? 10 : 0),
    ),
  );

  const oiMag = clamp01(Math.max(0.25, Math.abs(oiChg) / 3));
  const rows: Row[] = [
    { label: 'MOVE', bull: clamp01(chg / 3), bear: clamp01(-chg / 3) },
    { label: 'VWAP', bull: s.vwap > 0 ? clamp01(vdist / 1.5) : 0, bear: s.vwap > 0 ? clamp01(-vdist / 1.5) : 0 },
    { label: 'RANGE', bull: pos, bear: 1 - pos },
    { label: 'OI', bull: oiClass === 'LBU' || oiClass === 'SC' ? oiMag : 0, bear: oiClass === 'SBU' || oiClass === 'LU' ? oiMag : 0 },
    { label: 'VOLUME', bull: chg >= 0 ? volK : 0, bear: chg < 0 ? volK : 0 },
    { label: 'GAP', bull: clamp01(gap / 1.5), bear: clamp01(-gap / 1.5) },
    { label: 'FROM OPEN', bull: clamp01(fromOpen / 1.5), bear: clamp01(-fromOpen / 1.5) },
  ];

  const mid = (s.high + s.low) / 2;
  const half = Math.max(range, s.ltp * 0.004) * 0.35;
  return { ...s, bullish, rules, confluence, score, rows, oiClass, s1: s.low, obZone: [mid - half, mid + half], r1: s.high };
}

/* ───────────────────────── sub-components ───────────────────────── */

const OI_CFG: Record<OIClass, string> = {
  LBU: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
  SBU: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
  SC: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
  LU: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
};

const OI_LABEL: Record<OIClass, string> = { LBU: 'LONG BUILD-UP', SBU: 'SHORT BUILD-UP', SC: 'SHORT COVERING', LU: 'LONG UNWINDING' };

function OIBadge({ kind }: { kind: OIClass | null }) {
  if (!kind) return <span className="rounded border border-slate-700 px-1 text-[8px] font-mono font-bold tracking-wider text-slate-500">NO OI</span>;
  return <span className={`rounded border px-1 text-[8px] font-mono font-bold tracking-wider ${OI_CFG[kind]}`}>{kind}</span>;
}

/** depth bars ki jagah live pressure bars. Jo side dominant hai (card ki direction) wo gehri, dusri halki */
function PressureBars({ rows, only, up, h = 3, labels }: { rows: Row[]; only?: number[]; up: boolean; h?: number; labels?: boolean }) {
  const list = only ? only.map((i) => rows[i]) : rows;
  return (
    <div className="flex flex-col gap-[2px]">
      {list.map((r) => (
        <div key={r.label} className="flex items-center gap-1">
          <div className="flex flex-1 items-center gap-[1px]" style={{ height: h }}>
            <div className="flex h-full flex-1 justify-end">
              <div className={`h-full rounded-xs ${up ? 'bg-emerald-500' : 'bg-emerald-500/40'}`} style={{ width: `${r.bull * 100}%` }} />
            </div>
            <div className="flex h-full flex-1">
              <div className={`h-full rounded-xs ${up ? 'bg-rose-500/40' : 'bg-rose-500'}`} style={{ width: `${r.bear * 100}%` }} />
            </div>
          </div>
          {labels && <span className="w-[54px] shrink-0 text-right font-mono text-[8px] font-bold tracking-wide text-slate-400">{r.label}</span>}
        </div>
      ))}
    </div>
  );
}

const MatrixCell = React.memo(function MatrixCell({ stock, big, onClick }: { stock: MatrixStock; big?: boolean; onClick: () => void }) {
  const up = stock.changePct >= 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${stock.symbol} ${pctTxt(stock.changePct)}`}
      className={`group relative w-full overflow-hidden rounded border text-left transition-all duration-150 ${big ? 'p-2' : 'p-1.5'} ${
        up
          ? 'border-emerald-500/45 bg-emerald-500/10 hover:border-emerald-400 hover:bg-emerald-500/20'
          : 'border-rose-500/45 bg-rose-500/10 hover:border-rose-400 hover:bg-rose-500/20'
      }`}
    >
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0">
          <div className={`truncate font-mono font-bold leading-tight text-white ${big ? 'text-xs' : 'text-[10px]'}`}>{stock.symbol}</div>
          <div className={`font-mono font-semibold leading-tight ${big ? 'text-[10px]' : 'text-[9px]'} ${up ? 'text-emerald-400' : 'text-rose-400'}`}>{pctTxt(stock.changePct)}</div>
        </div>
        <span className="font-mono text-[8px] font-semibold text-slate-400">{stock.confluence}/7</span>
      </div>

      <div className="mt-1.5">
        <PressureBars rows={stock.rows} up={up} only={big ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4]} h={big ? 3 : 3} />
      </div>

      {big && (
        <div className="mt-1.5 flex items-center justify-between gap-1 border-t border-slate-600/40 pt-1">
          <span className={`truncate font-mono text-[7.5px] font-bold tracking-wide ${stock.oiClass ? OI_TXT[stock.oiClass] : 'text-slate-500'}`}>
            {stock.oiClass ? OI_LABEL[stock.oiClass] : 'NO OI'}
          </span>
          <span className="shrink-0 font-mono text-[9px] font-bold text-white">{stock.ltp.toFixed(2)}</span>
        </div>
      )}
    </button>
  );
}, (prev, next) => {
  // sirf tab dobara banao jab is stock ka live data badla ho (onClick ignore: wo sirf symbol use karta hai)
  const a = prev.stock;
  const b = next.stock;
  return (
    prev.big === next.big &&
    a.symbol === b.symbol &&
    a.ltp === b.ltp &&
    a.high === b.high &&
    a.low === b.low &&
    a.vwap === b.vwap &&
    a.volume === b.volume &&
    a.oi === b.oi &&
    a.confluence === b.confluence
  );
});

const OI_TXT: Record<OIClass, string> = { LBU: 'text-emerald-400', SBU: 'text-rose-400', SC: 'text-sky-400', LU: 'text-amber-400' };

type Geo = { H: number; mid: number; b0: number; b1: number; r0: number; r1: number };

const MatrixHalf = React.forwardRef<HTMLDivElement, { stocks: MatrixStock[]; up: boolean; onSelect: (s: MatrixStock) => void }>(function MatrixHalf(
  { stocks, up, onSelect },
  ref,
) {
  const featured = stocks.slice(0, FEATURED);
  const rest = stocks.slice(FEATURED);
  return (
    <div ref={ref} className={`rounded-lg border bg-card/40 p-2 transition-all ${up ? 'border-emerald-500/25' : 'border-rose-500/25'}`}>
      {stocks.length === 0 ? (
        <div className="py-6 text-center font-mono text-[10px] text-slate-500">Is side me abhi koi stock nahi</div>
      ) : (
        <div className="flex flex-col-reverse gap-1.5 md:flex-row">
          <div className="grid flex-1 grid-cols-3 content-start gap-1.5 md:grid-cols-6">
            {rest.map((s) => (
              <MatrixCell key={s.symbol} stock={s} onClick={() => onSelect(s)} />
            ))}
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-1.5 md:flex md:w-[26%] md:flex-col md:self-start">
            {featured.map((s) => (
              <div key={s.symbol} className="min-w-0">
                <MatrixCell stock={s} big onClick={() => onSelect(s)} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

/** beech ka node dono halves ke milne ki jagah, wahan se har half ke saare rows tak ghani lines */
function MatrixConnectors({ geo, nBull, nBear }: { geo: Geo | null; nBull: number; nBear: number }) {
  if (!geo || geo.H <= 0) return null;
  const W = 56;
  const fan = (n: number, y0: number, y1: number, top: boolean) => {
    const m = Math.min(70, n);
    return Array.from({ length: m }).map((_, i) => {
      const y = y0 + ((i + 0.5) / m) * Math.max(1, y1 - y0);
      return (
        <path
          key={`${top}-${i}`}
          d={`M 3,${geo.mid} C ${W * 0.4},${geo.mid} ${W * 0.55},${y} ${W},${y}`}
          fill="none"
          stroke={top ? '#10b981' : '#f43f5e'}
          strokeOpacity={0.45}
          strokeWidth="0.8"
        />
      );
    });
  };
  return (
    <svg width={W} height={geo.H} className="block select-none" aria-hidden="true">
      {fan(nBull, geo.b0, geo.b1, true)}
      {fan(nBear, geo.r0, geo.r1, false)}
      <line x1="2" x2="2" y1={geo.mid - 36} y2={geo.mid + 36} stroke="#cbd5e1" strokeWidth="1.5" />
      <circle cx="3" cy={geo.mid} r="2.2" fill="#e2e8f0" />
    </svg>
  );
}

function MatrixSpotlightModal({ stock, onClose, onOpenChart }: { stock: MatrixStock; onClose: () => void; onOpenChart: () => void }) {
  const up = stock.changePct >= 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-700 bg-card p-5 text-slate-100 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between border-b border-slate-700 pb-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-mono text-lg font-bold">{stock.symbol}</h3>
              <OIBadge kind={stock.oiClass} />
              <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">{stock.sector}</span>
            </div>
            <p className="text-xs text-slate-400">{stock.name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="my-4 flex items-end justify-between">
          <div>
            <div className="font-mono text-[10px] uppercase text-slate-400">LAST TRADED PRICE</div>
            <div className="font-mono text-2xl font-bold">₹{formatInr(stock.ltp)}</div>
          </div>
          <div className="text-right">
            <div className={`font-mono text-base font-bold ${up ? 'text-emerald-400' : 'text-rose-400'}`}>{pctTxt(stock.changePct)}</div>
            <div className="font-mono text-[10px] text-slate-400">SCORE {stock.score}/100</div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-700 bg-slate-800/30 p-3">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold">
            <span>LIVE CONFLUENCE RULES</span>
            <span className="font-mono text-primary">{stock.confluence}/7 RULES PASSED</span>
          </div>
          <ul className="space-y-1.5 font-mono text-[10px]">
            {stock.rules.map((r) => (
              <li key={r.label} className={`flex items-start justify-between gap-2 ${r.ok ? 'text-emerald-400' : 'text-slate-500'}`}>
                <span className="flex items-start gap-1">
                  {r.ok ? <CheckCircle2 className="mt-px h-3 w-3 shrink-0" /> : <XCircle className="mt-px h-3 w-3 shrink-0" />}
                  {r.label}
                </span>
                <span className="shrink-0 tabular-nums">{r.note}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center font-mono text-xs">
          <div className="rounded border border-slate-700 bg-card p-2">
            <div className="text-[9px] text-slate-400">SUPPORT 1</div>
            <div className="font-bold text-emerald-400">₹{formatInr(stock.s1)}</div>
          </div>
          <div className="rounded border border-primary/40 bg-primary/5 p-2">
            <div className="text-[9px] text-primary">OB ZONE</div>
            <div className="font-bold text-primary">
              ₹{formatInr(stock.obZone[0])}–{formatInr(stock.obZone[1])}
            </div>
          </div>
          <div className="rounded border border-slate-700 bg-card p-2">
            <div className="text-[9px] text-slate-400">RESISTANCE 1</div>
            <div className="font-bold text-rose-400">₹{formatInr(stock.r1)}</div>
          </div>
        </div>
        <p className="mt-1 text-center font-mono text-[8px] text-slate-500">levels aaj ke day low / mid / day high se</p>

        <div className="mt-4 rounded border border-slate-700 p-2">
          <div className="mb-1.5 flex justify-between font-mono text-[9px] font-semibold">
            <span className="text-emerald-400">BULLISH EVIDENCE</span>
            <span className="text-rose-400">BEARISH EVIDENCE</span>
          </div>
          <PressureBars rows={stock.rows} up={up} h={5} labels />
        </div>

        <button
          type="button"
          onClick={onOpenChart}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-xs font-semibold text-slate-950 transition-all hover:opacity-90"
        >
          <Zap className="h-4 w-4" />
          Open Chart
        </button>
      </div>
    </div>
  );
}

/* ───────────────────────── Money flow (left side) ───────────────────────── */

const crTxt = (rupees: number) => `₹${Math.round(rupees / 1e7).toLocaleString('en-IN')} cr`;

/**
 * Sector-wise money flow (live): har stock sirf ek sector me gina jaata hai.
 * INFLOW = badhte stocks ka traded value (ltp x volume), OUTFLOW = girte stocks ka.
 * Sector bars -> ribbons -> right ke INFLOW / OUTFLOW totals.
 */
function MoneyFlowPanel({ stocks }: { stocks: MatrixInput[] }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(340);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const upd = () => setW(Math.max(260, Math.round(el.clientWidth)));
    upd();
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { rows, totIn, totOut } = useMemo(() => {
    const m = new Map<string, { name: string; inflow: number; outflow: number }>();
    let tin = 0;
    let tout = 0;
    for (const s of stocks) {
      const r = m.get(s.sector) ?? { name: s.sector, inflow: 0, outflow: 0 };
      if (s.changePct > 0) {
        r.inflow += s.turnover;
        tin += s.turnover;
      } else if (s.changePct < 0) {
        r.outflow += s.turnover;
        tout += s.turnover;
      }
      m.set(s.sector, r);
    }
    const list = [...m.values()].filter((r) => r.inflow + r.outflow > 0).sort((a, b) => b.inflow - a.inflow || a.outflow - b.outflow);
    return { rows: list, totIn: tin, totOut: tout };
  }, [stocks]);

  const rowH = 30;
  const n = rows.length;
  const H = Math.max(120, n * rowH + 16);
  const nameW = Math.min(92, Math.round(W * 0.27));
  const barX0 = nameW + 8;
  const barMax = Math.round(W * 0.27);
  const destX = W - 20;
  const maxV = Math.max(1, ...rows.map((r) => Math.max(r.inflow, r.outflow)));
  const totSum = totIn + totOut;
  const Hb = H * 0.82;
  const hi = totSum > 0 ? Math.max(24, (Hb - 22) * (totIn / totSum)) : 24;
  const ho = totSum > 0 ? Math.max(14, Hb - 22 - hi) : 14;
  const yG0 = H * 0.09;
  const yR0 = yG0 + hi + 20;

  // ribbons sirf tab dobara banao jab values ~1% se zyada badlein
  const key = rows.map((r) => `${r.name}:${Math.round((r.inflow / maxV) * 80)}:${Math.round((r.outflow / maxV) * 80)}`).join('|') + `#${Math.round((totIn / Math.max(1, totSum)) * 100)}:${W}`;

  const art = useMemo(() => {
    const ribbons: { d: string; c: string; o: number }[] = [];
    const bars: { x: number; y: number; w: number; h: number; c: string }[] = [];
    const centers: { d: string; c: string; v: number }[] = [];
    let accIn = 0;
    let accOut = 0;
    rows.forEach((r, i) => {
      const cy = 8 + rowH * (i + 0.5);
      const lenIn = Math.max(2, (r.inflow / maxV) * barMax);
      const lenOut = r.outflow > 0 ? Math.max(2, (r.outflow / maxV) * barMax) : 0;
      bars.push({ x: barX0, y: cy - 7, w: lenIn, h: 6, c: '#22a24f' });
      if (lenOut) bars.push({ x: barX0, y: cy + 1, w: lenOut, h: 5, c: '#e0243b' });

      const ribbon = (x0: number, y0: number, s: number, y1: number, t: number, c: string, o: number, center: boolean) => {
        const dx = destX - x0;
        const c1 = x0 + dx * 0.55;
        const d = `M${x0},${y0 - s / 2} C${c1},${y0 - s / 2} ${c1},${y1 - t / 2} ${destX},${y1 - t / 2} L${destX},${y1 + t / 2} C${c1},${y1 + t / 2} ${c1},${y0 + s / 2} ${x0},${y0 + s / 2} Z`;
        ribbons.push({ d, c, o });
        if (center) centers.push({ d: `M${x0},${y0} C${c1},${y0} ${c1},${y1} ${destX},${y1}`, c, v: t });
      };
      if (r.inflow > 0 && totIn > 0) {
        const t = Math.max(0.8, hi * (r.inflow / totIn));
        ribbon(barX0 + lenIn, cy - 4, 5, yG0 + accIn + t / 2, t, '#22c55e', 0.3, true);
        accIn += t;
      }
      if (r.outflow > 0 && totOut > 0) {
        const t = Math.max(0.8, ho * (r.outflow / totOut));
        ribbon(barX0 + lenOut, cy + 3.5, 4, yR0 + accOut + t / 2, t, '#ef4444', 0.35, true);
        accOut += t;
      }
    });
    return { ribbons, bars, centers };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const dots = useMemo(() => {
    const ins = art.centers.filter((c) => c.c === '#22c55e').slice(0, 14);
    const outs = art.centers.filter((c) => c.c === '#ef4444').slice(0, 6);
    return [...ins, ...outs].map((c, i) => (
      <span
        key={i}
        className="mf-dot"
        style={
          {
            offsetPath: `path('${c.d}')`,
            ['--d' as string]: `${(3.2 + ((i * 7) % 9) / 3).toFixed(2)}s`,
            animationDelay: `${(-((i * 0.77) % 4)).toFixed(2)}s`,
            background: c.c,
            boxShadow: `0 0 6px 1px ${c.c}`,
          } as React.CSSProperties
        }
      />
    ));
  }, [art]);

  return (
    <div className="rounded-lg border border-slate-800 bg-card/60 p-3">
      <style>{`
        .mf-dot { position: absolute; left: 0; top: 0; width: 4px; height: 6px; margin: -3px 0 0 -2px; border-radius: 9999px; will-change: transform; pointer-events: none; animation: mf-travel var(--d, 4s) linear infinite; }
        @keyframes mf-travel { from { offset-distance: 0%; opacity: 0; } 10% { opacity: .95; } 90% { opacity: .95; } to { offset-distance: 100%; opacity: 0; } }
        @media (prefers-reduced-motion: reduce) { .mf-dot { animation: none; opacity: 0; } }
      `}</style>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
          <Waves className="h-4 w-4 text-slate-400" /> Money flow
        </div>
        <span className="flex items-center gap-1 rounded-full bg-slate-800/80 px-2 py-1 text-[10px] font-semibold text-slate-300">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" /> Live session
        </span>
      </div>

      <div ref={boxRef} className="relative w-full" style={{ height: H }}>
        {n === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">Upstox live quotes ka wait…</div>
        ) : (
          <>
            <svg width={W} height={H} className="absolute inset-0" role="img" aria-label="Sector money flow">
              <defs>
                <linearGradient id="mfg" gradientUnits="userSpaceOnUse" x1={barX0} y1="0" x2={destX} y2="0">
                  <stop offset="0" stopColor="#22c55e" stopOpacity="0.55" />
                  <stop offset="1" stopColor="#22c55e" stopOpacity="0.22" />
                </linearGradient>
                <linearGradient id="mfr" gradientUnits="userSpaceOnUse" x1={barX0} y1="0" x2={destX} y2="0">
                  <stop offset="0" stopColor="#ef4444" stopOpacity="0.6" />
                  <stop offset="1" stopColor="#ef4444" stopOpacity="0.3" />
                </linearGradient>
              </defs>
              {art.ribbons.map((r, i) => (
                <path key={i} d={r.d} fill={r.c === '#22c55e' ? 'url(#mfg)' : 'url(#mfr)'} />
              ))}
              {rows.map((r, i) => (
                <text key={r.name} x={nameW} y={8 + rowH * (i + 0.5) + 4} textAnchor="end" fontSize="11" fill="#e2e8f0">
                  {r.name}
                </text>
              ))}
              {art.bars.map((b, i) => (
                <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx="2" fill={b.c} />
              ))}
              <rect x={destX} y={yG0} width="12" height={hi} rx="6" fill="#16a34a" />
              <rect x={destX} y={yR0} width="12" height={ho} rx="6" fill="#dc2626" />
            </svg>
            {dots}
            <div className="absolute right-1 text-right" style={{ top: Math.max(0, yG0 - 46) }}>
              <div className="flex items-center justify-end gap-1 text-[10px] font-bold tracking-widest text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> INFLOW
              </div>
              <div className="text-base font-extrabold leading-tight tabular-nums text-white">{crTxt(totIn)}</div>
            </div>
            <div className="absolute right-1 text-right" style={{ top: yR0 + ho + 6 }}>
              <div className="flex items-center justify-end gap-1 text-[10px] font-bold tracking-widest text-rose-400">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" /> OUTFLOW
              </div>
              <div className="text-base font-extrabold leading-tight tabular-nums text-white">{crTxt(totOut)}</div>
            </div>
          </>
        )}
      </div>
      <p className="mt-1 text-[9px] text-slate-500">traded value (ltp × volume): badhte stocks = inflow, girte = outflow</p>
    </div>
  );
}

/* ───────────────────────── main ───────────────────────── */

export const MarketSectorFlow: React.FC = () => {
  /* live quotes: store har tick par badalta hai, UI max ~1 baar/sec render hoti hai (phone par smooth) */
  const [quotes, setQuotes] = useState(() => useMarketStore.getState().quotes);
  useEffect(() => {
    let latest = useMarketStore.getState().quotes;
    let dirty = false;
    const unsub = useMarketStore.subscribe((st) => {
      if (st.quotes !== latest) {
        latest = st.quotes;
        dirty = true;
      }
    });
    const id = setInterval(() => {
      if (dirty) {
        dirty = false;
        setQuotes(latest);
      }
    }, 1000);
    return () => {
      unsub();
      clearInterval(id);
    };
  }, []);
  const openChart = useMarketStore((s) => s.openChart);
  const [spotlight, setSpotlight] = useState<string | null>(null);

  /* connectors ke liye dono halves ki asli position naapte hain */
  const wrapRef = useRef<HTMLDivElement>(null);
  const bullRef = useRef<HTMLDivElement>(null);
  const bearRef = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geo | null>(null);

  /* universe: sectors data ke saare stocks jinka live quote aa gaya (har symbol ek baar) */
  const stocks: MatrixInput[] = useMemo(() => {
    const seen = new Set<string>();
    const out: MatrixInput[] = [];
    for (const sec of INITIAL_SECTORS_DATA) {
      for (const st of sec.stocks) {
        if (seen.has(st.symbol)) continue;
        const q = quotes[st.symbol];
        if (!q || !(q.ltp > 0)) continue;
        seen.add(st.symbol);
        const prev = q.prevClose > 0 ? q.prevClose : q.open || q.ltp;
        const oi = q.oi || 0;
        const oiPrev = q.prevOi && q.prevOi > 0 ? q.prevOi : oi > 0 && q.oiChangePct != null ? oi / (1 + q.oiChangePct / 100) : oi;
        out.push({
          symbol: st.symbol,
          name: st.name,
          sector: SECTOR_SHORT[sec.id] || sec.name,
          ltp: q.ltp,
          prevClose: prev,
          open: q.open > 0 ? q.open : prev,
          high: q.high || q.ltp,
          low: q.low || q.ltp,
          vwap: q.vwap || 0,
          volume: q.volume || 0,
          turnover: q.ltp * (q.volume || 0),
          oi,
          oiPrev,
          hasOI: oi > 0 && oiPrev > 0,
          changePct: prev ? ((q.ltp - prev) / prev) * 100 : 0,
        });
      }
    }
    return out;
  }, [quotes]);

  const scored = useMemo(() => {
    const maxTurn = Math.max(0, ...stocks.map((s) => s.turnover));
    const vols = stocks.map((s) => s.volume).filter((v) => v > 0).sort((a, b) => a - b);
    const medVol = vols.length ? vols[Math.floor(vols.length / 2)] : 0;
    return stocks.map((s) => scoreStock(s, maxTurn, medVol));
  }, [stocks]);

  const { bullStocks, bearStocks } = useMemo(() => {
    // pehle zyada rules pass (n/7), phir bada move
    const bull = scored.filter((s) => s.bullish).sort((a, b) => b.confluence - a.confluence || b.changePct - a.changePct);
    const bear = scored.filter((s) => !s.bullish).sort((a, b) => b.confluence - a.confluence || a.changePct - b.changePct);
    return { bullStocks: bull, bearStocks: bear };
  }, [scored]);

  const total = bullStocks.length + bearStocks.length;
  const bullPct = total ? Math.round((bullStocks.length / total) * 100) : 50;
  const live = total > 0;

  useEffect(() => {
    const w = wrapRef.current;
    const a = bullRef.current;
    const b = bearRef.current;
    if (!w || !a || !b) return;
    const measure = () => {
      const wr = w.getBoundingClientRect();
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      const next: Geo = { H: wr.height, b0: ar.top - wr.top + 8, b1: ar.bottom - wr.top - 8, r0: br.top - wr.top + 8, r1: br.bottom - wr.top - 8, mid: (ar.bottom + br.top) / 2 - wr.top };
      setGeo((g) => (g && Object.keys(next).every((k) => Math.abs((g as any)[k] - (next as any)[k]) < 0.6) ? g : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(w);
    ro.observe(a);
    ro.observe(b);
    return () => ro.disconnect();
  }, [live, bullStocks.length, bearStocks.length]);
  const selected = spotlight ? scored.find((s) => s.symbol === spotlight) ?? null : null; // popup live update hota rahe

  return (
    <div className="font-sans text-slate-100">
      {/* Top tally bar: 108 BULLISH ==== 105 BEARISH · 213 F&O */}
      <div className="mb-3 flex items-center gap-3 font-mono text-[10px] font-bold">
        <span className="shrink-0 text-emerald-400">{bullStocks.length} BULLISH</span>
        <div className="flex h-[3px] flex-1 overflow-hidden rounded-full bg-slate-800">
          <div style={{ width: `${bullPct}%`, background: 'linear-gradient(90deg,#059669,#10b981)' }} />
          <div className="flex-1" style={{ background: 'linear-gradient(90deg,#f43f5e,#be123c)' }} />
        </div>
        <span className="shrink-0 text-rose-400">
          {bearStocks.length} BEARISH <span className="font-normal text-slate-500">· {total} F&amp;O</span>
        </span>
      </div>

      {/* Main Split Matrix Layout */}
      <div className="flex flex-col items-stretch gap-0 md:flex-row">
        {/* Left: Money flow (sector inflow / outflow) */}
        <div className="w-full shrink-0 pb-3 md:w-80 md:pb-0 md:pr-1">
          <div className="md:sticky md:top-2">
            <MoneyFlowPanel stocks={stocks} />
          </div>
        </div>

        {/* Right: bullish half + bearish half (saare stocks) + beech me connectors */}
        <div ref={wrapRef} className="flex min-w-0 flex-1 flex-col md:flex-row">
          <div className="relative hidden w-14 shrink-0 md:block">
            <div className="absolute left-0 top-0">
              <MatrixConnectors geo={geo} nBull={bullStocks.length} nBear={bearStocks.length} />
            </div>
          </div>
          <div className="min-w-0 flex-1 space-y-2.5">
            {!live ? (
              <div className="rounded-lg border border-slate-800 bg-card/40 py-12 text-center text-sm text-slate-500">Upstox live quotes ka wait…</div>
            ) : (
              <>
                <MatrixHalf ref={bullRef} stocks={bullStocks} up onSelect={(s) => setSpotlight(s.symbol)} />
                <MatrixHalf ref={bearRef} stocks={bearStocks} up={false} onSelect={(s) => setSpotlight(s.symbol)} />
              </>
            )}
          </div>
        </div>
      </div>

      {selected && (
        <MatrixSpotlightModal
          stock={selected}
          onClose={() => setSpotlight(null)}
          onOpenChart={() => {
            openChart({ name: selected.name, symbol: selected.symbol });
            setSpotlight(null);
          }}
        />
      )}
    </div>
  );
};

export default MarketSectorFlow;
