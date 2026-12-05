import { useRef } from 'react';
import { PageBar } from '@/components/chrome/PageBar';
import { useFitScrollerHeight } from '@/hooks/useFitScrollerHeight';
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