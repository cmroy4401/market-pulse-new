/**
 * FlowCanvas — time fan + GATE (Order Block style barcode strip).
 * Lines run open(0%) → chart → gate slot ranked by move.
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
  const { chartL, chartR, gateL, gateR, plotTop, plotBottom, zeroY, yOf, pad, axisH } = layout;

  const maxAbs = useMemo(
    () => Math.max(2.5, ...stocks.map((s) => Math.abs(s.changePct)), 1),
    [stocks]
  );

  // Who enters the gate: ranked bull + bear (cap density)
  const gateBull = useMemo(() => bullish.slice(0, 80), [bullish]);
  const gateBear = useMemo(() => bearish.slice(0, 80), [bearish]);
  const { bullYs, bearYs } = useMemo(
    () => gateSlots(layout, gateBull.length, gateBear.length),
    [layout, gateBull.length, gateBear.length]
  );

  const namedSet = useMemo(() => new Set(named.map((n) => n.symbol)), [named]);
  const gateYBySym = useMemo(() => {
    const m = new Map<string, number>();
    gateBull.forEach((s, i) => m.set(s.symbol, bullYs[i] ?? zeroY));
    gateBear.forEach((s, i) => m.set(s.symbol, bearYs[i] ?? zeroY));
    return m;
  }, [gateBull, gateBear, bullYs, bearYs, zeroY]);

  const cw = chartR - chartL;

  return (
    <svg width={width} height={height} className="block select-none">
      {/* grid */}
      {[-0.75, -0.5, -0.25, 0.25, 0.5, 0.75].map((f) => (
        <line
          key={f}
          x1={chartL}
          y1={zeroY - f * ((plotBottom - plotTop) / 2) * 0.92}
          x2={chartR}
          y2={zeroY - f * ((plotBottom - plotTop) / 2) * 0.92}
          stroke="#1e293b"
          strokeWidth="0.6"
        />
      ))}

      {/* zero rule through chart into gate */}
      <line
        x1={chartL}
        y1={zeroY}
        x2={gateR}
        y2={zeroY}
        stroke="#64748b"
        strokeWidth="1.2"
        strokeDasharray="5 3"
      />
      <text x={chartL - 4} y={zeroY + 3.5} fill="#94a3b8" fontSize="10" fontWeight="600" textAnchor="end">
        0%
      </text>

      {/* % labels */}
      {[maxAbs * 0.7, maxAbs * 0.35, -maxAbs * 0.35, -maxAbs * 0.7].map((v) => (
        <text
          key={v}
          x={chartL - 4}
          y={yOf(v, maxAbs) + 3}
          fill="#64748b"
          fontSize="9"
          textAnchor="end"
        >
          {v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)}%
        </text>
      ))}

      {/* time ticks */}
      {TIME_TICKS.map((tk) => (
        <g key={tk.label}>
          <line
            x1={chartL + tk.t * cw}
            y1={plotTop}
            x2={chartL + tk.t * cw}
            y2={plotBottom}
            stroke="#1e293b"
            strokeWidth="0.5"
          />
          <text
            x={chartL + tk.t * cw}
            y={height - 6}
            fill="#64748b"
            fontSize="9"
            textAnchor="middle"
          >
            {tk.label}
          </text>
        </g>
      ))}

      {/* GATE background panels */}
      <rect
        x={gateL}
        y={plotTop}
        width={gateR - gateL}
        height={zeroY - plotTop - 2}
        fill="#22c55e"
        opacity="0.06"
      />
      <rect
        x={gateL}
        y={zeroY + 2}
        width={gateR - gateL}
        height={plotBottom - zeroY - 2}
        fill="#f43f5e"
        opacity="0.06"
      />
      <line x1={gateL} y1={plotTop} x2={gateL} y2={plotBottom} stroke="#334155" strokeWidth="1" />
      <line x1={gateR} y1={plotTop} x2={gateR} y2={plotBottom} stroke="#334155" strokeWidth="1" />

      {/* FAN LINES → gate */}
      {stocks.map((st) => {
        const endY = gateYBySym.get(st.symbol) ?? yOf(st.changePct, maxAbs);
        const isNamed = namedSet.has(st.symbol);
        const isHi = highlight === st.symbol;
        const color =
          st.side === 'bullish' ? '#22c55e' : st.side === 'bearish' ? '#f43f5e' : '#64748b';
        const x0 = chartL;
        const x1 = gateL;
        // S-curve into gate slot
        const c1x = chartL + cw * 0.4;
        const c2x = chartL + cw * 0.85;
        const d = `M ${x0} ${zeroY} C ${c1x} ${zeroY} ${c2x} ${endY} ${x1} ${endY}`;
        // horizontal bar inside gate
        const barY = endY;
        const inGate = gateYBySym.has(st.symbol);

        return (
          <g
            key={st.symbol}
            onMouseEnter={() => onHover(st.symbol)}
            onMouseLeave={() => onHover(null)}
            className="cursor-pointer"
          >
            <path
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={isHi ? 2.4 : isNamed ? 1.35 : 0.55}
              opacity={isHi ? 1 : isNamed ? 0.88 : highlight ? 0.06 : 0.22}
              strokeLinecap="round"
            />
            {inGate && (
              <line
                x1={gateL + 2}
                y1={barY}
                x2={gateR - 2}
                y2={barY}
                stroke={color}
                strokeWidth={isHi ? 2.2 : 1.1}
                opacity={isHi ? 1 : 0.75}
                strokeLinecap="round"
              />
            )}
            {isNamed && (
              <text
                x={gateL - 6}
                y={endY - 4}
                fill={color}
                fontSize="9"
                fontWeight="700"
                textAnchor="end"
                opacity={isHi ? 1 : 0.9}
              >
                {st.symbol}
              </text>
            )}
          </g>
        );
      })}

      {/* gate counts */}
      <text x={(gateL + gateR) / 2} y={plotTop + 12} fill="#22c55e" fontSize="10" fontWeight="700" textAnchor="middle">
        {gateBull.length}
      </text>
      <text x={(gateL + gateR) / 2} y={plotBottom - 4} fill="#f43f5e" fontSize="10" fontWeight="700" textAnchor="middle">
        {gateBear.length}
      </text>
    </svg>
  );
}

export default FlowCanvas;
