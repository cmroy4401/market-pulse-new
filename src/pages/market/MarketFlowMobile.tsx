import { useRef } from 'react';
import { PageBar } from '@/components/chrome/PageBar';
import { FlowBoard } from '@/features/market-flow/FlowBoard';
import { ORDER_FLOW_BRAND, type MarketFlowViewProps } from './MarketFlowPage';
import './market-flow-mobile.css';

export function MarketFlowMobile({
  scope,
  flow,
  chartSettings,
  pageActions,
  statusSlot,
}: MarketFlowViewProps) {
  const pageRef = useRef<HTMLDivElement>(null);

  return (
    <div
      className="ui-flow oi-design mf-mobile-root"
      data-window="day"
      data-universe={scope}
      data-layout="diagram"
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
      <div className="mf-mobile-scroll">
        <div className="mf-mobile-canvas">
          <FlowBoard
            key={scope}
            flow={flow}
            settings={chartSettings}
            layout="diagram"
            status={statusSlot}
          />
        </div>
      </div>
    </div>
  );
}