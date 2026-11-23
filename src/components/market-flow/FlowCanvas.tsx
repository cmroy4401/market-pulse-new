/**
 * FlowCanvas — P5 paths (candle or synthetic) + P4 hover + gate + connectors.
 */
import React, { useMemo } from 'react';
import type { FlowStock } from './flowModel';
import type { PathPoint } from './flowPaths';
import { syntheticPath } from './flowPaths';
import { computeLayout, gateSlots, TIME_TICKS } from './flowLayout';

interface FlowCanvasProps {
  width: number;
  height: number;
  stocks: FlowStock[];
  bullish: FlowStock[];
  bearish: FlowStock[];
  named: FlowStock[];
  highlight: string | null;
  onHover: (symbol: string | null) => void;
  onSelect?: (symbol: string) => void;
  /** P5: optional real intraday paths */
  pathMap?: Record<string, PathPoint[]>;
  /** P6: draw fewer lines on small screens */
  maxLines?: number;
}

function buildSvgPath(
  pts: PathPoint[],
  chartL: number,
  chartR: number,
  gateL: number,
  zeroY: number,
  yOf: (v: number, maxAbs: number) => number,
  maxAbs: number,
  endY: number
) {
  if (!pts.length) {
    return `M ${chartL} ${zeroY} L ${gateL} ${endY}`;
  }
  const cw = chartR - chartL;
  let d = '';
  pts.forEach((p, i) => {
    const x = chartL + Math.min(1, Math.max(0, p.t)) * cw;
    const y = i === pts.length - 1 ? endY : yOf(p.yPct, maxAbs);
    d += i === 0 ? `M ${x} ${y}` : ` L ${x} ${y}`;
  });
  // ensure ends at gate
  d += ` L ${gateL} ${endY}`;
  return d;
}

export function FlowCanvas({
  width,
  height,
  stocks,
  bullish,
  bearish,
  named,
  highlight,
  onHover,
  onSelect,
  pathMap = {},
  maxLines = 180,
}: FlowCanvasProps) {
  const layout = useMemo(() => computeLayout(width, height), [width, height]);
  const {
    chartL, chartR, gateL, gateR, connR, connW,
    plotTop, plotBottom, zeroY, yOf,
  } = layout;

  const maxAbs = useMemo(
    () => Math.max(2.2, ...stocks.map((s) => Math.abs(s.changePct)), 1),
    [stocks]
  );

  const drawStocks = useMemo(() => {
    // prefer larger moves when capping
    const sorted = [...stocks].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
    return sorted.slice(0, maxLines);
  }, [stocks, maxLines]);

  const gateBull = useMemo(() => bullish.slice(0, 100), [bullish]);
  const gateBear = useMemo(() => bearish.slice(0, 100), [bearish]);
  const { bullYs, bearYs } = useMemo(
    () => gateSlots(layout, gateBull.length, gateBear.length),
    [layout, gateBull.length, gateBear.length]
  );

  const gateYBySym = useMemo(() => {
    const m = new Map<string, number>();
    gateBull.forEach((s, i) => m.set(s.symbol, bullYs[i] ?? zeroY));
    gateBear.forEach((s, i) => m.set(s.symbol, bearYs[i] ?? zeroY));
    return m;
  }, [gateBull, gateBear, bullYs, bearYs, zeroY]);

  const connTargetY = useMemo(() => {
    const m = new Map<string, number>();
    gateBull.forEach((s, i) => {
      const gy = bullYs[i] ?? zeroY;
      const t = gateBull.length > 1 ? i / (gateBull.length - 1) : 0;
      const ty = plotTop + 6 + t * Math.max(1, zeroY - 12 - (plotTop + 6));
      m.set(s.symbol, gy * 0.4 + ty * 0.6);
    });
    gateBear.forEach((s, i) => {
      const gy = bearYs[i] ?? zeroY;
      const t = gateBear.length > 1 ? i / (gateBear.length - 1) : 0;
      const ty = zeroY + 12 + t * Math.max(1, plotBottom - 6 - (zeroY + 12));
      m.set(s.symbol, gy * 0.4 + ty * 0.6);
    });
    return m;
  }, [gateBull, gateBear, bullYs, bearYs, zeroY, plotTop, plotBottom]);

  const namedSet = useMemo(() => new Set(named.map((n) => n.symbol)), [named]);
  const cw = chartR - chartL;

  return (
    <svg width={width} height={height} className="block select-none">
      {[-0.75, -0.5, -0.25, 0.25, 0.5, 0.75].map((f) => (
        <line
          key={f}
          x1={chartL}
          y1={zeroY - f * ((plotBottom - plotTop) / 2) * 0.92}
          x2={chartR}
          y2={zeroY - f * ((plotBottom - plotTop) / 2) * 0.92}
          stroke="#1e293b"
          strokeWidth="0.5"
        />
      ))}
      <line x1={chartL} y1={zeroY} x2={gateR} y2={zeroY} stroke="#94a3b8" strokeWidth="1.2" opacity="0.7" />
      <text x={chartL - 3} y={zeroY + 3.5} fill="#94a3b8" fontSize="10" fontWeight="600" textAnchor="end">
        0%
      </text>
      {[maxAbs * 0.7, -maxAbs * 0.7].map((v) => (
        <text key={v} x={chartL - 3} y={yOf(v, maxAbs) + 3} fill="#64748b" fontSize="9" textAnchor="end">
          {v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)}%
        </text>
      ))}
      {TIME_TICKS.map((tk) => (
        <g key={tk.label}>
          <line x1={chartL + tk.t * cw} y1={plotTop} x2={chartL + tk.t * cw} y2={plotBottom} stroke="#1e293b" strokeWidth="0.45" />
          <text x={chartL + tk.t * cw} y={height - 5} fill="#64748b" fontSize="9" textAnchor="middle">
            {tk.label}
          </text>
        </g>
      ))}

      <rect x={gateL} y={plotTop} width={gateR - gateL} height={zeroY - plotTop - 1} fill="#22c55e" opacity="0.12" />
      <rect x={gateL} y={zeroY + 1} width={gateR - gateL} height={plotBottom - zeroY - 1} fill="#f43f5e" opacity="0.12" />
      <rect x={gateL} y={plotTop} width={gateR - gateL} height={plotBottom - plotTop} fill="none" stroke="#64748b" strokeWidth="1.2" />

      {drawStocks.map((st, idx) => {
        const gy = gateYBySym.get(st.symbol) ?? yOf(st.changePct, maxAbs);
        const ty = connTargetY.get(st.symbol) ?? gy;
        const isNamed = namedSet.has(st.symbol);
        const isHi = highlight === st.symbol;
        const color = st.side === 'bullish' ? '#22c55e' : st.side === 'bearish' ? '#f43f5e' : '#64748b';
        const inGate = gateYBySym.has(st.symbol);
        const pts = pathMap[st.symbol] ?? syntheticPath(st.changePct, st.symbol.length * 17 + idx);
        const fan = buildSvgPath(pts, chartL, chartR, gateL, zeroY, yOf, maxAbs, gy);
        const cx1 = gateR + connW * 0.3;
        const cx2 = gateR + connW * 0.65;
        const conn = `M ${gateR} ${gy} C ${cx1} ${gy} ${cx2} ${ty} ${connR} ${ty}`;
        const baseOp = highlight ? (isHi ? 1 : 0.04) : isNamed ? 0.9 : 0.32;
        const gateOp = highlight ? (isHi ? 1 : 0.05) : 0.85;
        const connOp = highlight ? (isHi ? 1 : 0.03) : isNamed ? 0.5 : 0.2;
        return (
          <g
            key={st.symbol}
            onMouseEnter={() => onHover(st.symbol)}
            onMouseLeave={() => onHover(null)}
            onClick={() => onSelect?.(st.symbol)}
            className="cursor-pointer"
          >
            {isHi && <path d={fan} fill="none" stroke={color} strokeWidth={5} opacity={0.15} strokeLinecap="round" />}
            <path d={fan} fill="none" stroke={color} strokeWidth={isHi ? 2.6 : isNamed ? 1.35 : 0.7} opacity={baseOp} strokeLinecap="round" strokeLinejoin="round" />
            {inGate && (
              <>
                <line x1={gateL + 1} y1={gy} x2={gateR - 1} y2={gy} stroke={color} strokeWidth={isHi ? 2.8 : 1.35} opacity={gateOp} />
                <path d={conn} fill="none" stroke={color} strokeWidth={isHi ? 2 : isNamed ? 0.95 : 0.5} opacity={connOp} strokeLinecap="round" />
              </>
            )}
            {isNamed && (
              <text x={gateL - 4} y={gy - 3} fill={color} fontSize="9" fontWeight="700" textAnchor="end">
                {st.symbol}
              </text>
            )}
          </g>
        );
      })}

      <text x={(gateL + gateR) / 2} y={plotTop + 11} fill="#4ade80" fontSize="10" fontWeight="800" textAnchor="middle">
        {gateBull.length}
      </text>
      <text x={(gateL + gateR) / 2} y={plotBottom - 3} fill="#fb7185" fontSize="10" fontWeight="800" textAnchor="middle">
        {gateBear.length}
      </text>
    </svg>
  );
}

export default FlowCanvas;
