/**
 * Diagram geometry — fan chart + gate + connector band (Order Block style).
 */
export interface DiagramLayout {
  W: number;
  H: number;
  pad: number;
  chartL: number;
  chartR: number;
  gateL: number;
  gateR: number;
  gateW: number;
  connL: number;
  connR: number;
  connW: number;
  plotTop: number;
  plotBottom: number;
  zeroY: number;
  axisH: number;
  yOf: (changePct: number, maxAbs: number) => number;
}

export function computeLayout(W: number, H: number): DiagramLayout {
  const pad = 6;
  const axisH = 20;
  const gateW = Math.round(Math.min(48, Math.max(34, W * 0.065)));
  const connW = Math.round(Math.min(70, Math.max(46, W * 0.1)));
  const chartL = pad + 32;
  const connR = W - pad;
  const connL = connR - connW;
  const gateR = connL - 2;
  const gateL = gateR - gateW;
  const chartR = gateL - 4;
  const plotTop = pad + 2;
  const plotBottom = H - pad - axisH;
  const zeroY = (plotTop + plotBottom) / 2;

  const yOf = (changePct: number, maxAbs: number) => {
    const reach = Math.max(maxAbs, 1.5);
    const t = Math.sign(changePct) * Math.pow(Math.min(Math.abs(changePct) / reach, 1), 0.72);
    const half = (plotBottom - plotTop) / 2;
    return zeroY - t * half * 0.92;
  };

  return {
    W,
    H,
    pad,
    chartL,
    chartR,
    gateL,
    gateR,
    gateW,
    connL,
    connR,
    connW,
    plotTop,
    plotBottom,
    zeroY,
    axisH,
    yOf,
  };
}

/** Gate slot Y: bullish top→down, bearish bottom zone */
export function gateSlots(
  layout: DiagramLayout,
  bullCount: number,
  bearCount: number
): { bullYs: number[]; bearYs: number[] } {
  const { plotTop, plotBottom, zeroY } = layout;
  const gap = 1.15;

  const fill = (count: number, top: number, bot: number) => {
    const ys: number[] = [];
    if (count <= 0) return ys;
    const h = Math.min(3.2, (bot - top - 4) / Math.max(count, 1));
    let y = top + 2;
    for (let i = 0; i < count; i++) {
      ys.push(y + h / 2);
      y += h + gap;
    }
    return ys;
  };

  return {
    bullYs: fill(bullCount, plotTop, zeroY - 3),
    bearYs: fill(bearCount, zeroY + 3, plotBottom),
  };
}

export const TIME_TICKS = [
  { label: '09:15', t: 0 },
  { label: '11:00', t: 0.28 },
  { label: '12:00', t: 0.44 },
  { label: '13:00', t: 0.6 },
  { label: '14:00', t: 0.76 },
  { label: '15:30', t: 1 },
];
