// Wired to SHARED_LIB (Step 10 Market Tab bridge).
import { useRef } from 'react';
import { PageBar, useFitScrollerHeight } from '@/SHARED_LIB';
import { FlowBoard } from '@/features/market-flow/FlowBoard';
import { ORDER_FLOW_BRAND, type MarketFlowViewProps } from './MarketFlowPage';

export function MarketFlowDesktop({
  scope,
  flow,
  chartSettings,
  pageActions,
  statusSlot,
}: MarketFlowViewProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  useFitScrollerHeight(pageRef, true);

  return (
    <div
      className="ui-flow oi-design"
      data-window="day"
      data-universe={scope}
      data-layout="diagram"
      data-view="pc"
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
      <FlowBoard
        key={scope}
        flow={flow}
        settings={chartSettings}
        layout="diagram"
        status={statusSlot}
      />
    </div>
  );
}