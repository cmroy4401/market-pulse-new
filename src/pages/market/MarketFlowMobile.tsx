import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageBar } from '@/components/chrome/PageBar';
import { SymbolMark } from '@/components/common/SymbolMark';
import { buildUpText, ChangeText } from '@/features/market-flow/FlowParts';
import { ORDER_FLOW_BRAND, type MarketFlowViewProps } from './MarketFlowPage';
import { MobileMarketTab } from './mobile/MobileMarketTab';
import { MobileTopTab } from './mobile/MobileTopTab';
import { openStock } from './mobile/mobileParts';
import './market-flow-mobile.css';

type Tab = 'market' | 'bullish' | 'bearish';

/**
 * Mobile ka apna design (PC wala diagram yahan nahi chalta, PC ka code alag hai).
 * Tabs: MARKET · ▲ TOP · ▼ TOP · search. Sirf active tab render hota hai (halka).
 */
export function MarketFlowMobile({ scope, flow, pageActions, statusSlot }: MarketFlowViewProps) {
  const [tab, setTab] = useState<Tab>('market');
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const raf = useRef(0);

  const onScroll = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const el = scrollRef.current;
      const rail = railRef.current;
      if (!el || !rail) return;
      const max = Math.max(1, el.scrollHeight - el.clientHeight);
      rail.style.setProperty('--p', String(Math.min(1, el.scrollTop / max)));
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const go = (next: Tab) => {
    setTab(next);
    setSearching(false);
    setQuery('');
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!flow || q.length < 1) return [];
    return flow.stocks
      .filter((s) => s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
      .slice(0, 30);
  }, [flow, query]);

  return (
    <div className="oi-design mfm-root" data-view="mobile" data-universe={scope}>
      <h1 className="is-visually-hidden">Order Flow</h1>
      <PageBar current="Order Flow" crumbs={false} className="oi-design ui-flow-pagebar" brand={ORDER_FLOW_BRAND}>
        {pageActions}
      </PageBar>

      <nav className="mfm-tabs" role="tablist" aria-label="Market sections">
        <button type="button" role="tab" aria-selected={tab === 'market'} className={`mfm-tab${tab === 'market' ? ' is-on' : ''}`} onClick={() => go('market')}>
          <span>MARKET</span>
          <i className="mfm-tab__mix" aria-hidden="true" />
        </button>
        <button type="button" role="tab" aria-selected={tab === 'bullish'} className={`mfm-tab is-up${tab === 'bullish' ? ' is-on' : ''}`} onClick={() => go('bullish')}>
          <span>▲ TOP</span>
          <b>{flow ? flow.bullish.length : ''}</b>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'bearish'} className={`mfm-tab is-down${tab === 'bearish' ? ' is-on' : ''}`} onClick={() => go('bearish')}>
          <span>▼ TOP</span>
          <b>{flow ? flow.bearish.length : ''}</b>
        </button>
        <button type="button" className={`mfm-tab mfm-tab--icon${searching ? ' is-on' : ''}`} aria-label="Search stock" aria-pressed={searching} onClick={() => setSearching((v) => !v)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
        </button>
      </nav>

      <div className="mfm-stage">
        <div className="mfm-rail" ref={railRef} aria-hidden="true">
          <i />
        </div>
        <div className="mfm-scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="mfm-body">
          <div className="mfm-status">{statusSlot}</div>

          {searching && (
            <div className="mfm-search">
              <input
                autoFocus
                type="search"
                inputMode="search"
                placeholder="Search symbol or name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search stock"
              />
              <ul>
                {results.map((s) => (
                  <li key={s.symbol}>
                    <button type="button" onClick={() => openStock(s)}>
                      <SymbolMark symbol={s.symbol} kind={s.kind} size={20} showTitle={false} className="mf-logo" />
                      <b>{s.symbol}</b>
                      <small>{buildUpText(s)}</small>
                      <ChangeText value={s.changePct} />
                    </button>
                  </li>
                ))}
                {query.trim() && results.length === 0 && <li className="mfm-empty">No match</li>}
              </ul>
            </div>
          )}

          {!flow ? (
            <div className="mfm-skel" aria-hidden="true">
              <i /><i /><i /><i />
            </div>
          ) : tab === 'market' ? (
            <MobileMarketTab flow={flow} scope={scope} />
          ) : (
            <MobileTopTab key={tab} flow={flow} side={tab} />
          )}
        </div>
        </div>
      </div>
    </div>
  );
}
