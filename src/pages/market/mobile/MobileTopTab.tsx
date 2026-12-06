import { memo, useMemo, useState } from 'react';
import type { MarketFlow } from '@/features/market-flow/marketFlowModel';
import { BigCard, Funnel, MiniCard, SetupPair, type Side } from './mobileParts';

const PAGE = 30;
const SETUPS = 8;

const COPY: Record<Side, { arrow: string; title: string; setups: string; word: string }> = {
  bullish: { arrow: '▲', title: 'BULLISH', setups: 'BULLISH SETUPS', word: 'up' },
  bearish: { arrow: '▼', title: 'BEARISH', setups: 'BEARISH SETUPS', word: 'down' },
};

export const MobileTopTab = memo(function MobileTopTab({ flow, side }: { flow: MarketFlow; side: Side }) {
  const copy = COPY[side];
  const list = flow[side];
  const [limit, setLimit] = useState(PAGE);
  const shown = list.slice(0, limit);
  const g1 = shown.slice(0, 8);
  const g2 = shown.slice(8, 13);
  const g3 = shown.slice(13);
  const setups = useMemo(() => list.filter((s) => s.candles.length >= 2).slice(0, SETUPS), [list]);

  if (list.length === 0) {
    return (
      <>
        <header className={`mfm-sechead is-${side}`}>
          <h2>{copy.arrow} {copy.title}</h2>
          <span>CONTENDERS</span>
        </header>
        <p className="mfm-empty">None {copy.word} more than {flow.floorPct}%</p>
      </>
    );
  }

  return (
    <>
      <header className={`mfm-sechead is-${side}`}>
        <h2>{copy.arrow} {copy.title}</h2>
        <span>{list.length} CONTENDERS</span>
      </header>
      <Funnel side={side} />

      <div className="mfm-rank"><span>RANK 1–{g1.length}</span></div>
      <div className={`mfm-grid mfm-grid--4 is-${side}`}>
        {g1.map((s) => <MiniCard key={s.symbol} stock={s} />)}
      </div>

      {g2.length > 0 && (
        <>
          <div className="mfm-rank"><span>RANK 9–{8 + g2.length}</span></div>
          <div className={`mfm-grid mfm-grid--3 is-${side}`}>
            {g2.map((s) => <MiniCard key={s.symbol} stock={s} />)}
          </div>
        </>
      )}

      {g3.length > 0 && (
        <>
          <div className="mfm-rank"><span>RANK 14–{13 + g3.length}</span></div>
          <div className={`mfm-grid mfm-grid--2 is-${side}`}>
            {g3.map((s) => <MiniCard key={s.symbol} stock={s} showBuild />)}
          </div>
        </>
      )}

      {list.length > limit && (
        <button type="button" className="mfm-more" onClick={() => setLimit((n) => n + PAGE)}>
          Show more ({list.length - limit} left)
        </button>
      )}

      {setups.length > 0 && (
        <>
          <header className={`mfm-sechead is-${side}`}>
            <h2>{copy.arrow} {copy.setups}</h2>
            <span>{setups.length}</span>
          </header>
          {setups.map((s) => <SetupPair key={s.symbol} stock={s} side={side} />)}
        </>
      )}
    </>
  );
});

export { BigCard };
