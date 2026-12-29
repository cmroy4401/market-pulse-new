// src/CHART_PAGE/SMC_SCANNER_ENGINE.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/SMC_SCANNER_ENGINE.ts — STEP 09 (FILE 07/19)
 * NSBOT-STYLE 1-CLICK CAUSAL SMC AUTO-STRUCTURE SCANNER (BOS/CHoCH/OB/FVG)
 * ============================================================================
 *
 * Single Responsibility:
 *   Pure, strictly causal (zero-lookahead) Smart Money Concepts scanner triggered
 *   by the 1-click **"Scan Chart"** button:
 *     1. Confirmed swing pivots (`swingLookback = 2..3`)
 *     2. **BOS** (Break of Structure) & **CHoCH** (Change of Character)
 *     3. **Bullish OB / Bearish OB** (last opposing candle prior to strong
 *        displacement impulse, with causal mitigation tracking)
 *     4. **Bullish FVG / Bearish FVG** (3-candle price imbalance with causal
 *        fill % tracking)
 *     5. **Single #1 Red/Green Risk-Reward Box** (`rr >= 1.5` enforced; returns
 *        `null` if no high-confluence setup exists — never draws fake boxes!)
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `FeatureFrame` + `atr` from `../STRATEGIES_LIB`; optional
 *              `MtfHudSnapshot` for directional confluence scoring.
 *   - Exports: `SmcScannerConfig`, `scanChartStructure`.
 *   - State:   Stateless pure function (works seamlessly on Replay slices!).
 *
 * Connected Modules:
 *   - Upstream:   `src/STRATEGIES_LIB`, `./CHART_TYPES`.
 *   - Downstream: `CHART_PAGE.tsx`, `CHART_OVERLAYS_REG.ts`,
 *                 `CHART_SIDE_PANEL.tsx`, future `AI_AGENTS/`.
 * ============================================================================
 */

import { atr, type FeatureFrame } from "../STRATEGIES_LIB";
import type {
  MtfHudSnapshot,
  SmcFairValueGap,
  SmcOrderBlock,
  SmcScanResult,
  SmcSignalBox,
  SmcStructureEvent,
} from "./CHART_TYPES";

export interface SmcScannerConfig {
  readonly swingLookback?: number;
  readonly minDisplacementAtr?: number;
  readonly minFvgAtr?: number;
  readonly minStructuralRR?: number;
  readonly maxStructureEvents?: number;
  readonly maxZonesPerKind?: number;
  readonly hideMitigated?: boolean;
}

interface PivotPoint {
  readonly index: number;
  readonly timeMs: number;
  readonly price: number;
  broken: boolean;
}

function roundPrice(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function getSafeAtr(atrArr: Float64Array, index: number, fallbackPrice: number): number {
  const val = atrArr[index];
  if (val !== undefined && Number.isFinite(val) && val > 0) return val;
  return Math.max(fallbackPrice * 0.002, 0.01);
}

/**
 * Runs a strictly causal SMC scan across `frame` (safe on both live charts and
 * bar-by-bar Replay slices — zero future bars ever consulted).
 */
export function scanChartStructure(
  frame: FeatureFrame,
  options?: SmcScannerConfig,
  mtfHud?: MtfHudSnapshot | null,
): SmcScanResult {
  const n = frame.length;
  const nowMs = n > 0 ? frame.timestampsMs[n - 1] ?? 0 : 0;

  if (n < 15) {
    return {
      structureEvents: [],
      orderBlocks: [],
      fairValueGaps: [],
      signalBox: null,
      summary: {
        trendBias: "RANGE",
        activeBullObCount: 0,
        activeBearObCount: 0,
        activeBullFvgCount: 0,
        activeBearFvgCount: 0,
        bosCount: 0,
        chochCount: 0,
        lastEvent: null,
        asOfMs: nowMs,
        candleCount: n,
      },
    };
  }

  const k = Math.max(2, Math.min(5, Math.trunc(options?.swingLookback ?? 2)));
  const minDispAtr = options?.minDisplacementAtr ?? 0.9;
  const minFvgAtr = options?.minFvgAtr ?? 0.18;
  const minRR = options?.minStructuralRR ?? 1.5;
  const maxEvents = Math.max(2, Math.min(12, options?.maxStructureEvents ?? 6));
  const maxPerKind = Math.max(1, Math.min(8, options?.maxZonesPerKind ?? 4));
  const hideMitigated = Boolean(options?.hideMitigated);

  const atrArr = atr(frame, 14);

  const swingHighs: PivotPoint[] = [];
  const swingLows: PivotPoint[] = [];
  const structureEvents: SmcStructureEvent[] = [];
  const orderBlocks: SmcOrderBlock[] = [];
  const fairValueGaps: SmcFairValueGap[] = [];

  let trendBias: "BULL" | "BEAR" | "RANGE" = "RANGE";

  const pushOrderBlock = (
    side: "BULL" | "BEAR",
    breakBarIdx: number,
    barAtr: number,
  ): void => {
    const startSearch = Math.max(0, breakBarIdx - 10);
    for (let j = breakBarIdx - 1; j >= startSearch; j -= 1) {
      const o = frame.open[j] ?? 0;
      const c = frame.close[j] ?? 0;
      const h = frame.high[j] ?? 0;
      const l = frame.low[j] ?? 0;
      const isOpposing = side === "BULL" ? c < o : c > o;
      if (!isOpposing) continue;

      const impulseMove =
        side === "BULL"
          ? Math.abs((frame.close[breakBarIdx] ?? 0) - l)
          : Math.abs(h - (frame.close[breakBarIdx] ?? 0));
      const dispRatio = barAtr > 0 ? impulseMove / barAtr : 0;
      if (dispRatio < minDispAtr) break;

      const formedTimeMs = frame.timestampsMs[j] ?? 0;
      if (orderBlocks.some((ob) => ob.side === side && ob.formedBarIndex === j)) {
        break;
      }

      orderBlocks.push({
        id: `ob_${side}_${j}`,
        side,
        top: roundPrice(h),
        bottom: roundPrice(l),
        mid: roundPrice((h + l) / 2),
        formedTimeMs,
        formedBarIndex: j,
        mitigated: false,
        displacementAtr: Math.round(dispRatio * 100) / 100,
      });
      break;
    }
  };

  for (let i = 0; i < n; i += 1) {
    const c = frame.close[i] ?? 0;
    const h = frame.high[i] ?? 0;
    const l = frame.low[i] ?? 0;
    const ts = frame.timestampsMs[i] ?? 0;
    const curAtr = getSafeAtr(atrArr, i, c);

    // 1. Update causal mitigation for prior Order Blocks
    for (let m = 0; m < orderBlocks.length; m += 1) {
      const ob = orderBlocks[m];
      if (!ob || ob.mitigated || i <= ob.formedBarIndex + 1) continue;
      const hit =
        ob.side === "BULL" ? c < ob.bottom : c > ob.top;
      if (hit) {
        orderBlocks[m] = {
          ...ob,
          mitigated: true,
          mitigatedTimeMs: ts,
        };
      }
    }

    // 2. Update causal fill % for prior Fair Value Gaps
    for (let m = 0; m < fairValueGaps.length; m += 1) {
      const fvg = fairValueGaps[m];
      if (!fvg || fvg.filled || i <= fvg.formedBarIndex) continue;
      const gapSize = Math.max(fvg.top - fvg.bottom, 1e-9);
      if (fvg.side === "BULL" && l <= fvg.top) {
        const depth = Math.max(0, Math.min(gapSize, fvg.top - l));
        const pct = Math.round((depth / gapSize) * 100);
        if (pct > fvg.fillPct) {
          fairValueGaps[m] = {
            ...fvg,
            fillPct: pct,
            filled: pct >= 90 || c < fvg.bottom,
          };
        }
      } else if (fvg.side === "BEAR" && h >= fvg.bottom) {
        const depth = Math.max(0, Math.min(gapSize, h - fvg.bottom));
        const pct = Math.round((depth / gapSize) * 100);
        if (pct > fvg.fillPct) {
          fairValueGaps[m] = {
            ...fvg,
            fillPct: pct,
            filled: pct >= 90 || c > fvg.top,
          };
        }
      }
    }

    // 3. Causal confirmed swing pivot at index (i - k)
    if (i >= 2 * k) {
      const pIdx = i - k;
      const pHigh = frame.high[pIdx] ?? 0;
      const pLow = frame.low[pIdx] ?? 0;
      const pTs = frame.timestampsMs[pIdx] ?? 0;
      let isHigh = true;
      let isLow = true;
      for (let m = pIdx - k; m <= i; m += 1) {
        if (m === pIdx) continue;
        if ((frame.high[m] ?? 0) > pHigh) isHigh = false;
        if ((frame.low[m] ?? 0) < pLow) isLow = false;
      }
      if (isHigh) {
        swingHighs.push({ index: pIdx, timeMs: pTs, price: pHigh, broken: false });
      }
      if (isLow) {
        swingLows.push({ index: pIdx, timeMs: pTs, price: pLow, broken: false });
      }
    }

    // 4. BOS / CHoCH break detection against last unbroken confirmed swing
    const lastHigh = [...swingHighs].reverse().find((p) => !p.broken);
    const lastLow = [...swingLows].reverse().find((p) => !p.broken);

    if (lastHigh && c > lastHigh.price) {
      lastHigh.broken = true;
      const kind: "BOS" | "CHoCH" = trendBias === "BEAR" ? "CHoCH" : "BOS";
      structureEvents.push({
        id: `ev_${kind}_BULL_${i}`,
        kind,
        side: "BULL",
        level: roundPrice(lastHigh.price),
        pivotTimeMs: lastHigh.timeMs,
        breakTimeMs: ts,
        pivotBarIndex: lastHigh.index,
        breakBarIndex: i,
      });
      trendBias = "BULL";
      pushOrderBlock("BULL", i, curAtr);
    } else if (lastLow && c < lastLow.price) {
      lastLow.broken = true;
      const kind: "BOS" | "CHoCH" = trendBias === "BULL" ? "CHoCH" : "BOS";
      structureEvents.push({
        id: `ev_${kind}_BEAR_${i}`,
        kind,
        side: "BEAR",
        level: roundPrice(lastLow.price),
        pivotTimeMs: lastLow.timeMs,
        breakTimeMs: ts,
        pivotBarIndex: lastLow.index,
        breakBarIndex: i,
      });
      trendBias = "BEAR";
      pushOrderBlock("BEAR", i, curAtr);
    }

    // 5. 3-candle Fair Value Gap (FVG) detection
    if (i >= 2) {
      const h2 = frame.high[i - 2] ?? 0;
      const l2 = frame.low[i - 2] ?? 0;
      if (l > h2) {
        const gap = l - h2;
        if (gap >= minFvgAtr * curAtr) {
          fairValueGaps.push({
            id: `fvg_BULL_${i}`,
            side: "BULL",
            top: roundPrice(l),
            bottom: roundPrice(h2),
            mid: roundPrice((l + h2) / 2),
            formedTimeMs: frame.timestampsMs[i - 1] ?? ts,
            formedBarIndex: i,
            filled: false,
            fillPct: 0,
            gapAtr: Math.round((gap / curAtr) * 100) / 100,
          });
        }
      } else if (h < l2) {
        const gap = l2 - h;
        if (gap >= minFvgAtr * curAtr) {
          fairValueGaps.push({
            id: `fvg_BEAR_${i}`,
            side: "BEAR",
            top: roundPrice(l2),
            bottom: roundPrice(h),
            mid: roundPrice((l2 + h) / 2),
            formedTimeMs: frame.timestampsMs[i - 1] ?? ts,
            formedBarIndex: i,
            filled: false,
            fillPct: 0,
            gapAtr: Math.round((gap / curAtr) * 100) / 100,
          });
        }
      }
    }
  }

  const activeBullObs = orderBlocks.filter((z) => z.side === "BULL" && !z.mitigated);
  const activeBearObs = orderBlocks.filter((z) => z.side === "BEAR" && !z.mitigated);
  const activeBullFvgs = fairValueGaps.filter((z) => z.side === "BULL" && !z.filled);
  const activeBearFvgs = fairValueGaps.filter((z) => z.side === "BEAR" && !z.filled);

  const visibleObs = (
    hideMitigated ? orderBlocks.filter((z) => !z.mitigated) : orderBlocks
  );
  const keptBullObs = visibleObs.filter((z) => z.side === "BULL").slice(-maxPerKind);
  const keptBearObs = visibleObs.filter((z) => z.side === "BEAR").slice(-maxPerKind);

  const visibleFvgs = (
    hideMitigated ? fairValueGaps.filter((z) => !z.filled) : fairValueGaps
  );
  const keptBullFvgs = visibleFvgs.filter((z) => z.side === "BULL").slice(-maxPerKind);
  const keptBearFvgs = visibleFvgs.filter((z) => z.side === "BEAR").slice(-maxPerKind);

  const keptEvents = structureEvents.slice(-maxEvents);
  const lastEvent =
    structureEvents.length > 0
      ? structureEvents[structureEvents.length - 1] ?? null
      : null;

  // Build single highest-confluence Red/Green R:R Box (strictly >= minRR!)
  const lastClose = frame.close[n - 1] ?? 0;
  const lastAtr = getSafeAtr(atrArr, n - 1, lastClose);
  const signalBox = buildSmcSignalBox({
    trendBias,
    lastClose,
    lastAtr,
    nowMs,
    minRR,
    lastEvent,
    activeBullObs,
    activeBearObs,
    activeBullFvgs,
    activeBearFvgs,
    swingHighs,
    swingLows,
    mtfHud,
  });

  return {
    structureEvents: keptEvents,
    orderBlocks: [...keptBullObs, ...keptBearObs].sort(
      (a, b) => a.formedTimeMs - b.formedTimeMs,
    ),
    fairValueGaps: [...keptBullFvgs, ...keptBearFvgs].sort(
      (a, b) => a.formedTimeMs - b.formedTimeMs,
    ),
    signalBox,
    summary: {
      trendBias,
      activeBullObCount: activeBullObs.length,
      activeBearObCount: activeBearObs.length,
      activeBullFvgCount: activeBullFvgs.length,
      activeBearFvgCount: activeBearFvgs.length,
      bosCount: structureEvents.filter((e) => e.kind === "BOS").length,
      chochCount: structureEvents.filter((e) => e.kind === "CHoCH").length,
      lastEvent,
      asOfMs: nowMs,
      candleCount: n,
    },
  };
}

function buildSmcSignalBox(params: {
  readonly trendBias: "BULL" | "BEAR" | "RANGE";
  readonly lastClose: number;
  readonly lastAtr: number;
  readonly nowMs: number;
  readonly minRR: number;
  readonly lastEvent: SmcStructureEvent | null;
  readonly activeBullObs: readonly SmcOrderBlock[];
  readonly activeBearObs: readonly SmcOrderBlock[];
  readonly activeBullFvgs: readonly SmcFairValueGap[];
  readonly activeBearFvgs: readonly SmcFairValueGap[];
  readonly swingHighs: readonly PivotPoint[];
  readonly swingLows: readonly PivotPoint[];
  readonly mtfHud?: MtfHudSnapshot | null;
}): SmcSignalBox | null {
  const { trendBias, lastClose, lastAtr, nowMs, minRR, lastEvent, mtfHud } = params;
  if (trendBias === "RANGE" || lastClose <= 0 || lastAtr <= 0) return null;

  const buffer = lastAtr * 0.25;
  const reasons: string[] = [];
  let confluence = 45;

  if (lastEvent) {
    reasons.push(
      `${lastEvent.side === "BULL" ? "Bullish" : "Bearish"} ${lastEvent.kind} @ ${lastEvent.level}`,
    );
    confluence += lastEvent.kind === "CHoCH" ? 18 : 14;
  }

  if (trendBias === "BULL") {
    const bullOb = [...params.activeBullObs].reverse().find((z) => z.bottom < lastClose);
    const bullFvg = [...params.activeBullFvgs].reverse().find((z) => z.bottom < lastClose);
    if (!bullOb && !bullFvg) return null;

    const anchorZone = bullOb ?? bullFvg!;
    const entry = lastClose <= anchorZone.top * 1.008 ? lastClose : anchorZone.mid;
    const sl = roundPrice(anchorZone.bottom - buffer);
    const risk = entry - sl;
    if (risk <= 0) return null;

    const nearestHigh = [...params.swingHighs]
      .reverse()
      .find((p) => p.price > entry + risk * minRR);
    const target1 = roundPrice(
      nearestHigh ? nearestHigh.price : entry + risk * Math.max(minRR, 2.0),
    );
    const rr = Math.round(((target1 - entry) / risk) * 100) / 100;
    if (!Number.isFinite(rr) || rr < minRR) return null;
    const target2 = roundPrice(entry + risk * Math.max(rr + 0.8, 3.0));

    if (bullOb) {
      reasons.push(`Fresh Bull OB (${bullOb.bottom}–${bullOb.top})`);
      confluence += 15;
    }
    if (bullFvg) {
      reasons.push(`Open Bull FVG (${bullFvg.bottom}–${bullFvg.top})`);
      confluence += 10;
    }
    if (mtfHud && mtfHud.overallBias === "BULLISH") {
      reasons.push(`MTF Aligned (${mtfHud.bullCount} Bull TF)`);
      confluence += 12;
    }

    return {
      source: "SMC_SCAN",
      side: "LONG",
      entry: roundPrice(entry),
      protectedSl: sl,
      target1,
      target2,
      rr,
      confluenceScore: Math.min(98, confluence),
      anchorTimeMs: anchorZone.formedTimeMs,
      endTimeMs: nowMs,
      reasons,
    };
  }

  // BEARISH setup
  const bearOb = [...params.activeBearObs].reverse().find((z) => z.top > lastClose);
  const bearFvg = [...params.activeBearFvgs].reverse().find((z) => z.top > lastClose);
  if (!bearOb && !bearFvg) return null;

  const anchorZone = bearOb ?? bearFvg!;
  const entry = lastClose >= anchorZone.bottom * 0.992 ? lastClose : anchorZone.mid;
  const sl = roundPrice(anchorZone.top + buffer);
  const risk = sl - entry;
  if (risk <= 0) return null;

  const nearestLow = [...params.swingLows]
    .reverse()
    .find((p) => p.price < entry - risk * minRR);
  const target1 = roundPrice(
    nearestLow ? nearestLow.price : entry - risk * Math.max(minRR, 2.0),
  );
  const rr = Math.round(((entry - target1) / risk) * 100) / 100;
  if (!Number.isFinite(rr) || rr < minRR) return null;
  const target2 = roundPrice(Math.max(0.05, entry - risk * Math.max(rr + 0.8, 3.0)));

  if (bearOb) {
    reasons.push(`Fresh Bear OB (${bearOb.bottom}–${bearOb.top})`);
    confluence += 15;
  }
  if (bearFvg) {
    reasons.push(`Open Bear FVG (${bearFvg.bottom}–${bearFvg.top})`);
    confluence += 10;
  }
  if (mtfHud && mtfHud.overallBias === "BEARISH") {
    reasons.push(`MTF Aligned (${mtfHud.bearCount} Bear TF)`);
    confluence += 12;
  }

  return {
    source: "SMC_SCAN",
    side: "SHORT",
    entry: roundPrice(entry),
    protectedSl: sl,
    target1,
    target2,
    rr,
    confluenceScore: Math.min(98, confluence),
    anchorTimeMs: anchorZone.formedTimeMs,
    endTimeMs: nowMs,
    reasons,
  };
}
