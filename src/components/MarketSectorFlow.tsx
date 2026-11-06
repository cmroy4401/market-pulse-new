/**
 * MARKET TAB — ORDER-BLOCK SPLIT MATRIX (live Upstox)
 * Drop-in replacement for src/components/MarketSectorFlow.tsx  (same export: MarketSectorFlow)
 *
 * Design: tumhare diye "Institutional Order-Block Split Matrix" code wala.
 * Data: koi mock/demo nahi — sab kuch useMarketStore ke live quotes se.
 * Upstox feed me bid/ask depth nahi aata, isliye depth bars ki jagah live "pressure bars":
 *   MOVE / VWAP / RANGE / OI / VOLUME / GAP / FROM OPEN  (green = bullish evidence, red = bearish evidence)
 */
import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Layers, Sparkles, TrendingDown, TrendingUp, X, XCircle, Zap } from 'lucide-react';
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

const PER_SIDE = 12; // har side me top 12 (3 bade + 9 chhote), design jaisa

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

function OIBadge({ kind }: { kind: OIClass | null }) {
  if (!kind) return <span className="rounded border border-slate-700 px-1 text-[8px] font-mono font-bold tracking-wider text-slate-500">NO OI</span>;
  return <span className={`rounded border px-1 text-[8px] font-mono font-bold tracking-wider ${OI_CFG[kind]}`}>{kind}</span>;
}

/** depth bars ki jagah live pressure bars: left green = bullish evidence, right red = bearish evidence */
function PressureBars({ rows, only, h = 2.5, labels }: { rows: Row[]; only?: number[]; h?: number; labels?: boolean }) {
  const list = only ? only.map((i) => rows[i]) : rows;
  return (
    <div className="flex flex-col gap-[1.5px]">
      {list.map((r) => (
        <div key={r.label} className="flex items-center gap-1">
          <div className="flex flex-1 items-center gap-[1px]" style={{ height: h }}>
            <div className="flex h-full flex-1 justify-end">
              <div className="h-full rounded-xs bg-emerald-500" style={{ width: `${r.bull * 100}%` }} />
            </div>
            <div className="flex h-full flex-1">
              <div className="h-full rounded-xs bg-rose-500" style={{ width: `${r.bear * 100}%` }} />
            </div>
          </div>
          {labels && <span className="w-[54px] shrink-0 text-right font-mono text-[8px] font-bold tracking-wide text-slate-400">{r.label}</span>}
        </div>
      ))}
    </div>
  );
}

function MatrixCell({ stock, big, onClick }: { stock: MatrixStock; big?: boolean; onClick: () => void }) {
  const up = stock.changePct >= 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${stock.symbol} ${pctTxt(stock.changePct)}`}
      className={`group relative w-full overflow-hidden rounded border text-left transition-all duration-150 ${big ? 'p-2' : 'p-1.5'} ${
        up
          ? 'border-emerald-500/25 bg-emerald-500/5 hover:border-emerald-500 hover:bg-emerald-500/10'
          : 'border-rose-500/25 bg-rose-500/5 hover:border-rose-500 hover:bg-rose-500/10'
      }`}
    >
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0">
          <div className={`truncate font-mono font-bold leading-tight text-white group-hover:text-primary ${big ? 'text-xs' : 'text-[10px]'}`}>{stock.symbol}</div>
          <div className={`font-mono font-semibold ${big ? 'text-[10px]' : 'text-[9px]'} ${up ? 'text-emerald-400' : 'text-rose-400'}`}>{pctTxt(stock.changePct)}</div>
        </div>
        <span className="font-mono text-[8px] font-semibold text-slate-400">{stock.confluence}/7</span>
      </div>

      <div className="mt-1">
        <PressureBars rows={stock.rows} only={big ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 4]} h={big ? 3 : 2.5} />
      </div>

      {big && (
        <div className="mt-1.5 flex items-center justify-between border-t border-slate-700/50 pt-1">
          <OIBadge kind={stock.oiClass} />
          <span className="font-mono text-[9px] font-bold text-white">₹{stock.ltp.toFixed(2)}</span>
        </div>
      )}
    </button>
  );
}

function MatrixHalf({ stocks, up, onSelect }: { stocks: MatrixStock[]; up: boolean; onSelect: (s: MatrixStock) => void }) {
  const featured = stocks.slice(0, 3);
  const rest = stocks.slice(featured.length);
  return (
    <div className={`rounded-lg border bg-card/40 p-2 transition-all ${up ? 'border-emerald-500/20' : 'border-rose-500/20'}`}>
      {stocks.length === 0 ? (
        <div className="py-6 text-center font-mono text-[10px] text-slate-500">Is side me abhi koi stock nahi</div>
      ) : (
        <div className="flex flex-col-reverse gap-1.5 md:flex-row">
          <div className="grid flex-1 grid-cols-3 content-start gap-1.5 md:grid-cols-5">
            {rest.map((s) => (
              <MatrixCell key={s.symbol} stock={s} onClick={() => onSelect(s)} />
            ))}
          </div>
          <div className="flex w-full shrink-0 flex-row gap-1.5 md:w-[26%] md:flex-col">
            {featured.map((s) => (
              <div key={s.symbol} className="min-w-0 flex-1">
                <MatrixCell stock={s} big onClick={() => onSelect(s)} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function MatrixConnectors({ nBull, nBear }: { nBull: number; nBear: number }) {
  const lines = (n: number, top: boolean) =>
    Array.from({ length: Math.min(24, n) }).map((_, i, arr) => {
      const y = top ? 6 + (i / arr.length) * 42 : 52 + (i / arr.length) * 42;
      return (
        <path
          key={`${top}-${i}`}
          d={`M 0,50 C 42,50 54,${y} 100,${y}`}
          fill="none"
          stroke={top ? '#10b981' : '#f43f5e'}
          strokeOpacity={0.4}
          strokeWidth="0.8"
          vectorEffect="non-scaling-stroke"
        />
      );
    });
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full select-none text-slate-300" aria-hidden="true">
      {lines(nBull, true)}
      {lines(nBear, false)}
      <circle cx="2" cy="50" r="2.5" fill="currentColor" opacity={0.8} />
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
          <PressureBars rows={stock.rows} h={5} labels />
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
    const bull = scored.filter((s) => s.bullish).sort((a, b) => b.score - a.score || b.changePct - a.changePct);
    const bear = scored.filter((s) => !s.bullish).sort((a, b) => b.score - a.score || a.changePct - b.changePct);
    return { bullStocks: bull, bearStocks: bear };
  }, [scored]);

  const total = bullStocks.length + bearStocks.length;
  const bullPct = total ? Math.round((bullStocks.length / total) * 100) : 50;
  const live = total > 0;
  const selected = spotlight ? scored.find((s) => s.symbol === spotlight) ?? null : null; // popup live update hota rahe

  return (
    <div className="font-sans text-slate-100">
      {/* Top Header */}
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div>
          <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            <Layers className="h-3 w-3 text-primary" />
            OrderBlock Terminal / Matrix Engine
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">Institutional Order-Block Split Matrix</h1>
        </div>

        <div className="flex items-center gap-2 font-mono text-[10px]">
          <span className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 font-bold ${live ? 'bg-emerald-500/10 text-emerald-400' : 'bg-slate-700/40 text-slate-400'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${live ? 'animate-pulse bg-emerald-500' : 'bg-slate-500'}`} />
            {live ? 'LIVE SCANNER' : 'WAITING'}
          </span>
          <span className="border-l border-slate-800 pl-2 text-slate-400">{total} F&amp;O Universe</span>
        </div>
      </header>

      {/* Main Split Matrix Layout */}
      <div className="flex flex-col items-stretch gap-0 md:flex-row">
        {/* Left Column: Tally Banner & Instructions */}
        <div className="flex w-full shrink-0 flex-col gap-3 pb-3 md:w-56 md:pb-0">
          <div className="rounded-lg border border-slate-800 bg-card/60 p-3.5 shadow-xs">
            <div className="flex items-baseline justify-between font-mono">
              <div>
                <div className="text-[9px] font-bold tracking-widest text-emerald-400">● BULLISH</div>
                <div className="text-3xl font-extrabold tabular-nums text-emerald-400">{bullStocks.length}</div>
              </div>
              <div className="text-right">
                <div className="text-[9px] font-bold tracking-widest text-rose-400">BEARISH ●</div>
                <div className="text-3xl font-extrabold tabular-nums text-rose-400">{bearStocks.length}</div>
              </div>
            </div>

            <div className="mt-2.5 flex h-2 overflow-hidden rounded-full bg-slate-800">
              <div className="bg-emerald-500 transition-all duration-300" style={{ width: `${bullPct}%` }} />
              <div className="flex-1 bg-rose-500 transition-all duration-300" />
            </div>

            <div className="mt-2 flex justify-between font-mono text-[9px] text-slate-400">
              <span>{bullPct}% Bullish Ratio</span>
              <span>{100 - bullPct}% Bearish Ratio</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-card/40 p-3 font-mono text-[10px] leading-relaxed text-slate-400">
            <div className="mb-1 flex items-center gap-1 font-bold text-slate-100">
              <Sparkles className="h-3 w-3 text-primary" /> Matrix Architecture
            </div>
            <p>
              • <strong className="text-slate-200">Pressure bars</strong> = live evidence: <span className="text-emerald-400">green</span> bullish / <span className="text-rose-400">red</span> bearish (MOVE, VWAP, RANGE, OI, VOLUME).
            </p>
            <p className="mt-1">
              • <strong className="text-slate-200">Large cards</strong> = Highest live-score setups.
            </p>
            <p className="mt-1">
              • <strong className="text-slate-200">Click card</strong> = rules, levels aur chart.
            </p>
          </div>
        </div>

        {/* Center: Bezier Flow Ribbon Connectors */}
        <div className="hidden w-14 shrink-0 md:block">
          <MatrixConnectors nBull={bullStocks.length} nBear={bearStocks.length} />
        </div>

        {/* Right Area: Top Bullish Half + Bottom Bearish Half */}
        <div className="min-w-0 flex-1 space-y-2.5">
          {!live ? (
            <div className="rounded-lg border border-slate-800 bg-card/40 py-12 text-center text-sm text-slate-500">Upstox live quotes ka wait…</div>
          ) : (
            <>
              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-bold text-emerald-400">
                  <span className="flex items-center gap-1">
                    <TrendingUp className="h-3.5 w-3.5" /> BULLISH ORDER BLOCKS ({bullStocks.length})
                  </span>
                  <span className="text-[9px] font-normal text-slate-500">Order flow accumulation</span>
                </div>
                <MatrixHalf stocks={bullStocks.slice(0, PER_SIDE)} up onSelect={(s) => setSpotlight(s.symbol)} />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-bold text-rose-400">
                  <span className="flex items-center gap-1">
                    <TrendingDown className="h-3.5 w-3.5" /> BEARISH ORDER BLOCKS ({bearStocks.length})
                  </span>
                  <span className="text-[9px] font-normal text-slate-500">Order flow distribution</span>
                </div>
                <MatrixHalf stocks={bearStocks.slice(0, PER_SIDE)} up={false} onSelect={(s) => setSpotlight(s.symbol)} />
              </div>
            </>
          )}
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
