// Wired to SHARED_LIB (Step 10 Market Tab bridge).
import { useRef, useState } from 'react';
import { PageBar, useMediaQuery } from '@/SHARED_LIB';
import { FlowBoard, type FlowLayout } from '@/features/market-flow/FlowBoard';
import { ORDER_FLOW_BRAND, type MarketFlowViewProps } from './MarketFlowPage';
import './market-flow-mobile.css';

/**
 * Mobile / tablet par DEFAULT wahi PC wala Order Flow diagram (same design).
 * Lag kam karne ke liye sirf bhaari effects halke kiye gaye hain (market-flow-mobile.css).
 * Upar ka button optional "Lite" layout (Chart / Bullish / Bearish tabs) deta hai.
 */
export function MarketFlowMobile({
  scope,
  flow,
  chartSettings,
  pageActions,
  statusSlot,
}: MarketFlowViewProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  const isPhone = useMediaQuery('(max-width: 767px)');
  const [lite, setLite] = useState(false);

  const layout: FlowLayout = lite ? (isPhone ? 'phone' : 'tablet') : 'diagram';

  return (
    <div
      className="ui-flow oi-design mf-mobile-root"
      data-window="day"
      data-universe={scope}
      data-layout={layout}
      data-view="mobile"
      data-fit="true"
      ref={pageRef}
    >
      <h1 className="is-visually-hidden">Order Flow</h1>
      <PageBar
        current="Order Flow"
        crumbs={false}
        className="oi-design ui-flow-pagebar"
        brand={ORDER_FLOW_BRAND}
      >
        {pageActions}
      </PageBar>
      <div className="mf-mobile-viewbar">
        <button
          type="button"
          className="mf-mobile-viewbtn"
          aria-pressed={lite}
          onClick={() => setLite((v) => !v)}
        >
          {lite ? 'Full diagram view' : 'Lite view (faster)'}
        </button>
      </div>
      <div className="mf-mobile-scroll">
        <div className={`mf-mobile-canvas${lite ? '' : ' is-diagram'}`}>
          <FlowBoard
            key={`${scope}:${layout}`}
            flow={flow}
            settings={chartSettings}
            layout={layout}
            status={statusSlot}
          />
        </div>
      </div>
    </div>
  );
}
