// src/INTRADAY_BOOSTER/MOVER_ROW_CARD.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/MOVER_ROW_CARD.tsx — STEP 07 (FILE 09/20)
 * MEMOIZED TOP GAINER / LOSER ROW CARD
 * ============================================================================
 *
 * Single Responsibility:
 *   Render a compact, accessible intraday mover row featuring the underlying
 *   `StockLogoBadge`, real LTP, signed % change, proportional momentum bar,
 *   optional real RVOL badge (only when `volume` & `avgVolume` exist), and a
 *   quick open-chart trigger.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `StockLogoBadge`, `fmtPct`, `fmtPrice`, `ChartBarIcon` from
 *              `../SHARED_LIB`.
 *   - Exports: `MOVER_ROW_CARD`, `MoverRowCardProps`.
 *   - State:   Stateless memoized presentation component.
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `BOOSTER_DESKTOP.tsx`, `BOOSTER_MOBILE.tsx`.
 * ============================================================================
 */

import React from "react";
import {
  ChartBarIcon,
  StockLogoBadge,
  fmtPct,
  fmtPrice,
} from "../SHARED_LIB";
import type { BoosterOpenChartPayload, MoverItem } from "./BOOSTER_TYPES";

export interface MoverRowCardProps {
  readonly mover: MoverItem;
  readonly onOpenChart?: (payload: BoosterOpenChartPayload) => void;
  readonly onFilterSymbol?: (symbol: string) => void;
}

export const MOVER_ROW_CARD: React.FC<MoverRowCardProps> = React.memo(
  ({ mover, onOpenChart, onFilterSymbol }) => {
    const isGain = mover.direction === "GAINER";
    const pctText =
      mover.changePct !== null
        ? fmtPct(mover.changePct, { sign: "exceptZero" })
        : "—";
    const barWidthPct = Math.round(
      Math.max(0, Math.min(1, mover.barRatio)) * 100,
    );

    return (
      <div
        className={`sp-booster-mover ${isGain ? "is-gain" : "is-loss"}`}
        role="listitem"
      >
        <div
          className="sp-booster-mover-bar"
          aria-hidden="true"
          style={{ width: `${barWidthPct}%` }}
        />
        <button
          type="button"
          className="sp-booster-mover-main"
          onClick={() => onFilterSymbol?.(mover.symbol)}
          aria-label={`Filter setups for ${mover.symbol}, ${pctText}`}
        >
          <span className="sp-booster-mover-rank sp-booster-num">
            {mover.rank}
          </span>
          <StockLogoBadge symbol={mover.symbol} size="sm" decorative />
          <span className="sp-booster-mover-info">
            <span className="sp-booster-mover-sym">{mover.symbol}</span>
            <span className="sp-booster-mover-sub">
              {mover.sector ?? (mover.isOptionEligible ? "F&O" : "Equity")}
              {mover.rvol !== null ? ` · ${mover.rvol.toFixed(1)}x Vol` : ""}
            </span>
          </span>
          <span className="sp-booster-mover-right sp-booster-num">
            <span className="sp-booster-mover-ltp">
              {fmtPrice(mover.ltp, { currency: true })}
            </span>
            <span
              className={`sp-booster-mover-pct ${isGain ? "sp-booster-pos" : "sp-booster-neg"}`}
            >
              {pctText}
            </span>
          </span>
        </button>

        {onOpenChart && (
          <button
            type="button"
            className="sp-booster-icon-btn"
            onClick={() => onOpenChart({ symbol: mover.symbol })}
            aria-label={`Open chart for ${mover.symbol}`}
            title={`Open ${mover.symbol} chart`}
          >
            <ChartBarIcon size={15} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  },
);

MOVER_ROW_CARD.displayName = "MOVER_ROW_CARD";
