import { useEffect, useMemo, useRef, useState } from 'react';
import { CapsuleSegmented } from '../../components/common/CapsuleSegmented';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../../data/instruments';
import { loadUnderlyings, type Underlying } from '../../lib/underlyings';
import { FlowBoard, type FlowLayout } from './FlowBoard';
import { FlowStatus } from './FlowStatus';
import { DEFAULT_FLOW_SETTINGS, type FlowSettings } from './marketFlowModel';
import { inUniverse, loadUniverse, saveUniverse, type FlowUniverse } from './nifty50';
import { useMarketFlow } from './useMarketFlow';

import '../../styles/oi-design-tokens.css';
import './market-flow.css';

const SETTINGS: FlowSettings = DEFAULT_FLOW_SETTINGS;
const CHART = { named: SETTINGS.named, lines: SETTINGS.lines };

interface MarketFlowPageProps {
  universe?: Underlying[];
}

const UNIVERSES: Array<{ value: FlowUniverse; label: string; title: string }> = [
  { value: 'nifty50', label: 'Nifty 50', title: 'The NIFTY 50 constituents' },
  { value: 'fno', label: 'All F&O', title: 'Every F&O underlying: stocks and indices' },
];

function buildFallbackUniverse(): Underlying[] {
  return [
    ...TRACKED_INDICES.map(i => ({
      symbol: i.symbol,
      name: i.name,
      apiKey: i.instrumentKey || 'NSE_INDEX:' + i.symbol,
      lot: 1,
      kind: 'index' as const,
      exch: 'NSE',
      sector: 'index',
    })),
    ...TRACKED_STOCKS.map(s => ({
      symbol: s.symbol,
      name: s.name || s.symbol,
      apiKey: s.instrumentKey || 'NSE_EQ:' + s.symbol,
      lot: 1,
      kind: 'stock' as const,
      exch: 'NSE',
      sector: (s.sector || 'other').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    })),
  ];
}

function useSimpleMedia(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export function MarketFlowPage({ universe: propUniverse }: MarketFlowPageProps) {
  const [loadedUniverse, setLoadedUniverse] = useState<Underlying[]>(buildFallbackUniverse);
  const [scope, setScope] = useState<FlowUniverse>(loadUniverse);
  const [dark, setDark] = useState(true);
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!propUniverse || propUniverse.length === 0) {
      void loadUnderlyings().then(list => {
        if (list.length > 0) setLoadedUniverse(list);
      });
    }
  }, [propUniverse]);

  const universe = propUniverse && propUniverse.length > 0 ? propUniverse : loadedUniverse;

  const wider = useSimpleMedia('(min-width: 1280px)');
  const wide = useSimpleMedia('(min-width: 1100px)');
  const phone = useSimpleMedia('(max-width: 768px)');
  const layout: FlowLayout = wider ? 'diagram' : wide ? 'desktop' : phone ? 'phone' : 'tablet';
  const fits = layout === 'desktop' || layout === 'diagram';

  useEffect(() => {
    saveUniverse(scope);
  }, [scope]);

  const shown = useMemo(
    () => universe.filter(item => inUniverse(item.symbol, scope)),
    [universe, scope]
  );

  const { flow, market, loading, error, provider, futuresRead, futuresTotal, rescan } =
    useMarketFlow(shown, SETTINGS);

  return (
    <div
      className="ui-flow oi-design"
      data-theme={dark ? 'dark' : 'light'}
      data-window="day"
      data-universe={scope}
      data-layout={layout}
      data-fit={fits ? 'true' : undefined}
      ref={pageRef}
    >
      <header className="mf-topbar">
        <div className="mf-topbar__title">
          <span className="mf-brand__dot" aria-hidden="true" />
          <span className="mf-brand__name">
            Order <em>Flow</em>
          </span>
        </div>
        <div className="mf-topbar__actions">
          <CapsuleSegmented
            options={UNIVERSES}
            value={scope}
            onChange={setScope}
            ariaLabel="Underlyings"
            groupId="flow-universe"
            className="ui-flow-universe"
          />
          <button
            type="button"
            className="mf-theme-btn"
            onClick={() => setDark(d => !d)}
            title="Switch Light / Dark Theme"
          >
            {dark ? '☀️ Light' : '🌙 Dark'}
          </button>
        </div>
      </header>

      <FlowBoard
        key={scope}
        flow={flow}
        settings={CHART}
        layout={layout}
        status={
          <FlowStatus
            flow={flow}
            at={market?.at ?? null}
            loading={loading}
            error={error}
            provider={provider}
            futuresRead={futuresRead}
            futuresTotal={futuresTotal}
            onRescan={rescan}
          />
        }
      />
    </div>
  );
}
