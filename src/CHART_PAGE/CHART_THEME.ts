// src/CHART_PAGE/CHART_THEME.ts
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CHART_THEME.ts — STEP 09 (FILE 03/19)
 * KLINECHART V10 STYLE PRESET SYNCED WITH STYLES_LIB DARK / LIGHT TOKENS
 * ============================================================================
 *
 * Single Responsibility:
 *   Build a live-synced `klinecharts` v10 `DeepPartial<Styles>` palette from
 *   Stock Pulse CSS theme variables so switching Dark <-> Light updates grid,
 *   candles, axes, crosshairs, and tooltips cleanly with AA-safe contrast.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Resolved CSS token strings + `isDark` boolean.
 *   - Exports: `ChartResolvedColors`, `resolveChartColors`,
 *              `buildKLineChartStyles`.
 *   - State:   Stateless pure functions.
 *
 * Connected Modules:
 *   - Upstream:   `klinecharts` types.
 *   - Downstream: `KLINE_CANVAS.tsx`.
 * ============================================================================
 */

import type { DeepPartial, Styles } from "klinecharts";

export interface ChartResolvedColors {
  readonly isDark: boolean;
  readonly bg: string;
  readonly surface: string;
  readonly text: string;
  readonly textMuted: string;
  readonly grid: string;
  readonly border: string;
  readonly accent: string;
  readonly up: string;
  readonly down: string;
}

export function resolveChartColors(
  isDark: boolean,
  overrides?: Partial<Omit<ChartResolvedColors, "isDark">>,
): ChartResolvedColors {
  const defaults: ChartResolvedColors = isDark
    ? {
        isDark: true,
        bg: "#090d16",
        surface: "#101724",
        text: "#e6edf7",
        textMuted: "#8ea0b8",
        grid: "rgba(148, 163, 184, 0.09)",
        border: "rgba(148, 163, 184, 0.22)",
        accent: "#38bdf8",
        up: "#10b981",
        down: "#f43f5e",
      }
    : {
        isDark: false,
        bg: "#ffffff",
        surface: "#f1f5f9",
        text: "#0f172a",
        textMuted: "#475569",
        grid: "rgba(15, 23, 42, 0.07)",
        border: "rgba(15, 23, 42, 0.16)",
        accent: "#0284c7",
        up: "#059669",
        down: "#e11d48",
      };

  return {
    isDark,
    bg: overrides?.bg?.trim() || defaults.bg,
    surface: overrides?.surface?.trim() || defaults.surface,
    text: overrides?.text?.trim() || defaults.text,
    textMuted: overrides?.textMuted?.trim() || defaults.textMuted,
    grid: overrides?.grid?.trim() || defaults.grid,
    border: overrides?.border?.trim() || defaults.border,
    accent: overrides?.accent?.trim() || defaults.accent,
    up: overrides?.up?.trim() || defaults.up,
    down: overrides?.down?.trim() || defaults.down,
  };
}

export function buildKLineChartStyles(
  colors: ChartResolvedColors,
): DeepPartial<Styles> {
  return {
    grid: {
      show: true,
      horizontal: {
        show: true,
        size: 1,
        color: colors.grid,
      },
      vertical: {
        show: true,
        size: 1,
        color: colors.grid,
      },
    },
    candle: {
      type: "candle_solid" as Styles["candle"]["type"],
      bar: {
        upColor: colors.up,
        downColor: colors.down,
        noChangeColor: colors.textMuted,
        upBorderColor: colors.up,
        downBorderColor: colors.down,
        noChangeBorderColor: colors.textMuted,
        upWickColor: colors.up,
        downWickColor: colors.down,
        noChangeWickColor: colors.textMuted,
      },
      priceMark: {
        show: true,
        high: { show: true, color: colors.textMuted, textSize: 10 },
        low: { show: true, color: colors.textMuted, textSize: 10 },
        last: {
          show: true,
          upColor: colors.up,
          downColor: colors.down,
          noChangeColor: colors.textMuted,
          line: { show: true, size: 1 },
          text: { show: true, color: "#ffffff", size: 10 },
        },
      },
      tooltip: {
        showRule: "follow_cross" as Styles["candle"]["tooltip"]["showRule"],
        showType: "rect" as Styles["candle"]["tooltip"]["showType"],
        offsetLeft: 6,
        offsetTop: 6,
        title: {
          show: false,
        },
        legend: {
          size: 10,
          color: colors.text,
        },
        rect: {
          position: "pointer" as NonNullable<
            Styles["candle"]["tooltip"]["rect"]
          >["position"],
          paddingLeft: 8,
          paddingRight: 8,
          paddingTop: 4,
          paddingBottom: 4,
          offsetLeft: 8,
          offsetTop: 8,
          offsetRight: 8,
          offsetBottom: 8,
          borderRadius: 6,
          borderSize: 1,
          borderColor: colors.border,
          color: colors.isDark
            ? "rgba(16, 23, 36, 0.94)"
            : "rgba(255, 255, 255, 0.96)",
        },
      },
    },
    xAxis: {
      show: true,
      axisLine: { show: true, color: colors.border, size: 1 },
      tickLine: { show: true, color: colors.border, size: 1, length: 4 },
      tickText: { show: true, color: colors.textMuted, size: 11 },
    },
    yAxis: {
      show: true,
      axisLine: { show: true, color: colors.border, size: 1 },
      tickLine: { show: true, color: colors.border, size: 1, length: 4 },
      tickText: { show: true, color: colors.textMuted, size: 11 },
    },
    separator: {
      size: 1,
      color: colors.border,
      fill: true,
    },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        line: { show: true, size: 1, color: colors.textMuted },
        text: {
          show: true,
          color: colors.isDark ? "#0e0f12" : "#ffffff",
          backgroundColor: colors.isDark ? "#e5e7eb" : "#111827",
          size: 11,
        },
      },
      vertical: {
        show: true,
        line: { show: true, size: 1, color: colors.textMuted },
        text: {
          show: true,
          color: colors.isDark ? "#0e0f12" : "#ffffff",
          backgroundColor: colors.isDark ? "#e5e7eb" : "#111827",
          size: 11,
        },
      },
    },
    overlay: {
      point: {
        color: colors.accent,
        borderColor: colors.bg,
        borderSize: 1,
        radius: 4,
        activeColor: colors.accent,
        activeBorderColor: "#ffffff",
        activeBorderSize: 2,
        activeRadius: 6,
      },
      line: {
        color: colors.accent,
        size: 1.5,
      },
      text: {
        color: "#ffffff",
        backgroundColor: colors.accent,
        size: 11,
      },
    },
  };
}
