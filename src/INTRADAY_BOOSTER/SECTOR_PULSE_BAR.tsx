// src/INTRADAY_BOOSTER/SECTOR_PULSE_BAR.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/SECTOR_PULSE_BAR.tsx — STEP 07 (FILE 13/20)
 * LIVE MARKET BREADTH & SECTOR FLOW PULSE BAR
 * ============================================================================
 *
 * Single Responsibility:
 *   Surface real-time market breadth (`Advances / Declines / A-D Ratio`) and
 *   ranked NSE sector flow chips strictly from `DATA_HUB` selectors
 *   (`useMarketBreadth`, `useSectorBoardSummaries`). Never renders fabricated
 *   scores when quotes are unavailable.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useMarketBreadth`, `useSectorBoardSummaries` from
 *              `../DATA_HUB`; `fmtPct` from `../SHARED_LIB`.
 *   - Exports: `SECTOR_PULSE_BAR`, `SectorPulseBarProps`.
 *   - State:   Stateless memoized presentation component.
 *
 * Connected Modules:
 *   - Upstream:   `../DATA_HUB`, `../SHARED_LIB`.
 *   - Downstream: `BOOSTER_DESKTOP.tsx`, `BOOSTER_MOBILE.tsx`.
 * ============================================================================
 */

import React, { useMemo } from "react";
import { useMarketBreadth, useSectorBoardSummaries } from "../DATA_HUB";
import { fmtPct } from "../SHARED_LIB";

export interface SectorPulseBarProps {
  readonly onSelectSector?: (sectorLabel: string) => void;
}

export const SECTOR_PULSE_BAR: React.FC<SectorPulseBarProps> = React.memo(
  ({ onSelectSector }) => {
    const breadth = useMarketBreadth();
    const sectors = useSectorBoardSummaries();

    const rankedSectors = useMemo(() => {
      return [...sectors]
        .filter((s) => s.changePct !== null && Number.isFinite(s.changePct))
        .sort(
          (a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0),
        )
        .slice(0, 6);
    }, [sectors]);

    const advPct =
      breadth.advancePct !== null && Number.isFinite(breadth.advancePct)
        ? Math.max(0, Math.min(100, breadth.advancePct))
        : 0;

    return (
      <section
        className="sp-booster-pulse"
        aria-label="Market Breadth and Sector Pulse"
      >
        <div className="sp-booster-breadth">
          <div className="sp-booster-breadth-stats sp-booster-num">
            <span className="sp-booster-pos">
              Adv {breadth.advances}
            </span>
            <span className="sp-booster-neg">
              Dec {breadth.declines}
            </span>
            <span className="sp-booster-muted">
              Unch {breadth.unchanged}
            </span>
            <span className="sp-booster-muted">
              A/D{" "}
              {breadth.adRatio !== null ? breadth.adRatio.toFixed(2) : "—"}
            </span>
          </div>

          <div
            className="sp-booster-ad-bar"
            role="meter"
            aria-label="Advancing stocks percentage"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(advPct)}
          >
            <div
              className="sp-booster-ad-fill"
              style={{ width: `${advPct}%` }}
            />
          </div>
        </div>

        {rankedSectors.length > 0 && (
          <div
            className="sp-booster-sectors"
            role="list"
            aria-label="Top moving sectors"
          >
            {rankedSectors.map((sec) => {
              const chg = sec.changePct ?? 0;
              const isPos = chg >= 0;
              return (
                <button
                  key={sec.slug}
                  type="button"
                  role="listitem"
                  className={`sp-booster-sector-chip ${isPos ? "is-up" : "is-down"}`}
                  onClick={() => onSelectSector?.(sec.label)}
                  title={`Filter setups by ${sec.label}`}
                >
                  <span>{sec.label}</span>
                  <span className="sp-booster-num">
                    {fmtPct(chg, { sign: "exceptZero" })}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    );
  },
);

SECTOR_PULSE_BAR.displayName = "SECTOR_PULSE_BAR";
