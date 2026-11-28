import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { CapsuleSegmented } from '../../components/common/CapsuleSegmented';
import { FlowChart } from './FlowChart';
import { FlowDiagram } from './FlowDiagram';
import { FlowFocus, FlowFocusContext } from './flowFocus';
import { FlowPopup } from './FlowPopup';
import { FlowSectors } from './FlowSectors';
import { FlowHalf } from './FlowSide';
import type { FlowSettings, MarketFlow } from './marketFlowModel';
import { useBox } from './useBox';

export type FlowLayout = 'diagram' | 'desktop' | 'tablet' | 'phone';
type Panel = 'chart' | 'bullish' | 'bearish';

interface FlowBoardProps {
  flow: MarketFlow | null;
  settings: Pick<FlowSettings, 'named' | 'lines'>;
  layout: FlowLayout;
  status: ReactNode;
}

export const HEAD_H = 40;
const CHART_H: Record<'tablet' | 'phone', number> = { tablet: 440, phone: 340 };
const CHART_TITLE: Record<MarketFlow['window'], string> = { day: 'Through the day', '1h': 'The last hour', '15m': 'The last 15 minutes' };

export function FlowBoard({ flow, settings, layout, status }: FlowBoardProps) {
  const focus = useMemo(() => new FlowFocus(), []);
  const [panel, setPanel] = useState<Panel>('chart');
  const [chartRef, chartBox] = useBox<HTMLDivElement>();
  const attach = useCallback((node: HTMLDivElement | null) => focus.attach(node), [focus]);

  useLayoutEffect(() => { focus.refresh(); }, [focus, flow, panel]);
  const win = flow?.window;
  const floor = flow?.floorPct;
  useEffect(() => { focus.clear(); }, [focus, win, floor]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') focus.clear(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus]);

  const onClick = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (!target.closest('[data-sym], [data-sector], .mf-popup, .mf-chart__hit')) focus.clear();
  };

  if (layout === 'diagram') {
    return (
      <FlowFocusContext.Provider value={focus}>
        <div className="mf-board" data-layout="diagram" data-window={flow?.window} ref={attach} onClick={onClick}>
          {flow ? <FlowDiagram key={flow.window} flow={flow} settings={settings} status={status} /> : <DiagramSkeleton status={status} />}
        </div>
      </FlowFocusContext.Provider>
    );
  }

  const desktop = layout === 'desktop';
  const chartW = chartBox.width;
  const chartH = desktop ? chartBox.height : CHART_H[layout];
  const chart = (
    <div className="mf-chartcell" ref={chartRef}>
      {flow && chartW > 0 && chartH > 0
        ? <FlowChart key={flow.window} flow={flow} settings={settings} width={chartW} height={chartH} headH={desktop ? HEAD_H : 0} />
        : <div className="mf-skel is-chart" style={desktop ? undefined : { height: CHART_H[layout] }} aria-hidden="true" />}
    </div>
  );
  const half = (side: 'bullish' | 'bearish') => (flow
    ? <FlowHalf key={`${side}:${flow.window}`} side={side} stocks={flow[side]} featured={flow.featured[side].slice(0, 2)} holding={false}
      floorPct={flow.floorPct} total={flow[side].length} />
    : <SkeletonHalf side={side} />);
  const sectors = flow ? <FlowSectors sectors={flow.sectors} split={desktop} flow={desktop ? flow : undefined} /> : <div className="mf-sectors is-skeleton" aria-hidden="true" />;
  const popup = flow ? <FlowPopup flow={flow} mode={desktop ? 'half' : 'sheet'} /> : null;

  if (desktop) {
    return (
      <FlowFocusContext.Provider value={focus}>
        <div className="mf-board" data-layout="desktop" data-window={flow?.window} ref={attach} onClick={onClick}>
          <div className="mf-head">
            <h2 className="mf-head__title">{CHART_TITLE[flow?.window ?? 'day']}</h2>
            {status}
          </div>
          {chart}
          <div className="mf-side">
            {half('bullish')}
            {half('bearish')}
            {popup}
          </div>
          <div className="mf-rail">{sectors}</div>
        </div>
      </FlowFocusContext.Provider>
    );
  }

  const switcher = (
    <CapsuleSegmented<Panel>
      options={[{ value: 'chart', label: 'Chart' }, { value: 'bullish', label: flow ? `Bullish ${flow.bullish.length}` : 'Bullish' }, { value: 'bearish', label: flow ? `Bearish ${flow.bearish.length}` : 'Bearish' }]}
      value={panel} onChange={setPanel} ariaLabel="Board panel" groupId="flow-panel" fill className="mf-switch" />
  );
  return (
    <FlowFocusContext.Provider value={focus}>
      <div className="mf-board" data-layout={layout} data-window={flow?.window} ref={attach} onClick={onClick}>
        <div className="mf-head">{status}</div>
        {layout === 'phone' && switcher}
        {(layout === 'tablet' || panel === 'chart') && (
          <section className="mf-chartwrap" aria-label={CHART_TITLE[flow?.window ?? 'day']}>
            <h2 className="mf-head__title">{CHART_TITLE[flow?.window ?? 'day']}</h2>
            {chart}
            {sectors}
          </section>
        )}
        {(layout === 'tablet' || panel === 'bullish') && half('bullish')}
        {(layout === 'tablet' || panel === 'bearish') && half('bearish')}
        {popup}
      </div>
    </FlowFocusContext.Provider>
  );
}

function DiagramSkeleton({ status }: { status: ReactNode }) {
  return (
    <div className="mf-dg is-skeleton">
      <div className="mf-dg__skelhead">{status}</div>
      <SkeletonHalf side="bullish" />
      <SkeletonHalf side="bearish" />
    </div>
  );
}

function SkeletonHalf({ side }: { side: 'bullish' | 'bearish' }) {
  return (
    <section className={`mf-half is-${side} is-skeleton`} aria-label={side === 'bullish' ? 'Bullish' : 'Bearish'}>
      <header className="mf-half__head"><h2 className="mf-half__title"><span className={`mf-tone is-${side}`}>{side === 'bullish' ? 'Bullish' : 'Bearish'}</span></h2></header>
      <div className="mf-tiles" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <span key={i} className="mf-tile is-skeleton" />)}</div>
      <div className="mf-featured" aria-hidden="true"><div className="mf-card is-holding" /><div className="mf-card is-holding" /></div>
    </section>
  );
}
