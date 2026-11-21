/**
 * Diagram geometry — columns + gate slots (Order Block style).
 * Gate: vertical ranked barcode where every line ends before tiles.
 */
export interface DiagramLayout {
  W: number;
  H: number;
  pad: number;
  sectorsW: number;
  chartL: number;
  chartR: number; // left edge of gate
  gateL: number;
  gateR: number;
  gateW: number;
  tilesL: number;
  midY: number;
  plotTop: number;
  plotBottom: number;
  zeroY: number;
  axisH: number;
  /** Compressed y for a % change */
  yOf: (changePct: number, maxAbs: number) => number;
}

export function computeLayout(W: number, H: number): DiagramLayout {
  const pad = 8;
  const axisH = 22;
  const sectorsW = 0; // sectors drawn in HTML rail outside canvas
  const gateW = Math.round(Math.min(56, Math.max(40, W * 0.07)));
  // Right side reserved in parent HTML; canvas is chart+gate only
  const chartL = pad + 36; // room for % labels
  const gateR = W - pad;
  const gateL = gateR - gateW;
  const chartR = gateL - 4;
  const plotTop = pad + 4;
  const plotBottom = H - pad - axisH;
  const zeroY = (plotTop + plotBottom) / 2;
  const midY = H / 2;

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
    sectorsW,
    chartL,
    chartR,
    gateL,
    gateR,
    gateW,
    tilesL: gateR,
    midY,
    plotTop,
    plotBottom,
    zeroY,
    axisH,
    yOf,
  };
}

/** Gate slot Y positions: bullish from top downward, bearish from bottom upward */
export function gateSlots(
  layout: DiagramLayout,
  bullCount: number,
  bearCount: number
): { bullYs: number[]; bearYs: number[] } {
  const { plotTop, plotBottom, zeroY } = layout;
  const gap = 3;
  const bullZoneH = zeroY - plotTop - 6;
  const bearZoneH = plotBottom - zeroY - 6;

  const bullYs: number[] = [];
  const bearYs: number[] = [];

  if (bullCount > 0) {
    const h = Math.min(4, bullZoneH / bullCount - 0.5);
    const totalH = bullCount * h + (bullCount - 1) * gap;
    let y = plotTop + 4 + Math.max(0, (bullZoneH - totalH) / 2);
    for (let i = 0; i < bullCount; i++) {
      bullYs.push(y + h / 2);
      y += h + gap;
    }
  }

  if (bearCount > 0) {
    const h = Math.min(4, bearZoneH / bearCount - 0.5);
    const totalH = bearCount * h + (bearCount - 1) * gap;
    let y = zeroY + 6 + Math.max(0, (bearZoneH - totalH) / 2);
    for (let i = 0; i < bearCount; i++) {
      bearYs.push(y + h / 2);
      y += h + gap;
    }
  }

  return { bullYs, bearYs };
}

export const TIME_TICKS = [
  { label: '09:15', t: 0 },
  { label: '11:00', t: 0.28 },
  { label: '12:00', t: 0.44 },
  { label: '13:00', t: 0.6 },
  { label: '14:00', t: 0.76 },
  { label: '15:30', t: 1 },
];
