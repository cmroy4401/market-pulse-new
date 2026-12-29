// src/CHART_PAGE/CHART_OVERLAYS_REG.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CHART_OVERLAYS_REG.ts — STEP 09 (FILE 10/19)
 * IDEMPOTENT KLINECHART V10 CUSTOM OVERLAY REGISTRATIONS & RENDER HELPERS
 * ============================================================================
 *
 * Single Responsibility:
 *   Register Stock Pulse custom KLineChart v10 overlays exactly once
 *   (React 19 StrictMode safe) and push strictly grouped system overlays
 *   (`groupId: "sp_sys_overlays"` — NEVER touches user persistent drawings
 *   under `groupId: "sp_user_drawings"`!):
 *     1. `spLevelLine`  — Permanent GEX / Volume Profile / TPO / OI level line
 *     2. `spSmcBreak`   — BOS / CHoCH dashed structure break line + tag
 *     3. `spSmcZone`    — Bull/Bear OB & FVG translucent rectangle (+ CE midpoint)
 *     4. `spRrBox`      — Single active Red (SL risk) / Green (Target reward) R:R box
 *     5. `spJournalMark`— Trade Journal entry/exit arrow marker
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `klinecharts` `registerOverlay`, `getOverlayClass`, `Chart`.
 *   - Exports: `SYS_OVERLAY_GROUP_ID`, `USER_DRAWING_GROUP_ID`,
 *              `ensureCustomOverlaysRegistered`, `syncSystemOverlays`.
 *   - State:   Module-level `registeredSet` guard.
 *
 * Connected Modules:
 *   - Upstream:   `klinecharts`, `./CHART_TYPES`.
 *   - Downstream: `KLINE_CANVAS.tsx`.
 * ============================================================================
 */

import {
  getOverlayClass,
  registerOverlay,
  type Chart,
  type OverlayFigure,
} from "klinecharts";
import type {
  ActiveRrBox,
  ChartJournalMarker,
  ExtractedOverlayLine,
  SmcScanResult,
} from "./CHART_TYPES";

export const SYS_OVERLAY_GROUP_ID = "sp_sys_overlays";
export const USER_DRAWING_GROUP_ID = "sp_user_drawings";

const registeredNames = new Set<string>();

interface LevelLineData {
  readonly label: string;
  readonly color: string;
  readonly dashed: boolean;
}

interface SmcBreakData {
  readonly label: string;
  readonly color: string;
}

interface SmcZoneData {
  readonly label: string;
  readonly fill: string;
  readonly border: string;
  readonly dashed: boolean;
  readonly showMid: boolean;
  readonly midColor: string;
}

interface RrBoxData {
  readonly side: "LONG" | "SHORT";
  readonly source: "STRATEGY_ENGINE" | "SMC_SCAN";
  readonly rr: number;
  readonly entry: number;
  readonly protectedSl: number;
  readonly target1: number;
  readonly target2?: number;
}

interface JournalMarkData {
  readonly label: string;
  readonly color: string;
  readonly alignTop: boolean;
}

function registerOnce(name: string, factory: () => void): void {
  if (registeredNames.has(name)) return;
  if (getOverlayClass(name)) {
    registeredNames.add(name);
    return;
  }
  factory();
  registeredNames.add(name);
}

/** Idempotently registers all 5 custom Stock Pulse overlays on KLineChart v10. */
export function ensureCustomOverlaysRegistered(): void {
  // 1. Horizontal structural level line (GEX, VP, TPO, OI Walls)
  registerOnce("spLevelLine", () => {
    registerOverlay<LevelLineData>({
      name: "spLevelLine",
      totalStep: 2,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ coordinates, bounding, overlay }) => {
        const c0 = coordinates[0];
        if (!c0) return [];
        const ext = overlay.extendData;
        const color = ext?.color ?? "#60a5fa";
        const label = ext?.label ?? "";
        const price = overlay.points[0]?.value;
        const priceText =
          typeof price === "number" && Number.isFinite(price)
            ? ` ${price.toFixed(2)}`
            : "";

        return [
          {
            type: "line",
            attrs: {
              coordinates: [
                { x: 0, y: c0.y },
                { x: bounding.width, y: c0.y },
              ],
            },
            styles: {
              style: ext?.dashed ? "dashed" : "solid",
              color,
              size: 1.25,
              dashedValue: [5, 4],
            },
          },
          {
            type: "text",
            attrs: {
              x: Math.max(8, bounding.width - 6),
              y: Math.max(14, Math.min(bounding.height - 6, c0.y - 2)),
              text: `${label}${priceText}`,
              align: "right",
              baseline: "bottom",
            },
            styles: {
              color: "#ffffff",
              backgroundColor: color,
              borderRadius: 3,
              paddingLeft: 4,
              paddingRight: 4,
              paddingTop: 1,
              paddingBottom: 1,
              size: 9,
              weight: "bold",
            },
          },
        ];
      },
    });
  });

  // 2. BOS / CHoCH break segment
  registerOnce("spSmcBreak", () => {
    registerOverlay<SmcBreakData>({
      name: "spSmcBreak",
      totalStep: 3,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ coordinates, overlay }) => {
        const p1 = coordinates[0];
        const p2 = coordinates[1];
        if (!p1 || !p2) return [];
        const ext = overlay.extendData;
        const color = ext?.color ?? "#10b981";
        const midX = (p1.x + p2.x) / 2;
        return [
          {
            type: "line",
            attrs: {
              coordinates: [
                { x: p1.x, y: p1.y },
                { x: p2.x, y: p1.y },
              ],
            },
            styles: {
              style: "dashed",
              color,
              size: 1.5,
              dashedValue: [4, 3],
            },
          },
          {
            type: "text",
            attrs: {
              x: midX,
              y: p1.y - 3,
              text: ext?.label ?? "BOS",
              align: "center",
              baseline: "bottom",
            },
            styles: {
              color: "#ffffff",
              backgroundColor: color,
              borderRadius: 3,
              paddingLeft: 4,
              paddingRight: 4,
              paddingTop: 1,
              paddingBottom: 1,
              size: 10,
              weight: "bold",
            },
          },
        ];
      },
    });
  });

  // 3. Translucent Order Block / Fair Value Gap Zone
  registerOnce("spSmcZone", () => {
    registerOverlay<SmcZoneData>({
      name: "spSmcZone",
      totalStep: 3,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ coordinates, bounding, overlay }) => {
        const p1 = coordinates[0];
        const p2 = coordinates[1];
        if (!p1 || !p2) return [];
        const ext = overlay.extendData;
        const topY = Math.min(p1.y, p2.y);
        const botY = Math.max(p1.y, p2.y);
        const leftX = Math.max(0, Math.min(p1.x, p2.x));
        const rightX = Math.min(bounding.width, Math.max(p2.x, bounding.width * 0.98));
        const width = Math.max(24, rightX - leftX);
        const height = Math.max(4, botY - topY);

        const figures: OverlayFigure[] = [
          {
            type: "rect",
            attrs: { x: leftX, y: topY, width, height },
            styles: {
              style: "stroke_fill",
              color: ext?.fill ?? "rgba(16, 185, 129, 0.14)",
              borderColor: ext?.border ?? "#10b981",
              borderSize: 1,
              borderStyle: ext?.dashed ? "dashed" : "solid",
              borderDashedValue: [4, 3],
            },
          },
        ];

        if (ext?.showMid) {
          const midY = (topY + botY) / 2;
          figures.push({
            type: "line",
            attrs: {
              coordinates: [
                { x: leftX, y: midY },
                { x: leftX + width, y: midY },
              ],
            },
            styles: {
              style: "dashed",
              color: ext.midColor,
              size: 1,
              dashedValue: [3, 3],
            },
          });
        }

        figures.push({
          type: "text",
          attrs: {
            x: leftX + 6,
            y: topY + height / 2,
            text: ext?.label ?? "OB",
            align: "left",
            baseline: "middle",
          },
          styles: {
            color: ext?.border ?? "#10b981",
            size: 10,
            weight: "bold",
          },
        });

        return figures;
      },
    });
  });

  // 4. Single Red (Risk/SL) / Green (Reward/Target) R:R Position Box
  registerOnce("spRrBox", () => {
    registerOverlay<RrBoxData>({
      name: "spRrBox",
      totalStep: 4,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ coordinates, bounding, overlay }) => {
        const entryPt = coordinates[0];
        const slPt = coordinates[1];
        const tgtPt = coordinates[2];
        if (!entryPt || !slPt || !tgtPt) return [];
        const ext = overlay.extendData;
        if (!ext) return [];

        const leftX = Math.max(0, Math.min(entryPt.x, bounding.width - 140));
        const rightX = Math.min(bounding.width - 6, Math.max(leftX + 130, bounding.width - 14));
        const width = Math.max(80, rightX - leftX);

        const rewTop = Math.min(entryPt.y, tgtPt.y);
        const rewHeight = Math.max(2, Math.abs(tgtPt.y - entryPt.y));

        const riskTop = Math.min(entryPt.y, slPt.y);
        const riskHeight = Math.max(2, Math.abs(slPt.y - entryPt.y));

        const sourceBadge = ext.source === "SMC_SCAN" ? "SMC" : "STRAT";

        return [
          {
            type: "rect",
            attrs: { x: leftX, y: rewTop, width, height: rewHeight },
            styles: {
              style: "stroke_fill",
              color: "rgba(16, 185, 129, 0.12)",
              borderColor: "#10b981",
              borderSize: 1.2,
            },
          },
          {
            type: "rect",
            attrs: { x: leftX, y: riskTop, width, height: riskHeight },
            styles: {
              style: "stroke_fill",
              color: "rgba(244, 63, 94, 0.12)",
              borderColor: "#f43f5e",
              borderSize: 1.2,
            },
          },
          {
            type: "line",
            attrs: {
              coordinates: [
                { x: leftX, y: entryPt.y },
                { x: leftX + width, y: entryPt.y },
              ],
            },
            styles: {
              style: "solid",
              color: "#e5e7eb",
              size: 1.5,
            },
          },
          {
            type: "text",
            attrs: {
              x: leftX + width - 5,
              y: Math.max(48, Math.min(bounding.height - 26, rewTop + 11)),
              text: `${sourceBadge} T1 ${ext.target1.toFixed(0)} · 1:${ext.rr.toFixed(1)}`,
              align: "right",
              baseline: "middle",
            },
            styles: {
              color: "#ffffff",
              backgroundColor: "#047857",
              borderRadius: 3,
              paddingLeft: 5,
              paddingRight: 5,
              paddingTop: 2,
              paddingBottom: 2,
              size: 9,
              weight: "bold",
            },
          },
          {
            type: "text",
            attrs: {
              x: leftX + width - 5,
              y: Math.max(34, Math.min(bounding.height - 10, riskTop + riskHeight - 11)),
              text: `SL ${ext.protectedSl.toFixed(0)}`,
              align: "right",
              baseline: "middle",
            },
            styles: {
              color: "#ffffff",
              backgroundColor: "#be123c",
              borderRadius: 3,
              paddingLeft: 5,
              paddingRight: 5,
              paddingTop: 2,
              paddingBottom: 2,
              size: 9,
              weight: "bold",
            },
          },
        ];
      },
    });
  });

  // 5. Journal Trade Entry / Exit Marker
  registerOnce("spJournalMark", () => {
    registerOverlay<JournalMarkData>({
      name: "spJournalMark",
      totalStep: 2,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ coordinates, overlay }) => {
        const c0 = coordinates[0];
        if (!c0) return [];
        const ext = overlay.extendData;
        const color = ext?.color ?? "#a855f7";
        const yOff = ext?.alignTop ? -14 : 14;
        return [
          {
            type: "circle",
            attrs: { x: c0.x, y: c0.y, r: 5 },
            styles: {
              style: "stroke_fill",
              color,
              borderColor: "#ffffff",
              borderSize: 1.5,
            },
          },
          {
            type: "text",
            attrs: {
              x: c0.x,
              y: c0.y + yOff,
              text: ext?.label ?? "TRADE",
              align: "center",
              baseline: "middle",
            },
            styles: {
              color: "#ffffff",
              backgroundColor: color,
              borderRadius: 3,
              paddingLeft: 5,
              paddingRight: 5,
              paddingTop: 2,
              paddingBottom: 2,
              size: 10,
              weight: "bold",
            },
          },
        ];
      },
    });
  });
}

function toneToHex(tone: ExtractedOverlayLine["tone"]): string {
  switch (tone) {
    case "up":
      return "#10b981";
    case "down":
      return "#f43f5e";
    case "warn":
      return "#d97706";
    case "accent":
      return "#c80e7d";
    default:
      return "#64748b";
  }
}

export interface SyncSystemOverlaysParams {
  readonly levelLines: readonly ExtractedOverlayLine[];
  readonly smcScan: SmcScanResult | null;
  readonly showSmc: boolean;
  readonly activeRrBox: ActiveRrBox | null;
  readonly journalMarker: ChartJournalMarker | null;
  readonly lastBarTimeMs: number;
}

/**
 * Replaces ONLY system-generated overlays (`groupId: "sp_sys_overlays"`),
 * guaranteeing user persistent drawings remain 100% untouched.
 */
export function syncSystemOverlays(
  chart: Chart,
  params: SyncSystemOverlaysParams,
): void {
  ensureCustomOverlaysRegistered();
  chart.removeOverlay({ groupId: SYS_OVERLAY_GROUP_ID });

  const {
    levelLines,
    smcScan,
    showSmc,
    activeRrBox,
    journalMarker,
    lastBarTimeMs,
  } = params;

  const anchorTs = lastBarTimeMs > 0 ? lastBarTimeMs : Date.now();

  // 1. Permanent structural levels (GEX / VP / TPO / OI)
  for (const line of levelLines) {
    chart.createOverlay({
      name: "spLevelLine",
      groupId: SYS_OVERLAY_GROUP_ID,
      lock: true,
      points: [{ timestamp: anchorTs, value: line.price }],
      extendData: {
        label: line.label,
        color: toneToHex(line.tone),
        dashed: Boolean(line.dashed),
      } satisfies LevelLineData,
    });
  }

  // 2. NSBOT-style SMC Scan (BOS / CHoCH / Bull-Bear OB / Bull-Bear FVG)
  if (showSmc && smcScan) {
    for (const ob of smcScan.orderBlocks) {
      const isBull = ob.side === "BULL";
      const fill = isBull
        ? ob.mitigated
          ? "rgba(16, 185, 129, 0.05)"
          : "rgba(16, 185, 129, 0.16)"
        : ob.mitigated
          ? "rgba(244, 63, 94, 0.05)"
          : "rgba(244, 63, 94, 0.16)";
      const border = isBull ? "#10b981" : "#f43f5e";
      chart.createOverlay({
        name: "spSmcZone",
        groupId: SYS_OVERLAY_GROUP_ID,
        lock: true,
        points: [
          { timestamp: ob.formedTimeMs, value: ob.top },
          { timestamp: anchorTs, value: ob.bottom },
        ],
        extendData: {
          label: `${isBull ? "Bull OB" : "Bear OB"}${ob.mitigated ? " (mit.)" : ""}`,
          fill,
          border,
          dashed: ob.mitigated,
          showMid: !ob.mitigated,
          midColor: border,
        } satisfies SmcZoneData,
      });
    }

    for (const fvg of smcScan.fairValueGaps) {
      const isBull = fvg.side === "BULL";
      const fill = isBull
        ? fvg.filled
          ? "rgba(56, 189, 248, 0.04)"
          : "rgba(56, 189, 248, 0.14)"
        : fvg.filled
          ? "rgba(245, 158, 11, 0.04)"
          : "rgba(245, 158, 11, 0.14)";
      const border = isBull ? "#0ea5e9" : "#f59e0b";
      chart.createOverlay({
        name: "spSmcZone",
        groupId: SYS_OVERLAY_GROUP_ID,
        lock: true,
        points: [
          { timestamp: fvg.formedTimeMs, value: fvg.top },
          { timestamp: anchorTs, value: fvg.bottom },
        ],
        extendData: {
          label: `${isBull ? "Bull FVG" : "Bear FVG"}${fvg.fillPct > 0 ? ` ${fvg.fillPct}%` : ""}`,
          fill,
          border,
          dashed: true,
          showMid: !fvg.filled,
          midColor: border,
        } satisfies SmcZoneData,
      });
    }

    for (const ev of smcScan.structureEvents) {
      chart.createOverlay({
        name: "spSmcBreak",
        groupId: SYS_OVERLAY_GROUP_ID,
        lock: true,
        points: [
          { timestamp: ev.pivotTimeMs, value: ev.level },
          { timestamp: ev.breakTimeMs, value: ev.level },
        ],
        extendData: {
          label: `${ev.side === "BULL" ? "▲" : "▼"} ${ev.kind}`,
          color: ev.side === "BULL" ? "#10b981" : "#f43f5e",
        } satisfies SmcBreakData,
      });
    }
  }

  // 3. Single Active Red/Green Risk-Reward Box
  if (activeRrBox) {
    chart.createOverlay({
      name: "spRrBox",
      groupId: SYS_OVERLAY_GROUP_ID,
      lock: true,
      points: [
        { timestamp: activeRrBox.startTimeMs, value: activeRrBox.entry },
        { timestamp: activeRrBox.endTimeMs, value: activeRrBox.protectedSl },
        { timestamp: activeRrBox.endTimeMs, value: activeRrBox.target1 },
      ],
      extendData: {
        side: activeRrBox.side,
        source: activeRrBox.source,
        rr: activeRrBox.rr,
        entry: activeRrBox.entry,
        protectedSl: activeRrBox.protectedSl,
        target1: activeRrBox.target1,
        ...(activeRrBox.target2 !== undefined
          ? { target2: activeRrBox.target2 }
          : {}),
      } satisfies RrBoxData,
    });
  }

  // 4. Optional Journal Trade Entry / Exit Markers (from PROFILE_PAGE)
  if (journalMarker) {
    chart.createOverlay({
      name: "spJournalMark",
      groupId: SYS_OVERLAY_GROUP_ID,
      lock: true,
      points: [{ timestamp: journalMarker.entryTimeMs, value: journalMarker.entryPrice }],
      extendData: {
        label: `ENTRY ${journalMarker.side}`,
        color: "#7c3aed",
        alignTop: journalMarker.side === "SHORT",
      } satisfies JournalMarkData,
    });
    if (
      journalMarker.exitTimeMs !== undefined &&
      journalMarker.exitPrice !== undefined
    ) {
      const won =
        journalMarker.netPnl !== undefined
          ? journalMarker.netPnl >= 0
          : journalMarker.side === "LONG"
            ? journalMarker.exitPrice >= journalMarker.entryPrice
            : journalMarker.exitPrice <= journalMarker.entryPrice;
      chart.createOverlay({
        name: "spJournalMark",
        groupId: SYS_OVERLAY_GROUP_ID,
        lock: true,
        points: [{ timestamp: journalMarker.exitTimeMs, value: journalMarker.exitPrice }],
        extendData: {
          label: "EXIT",
          color: won ? "#059669" : "#e11d48",
          alignTop: journalMarker.side === "LONG",
        } satisfies JournalMarkData,
      });
    }
    if (journalMarker.stopLoss !== undefined) {
      chart.createOverlay({
        name: "spLevelLine",
        groupId: SYS_OVERLAY_GROUP_ID,
        lock: true,
        points: [{ timestamp: anchorTs, value: journalMarker.stopLoss }],
        extendData: {
          label: "Journal SL",
          color: "#f43f5e",
          dashed: true,
        } satisfies LevelLineData,
      });
    }
    if (journalMarker.target !== undefined) {
      chart.createOverlay({
        name: "spLevelLine",
        groupId: SYS_OVERLAY_GROUP_ID,
        lock: true,
        points: [{ timestamp: anchorTs, value: journalMarker.target }],
        extendData: {
          label: "Journal Tgt",
          color: "#10b981",
          dashed: true,
        } satisfies LevelLineData,
      });
    }
  }
}
