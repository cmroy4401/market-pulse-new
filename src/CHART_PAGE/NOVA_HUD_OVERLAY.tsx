// src/CHART_PAGE/NOVA_HUD_OVERLAY.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/NOVA_HUD_OVERLAY.tsx — MODULAR NOVA HUD DESIGN
 * FLOATING BOTTOM-CENTER MTF HEAT MAP HUD (EXACT NOVA CHART STYLE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the classic floating Nova Chart HUD card directly inside the chart
 *   canvas (bottom-center, safely above the X-axis timeline):
 *     - Top pill row: `RSI`, `DI+`, `DI-`, `ADX` (color-coded badges)
 *     - Dot row: Clickable timeframe cells (`1m`, `5m`, `15m`, `30m`, `1H`,
 *       `4H`, `1D`) with glowing green/red/neutral trend dots
 *     - Bottom pill: `Heat Map` | `<score>` | green/red split bar | `bull/bear`
 *   Powered strictly by real higher-timeframe candles from `MTF_HUD_ENGINE.ts`.
 *
 * Connected Modules:
 *   - Upstream:   `./CHART_TYPES`, `./NOVA_HUD_OVERLAY.css`.
 *   - Downstream: `CHART_PAGE.tsx`, `index.ts`.
 * ============================================================================
 */

import { memo } from "react";
import {
  CHART_TIMEFRAME_MAP,
  type ChartTimeframe,
  type MtfHudSnapshot,
} from "./CHART_TYPES";
import "./NOVA_HUD_OVERLAY.css";

export interface NovaHudOverlayProps {
  readonly snapshot: MtfHudSnapshot;
  readonly activeTimeframe: ChartTimeframe;
  readonly onSelectTimeframe: (tf: ChartTimeframe) => void;
  readonly className?: string;
}

function fmtStat(val: number | null | undefined): string {
  return typeof val === "number" && Number.isFinite(val) ? val.toFixed(1) : "—";
}

export const NOVA_HUD_OVERLAY = memo(function NOVA_HUD_OVERLAY({
  snapshot,
  activeTimeframe,
  onSelectTimeframe,
  className = "",
}: NovaHudOverlayProps) {
  const activeCell =
    snapshot.cells.find((c) => c.tf === activeTimeframe) ?? snapshot.cells[0];

  const rsi = activeCell?.rsi ?? null;
  const diPlus = activeCell?.diPlus ?? null;
  const diMinus = activeCell?.diMinus ?? null;
  const adx = activeCell?.adx ?? null;

  const totalDir = snapshot.bullCount + snapshot.bearCount;
  const bullPct = totalDir > 0 ? Math.round((snapshot.bullCount / totalDir) * 100) : 50;
  const bearPct = totalDir > 0 ? 100 - bullPct : 50;

  const rsiTone =
    rsi !== null ? (rsi >= 55 ? "is-bull" : rsi <= 45 ? "is-bear" : "is-flat") : "is-flat";
  const diPlusLead = diPlus !== null && diMinus !== null && diPlus >= diMinus;
  const diMinusLead = diPlus !== null && diMinus !== null && diMinus > diPlus;
  const adxStrong = adx !== null && adx >= 20;

  return (
    <div
      className={`sp-nova-hud ${className}`.trim()}
      role="region"
      aria-label={`Nova MTF HUD for ${snapshot.symbol}`}
    >
      <div className="sp-nova-hud__card">
        <div className="sp-nova-hud__stats">
          <span className={`sp-nova-hud__badge ${rsiTone}`}>
            RSI {fmtStat(rsi)}
          </span>
          <span className={`sp-nova-hud__badge ${diPlusLead ? "is-bull-soft" : "is-flat"}`}>
            DI+ {fmtStat(diPlus)}
          </span>
          <span className={`sp-nova-hud__badge ${diMinusLead ? "is-bear-soft" : "is-flat"}`}>
            DI- {fmtStat(diMinus)}
          </span>
          <span className={`sp-nova-hud__badge ${adxStrong ? "is-adx" : "is-flat"}`}>
            ADX {fmtStat(adx)}
          </span>
        </div>

        <div className="sp-nova-hud__dots" role="group" aria-label="Timeframe trend dots">
          {snapshot.cells.map((cell) => {
            const spec = CHART_TIMEFRAME_MAP[cell.tf];
            const isCurrent = cell.tf === activeTimeframe;
            const dotClass =
              cell.bias === "BULL"
                ? "is-bull"
                : cell.bias === "BEAR"
                  ? "is-bear"
                  : cell.bias === "LOADING"
                    ? "is-loading"
                    : "is-flat";
            const tooltip = cell.isRealData
              ? `${spec.label} (${cell.candleCount} bars) · ${cell.bias} · RSI ${fmtStat(cell.rsi)} · ADX ${fmtStat(cell.adx)}`
              : `${spec.label}: ${cell.reason ?? "Loading"}`;

            return (
              <button
                key={cell.tf}
                type="button"
                title={tooltip}
                aria-label={`${spec.label} trend ${cell.bias}`}
                aria-pressed={isCurrent}
                className={`sp-nova-hud__cell${isCurrent ? " is-current" : ""}`}
                onClick={() => onSelectTimeframe(cell.tf)}
              >
                <span className="sp-nova-hud__tf">{spec.label}</span>
                <span className={`sp-nova-hud__dot ${dotClass}`} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </div>

      <div className="sp-nova-hud__heat">
        <span className="sp-nova-hud__heat-title">Heat Map</span>
        <span className="sp-nova-hud__heat-score">
          {snapshot.overallBias === "LOADING" ? "…" : snapshot.heatScore}
        </span>
        <div className="sp-nova-hud__bar" aria-hidden="true">
          <div className="sp-nova-hud__bar-bull" style={{ width: `${bullPct}%` }} />
          <div className="sp-nova-hud__bar-bear" style={{ width: `${bearPct}%` }} />
        </div>
        <span className="sp-nova-hud__count-bull">{snapshot.bullCount}</span>
        <span className="sp-nova-hud__sep">/</span>
        <span className="sp-nova-hud__count-bear">{snapshot.bearCount}</span>
      </div>
    </div>
  );
});
