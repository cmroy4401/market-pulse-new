import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { UiIconProvider } from '@/assets/svg';
import { ThemeToggle } from '@/components/chrome/ThemeToggle';
import { CapsuleSegmented } from '@/components/common/CapsuleSegmented';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { applyTheme, readStoredTheme } from '@/lib/applyTheme';
import { getUniverse, loadUnderlyings, type Underlying } from '@/lib/underlyings';
import { FlowStatus } from '@/features/market-flow/FlowStatus';
import {
  DEFAULT_FLOW_SETTINGS,
  type FlowSettings,
  type MarketFlow,
} from '@/features/market-flow/marketFlowModel';
import {
  inUniverse,
  loadUniverse,
  saveUniverse,
  type FlowUniverse,
} from '@/features/market-flow/nifty50';
import { useMarketFlow } from '@/features/market-flow/useMarketFlow';
import { MarketFlowDesktop } from './MarketFlowDesktop';
import { MarketFlowMobile } from './MarketFlowMobile';

import '@/styles/oi-design-tokens.css';
import '@/features/market-flow/market-flow.css';
import '@/features/underlying/pages-finish.css';

const SETTINGS: FlowSettings = DEFAULT_FLOW_SETTINGS;
const CHART = { named: SETTINGS.named, lines: SETTINGS.lines };

const UNIVERSES: Array<{ value: FlowUniverse; label: string; title: string }> = [
  { value: 'nifty50', label: 'Nifty 50', title: 'The NIFTY 50 constituents' },
  { value: 'fno', label: 'All F&O', title: 'Every F&O underlying: stocks and indices' },
];

export const ORDER_FLOW_BRAND = (
  <a
    className="mf-brand"
    href="https://mrchartist.com/open-source/order-flow"
    target="_blank"
    rel="noreferrer"
    aria-label="Order Flow by Mr. Chartist"
  >
    <span className="mf-brand__dot" aria-hidden="true" />
    <span className="mf-brand__name">
      Order <em>Flow</em>
    </span>
    <span className="mf-brand__by">by Mr. Chartist</span>
  </a>
);

export interface MarketFlowViewProps {
  scope: FlowUniverse;
  flow: MarketFlow | null;
  chartSettings: Pick<FlowSettings, 'named' | 'lines'>;
  pageActions: ReactNode;
  statusSlot: ReactNode;
}

export function MarketSectorFlow() {
  const isMobile = useMediaQuery('(max-width: 1279px)');
  const [universe, setUniverse] = useState<Underlying[]>(() => getUniverse());
  const [scope, setScope] = useState<FlowUniverse>(loadUniverse);

  useEffect(() => {
    applyTheme(readStoredTheme(), false);
    let active = true;
    void loadUnderlyings().then((list) => {
      if (active) setUniverse(list);
    });
    return () => {
      active = false;
      applyTheme('dark', false);
    };
  }, []);

  useEffect(() => {
    saveUniverse(scope);
  }, [scope]);

  const shown = useMemo(
    () => universe.filter((item) => inUniverse(item.symbol, scope)),
    [universe, scope],
  );

  const { flow, market, loading, error, provider, futuresRead, futuresTotal, rescan } =
    useMarketFlow(shown, SETTINGS);

  const pageActions = (
    <>
      <CapsuleSegmented
        options={UNIVERSES}
        value={scope}
        onChange={setScope}
        ariaLabel="Underlyings"
        groupId="flow-universe"
        size="page"
        className="ui-flow-universe"
      />
      <ThemeToggle
        onChange={(theme) => applyTheme(theme)}
        size="md"
        className="ui-flow-theme"
      />
    </>
  );

  const statusSlot = (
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
  );

  const viewProps: MarketFlowViewProps = {
    scope,
    flow,
    chartSettings: CHART,
    pageActions,
    statusSlot,
  };

  return (
    <UiIconProvider>
      <div className="w-full h-full" style={{ ['--ui-page-fit-h' as string]: '100%' }}>
        {isMobile ? (
          <MarketFlowMobile {...viewProps} />
        ) : (
          <MarketFlowDesktop {...viewProps} />
        )}
      </div>
    </UiIconProvider>
  );
}

export { MarketSectorFlow as MarketFlowPage };
export default MarketSectorFlow;