// src/PROFILE_PAGE/PROFILE_CHARTS.tsx
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/PROFILE_CHARTS.tsx — STEP 05 (FILE 06/13)
 * RECHARTS JOURNAL ANALYTICS SUITE (EQUITY, DRAWDOWN, DAILY/MONTHLY P&L, R)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the 4 institutional trading journal charts using `recharts` +
 *   reactive `STYLES_LIB` CSS tokens (`useThemeCssVar`) with zero fake or
 *   placeholder series:
 *     1. Equity Curve (`AreaChart` + starting-capital / zero `ReferenceLine`)
 *     2. Drawdown Curve (`AreaChart`, non-positive fill anchored to `0`)
 *     3. Daily / Monthly P&L Bars (`BarChart` with profit/loss `Cell` fills +
 *        `CapsuleSegmented` `Daily | Monthly` switch)
 *     4. R-Multiple Distribution (`BarChart` across 7 institutional R buckets)
 *   Disables chart transitions automatically when `usePrefersReducedMotion()`
 *   is enabled and renders clean empty-state cards when no closed trades exist.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `recharts` chart primitives; `CapsuleSegmented`, `fmtInr`,
 *              `fmtPct`, `fmtR`, `useIsDarkTheme`, `usePrefersReducedMotion`,
 *              `useThemeCssVar` from `../SHARED_LIB`; analytics point types
 *              from `./JOURNAL_ANALYTICS`.
 *   - Exports: `PnlBarPeriod`, `ProfileChartsProps`, `PROFILE_CHARTS`.
 *   - State:   Local `pnlPeriod` (`"DAILY" | "MONTHLY"`) via `useState`.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `JOURNAL_ANALYTICS.ts` (04/13).
 *   - Downstream: `PROFILE_PAGE.tsx` (11/13) and `index.ts` (13/13).
 * ============================================================================
 */

import { memo, useId, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Rectangle,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  CapsuleSegmented,
  fmtInr,
  fmtPct,
  fmtR,
  useIsDarkTheme,
  usePrefersReducedMotion,
  useThemeCssVar,
  type CapsuleSegmentedOption,
} from "../SHARED_LIB";
import type {
  DailyPnlBucket,
  EquityCurvePoint,
  MonthlyPnlBucket,
  RMultipleBucket,
} from "./JOURNAL_ANALYTICS";

export type PnlBarPeriod = "DAILY" | "MONTHLY";

export interface ProfileChartsProps {
  readonly equityCurve: readonly EquityCurvePoint[];
  readonly dailyPnlSeries: readonly DailyPnlBucket[];
  readonly monthlyPnlSeries: readonly MonthlyPnlBucket[];
  readonly rHistogram: readonly RMultipleBucket[];
  readonly startingCapitalInr: number;
  readonly className?: string;
}

interface PnlBarDatum {
  readonly key: string;
  readonly label: string;
  readonly netPnl: number;
  readonly grossPnl: number;
  readonly charges: number;
  readonly trades: number;
  readonly wins: number;
  readonly losses: number;
}

interface ChartThemePalette {
  readonly accent: string;
  readonly up: string;
  readonly down: string;
  readonly grid: string;
  readonly axisText: string;
  readonly refLine: string;
}

const PNL_PERIOD_OPTIONS: readonly CapsuleSegmentedOption<PnlBarPeriod>[] =
  Object.freeze([
    { value: "DAILY", label: "Daily" },
    { value: "MONTHLY", label: "Monthly" },
  ]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readTooltipDatum<T>(rawProps: unknown): T | null {
  if (!isRecord(rawProps) || rawProps.active !== true) return null;
  const payloadList = rawProps.payload;
  if (!Array.isArray(payloadList) || payloadList.length === 0) return null;
  const first = payloadList[0];
  if (!isRecord(first) || !("payload" in first)) return null;
  return (first.payload as T | undefined) ?? null;
}

function formatCompactAxisInr(value: number): string {
  if (!Number.isFinite(value)) return "";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(1)}Cr`;
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(1)}L`;
  if (abs >= 1_000) return `${sign}₹${(abs / 1_000).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

function formatShortDateTick(dateKey: string): string {
  if (dateKey.length >= 10) {
    return dateKey.slice(5); // MM-DD
  }
  return dateKey;
}

function useChartPalette(): ChartThemePalette {
  const isDark = useIsDarkTheme();

  const accent = useThemeCssVar("--accent", isDark ? "#38bdf8" : "#0284c7");
  const up = useThemeCssVar("--up", isDark ? "#22c55e" : "#15803d");
  const down = useThemeCssVar("--down", isDark ? "#ef4444" : "#b91c1c");
  const grid = useThemeCssVar(
    "--hairline",
    isDark ? "rgba(148, 163, 184, 0.16)" : "rgba(15, 23, 42, 0.12)",
  );
  const axisText = useThemeCssVar(
    "--text-muted",
    isDark ? "#94a3b8" : "#475569",
  );
  const refLine = useThemeCssVar(
    "--line",
    isDark ? "rgba(148, 163, 184, 0.4)" : "rgba(15, 23, 42, 0.3)",
  );

  return useMemo(
    () => ({
      accent,
      up,
      down,
      grid,
      axisText,
      refLine,
    }),
    [accent, up, down, grid, axisText, refLine],
  );
}

interface EmptyChartPlaceholderProps {
  readonly message: string;
}

function EmptyChartPlaceholder({ message }: EmptyChartPlaceholderProps) {
  return (
    <div className="sp-profile-chart-empty" role="status">
      <span>{message}</span>
    </div>
  );
}
/**
 * 4-card Recharts analytics grid (Equity Curve, Drawdown, Daily/Monthly P&L,
 * and R-Multiple Distribution) with accessible tooltips and reduced-motion
 * compliance.
 */
export const PROFILE_CHARTS = memo(function PROFILE_CHARTS({
  equityCurve,
  dailyPnlSeries,
  monthlyPnlSeries,
  rHistogram,
  startingCapitalInr,
  className = "",
}: ProfileChartsProps) {
  const [pnlPeriod, setPnlPeriod] = useState<PnlBarPeriod>("DAILY");
  const reduceMotion = usePrefersReducedMotion();
  const palette = useChartPalette();
  const rawUid = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const equityGradId = `sp-eq-grad-${rawUid}`;
  const drawdownGradId = `sp-dd-grad-${rawUid}`;

  const equityData = useMemo(() => [...equityCurve], [equityCurve]);
  const rData = useMemo(() => [...rHistogram], [rHistogram]);
  const hasAnyRData = useMemo(
    () => rHistogram.some((bucket) => bucket.count > 0),
    [rHistogram],
  );

  const pnlBarData = useMemo<PnlBarDatum[]>(() => {
    if (pnlPeriod === "MONTHLY") {
      return monthlyPnlSeries.map((m) => ({
        key: m.monthKey,
        label: m.label,
        netPnl: m.netPnl,
        grossPnl: m.grossPnl,
        charges: m.charges,
        trades: m.trades,
        wins: m.wins,
        losses: m.losses,
      }));
    }
    return dailyPnlSeries.map((d) => ({
      key: d.dateKey,
      label: d.dateKey,
      netPnl: d.netPnl,
      grossPnl: d.grossPnl,
      charges: d.charges,
      trades: d.trades,
      wins: d.wins,
      losses: d.losses,
    }));
  }, [pnlPeriod, dailyPnlSeries, monthlyPnlSeries]);

  const equityRefValue =
    Number.isFinite(startingCapitalInr) && startingCapitalInr > 0
      ? startingCapitalInr
      : 0;

  const equityDomain = useMemo<[number, number] | ["auto", "auto"]>(() => {
    if (equityData.length === 0) return ["auto", "auto"];
    let minVal = equityRefValue;
    let maxVal = equityRefValue;
    for (const pt of equityData) {
      if (pt.equity < minVal) minVal = pt.equity;
      if (pt.equity > maxVal) maxVal = pt.equity;
    }
    const span = maxVal - minVal;
    const pad = span > 0 ? span * 0.08 : Math.max(Math.abs(maxVal) * 0.01, 100);
    return [Math.floor(minVal - pad), Math.ceil(maxVal + pad)];
  }, [equityData, equityRefValue]);

  const animateCharts = !reduceMotion;

  return (
    <section
      aria-label="Trading performance charts"
      className={`sp-profile-charts-grid ${className}`.trim()}
    >
      {/* 1. Equity Curve */}
      <article className="sp-profile-card sp-profile-chart-card">
        <header className="sp-profile-chart-header">
          <div>
            <h3 className="sp-profile-card-title">Equity Curve</h3>
            <p className="sp-profile-card-sub">
              Cumulative realized equity over closed trades
            </p>
          </div>
          {equityData.length > 0 ? (
            <span className="sp-profile-chart-meta sp-profile-num">
              {equityData.length} trade{equityData.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </header>

        <div className="sp-profile-chart-body">
          {equityData.length === 0 ? (
            <EmptyChartPlaceholder message="Close at least one trade to plot your equity curve." />
          ) : (
            <ResponsiveContainer width="100%" height={220} minWidth={0}>
              <AreaChart
                data={equityData}
                margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
              >
                <defs>
                  <linearGradient id={equityGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor={palette.accent}
                      stopOpacity={0.32}
                    />
                    <stop
                      offset="95%"
                      stopColor={palette.accent}
                      stopOpacity={0.02}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke={palette.grid}
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="dateKey"
                  tickFormatter={formatShortDateTick}
                  stroke={palette.axisText}
                  tick={{ fill: palette.axisText, fontSize: 11 }}
                  minTickGap={24}
                />
                <YAxis
                  domain={equityDomain}
                  tickFormatter={formatCompactAxisInr}
                  stroke={palette.axisText}
                  tick={{ fill: palette.axisText, fontSize: 11 }}
                  width={60}
                />
                <ReferenceLine
                  y={equityRefValue}
                  stroke={palette.refLine}
                  strokeDasharray="4 4"
                />
                <Tooltip
                  content={(tooltipProps) => {
                    const pt = readTooltipDatum<EquityCurvePoint>(tooltipProps);
                    if (!pt) return null;
                    return (
                      <div className="sp-profile-tooltip" role="tooltip">
                        <div className="sp-profile-tooltip-title">
                          #{pt.index} · {pt.symbol} ({pt.dateKey})
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Equity</span>
                          <strong className="sp-profile-num">
                            {fmtInr(pt.equity)}
                          </strong>
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Cumulative P&amp;L</span>
                          <strong
                            className={`sp-profile-num ${
                              pt.cumulativePnl >= 0
                                ? "sp-profile-pos"
                                : "sp-profile-neg"
                            }`}
                          >
                            {fmtInr(pt.cumulativePnl)}
                          </strong>
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Trade Net P&amp;L</span>
                          <strong
                            className={`sp-profile-num ${
                              pt.tradeNetPnl >= 0
                                ? "sp-profile-pos"
                                : "sp-profile-neg"
                            }`}
                          >
                            {fmtInr(pt.tradeNetPnl)}
                          </strong>
                        </div>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="equity"
                  stroke={palette.accent}
                  strokeWidth={2}
                  fill={`url(#${equityGradId})`}
                  isAnimationActive={animateCharts}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </article>

      {/* 2. Drawdown Curve */}
      <article className="sp-profile-card sp-profile-chart-card">
        <header className="sp-profile-chart-header">
          <div>
            <h3 className="sp-profile-card-title">Drawdown</h3>
            <p className="sp-profile-card-sub">
              Peak-to-trough underwater equity curve (INR)
            </p>
          </div>
        </header>

        <div className="sp-profile-chart-body">
          {equityData.length === 0 ? (
            <EmptyChartPlaceholder message="Drawdown series appears once closed trades are recorded." />
          ) : (
            <ResponsiveContainer width="100%" height={220} minWidth={0}>
              <AreaChart
                data={equityData}
                margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
              >
                <defs>
                  <linearGradient
                    id={drawdownGradId}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop
                      offset="5%"
                      stopColor={palette.down}
                      stopOpacity={0.04}
                    />
                    <stop
                      offset="95%"
                      stopColor={palette.down}
                      stopOpacity={0.34}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke={palette.grid}
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="dateKey"
                  tickFormatter={formatShortDateTick}
                  stroke={palette.axisText}
                  tick={{ fill: palette.axisText, fontSize: 11 }}
                  minTickGap={24}
                />
                <YAxis
                  tickFormatter={formatCompactAxisInr}
                  stroke={palette.axisText}
                  tick={{ fill: palette.axisText, fontSize: 11 }}
                  width={60}
                />
                <ReferenceLine y={0} stroke={palette.refLine} />
                <Tooltip
                  content={(tooltipProps) => {
                    const pt = readTooltipDatum<EquityCurvePoint>(tooltipProps);
                    if (!pt) return null;
                    const ddToneClass =
                      pt.drawdownInr < 0 ? "sp-profile-neg" : "";
                    return (
                      <div className="sp-profile-tooltip" role="tooltip">
                        <div className="sp-profile-tooltip-title">
                          {pt.dateKey} · {pt.symbol}
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Drawdown (INR)</span>
                          <strong className={`sp-profile-num ${ddToneClass}`}>
                            {fmtInr(pt.drawdownInr)}
                          </strong>
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Drawdown (%)</span>
                          <strong className={`sp-profile-num ${ddToneClass}`}>
                            {fmtPct(pt.drawdownPct, { sign: "auto" })}
                          </strong>
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Peak Equity</span>
                          <strong className="sp-profile-num">
                            {fmtInr(pt.peakEquity)}
                          </strong>
                        </div>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="drawdownInr"
                  stroke={palette.down}
                  strokeWidth={2}
                  fill={`url(#${drawdownGradId})`}
                  isAnimationActive={animateCharts}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </article>

      {/* 3. Daily / Monthly Net P&L Bars */}
      <article className="sp-profile-card sp-profile-chart-card">
        <header className="sp-profile-chart-header">
          <div>
            <h3 className="sp-profile-card-title">
              {pnlPeriod === "DAILY" ? "Daily Net P&L" : "Monthly Net P&L"}
            </h3>
            <p className="sp-profile-card-sub">
              IST realized net P&amp;L after statutory charges
            </p>
          </div>
          <CapsuleSegmented
            options={PNL_PERIOD_OPTIONS}
            value={pnlPeriod}
            onChange={setPnlPeriod}
            size="XS"
            role="radiogroup"
            ariaLabel="P&L aggregation period"
          />
        </header>

        <div className="sp-profile-chart-body">
          {pnlBarData.length === 0 ? (
            <EmptyChartPlaceholder message="Log closed trades to inspect daily or monthly net P&L bars." />
          ) : (
            <ResponsiveContainer width="100%" height={220} minWidth={0}>
              <BarChart
                data={pnlBarData}
                margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
              >
                <CartesianGrid
                  stroke={palette.grid}
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tickFormatter={(val: string) =>
                    pnlPeriod === "DAILY" ? formatShortDateTick(val) : val
                  }
                  stroke={palette.axisText}
                  tick={{ fill: palette.axisText, fontSize: 11 }}
                  minTickGap={20}
                />
                <YAxis
                  tickFormatter={formatCompactAxisInr}
                  stroke={palette.axisText}
                  tick={{ fill: palette.axisText, fontSize: 11 }}
                  width={60}
                />
                <ReferenceLine y={0} stroke={palette.refLine} />
                <Tooltip
                  content={(tooltipProps) => {
                    const row = readTooltipDatum<PnlBarDatum>(tooltipProps);
                    if (!row) return null;
                    return (
                      <div className="sp-profile-tooltip" role="tooltip">
                        <div className="sp-profile-tooltip-title">
                          {row.label}
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Net P&amp;L</span>
                          <strong
                            className={`sp-profile-num ${
                              row.netPnl >= 0
                                ? "sp-profile-pos"
                                : "sp-profile-neg"
                            }`}
                          >
                            {fmtInr(row.netPnl)}
                          </strong>
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Gross P&amp;L</span>
                          <strong className="sp-profile-num">
                            {fmtInr(row.grossPnl)}
                          </strong>
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Charges</span>
                          <strong className="sp-profile-num">
                            {fmtInr(row.charges)}
                          </strong>
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Trades (W/L)</span>
                          <strong className="sp-profile-num">
                            {row.trades} ({row.wins}W / {row.losses}L)
                          </strong>
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="netPnl"
                  isAnimationActive={animateCharts}
                  shape={(barProps: {
                    x?: number;
                    y?: number;
                    width?: number;
                    height?: number;
                    payload?: PnlBarDatum;
                  }) => {
                    const val = barProps.payload?.netPnl ?? 0;
                    const isNeg = val < 0;
                    return (
                      <Rectangle
                        x={barProps.x}
                        y={barProps.y}
                        width={barProps.width}
                        height={barProps.height}
                        radius={isNeg ? [0, 0, 3, 3] : [3, 3, 0, 0]}
                        fill={val >= 0 ? palette.up : palette.down}
                      />
                    );
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </article>

      {/* 4. R-Multiple Distribution */}
      <article className="sp-profile-card sp-profile-chart-card">
        <header className="sp-profile-chart-header">
          <div>
            <h3 className="sp-profile-card-title">R-Multiple Distribution</h3>
            <p className="sp-profile-card-sub">
              Trade count by realized Risk-Reward multiple
            </p>
          </div>
        </header>

        <div className="sp-profile-chart-body">
          {!hasAnyRData ? (
            <EmptyChartPlaceholder message="Add a Stop Loss to closed trades to populate R-multiple distribution." />
          ) : (
            <ResponsiveContainer width="100%" height={220} minWidth={0}>
              <BarChart
                data={rData}
                margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  stroke={palette.grid}
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  stroke={palette.axisText}
                  tick={{ fill: palette.axisText, fontSize: 11 }}
                />
                <YAxis
                  allowDecimals={false}
                  stroke={palette.axisText}
                  tick={{ fill: palette.axisText, fontSize: 11 }}
                  width={36}
                />
                <Tooltip
                  content={(tooltipProps) => {
                    const bucket =
                      readTooltipDatum<RMultipleBucket>(tooltipProps);
                    if (!bucket) return null;
                    return (
                      <div className="sp-profile-tooltip" role="tooltip">
                        <div className="sp-profile-tooltip-title">
                          Bucket: {bucket.label}
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Trades</span>
                          <strong className="sp-profile-num">
                            {bucket.count}
                          </strong>
                        </div>
                        <div className="sp-profile-tooltip-row">
                          <span>Bucket Net P&amp;L</span>
                          <strong
                            className={`sp-profile-num ${
                              bucket.netPnl >= 0
                                ? "sp-profile-pos"
                                : "sp-profile-neg"
                            }`}
                          >
                            {fmtInr(bucket.netPnl)}
                          </strong>
                        </div>
                        {bucket.minR !== null ? (
                          <div className="sp-profile-tooltip-row">
                            <span>Lower Bound</span>
                            <strong className="sp-profile-num">
                              {fmtR(bucket.minR)}
                            </strong>
                          </div>
                        ) : null}
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="count"
                  isAnimationActive={animateCharts}
                  shape={(barProps: {
                    x?: number;
                    y?: number;
                    width?: number;
                    height?: number;
                    payload?: RMultipleBucket;
                  }) => (
                    <Rectangle
                      x={barProps.x}
                      y={barProps.y}
                      width={barProps.width}
                      height={barProps.height}
                      radius={[3, 3, 0, 0]}
                      fill={
                        barProps.payload?.isPositive ? palette.up : palette.down
                      }
                    />
                  )}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </article>
    </section>
  );
});
