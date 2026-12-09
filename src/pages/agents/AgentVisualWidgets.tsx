// src/pages/agents/AgentVisualWidgets.tsx
import React from 'react';
import type { StrategyBacktestReport } from '../../strategies/walkForwardBacktester';

/**
 * 1. Top Telemetry Mini Histogram Bar Chart (Video top-bar style)
 */
export const MiniHistogramBar: React.FC<{
  values: number[];
  isLight: boolean;
  accentColor?: string;
}> = ({ values, isLight, accentColor }) => {
  const max = Math.max(...values.map((v) => Math.abs(v)), 1);
  return (
    <div className="flex items-end gap-[2px] h-7 w-full pt-1">
      {values.map((v, idx) => {
        const pct = Math.max(12, Math.min(100, Math.round((Math.abs(v) / max) * 100)));
        const isHigh = pct >= 70;
        const barColor = accentColor
          ? isHigh
            ? accentColor
            : isLight
              ? '#cbd5e1'
              : '#334155'
          : isHigh
            ? isLight
              ? '#0f172a'
              : '#f8fafc'
            : isLight
              ? '#94a3b8'
              : '#475569';
        return (
          <span
            key={idx}
            className="flex-1 rounded-t-[1px] transition-all duration-300"
            style={{ height: `${pct}%`, backgroundColor: barColor }}
          />
        );
      })}
    </div>
  );
};

/**
 * 2. 5-Axis Pentagon Radar Chart (Video `guess.data` style)
 * Plots: Buyers Vol, Relative Strength, Sector Alignment, Displacement, Backtest Edge
 */
export const AgentRadarSvg: React.FC<{
  scores: [number, number, number, number, number]; // each 0..100
  labels: [string, string, string, string, string];
  isLight: boolean;
  isBull: boolean;
}> = ({ scores, labels, isLight, isBull }) => {
  const cx = 75;
  const cy = 62;
  const rMax = 42;
  const angles = [-90, -18, 54, 126, 198].map((deg) => (deg * Math.PI) / 180);

  const pointAt = (angle: number, radius: number) => ({
    x: Number((cx + radius * Math.cos(angle)).toFixed(1)),
    y: Number((cy + radius * Math.sin(angle)).toFixed(1)),
  });

  const ringPolygon = (frac: number) =>
    angles
      .map((a) => {
        const pt = pointAt(a, rMax * frac);
        return `${pt.x},${pt.y}`;
      })
      .join(' ');

  const dataPolygon = angles
    .map((a, i) => {
      const norm = Math.max(0.15, Math.min(1, (scores[i] || 20) / 100));
      const pt = pointAt(a, rMax * norm);
      return `${pt.x},${pt.y}`;
    })
    .join(' ');

  const strokeCol = isBull ? '#10b981' : '#f43f5e';
  const fillCol = isBull ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.25)';
  const gridCol = isLight ? '#cbd5e1' : '#334155';
  const textCol = isLight ? '#475569' : '#94a3b8';

  return (
    <svg viewBox="0 0 150 124" className="w-full h-28 select-none overflow-visible">
      {[0.35, 0.68, 1].map((f) => (
        <polygon
          key={f}
          points={ringPolygon(f)}
          fill="none"
          stroke={gridCol}
          strokeWidth="0.8"
          strokeDasharray={f < 1 ? '2 2' : undefined}
        />
      ))}
      {angles.map((a, i) => {
        const end = pointAt(a, rMax);
        const lbl = pointAt(a, rMax + 11);
        return (
          <g key={i}>
            <line x1={cx} y1={cy} x2={end.x} y2={end.y} stroke={gridCol} strokeWidth="0.7" />
            <text
              x={lbl.x}
              y={lbl.y + 3}
              textAnchor="middle"
              fontSize="7.5"
              fontWeight="700"
              fill={textCol}
              fontFamily="ui-monospace, monospace"
            >
              {labels[i]}
            </text>
          </g>
        );
      })}
      <polygon points={dataPolygon} fill={fillCol} stroke={strokeCol} strokeWidth="1.6" />
      {angles.map((a, i) => {
        const norm = Math.max(0.15, Math.min(1, (scores[i] || 20) / 100));
        const pt = pointAt(a, rMax * norm);
        return <circle key={i} cx={pt.x} cy={pt.y} r="2.3" fill={strokeCol} />;
      })}
    </svg>
  );
};

/**
 * 3. 39-Strategy Dot-Matrix Heatmap Grid (Image 1 `04 addyosmani/agent-skills` & Video `gemini.activity` style)
 */
export const StrategyMatrixGrid: React.FC<{
  reports: StrategyBacktestReport[];
  isLight: boolean;
}> = ({ reports, isLight }) => {
  const cells = reports.slice(0, 39);
  return (
    <div className="grid grid-cols-13 gap-1 py-1">
      {cells.map((r, idx) => {
        const isLiveCE = r.latestActiveTrade?.side === 'CE';
        const isLivePE = r.latestActiveTrade?.side === 'PE';
        const bg = isLiveCE
          ? '#10b981'
          : isLivePE
            ? '#f43f5e'
            : r.passed
              ? isLight
                ? '#6366f1'
                : '#818cf8'
              : isLight
                ? '#e2e8f0'
                : '#1e293b';
        return (
          <span
            key={r.strategy || idx}
            title={`${r.strategy}: ${r.winRate}% Win · ${r.totalR >= 0 ? '+' : ''}${r.totalR}R`}
            className="h-2.5 w-full rounded-[2px] transition-transform hover:scale-125"
            style={{ backgroundColor: bg }}
          />
        );
      })}
    </div>
  );
};

/**
 * 4. Sparkline Equity & Self-Improvement Curve (Image 1 `01 karpathy/autoresearch` & `self-improving loop` style)
 */
export const SparklineCurveSvg: React.FC<{
  points: number[];
  isLight: boolean;
  positive?: boolean;
}> = ({ points, isLight, positive = true }) => {
  const safe = points.length >= 2 ? points : [0, 0.4, 0.25, 0.9, 1.3, 1.8];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = Math.max(0.1, max - min);
  const w = 160;
  const h = 36;

  const coords = safe.map((v, i) => ({
    x: Number((6 + (i / (safe.length - 1)) * (w - 12)).toFixed(1)),
    y: Number((h - 5 - ((v - min) / span) * (h - 10)).toFixed(1)),
  }));

  const pathD = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const last = coords[coords.length - 1];
  const col = positive ? '#10b981' : '#f43f5e';

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-9 overflow-visible">
      <line
        x1="4"
        y1={h - 4}
        x2={w - 4}
        y2={h - 4}
        stroke={isLight ? '#e2e8f0' : '#1e293b'}
        strokeWidth="1"
      />
      {coords.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r={i === coords.length - 1 ? 3 : 1.7}
          fill={i === coords.length - 1 ? col : isLight ? '#94a3b8' : '#475569'}
        />
      ))}
      <path d={pathD} fill="none" stroke={col} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx={last.x} cy={last.y} r="5.5" fill={col} opacity="0.22" />
    </svg>
  );
};

/**
 * 5. Node-Link Knowledge Graph SVG (Image 1 `06 Graphify-Labs/graphify` & Video `memory.graph` style)
 */
export const UniverseNodeGraphSvg: React.FC<{
  isLight: boolean;
}> = ({ isLight }) => {
  const nodes = [
    { x: 42, y: 28, r: 4, c: '#6366f1' },
    { x: 20, y: 14, r: 2.5, c: '#10b981' },
    { x: 66, y: 15, r: 3, c: '#06b6d4' },
    { x: 16, y: 42, r: 2.8, c: '#f59e0b' },
    { x: 70, y: 43, r: 2.8, c: '#10b981' },
    { x: 42, y: 50, r: 2.4, c: '#ec4899' },
    { x: 55, y: 28, r: 2.2, c: '#8b5cf6' },
    { x: 29, y: 28, r: 2.2, c: '#14b8a6' },
  ];
  const edges = [
    [0, 1],
    [0, 2],
    [0, 3],
    [0, 4],
    [0, 5],
    [0, 6],
    [0, 7],
    [1, 7],
    [2, 6],
    [3, 5],
    [4, 5],
    [6, 4],
  ];
  const lineCol = isLight ? '#cbd5e1' : '#334155';

  return (
    <svg viewBox="0 0 86 60" className="w-24 h-16 shrink-0 select-none">
      {edges.map(([a, b], i) => (
        <line
          key={i}
          x1={nodes[a].x}
          y1={nodes[a].y}
          x2={nodes[b].x}
          y2={nodes[b].y}
          stroke={lineCol}
          strokeWidth="0.9"
        />
      ))}
      {nodes.map((n, i) => (
        <circle key={i} cx={n.x} cy={n.y} r={n.r} fill={n.c} />
      ))}
    </svg>
  );
};

/**
 * 6. Circular Gate / Lockdown Ring Gauge (Video `lockdown 5/5` & `GATES / LOCKED` style)
 */
export const CircularGateGaugeSvg: React.FC<{
  passed: number;
  total: number;
  label: string;
  isLight: boolean;
}> = ({ passed, total, label, isLight }) => {
  const r = 28;
  const circ = 2 * Math.PI * r;
  const ratio = Math.max(0, Math.min(1, passed / Math.max(1, total)));
  const offset = circ * (1 - ratio);
  const stroke = passed >= 4 ? '#10b981' : passed === 3 ? '#f59e0b' : '#f43f5e';

  return (
    <svg viewBox="0 0 76 76" className="w-16 h-16 shrink-0 select-none">
      <circle
        cx="38"
        cy="38"
        r={r}
        fill="none"
        stroke={isLight ? '#e2e8f0' : '#1e293b'}
        strokeWidth="4.5"
      />
      <circle
        cx="38"
        cy="38"
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        transform="rotate(-90 38 38)"
      />
      <text
        x="38"
        y="37"
        textAnchor="middle"
        fontSize="12"
        fontWeight="800"
        fill={isLight ? '#0f172a' : '#f8fafc'}
        fontFamily="ui-monospace, monospace"
      >
        {passed} / {total}
      </text>
      <text
        x="38"
        y="48"
        textAnchor="middle"
        fontSize="6.5"
        fontWeight="700"
        fill={isLight ? '#64748b' : '#94a3b8'}
        fontFamily="ui-monospace, monospace"
      >
        {label}
      </text>
    </svg>
  );
};