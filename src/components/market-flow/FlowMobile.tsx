/**
 * FlowMobile — Order Block mobile scroll UX
 * MARKET: overview → SETUPS → SECTORS (2-col bars)
 * FLOW: fan/gate slot
 * ▲/▼ TOP: funnel + ranked contenders + detail sheet
 */
import React, { useMemo, useState } from 'react';
import type { FlowStock, FlowSectorRow } from './flowModel';
import { fmtPct, fmtPrice } from './flowModel';

type Tab = 'market' | 'flow' | 'bull' | 'bear';

function Funnel({ side, count }: { side: 'bull' | 'bear'; count: number }) {
  const color = side === 'bull' ? '#22c55e' : '#f43f5e';
  const lines = 16;
  return (
    <svg viewBox="0 0 320 78" className="w-full h-[78px]">
      <rect x="36" y="6" width="248" height="5" rx="2" fill={color} opacity="0.9" />
      {Array.from({ length: lines }).map((_, i) => {
        const t = i / (lines - 1);
        const x0 = 36 + t * 248;
        const x1 = 16 + t * 288;
        return (
          <path
            key={i}
            d={`M ${x0} 12 C ${x0} 30 ${x1} 52 ${x1} 76`}
            fill="none"
            stroke={color}
            strokeWidth="0.85"
            opacity={0.22 + t * 0.4}
          />
        );
      })}
    </svg>
  );
}

/** MARKET top: bull vs bear distribution strip */
function MarketOverview({ bull, bear }: { bull: number; bear: number }) {
  const total = Math.max(1, bull + bear);
  const dots = 40;
  return (
    <div className="rounded-xl border border-slate-800 bg-[#0a101c] p-3">
      <div className="flex items-center justify-between text-[10px] font-bold mb-2">
        <span className="text-slate-400">MARKET · STOCKS</span>
        <span className="flex gap-3">
          <span className="text-emerald-400">▲ BULLISH {bull}</span>
          <span className="text-rose-400">▼ BEARISH {bear}</span>
        </span>
      </div>
      <div className="relative h-[56px] flex items-center">
        <div className="absolute left-0 right-0 top-1/2 h-px bg-slate-700" />
        <div className="flex flex-wrap gap-[3px] content-center w-full px-1">
          {Array.from({ length: dots }).map((_, i) => {
            const bullishDot = i / dots < bull / total;
            return (
              <span
                key={i}
                className="w-[5px] h-[5px] rounded-full"
                style={{
                  background: bullishDot ? '#22c55e' : '#f43f5e',
                  opacity: 0.35 + (i % 5) * 0.1,
                  transform: `translateY(${bullishDot ? -6 - (i % 4) * 3 : 6 + (i % 4) * 3}px)`,
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function SetupChip({ item, side }: { item: FlowStock; side: 'bull' | 'bear' }) {
  const up = side === 'bull';
  const accent = up ? '#22c55e' : '#f43f5e';
  return (
    <div
      className="rounded-xl border px-2 py-2 min-w-0"
      style={{ borderColor: `${accent}55`, background: `${accent}14` }}
    >
      <div className="text-[11px] font-bold text-white truncate">{item.symbol}</div>
      <div className="text-[10px] font-semibold tabular-nums" style={{ color: accent }}>
        {fmtPct(item.changePct)}
      </div>
    </div>
  );
}

function SectorCard({ row }: { row: FlowSectorRow }) {
  const pct = row.pct ?? 0;
  const up = pct >= 0;
  const color = up ? '#22c55e' : '#f43f5e';
  // segment bar: 12 cells proportional green/red
  const cells = 12;
  const pos = Math.round(Math.min(cells, (Math.abs(pct) / 3) * cells));
  return (
    <div className="rounded-lg border border-slate-800 bg-[#0a101c] px-2 py-1.5">
      <div className="flex items-center justify-between gap-1 mb-1">
        <span className="text-[10px] font-semibold text-slate-300 truncate">
          {row.name.length > 12 ? row.name.slice(0, 11) + '…' : row.name}
        </span>
        <span className="text-[10px] font-bold tabular-nums" style={{ color }}>
          {row.pct == null ? '—' : fmtPct(pct)}
        </span>
      </div>
      <div className="flex gap-[2px]">
        {Array.from({ length: cells }).map((_, i) => {
          const filled = up ? i < pos : i >= cells - pos;
          return (
            <div
              key={i}
              className="h-[6px] flex-1 rounded-[1px]"
              style={{ background: filled ? color : '#1e293b' }}
            />
          );
        })}
      </div>
    </div>
  );
}

function ContenderCard({
  item,
  side,
  onOpen,
}: {
  item: FlowStock;
  side: 'bull' | 'bear';
  onOpen: () => void;
}) {
  const up = side === 'bull';
  const accent = up ? '#22c55e' : '#f43f5e';
  const bu =
    item.buildup && item.buildup !== 'Neutral'
      ? item.buildup
      : up
        ? 'LONG BUILD-UP'
        : 'SHORT BUILD-UP';
  return (
    <button
      type="button"
      onClick={onOpen}
      className="rounded-xl border text-left p-2 min-w-0"
      style={{
        borderColor: `${accent}55`,
        background: `linear-gradient(160deg, ${accent}18, #0a101c 55%)`,
      }}
    >
      <div className="flex justify-between gap-1">
        <span className="text-[12px] font-bold text-white truncate">{item.symbol}</span>
        <span className="text-[12px] font-black tabular-nums" style={{ color: accent }}>
          {fmtPct(item.changePct)}
        </span>
      </div>
      <div
        className="mt-1 inline-block text-[8px] font-extrabold tracking-wide px-1.5 py-0.5 rounded"
        style={{ background: `${accent}22`, color: accent }}
      >
        {bu.toUpperCase()}
      </div>
      <div className="mt-2 h-7 flex items-end gap-px">
        {Array.from({ length: 14 }).map((_, i) => {
          const h = 8 + Math.abs(Math.sin(i * 0.9 + item.changePct)) * 14;
          return (
            <div
              key={i}
              className="flex-1 rounded-[1px]"
              style={{ height: `${Math.min(26, h)}px`, background: i > 9 ? accent : `${accent}66` }}
            />
          );
        })}
      </div>
    </button>
  );
}

function DetailSheet({
  item,
  side,
  onClose,
}: {
  item: FlowStock;
  side: 'bull' | 'bear';
  onClose: () => void;
}) {
  const up = side === 'bull';
  const accent = up ? '#22c55e' : '#f43f5e';
  const s1 = item.low > 0 ? item.low : item.ltp * 0.985;
  const s2 = item.low > 0 ? item.low * 0.995 : item.ltp * 0.97;
  const r1 = item.high > 0 ? item.high : item.ltp * 1.015;
  const r2 = item.high > 0 ? item.high * 1.005 : item.ltp * 1.03;
  const zLo = Math.min(item.ltp, item.open || item.ltp) * 0.997;
  const zHi = Math.max(item.ltp, item.open || item.ltp) * 1.003;
  const bu =
    item.buildup && item.buildup !== 'Neutral'
      ? item.buildup
      : up
        ? 'LONG BUILD-UP'
        : 'SHORT BUILD-UP';
  const pts: string[] = [];
  for (let i = 0; i < 24; i++) {
    const t = i / 23;
    const y = 42 - (item.changePct * t + Math.sin(i * 0.7) * 3) * 2.1;
    pts.push(`${10 + t * 220},${Math.max(8, Math.min(72, y))}`);
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl border overflow-hidden max-h-[85vh] overflow-y-auto"
        style={{ borderColor: `${accent}66`, background: `radial-gradient(ellipse at top, ${accent}25, #0a0f18 45%)` }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-3 pt-3">
          <span className="text-[11px] font-black px-2.5 py-1 rounded-md text-black" style={{ background: accent }}>
            {up ? 'BULLISH' : 'BEARISH'}
          </span>
          <button type="button" className="text-slate-400 px-2" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="px-3 mt-1 text-[15px] font-bold text-white">{item.symbol}</div>
        <div className="px-3 text-[11px] text-slate-400">{item.name}</div>
        <div className="px-3 text-[22px] font-black" style={{ color: accent }}>
          {fmtPct(item.changePct)}{' '}
          <span className="text-[13px] text-slate-300">₹{fmtPrice(item.ltp)}</span>
        </div>
        <div className="mx-3 mt-2 rounded-xl border border-white/10 bg-black/30 p-2">
          <svg viewBox="0 0 240 80" className="w-full h-[96px]">
            <polyline fill="none" stroke={accent} strokeWidth="1.5" points={pts.join(' ')} />
            <text x="198" y="16" fill="#eab308" fontSize="9" fontWeight="700">R2</text>
            <text x="198" y="28" fill="#eab308" fontSize="9" fontWeight="700">R1</text>
            <text x="198" y="48" fill="#38bdf8" fontSize="9" fontWeight="700">Z</text>
            <text x="198" y="60" fill="#f97316" fontSize="9" fontWeight="700">S1</text>
          </svg>
          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded" style={{ background: `${accent}33`, color: accent }}>
            {bu.toUpperCase()}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2 px-3 py-3 text-[10px]">
          <div>
            <div className="text-slate-500 uppercase">Support</div>
            <div className="text-slate-100 font-semibold">{fmtPrice(s1)}</div>
            <div className="text-slate-500">S2 {fmtPrice(s2)}</div>
          </div>
          <div className="text-center">
            <div className="text-slate-500 uppercase">Zone</div>
            <div className="text-slate-100 font-semibold text-[9px]">{fmtPrice(zLo)}–{fmtPrice(zHi)}</div>
          </div>
          <div className="text-right">
            <div className="text-slate-500 uppercase">Resist</div>
            <div className="text-slate-100 font-semibold">{fmtPrice(r1)}</div>
            <div className="text-slate-500">R2 {fmtPrice(r2)}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FlowMobile({
  bullish,
  bearish,
  sectors,
  onOpenChart,
  flowSlot,
}: {
  bullish: FlowStock[];
  bearish: FlowStock[];
  sectors: FlowSectorRow[];
  onOpenChart: (symbol: string) => void;
  flowSlot?: React.ReactNode;
}) {
  const [tab, setTab] = useState<Tab>('market');
  const [detail, setDetail] = useState<{ item: FlowStock; side: 'bull' | 'bear' } | null>(null);

  const setupBull = bullish.slice(0, 3);
  const setupBear = bearish.slice(0, 3);
  const topList = tab === 'bear' ? bearish : bullish;
  const topSide = tab === 'bear' ? 'bear' : 'bull';
  const topCards = useMemo(() => topList.slice(0, 16), [topList]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#070c14] text-slate-200">
      <div className="flex items-center gap-0.5 px-1.5 pt-2 pb-1 border-b border-slate-800/80 shrink-0">
        {(
          [
            ['market', 'MARKET'],
            ['flow', 'FLOW'],
            ['bull', '▲ TOP'],
            ['bear', '▼ TOP'],
          ] as const
        ).map(([id, label]) => {
          const active = tab === id;
          const color =
            id === 'bear' ? 'text-rose-400' : id === 'bull' ? 'text-emerald-400' : 'text-slate-100';
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex-1 py-2 text-[10px] font-bold rounded-lg ${active ? 'bg-slate-800 ' + color : 'text-slate-500'}`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {tab === 'flow' ? (
        <div className="flex-1 min-h-0 overflow-hidden">{flowSlot}</div>
      ) : tab === 'market' ? (
        <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-4">
          <MarketOverview bull={bullish.length} bear={bearish.length} />

          <section>
            <div className="text-[12px] font-bold text-slate-300 tracking-wide mb-2">SETUPS</div>
            <div className="grid grid-cols-3 gap-2 mb-2">
              {setupBull.map((it) => (
                <button key={it.symbol} type="button" onClick={() => setDetail({ item: it, side: 'bull' })} className="text-left">
                  <SetupChip item={it} side="bull" />
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {setupBear.map((it) => (
                <button key={it.symbol} type="button" onClick={() => setDetail({ item: it, side: 'bear' })} className="text-left">
                  <SetupChip item={it} side="bear" />
                </button>
              ))}
            </div>
          </section>

          <section className="pb-6">
            <div className="text-[12px] font-bold text-slate-300 tracking-wide mb-2">SECTORS</div>
            <div className="grid grid-cols-2 gap-2">
              {sectors.map((s) => (
                <SectorCard key={s.id} row={s} />
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="px-2 pt-2">
            <div className={`text-[11px] font-bold ${topSide === 'bull' ? 'text-emerald-400' : 'text-rose-400'}`}>
              {topSide === 'bull' ? '▲ BULLISH' : '▼ BEARISH'} CONTENDERS
            </div>
            <Funnel side={topSide} count={topList.length} />
          </div>
          <div className="px-2 text-[10px] text-slate-500 font-semibold mb-1">RANK</div>
          <div className="grid grid-cols-2 gap-2 px-2 pb-8">
            {topCards.map((it) => (
              <ContenderCard
                key={it.symbol}
                item={it}
                side={topSide}
                onOpen={() => setDetail({ item: it, side: topSide })}
              />
            ))}
          </div>
        </div>
      )}

      {detail && (
        <DetailSheet
          item={detail.item}
          side={detail.side}
          onClose={() => {
            onOpenChart(detail.item.symbol);
            setDetail(null);
          }}
        />
      )}
    </div>
  );
}

export default FlowMobile;
