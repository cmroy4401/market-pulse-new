// src/STOCKS_TAB/STOCK_ROW_CARD.tsx
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/STOCK_ROW_CARD.tsx — STEP 08 (FILE 04/10)
 * MEMOIZED LIVE CONSTITUENT STOCK ROW CARD
 * ============================================================================
 *
 * Single Responsibility:
 *   Render one crisp F&O stock row inside a sector accordion using
 *   `SHARED_LIB` `StockLogoBadge`, `fmtPrice`, and `fmtPct` with a subtle
 *   directional magnitude bar (aligned left for gainers, right for losers
 *   in 2-column desktop view) and click-to-open-chart hook.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `StockLogoBadge`, `fmtPct`, `fmtPrice` from `../SHARED_LIB`.
 *   - Exports: `STOCK_ROW_CARD`, `StockRowCardProps`.
 *   - State:   Stateless memoized presentation component.
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `STOCKS_TYPES.ts`.
 *   - Downstream: `SECTOR_ACCORDION.tsx`.
 * ============================================================================
 */

import React from "react";
import { StockLogoBadge, fmtPct, fmtPrice } from "../SHARED_LIB";
import type { SectorStockRow } from "./STOCKS_TYPES";

export interface StockRowCardProps {
  readonly stock: SectorStockRow;
  readonly side: "gain" | "loss";
  readonly onOpenChart?: (symbol: string) => void;
}

export const STOCK_ROW_CARD: React.FC<StockRowCardProps> = React.memo(
  ({ stock, side, onOpenChart }) => {
    const isLoss = side === "loss" || (stock.changePct !== null && stock.changePct < 0);
    const isGain = stock.changePct !== null && stock.changePct > 0;
    const widthPct = Math.round(Math.max(0, Math.min(1, stock.barRatio)) * 100);
    const pctText =
      stock.changePct !== null
        ? fmtPct(stock.changePct, { sign: "exceptZero" })
        : "—";
    const ltpText =
      stock.ltp !== null ? fmtPrice(stock.ltp, { currency: true }) : "—";

    const content = (
      <>
        <div
          className="sp-stocks-row-bar"
          aria-hidden="true"
          style={{ width: `${widthPct}%` }}
        />
        <span className="sp-stocks-row-id">
          <StockLogoBadge symbol={stock.symbol} size="sm" rounded="full" decorative />
          <span className="sp-stocks-row-text">
            <span className="sp-stocks-row-sym">{stock.symbol}</span>
            <span className="sp-stocks-row-name">{stock.name}</span>
          </span>
        </span>
        <span className="sp-stocks-row-vals sp-stocks-num">
          <span className="sp-stocks-row-ltp">{ltpText}</span>
          <span
            className={`sp-stocks-row-pct ${
              isGain
                ? "sp-stocks-pos"
                : isLoss
                  ? "sp-stocks-neg"
                  : "sp-stocks-muted"
            }`}
          >
            {pctText}
          </span>
        </span>
      </>
    );

    const cls = `sp-stocks-row is-${isLoss ? "loss" : isGain ? "gain" : "flat"} align-${side}`;

    if (onOpenChart) {
      return (
        <button
          type="button"
          className={cls}
          onClick={() => onOpenChart(stock.symbol)}
          aria-label={`Open chart for ${stock.symbol}, ${ltpText}, ${pctText}`}
          title={`${stock.name} — Click to open chart`}
        >
          {content}
        </button>
      );
    }

    return (
      <div className={cls} title={stock.name}>
        {content}
      </div>
    );
  },
);

STOCK_ROW_CARD.displayName = "STOCK_ROW_CARD";
