import { memo } from 'react';
import { SymbolMark } from '@/components/common/SymbolMark';
import { useMarketStore } from '@/store/useMarketStore';
import { fmtPrice } from '@/utils/formatters';
import { buildUpText, ChangeText, signedText, Spark, toneOf } from '@/features/market-flow/FlowParts';
import { levelText, type FlowCheck, type FlowStock } from '@/features/market-flow/marketFlowModel';

export type Side = 'bullish' | 'bearish';

/** Card / chip par tap -> us stock ka chart khulta hai (Intraday tab jaisa). */
export function openStock(stock: Pick<FlowStock, 'symbol' | 'name'>) {
  useMarketStore.getState().openChart({ name: stock.name || stock.symbol, symbol: stock.symbol, exchange: 'NSE' });
}

/* ------------------------------------------------------------------ */
/* Option-chain ladder: put OI (left, green) vs call OI (right, red)   */
/* ------------------------------------------------------------------ */
const Ladder = memo(function Ladder({ stock }: { stock: FlowStock }) {
  const rows = stock.profile
    .slice()
    .sort((a, b) => Math.abs(a.strike - stock.spot) - Math.abs(b.strike - stock.spot))
    .slice(0, 14)
    .sort((a, b) => b.strike - a.strike);
  if (rows.length === 0) return null;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.put, r.call)));
  const h = 40 / rows.length;
  return (
    <svg className="mfm-ladder" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      {rows.map((r, i) => (
        <g key={r.strike}>
          <rect className="is-put" x={0} y={i * h + 0.4} width={(r.put / max) * 100} height={Math.max(0.6, h - 0.8)} />
          <rect
            className="is-call"
            x={100 - (r.call / max) * 100}
            y={i * h + 0.4}
            width={(r.call / max) * 100}
            height={Math.max(0.6, h - 0.8)}
          />
        </g>
      ))}
    </svg>
  );
});

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */
export const Chip = memo(function Chip({ stock }: { stock: FlowStock }) {
  return (
    <button type="button" className={`mfm-chip ${toneOf(stock)}`} onClick={() => openStock(stock)} aria-label={`Open chart for ${stock.symbol}`}>
      <span className="mfm-chip__logo">
        <SymbolMark symbol={stock.symbol} kind={stock.kind} size={22} showTitle={false} className="mf-logo" />
      </span>
      <span className="mfm-chip__txt">
        <b>{stock.symbol}</b>
        <ChangeText value={stock.changePct} />
      </span>
    </button>
  );
});

export const MiniCard = memo(function MiniCard({ stock, wide = false, showBuild = false }: { stock: FlowStock; wide?: boolean; showBuild?: boolean }) {
  return (
    <button
      type="button"
      className={`mfm-mini ${toneOf(stock)}${wide ? ' is-wide' : ''}`}
      onClick={() => openStock(stock)}
      aria-label={`Open chart for ${stock.symbol}`}
    >
      <Ladder stock={stock} />
      <span className="mfm-mini__head">
        <SymbolMark symbol={stock.symbol} kind={stock.kind} size={wide ? 24 : 16} showTitle={false} className="mf-logo" />
        <b className="mfm-mini__sym">{stock.symbol}</b>
      </span>
      <ChangeText value={stock.changePct} className="mfm-mini__pct" />
      {showBuild && <span className="mfm-mini__tag">{buildUpText(stock)}</span>}
    </button>
  );
});

function Ring({ checks }: { checks: FlowCheck[] }) {
  const counted = checks.filter((c) => c.pass != null).length;
  const held = checks.filter((c) => c.pass).length;
  const r = 15;
  const c = 2 * Math.PI * r;
  const frac = counted ? held / counted : 0;
  return (
    <span className="mfm-ring" role="img" aria-label={counted ? `Conviction ${held} of ${counted}` : 'Conviction not measured yet'}>
      <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
        <circle className="mfm-ring__bg" cx="20" cy="20" r={r} />
        <circle className="mfm-ring__fg" cx="20" cy="20" r={r} strokeDasharray={`${c * frac} ${c}`} transform="rotate(-90 20 20)" />
      </svg>
      <b>{counted ? `${held}/${counted}` : '–'}</b>
    </span>
  );
}

function LevelBar({ stock, price }: { stock: FlowStock; price: number }) {
  if (!stock.support || !stock.resistance) return null;
  const lo = stock.support.strike;
  const hi = stock.resistance.strike;
  if (!(hi > lo)) return null;
  const at = (v: number) => `${Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 100}%`;
  return (
    <div className="mfm-lvlbar" aria-hidden="true">
      {stock.zone && <i className="mfm-lvlbar__zone" style={{ left: at(stock.zone.low), width: `calc(${at(stock.zone.high)} - ${at(stock.zone.low)})` }} />}
      <i className="mfm-lvlbar__now" style={{ left: at(price) }} />
    </div>
  );
}

/** Bada card: badge, conviction ring, price, chart, Support / Zone / Resistance. */
export const BigCard = memo(function BigCard({ stock, side }: { stock: FlowStock; side: Side }) {
  const price = stock.fut?.price ?? stock.spot;
  return (
    <article className={`mfm-big ${toneOf(stock)}`}>
      <button type="button" className="mfm-big__top" onClick={() => openStock(stock)} aria-label={`Open chart for ${stock.symbol}`}>
        <SymbolMark symbol={stock.symbol} kind={stock.kind} size={34} showTitle={false} className="mf-logo" />
        <span className="mfm-big__name">
          <b>{stock.symbol}</b>
          <small>{stock.sectorLabel}</small>
        </span>
      </button>
      <div className="mfm-big__row">
        <span className={`mfm-badge is-${side}`}>{side === 'bullish' ? 'BULLISH' : 'BEARISH'}</span>
        <Ring checks={stock.checks} />
      </div>
      <div className="mfm-big__fig">
        <ChangeText value={stock.changePct} className="mfm-big__pct" />
        <span className="mfm-big__price">
          ₹{fmtPrice(price)} <em className={`is-${side}`}>{signedText(stock.fut?.priceChange)}</em>
        </span>
      </div>
      <div className="mfm-big__chart">
        <span className={`mfm-big__tag is-${side}`}>{buildUpText(stock)}</span>
        <Spark stock={stock} width={300} height={120} base zone fluid />
      </div>
      <dl className="mfm-lv">
        <div>
          <dt>Support</dt>
          <dd className="is-warn">{stock.support ? levelText(stock.support.strike) : '—'}</dd>
        </div>
        <div>
          <dt>Zone</dt>
          <dd>{stock.zone ? `${fmtPrice(stock.zone.low)}–${fmtPrice(stock.zone.high)}` : '—'}</dd>
        </div>
        <div>
          <dt>Resistance</dt>
          <dd className="is-up">{stock.resistance ? levelText(stock.resistance.strike) : '—'}</dd>
        </div>
      </dl>
      <LevelBar stock={stock} price={price} />
    </article>
  );
});

/** Strip card + chhota connector + bada card (screenshots wala pair). */
export const SetupPair = memo(function SetupPair({ stock, side }: { stock: FlowStock; side: Side }) {
  return (
    <div className="mfm-pair">
      <MiniCard stock={stock} wide />
      <i className="mfm-pair__link" aria-hidden="true" />
      <BigCard stock={stock} side={side} />
    </div>
  );
});

/** Sirf sajawat: upar se neeche girti curves. Animation nahi, to halka. */
export const Funnel = memo(function Funnel({ side }: { side: Side }) {
  const paths: string[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const x0 = 25 + (i / (n - 1)) * 250;
    const x1 = 6 + ((i * 7) % n) * (288 / n);
    paths.push(`M${x0.toFixed(1)},4 C${x0.toFixed(1)},34 ${x1.toFixed(1)},40 ${x1.toFixed(1)},70`);
  }
  return (
    <svg className={`mfm-funnel is-${side}`} viewBox="0 0 300 72" preserveAspectRatio="none" aria-hidden="true">
      <line x1="25" x2="275" y1="4" y2="4" className="mfm-funnel__bar" />
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
});
