/**
 * FlowCanvas — fan + GATE + P2 connector curves toward tiles.
 */
import React, { useMemo } from 'react';
import type { FlowStock } from './flowModel';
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
}: FlowCanvasProps) {
  const layout = useMemo(() => computeLayout(width, height), [width, height]);
  const {
    chartL, chartR, gateL, gateR, connL, connR, connW,
    plotTop, plotBottom, zeroY, yOf,
  } = layout;

  const maxAbs = useMemo(
    () => Math.max(2.5, ...stocks.map((s) => Math.abs(s.changePct)), 1),
    [stocks]
  );

  const gateBull = useMemo(() => bullish.slice(0, 90), [bullish]);
  const gateBear = useMemo(() => bearish.slice(0, 90), [bearish]);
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

  // P2: connector end Y — spread toward tile bands
  const connTargetY = useMemo(() => {
    const m = new Map<string, number>();
    gateBull.forEach((s, i) => {
      const gy = bullYs[i] ?? zeroY;
      const t = gateBull.length > 1 ? i / (gateBull.length - 1) : 0;
      const ty = plotTop + 8 + t * (zeroY - 10 - (plotTop + 8));
      m.set(s.symbol, gy * 0.35 + ty * 0.65);
    });
    gateBear.forEach((s, i) => {
      const gy = bearYs[i] ?? zeroY;
      const t = gateBear.length > 1 ? i / (gateBear.length - 1) : 0;
      const ty = zeroY + 10 + t * (plotBottom - 8 - (zeroY + 10));
      m.set(s.symbol, gy * 0.35 + ty * 0.65);
    });
    return m;
  }, [gateBull, gateBear, bullYs, bearYs, zeroY, plotTop, plotBottom]);

  const namedSet = useMemo(() => new Set(named.map((n) => n.symbol)), [named]);
  const cw = chartR - chartL;

  return (
    <svg width={width} height={height} className="block select-none">
      {[-0.7, -0.35, 0.35, 0.7].map((f) => (
        <line
          key={f}
          x1={chartL}
          y1={zeroY - f * ((plotBottom - plotTop) / 2) * 0.92}
          x2={chartR}
          y2={zeroY - f * ((plotBottom - plotTop) / 2) * 0.92}
          stroke="#1e293b"
          strokeWidth="0.55"
        />
      ))}
      <line x1={chartL} y1={zeroY} x2={gateR} y2={zeroY} stroke="#64748b" strokeWidth="1.15" strokeDasharray="5 3" />
      <text x={chartL - 3} y={zeroY + 3.5} fill="#94a3b8" fontSize="10" fontWeight="600" textAnchor="end">
        0%
      </text>
      {[maxAbs * 0.65, -maxAbs * 0.65].map((v) => (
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

      <rect x={gateL} y={plotTop} width={gateR - gateL} height={zeroY - plotTop - 1} fill="#22c55e" opacity="0.08" />
      <rect x={gateL} y={zeroY + 1} width={gateR - gateL} height={plotBottom - zeroY - 1} fill="#f43f5e" opacity="0.08" />
      <rect x={gateL} y={plotTop} width={gateR - gateL} height={plotBottom - plotTop} fill="none" stroke="#475569" strokeWidth="1" />

      {stocks.map((st) => {
        const gy = gateYBySym.get(st.symbol) ?? yOf(st.changePct, maxAbs);
        const ty = connTargetY.get(st.symbol) ?? gy;
        const isNamed = namedSet.has(st.symbol);
        const isHi = highlight === st.symbol;
        const color = st.side === 'bullish' ? '#22c55e' : st.side === 'bearish' ? '#f43f5e' : '#64748b';
        const inGate = gateYBySym.has(st.symbol);
        const c1x = chartL + cw * 0.36;
        const c2x = chartL + cw * 0.8;
        const fan = `M ${chartL} ${zeroY} C ${c1x} ${zeroY} ${c2x} ${gy} ${gateL} ${gy}`;
        const cx1 = gateR + connW * 0.35;
        const cx2 = gateR + connW * 0.7;
        const conn = `M ${gateR} ${gy} C ${cx1} ${gy} ${cx2} ${ty} ${connR} ${ty}`;
        return (
          <g key={st.symbol} onMouseEnter={() => onHover(st.symbol)} onMouseLeave={() => onHover(null)} className="cursor-pointer">
            <path
              d={fan}
              fill="none"
              stroke={color}
              strokeWidth={isHi ? 2.2 : isNamed ? 1.25 : 0.48}
              opacity={isHi ? 1 : isNamed ? 0.88 : highlight ? 0.04 : 0.18}
              strokeLinecap="round"
            />
            {inGate && (
              <>
                <line
                  x1={gateL + 2}
                  y1={gy}
                  x2={gateR - 2}
                  y2={gy}
                  stroke={color}
                  strokeWidth={isHi ? 2 : 1.1}
                  opacity={isHi ? 1 : 0.78}
                  strokeLinecap="round"
                />
                <path
                  d={conn}
                  fill="none"
                  stroke={color}
                  strokeWidth={isHi ? 1.8 : isNamed ? 1 : 0.45}
                  opacity={isHi ? 0.95 : isNamed ? 0.55 : highlight ? 0.03 : 0.12}
                  strokeLinecap="round"
                />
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

      <text x={(gateL + gateR) / 2} y={plotTop + 10} fill="#22c55e" fontSize="9" fontWeight="700" textAnchor="middle">
        {gateBull.length}
      </text>
      <text x={(gateL + gateR) / 2} y={plotBottom - 2} fill="#f43f5e" fontSize="9" fontWeight="700" textAnchor="middle">
        {gateBear.length}
      </text>
    </svg>
  );
}

export default FlowCanvas;
