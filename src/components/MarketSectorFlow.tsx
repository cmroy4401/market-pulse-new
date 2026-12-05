import { useEffect, useState } from 'react';
import { UiIconProvider } from '../assets/svg';
import { MarketFlowPage } from '../features/market-flow/MarketFlowPage';
import { getUniverse, loadUnderlyings, type Underlying } from '../lib/underlyings';
import { applyTheme } from '../lib/applyTheme';

export function MarketSectorFlow() {
  const [universe, setUniverse] = useState<Underlying[]>(() => getUniverse());

  useEffect(() => {
    if (!document.documentElement.dataset.theme) {
      applyTheme('dark', false);
    }
    let active = true;
    void loadUnderlyings().then((list) => {
      if (active) setUniverse(list);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <UiIconProvider>
      <div className="w-full h-full" style={{ ['--ui-page-fit-h' as string]: '100%' }}>
        <MarketFlowPage universe={universe} />
      </div>
    </UiIconProvider>
  );
}

export default MarketSectorFlow;