// src/pages/agents/AgentVisualWidgets.tsx
import React, { useEffect, useRef } from 'react';

/**
 * 1. Top Telemetry Animated Histogram Bar Chart (Video top-bar style)
 */
export const MiniHistogramBar: React.FC<{
  values: number[];
  accentColor: string;
  tick: number;
}> = ({ values, accentColor, tick }) => {
  return (
    <div className="flex items-end gap-[2px] h-8 w-full pt-1.5">
      {values.map((v, idx) => {
        // Subtle live oscillation on every tick so bars breathe like the video
        const wave = Math.sin((tick + idx * 1.7) * 0.45) * 14;
        const pct = Math.max(12, Math.min(100, Math.round(v + wave)));
        const isPeak = pct >= 76;
        return (
          <span
            key={idx}
            className="flex-1 rounded-t-[1px] transition-all duration-300"
            style={{
              height: `${pct}%`,
              backgroundColor: isPeak ? accentColor : 'rgba(148, 163, 184, 0.35)',
              boxShadow: isPeak ? `0 0 6px ${accentColor}` : undefined,
            }}
          />
        );
      })}
    </div>
  );
};

/**
 * 2. Video Middle Band: Glowing Fiber-Optic / Neural Strands Canvas
 * Connects the 5 top histogram boxes down to the 4 columns of AI Agent boxes,
 * surging with colored neon strands into the currently active AI Agent column!
 */
export const NeuralStrandCanvas: React.FC<{
  activeAgentIndex: number; // 0..11
  accentColor: string;
}> = ({ activeAgentIndex, accentColor }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let phase = 0;
    const targetCol = activeAgentIndex % 4; // 0, 1, 2, 3

    const render = () => {
      phase += 0.035;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 1200;
      const h = canvas.clientHeight || 110;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const topCenters = [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => f * w);
      const botCenters = [0.125, 0.375, 0.625, 0.875].map((f) => f * w);

      // Background mesh strands (subtle grey/white hair strands like the video)
      for (let i = 0; i < 65; i++) {
        const srcX = topCenters[i % 5] + ((i * 19) % 110) - 55;
        const dstCol = (i + Math.floor(i / 5)) % 4;
        const dstX = botCenters[dstCol] + ((i * 23) % 130) - 65;
        const sway = Math.sin(phase + i * 0.3) * 18;

        ctx.beginPath();
        ctx.moveTo(srcX, 0);
        ctx.bezierCurveTo(
          srcX + sway,
          h * 0.38,
          dstX - sway,
          h * 0.68,
          dstX,
          h
        );
        ctx.strokeStyle =
          dstCol === targetCol
            ? `${accentColor}44`
            : 'rgba(148, 163, 184, 0.13)';
        ctx.lineWidth = dstCol === targetCol ? 1.1 : 0.7;
        ctx.stroke();
      }

      // Active glowing neon energy bundle surging into the active AI Agent's column
      const activeDstX = botCenters[targetCol];
      for (let j = 0; j < 28; j++) {
        const srcIdx = (j + targetCol) % 5;
        const srcX = topCenters[srcIdx] + (j - 14) * 4.5;
        const dstX = activeDstX + (j - 14) * 5.2;
        const wave = Math.cos(phase * 1.6 + j * 0.4) * 14;

        ctx.beginPath();
        ctx.moveTo(srcX, 0);
        ctx.bezierCurveTo(
          srcX + wave,
          h * 0.35,
          dstX - wave,
          h * 0.65,
          dstX,
          h
        );
        ctx.strokeStyle = accentColor;
        ctx.globalAlpha = 0.25 + 0.35 * Math.sin(phase * 2 + j * 0.5);
        ctx.lineWidth = j % 4 === 0 ? 1.8 : 1.0;
        ctx.stroke();
      }

      ctx.globalAlpha = 1;
      ctx.restore();
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [activeAgentIndex, accentColor]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-24 sm:h-28 block pointer-events-none select-none"
    />
  );
};

/**
 * 3. 5-Axis Pentagon Radar Chart (Video `guess.data` style)
 */
export const AgentRadarSvg: React.FC<{
  scores: [number, number, number, number, number];
  labels: [string, string, string, string, string];
  accentColor: string;
}> = ({ scores, labels, accentColor }) => {
  const cx = 75;
  const cy = 58;
  const rMax = 38;
  const angles = [-90, -18, 54, 126, 198].map((deg) => (deg * Math.PI) / 180);

  const pt = (a: number, r: number) => ({
    x: Number((cx + r * Math.cos(a)).toFixed(1)),
    y: Number((cy + r * Math.sin(a)).toFixed(1)),
  });

  const ring = (f: number) =>
    angles
      .map((a) => {
        const p = pt(a, rMax * f);
        return `${p.x},${p.y}`;
      })
      .join(' ');

  const poly = angles
    .map((a, i) => {
      const p = pt(a, rMax * Math.max(0.2, Math.min(1, scores[i] / 100)));
      return `${p.x},${p.y}`;
    })
    .join(' ');

  return (
    <svg viewBox="0 0 150 116" className="w-full h-28 select-none overflow-visible">
      {[0.35, 0.7, 1].map((f) => (
        <polygon
          key={f}
          points={ring(f)}
          fill="none"
          stroke="rgba(148,163,184,0.25)"
          strokeWidth="0.8"
        />
      ))}
      {angles.map((a, i) => {
        const end = pt(a, rMax);
        const lbl = pt(a, rMax + 11);
        return (
          <g key={i}>
            <line
              x1={cx}
              y1={cy}
              x2={end.x}
              y2={end.y}
              stroke="rgba(148,163,184,0.22)"
              strokeWidth="0.7"
            />
            <text
              x={lbl.x}
              y={lbl.y + 2.5}
              textAnchor="middle"
              fontSize="7"
              fontWeight="700"
              fill="#94a3b8"
              fontFamily="ui-monospace, monospace"
            >
              {labels[i]}
            </text>
          </g>
        );
      })}
      <polygon
        points={poly}
        fill={`${accentColor}33`}
        stroke={accentColor}
        strokeWidth="1.6"
        className="transition-all duration-500"
      />
      {angles.map((a, i) => {
        const p = pt(a, rMax * Math.max(0.2, Math.min(1, scores[i] / 100)));
        return <circle key={i} cx={p.x} cy={p.y} r="2.3" fill={accentColor} />;
      })}
    </svg>
  );
};

/**
 * 4. Animated Particle Cluster Cloud (Video `profile.cloud` style)
 */
export const ParticleCloudSvg: React.FC<{
  buyersPct: number;
  tick: number;
}> = ({ buyersPct, tick }) => {
  // Two clusters: Buyers cluster (top-right) & Sellers cluster (bottom-left)
  const dots = Array.from({ length: 34 }, (_, i) => {
    const isBuyerCluster = i < Math.round((buyersPct / 100) * 34);
    const baseCx = isBuyerCluster ? 98 : 44;
    const baseCy = isBuyerCluster ? 34 : 58;
    const angle = (i * 137.5 * Math.PI) / 180 + tick * 0.08;
    const radius = ((i * 7) % 22) + 3 + Math.sin(tick * 0.2 + i) * 2.5;
    return {
      x: Number((baseCx + Math.cos(angle) * radius).toFixed(1)),
      y: Number((baseCy + Math.sin(angle) * radius * 0.75).toFixed(1)),
      c: isBuyerCluster ? '#4ade80' : '#fb7185',
      r: i % 5 === 0 ? 2.1 : 1.3,
    };
  });

  return (
    <svg viewBox="0 0 145 86" className="w-full h-24 select-none">
      <line
        x1="44"
        y1="58"
        x2="98"
        y2="34"
        stroke="rgba(148,163,184,0.25)"
        strokeDasharray="2 2"
        strokeWidth="0.8"
      />
      {dots.map((d, idx) => (
        <circle
          key={idx}
          cx={d.x}
          cy={d.y}
          r={d.r}
          fill={d.c}
          opacity={0.85}
          className="transition-all duration-300"
        />
      ))}
      <text x="8" y="14" fontSize="6.5" fill="#94a3b8" fontFamily="ui-monospace, monospace">
        YOU · INSTITUTIONAL CLUSTERS
      </text>
      <text x="8" y="80" fontSize="6.5" fill="#cbd5e1" fontFamily="ui-monospace, monospace">
        2 clusters · {buyersPct}% buyer dominance
      </text>
    </svg>
  );
};

/**
 * 5. Rotating 3D Wireframe Cube & Node Graph (Video `memory.graph` style)
 */
export const RotatingWireframeCubeSvg: React.FC<{
  tick: number;
}> = ({ tick }) => {
  const angle = tick * 0.14;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const vertices = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ].map(([x, y, z]) => {
    const rx = x * cos - z * sin;
    const rz = x * sin + z * cos;
    const ry = y * 0.88 - rz * 0.25;
    return {
      px: Number((72 + rx * 23).toFixed(1)),
      py: Number((44 + ry * 20).toFixed(1)),
    };
  });

  const edges = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 4],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
    [0, 6],
    [1, 7],
  ];

  return (
    <svg viewBox="0 0 144 88" className="w-full h-24 select-none">
      {edges.map(([a, b], i) => (
        <line
          key={i}
          x1={vertices[a].px}
          y1={vertices[a].py}
          x2={vertices[b].px}
          y2={vertices[b].py}
          stroke={i >= 12 ? 'rgba(56,189,248,0.45)' : 'rgba(226,232,240,0.45)'}
          strokeWidth="0.9"
        />
      ))}
      {vertices.map((v, i) => (
        <circle
          key={i}
          cx={v.px}
          cy={v.py}
          r={i % 2 === 0 ? 2.3 : 1.7}
          fill={i % 2 === 0 ? '#38bdf8' : '#f8fafc'}
        />
      ))}
    </svg>
  );
};

/**
 * 6. Sweeping Radar Crosshair Scanner (Video `recheck` style)
 */
export const CrosshairScannerSvg: React.FC<{
  tick: number;
}> = ({ tick }) => {
  const angle = (tick * 24) % 360;
  const rad = (angle * Math.PI) / 180;
  const lx = Number((72 + 28 * Math.cos(rad)).toFixed(1));
  const ly = Number((44 + 28 * Math.sin(rad)).toFixed(1));

  return (
    <svg viewBox="0 0 144 88" className="w-full h-24 select-none">
      <circle
        cx="72"
        cy="44"
        r="28"
        fill="none"
        stroke="rgba(148,163,184,0.3)"
        strokeWidth="0.9"
      />
      <circle
        cx="72"
        cy="44"
        r="16"
        fill="none"
        stroke="rgba(148,163,184,0.22)"
        strokeDasharray="2 2"
        strokeWidth="0.8"
      />
      <line x1="36" y1="44" x2="108" y2="44" stroke="rgba(148,163,184,0.25)" strokeWidth="0.8" />
      <line x1="72" y1="10" x2="72" y2="78" stroke="rgba(148,163,184,0.25)" strokeWidth="0.8" />
      <line x1="72" y1="44" x2={lx} y2={ly} stroke="#4ade80" strokeWidth="1.5" />
      <circle cx="82" cy="34" r="2.2" fill="#4ade80" />
      <circle cx="61" cy="52" r="2" fill="#38bdf8" />
      <circle cx="77" cy="56" r="1.8" fill="#4ade80" />
    </svg>
  );
};

/**
 * 7. Circular Lockdown / Verdict Gauge Ring (Video `lockdown 5/5` style)
 */
export const CircularGateGaugeSvg: React.FC<{
  passed: number;
  total: number;
  subLabel: string;
}> = ({ passed, total, subLabel }) => {
  const r = 30;
  const circ = 2 * Math.PI * r;
  const ratio = Math.max(0, Math.min(1, passed / Math.max(1, total)));
  const offset = circ * (1 - ratio);

  return (
    <svg viewBox="0 0 120 84" className="w-full h-24 select-none">
      <circle
        cx="60"
        cy="42"
        r={r}
        fill="none"
        stroke="rgba(148,163,184,0.2)"
        strokeWidth="4"
      />
      <circle
        cx="60"
        cy="42"
        r={r}
        fill="none"
        stroke="#4ade80"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        transform="rotate(-90 60 42)"
        className="transition-all duration-500"
      />
      <text
        x="60"
        y="44"
        textAnchor="middle"
        fontSize="14"
        fontWeight="800"
        fill="#f8fafc"
        fontFamily="ui-monospace, monospace"
      >
        {passed} / {total}
      </text>
      <text
        x="60"
        y="56"
        textAnchor="middle"
        fontSize="6.5"
        fill="#94a3b8"
        fontFamily="ui-monospace, monospace"
      >
        {subLabel}
      </text>
    </svg>
  );
};