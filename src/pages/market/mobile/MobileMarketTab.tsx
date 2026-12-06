import { memo, useMemo } from 'react';
import { pctText } from '@/features/market-flow/FlowParts';
import type { MarketFlow } from '@/features/market-flow/marketFlowModel';
import type { FlowUniverse } from '@/features/market-flow/nifty50';
import { Chip } from './mobileParts';

const REACH: Record<MarketFlow['window'], number> = { day: 5, '1h': 1.5, '15m': 0.6 };
const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });

/** Har stock ek dot: x = % move, upar-upar stack. 200 se kam circles -> halka. */
const Spread = memo(function Spread({ flow }: { flow: MarketFlow }) {
  const reach = REACH[flow.window];
  const W = 320;
  const H = 120;
  const dots = useMemo(() => {
    const bins = new Map<number, number>();
    const out: Array<{ x: number; y: number; tone: string; key: string }> = [];
    for (const s of flow.stocks) {
      if (s.changePct == null) continue;
      const clamped = Math.max(-reach, Math.min(reach, s.changePct));
      const x = ((clamped + reach) / (reach * 2)) * (W - 16) + 8;
      const bin = Math.round(x / 5);
      const level = bins.get(bin) ?? 0;
      bins.set(bin, level + 1);
      if (level > 16) continue;
      const tone = s.side === 'bullish' ? 'is-up' : s.side === 'bearish' ? 'is-down' : 'is-flat';
      out.push({ x: bin * 5, y: H / 2 - 4 - level * 5, tone, key: s.symbol });
    }
    return out;
  }, [flow.stocks, reach]);
  return (
    <svg className="mfm-spread" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img"
      aria-label={`${flow.bullish.length} bullish, ${flow.bearish.length} bearish, ${flow.rangebound.length} flat`}>
      <line x1="8" x2={W - 8} y1={H / 2} y2={H / 2} className="mfm-spread__axis" />
      <line x1={W / 2} x2={W / 2} y1="6" y2={H - 6} className="mfm-spread__mid" />
      {dots.map((d) => (
        <circle key={d.key} className={d.tone} cx={d.x} cy={d.y} r="2" />
      ))}
      <text x="8" y={H - 4} className="mfm-spread__lbl">−{reach}%</text>
      <text x={W / 2} y={H - 4} className="mfm-spread__lbl" textAnchor="middle">0</text>
      <text x={W - 8} y={H - 4} className="mfm-spread__lbl" textAnchor="end">+{reach}%</text>
    </svg>
  );
});

export const MobileMarketTab = memo(function MobileMarketTab({ flow, scope }: { flow: MarketFlow; scope: FlowUniverse }) {
  const asOf = flow.asOf ? clock.format(flow.asOf) : '';
  const total = flow.bullish.length + flow.bearish.length + flow.rangebound.length;
  const sectors = flow.sectors.filter((s) => s.changePct != null);
  return (
    <>
      <header className="mfm-sechead">
        <h2>MARKET</h2>
        <span>{scope === 'nifty50' ? 'NIFTY 50' : 'F&O'} STOCKS{asOf ? ` · AS OF ${asOf}` : ''}</span>
      </header>

      <section className="mfm-card mfm-spreadcard" aria-label="Spread of moves">
        <div className="mfm-spreadcard__side">
          <span className="is-up">▲ BULLISH</span>
          <b className="is-up">{flow.bullish.length}</b>
          <span className="is-down">▼ BEARISH</span>
          <b className="is-down">{flow.bearish.length}</b>
          <small>{flow.rangebound.length} flat · {total} total</small>
        </div>
        <Spread flow={flow} />
      </section>

      <header className="mfm-sechead mfm-sechead--sub">
        <h2>SETUPS</h2>
      </header>
      <section className="mfm-chips" aria-label="Top setups">
        {flow.bullish.slice(0, 3).map((s) => (
          <Chip key={s.symbol} stock={s} />
        ))}
        {flow.bearish.slice(0, 3).map((s) => (
          <Chip key={s.symbol} stock={s} />
        ))}
        {flow.bullish.length === 0 && flow.bearish.length === 0 && <p className="mfm-empty">No setups yet</p>}
      </section>

      <header className="mfm-sechead mfm-sechead--sub">
        <h2>SECTORS</h2>
        <span>median move</span>
      </header>
      <section className="mfm-sectors" aria-label="Sectors, leader to laggard">
        {sectors.map((s) => {
          const tone = (s.changePct ?? 0) > 0.0049 ? 'is-up' : (s.changePct ?? 0) < -0.0049 ? 'is-down' : 'is-flat';
          const segs = [
            ...Array.from({ length: s.bullish }, () => 'is-up'),
            ...Array.from({ length: s.rangebound + s.unread }, () => 'is-flat'),
            ...Array.from({ length: s.bearish }, () => 'is-down'),
          ].slice(0, 20);
          return (
            <div className="mfm-sector" key={s.id}>
              <div className="mfm-sector__row">
                <span className="mfm-sector__name">{s.label}</span>
                <span className={`mfm-sector__pct ${tone}`}>{pctText(s.changePct)}</span>
              </div>
              <div className="mfm-sector__bar" aria-hidden="true">
                {segs.map((t, i) => (
                  <i key={i} className={t} />
                ))}
              </div>
            </div>
          );
        })}
        {sectors.length === 0 && <p className="mfm-empty">Sectors not measured yet</p>}
      </section>
    </>
  );
});
