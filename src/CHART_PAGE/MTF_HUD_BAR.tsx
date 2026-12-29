// src/CHART_PAGE/MTF_HUD_BAR.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/MTF_HUD_BAR.tsx — STEP 09 (FILE 13/19)
 * UPGRADED REAL MULTI-TIMEFRAME (MTF) HUD BAR (RSI / DI+ / DI- / ADX / HEAT)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the upgraded MTF HUD strip powered by `MTF_HUD_ENGINE.ts` (real
 *   higher-timeframe candles from `DATA_HUB`, never resampled 1m guesses):
 *     - Active-timeframe `RSI`, `DI+`, `DI-`, `ADX` badges
 *     - Clickable Green/Red/Neutral dots per timeframe (`1m | 5m | 15m | 30m | 1H | 4H | 1D`)
 *       with exact bar-count & EMA9/21 tooltips
 *     - `Heat Score` (0–100) + `Bull / Bear` consensus progress bar
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `MtfHudSnapshot`, `ChartTimeframe`, `CHART_TIMEFRAME_MAP`.
 *   - Exports: `MtfHudBarProps`, `MTF_HUD_BAR`.
 *   - State:   Stateless presentational component.
 *
 * Connected Modules:
 *   - Upstream:   `./CHART_TYPES`.
 *   - Downstream: `CHART_PAGE.tsx`.
 * ============================================================================
 */

import { memo } from "react";
import {
  CHART_TIMEFRAME_MAP,
  type ChartTimeframe,
  type MtfHudSnapshot,
} from "./CHART_TYPES";

export interface MtfHudBarProps {
  readonly snapshot: MtfHudSnapshot;
  readonly activeTimeframe: ChartTimeframe;
  readonly onSelectTimeframe: (tf: ChartTimeframe) => void;
  readonly className?: string;
}

function fmtStat(val: number | null): string {
  return val !== null && Number.isFinite(val) ? val.toFixed(1) : "—";
}

export const MTF_HUD_BAR = memo(function MTF_HUD_BAR({
  snapshot,
  activeTimeframe,
  onSelectTimeframe,
  className = "",
}: MtfHudBarProps) {
  const activeCell =
    snapshot.cells.find((c) => c.tf === activeTimeframe) ?? snapshot.cells[0];

  const totalDirectional = Math.max(1, snapshot.bullCount + snapshot.bearCount);
  const bullPct = Math.round((snapshot.bullCount / totalDirectional) * 100);
  const bearPct = Math.round((snapshot.bearCount / totalDirectional) * 100);

  const rsiClass =
    activeCell?.rsi !== null && activeCell?.rsi !== undefined
      ? activeCell.rsi >= 55
        ? "sp-chart-pos"
        : activeCell.rsi <= 45
          ? "sp-chart-neg"
          : ""
      : "";

  const diPlusLead =
    activeCell?.diPlus !== null &&
    activeCell?.diMinus !== null &&
    activeCell !== undefined &&
    activeCell.diPlus! >= activeCell.diMinus!;

  return (
    <div
      className={`sp-chart-mtf-bar ${className}`.trim()}
      role="region"
      aria-label={`Multi-timeframe trend HUD for ${snapshot.symbol}`}
    >
      {/* Active TF Live Oscillators */}
      <div className="sp-chart-mtf-metrics sp-chart-num">
        <span className={`sp-chart-mtf-pill ${rsiClass}`}>
          RSI <strong>{fmtStat(activeCell?.rsi ?? null)}</strong>
        </span>
        <span className={`sp-chart-mtf-pill ${diPlusLead ? "sp-chart-pos" : ""}`}>
          DI+ <strong>{fmtStat(activeCell?.diPlus ?? null)}</strong>
        </span>
        <span
          className={`sp-chart-mtf-pill ${
            activeCell?.diPlus !== null &&
            activeCell?.diMinus !== null &&
            activeCell !== undefined &&
            activeCell.diMinus! > activeCell.diPlus!
              ? "sp-chart-neg"
              : ""
          }`}
        >
          DI- <strong>{fmtStat(activeCell?.diMinus ?? null)}</strong>
        </span>
        <span
          className={`sp-chart-mtf-pill ${
            activeCell?.adx !== null &&
            activeCell !== undefined &&
            activeCell.adx! >= 20
              ? "sp-chart-warn"
              : ""
          }`}
        >
          ADX <strong>{fmtStat(activeCell?.adx ?? null)}</strong>
        </span>
      </div>

      {/* Clickable Real Timeframe Dots */}
      <div className="sp-chart-mtf-dots" role="group" aria-label="Timeframe trend dots">
        {snapshot.cells.map((cell) => {
          const spec = CHART_TIMEFRAME_MAP[cell.tf];
          const isCurrent = cell.tf === activeTimeframe;
          const dotTone =
            cell.bias === "BULL"
              ? "is-bull"
              : cell.bias === "BEAR"
                ? "is-bear"
                : cell.bias === "LOADING"
                  ? "is-loading"
                  : "is-neutral";
          const tooltip = cell.isRealData
            ? `${spec.label} (${cell.candleCount} real bars) • ${cell.bias} • EMA9 ${fmtStat(cell.ema9)} / EMA21 ${fmtStat(cell.ema21)} • RSI ${fmtStat(cell.rsi)} • ADX ${fmtStat(cell.adx)}`
            : `${spec.label}: ${cell.reason ?? "Insufficient data"}`;

          return (
            <button
              key={cell.tf}
              type="button"
              title={tooltip}
              aria-label={`${spec.label} timeframe trend ${cell.bias}`}
              aria-pressed={isCurrent}
              className={`sp-chart-mtf-cell${isCurrent ? " is-current" : ""}`}
              onClick={() => onSelectTimeframe(cell.tf)}
            >
              <span className={`sp-chart-mtf-dot ${dotTone}`} aria-hidden="true" />
              <span className="sp-chart-mtf-tf">{spec.label}</span>
            </button>
          );
        })}
      </div>

      {/* Heat Score & Bull/Bear Consensus Bar */}
      <div className="sp-chart-mtf-heat">
        <span className="sp-chart-mtf-heat-label sp-chart-num">
          Heat{" "}
          <strong
            className={
              snapshot.overallBias === "BULLISH"
                ? "sp-chart-pos"
                : snapshot.overallBias === "BEARISH"
                  ? "sp-chart-neg"
                  : ""
            }
          >
            {snapshot.overallBias === "LOADING" ? "…" : snapshot.heatScore}
          </strong>
        </span>
        <div
          className="sp-chart-mtf-track"
          aria-hidden="true"
        >
          <div
            className="sp-chart-mtf-fill-bull"
            style={{ width: `${snapshot.bullCount + snapshot.bearCount > 0 ? bullPct : 50}%` }}
          />
          <div
            className="sp-chart-mtf-fill-bear"
            style={{ width: `${snapshot.bullCount + snapshot.bearCount > 0 ? bearPct : 50}%` }}
          />
        </div>
        <span className="sp-chart-mtf-counts sp-chart-num">
          <span className="sp-chart-pos">{snapshot.bullCount}B</span>
          <span>/</span>
          <span className="sp-chart-neg">{snapshot.bearCount}S</span>
        </span>
      </div>
    </div>
  );
});
