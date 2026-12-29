// src/INTRADAY_BOOSTER/BOOSTER_DESKTOP.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/BOOSTER_DESKTOP.tsx — STEP 07 (FILE 16/20)
 * DESKTOP MULTI-COLUMN INTRADAY BOOSTER TERMINAL
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the full desktop Intraday Booster layout:
 *     - Live Breadth & Sector Pulse bar
 *     - Sticky Filter Toolbar (`ALL | INDEX OPT | STOCK OPT | CASH EQ`)
 *     - Top Ready priority strip
 *     - Split workspace: left Movers rail (Top Gainers & Losers) + right
 *       2-column Bullish/Bearish boards for active lane(s).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Child components inside `src/INTRADAY_BOOSTER/`.
 *   - Exports: `BOOSTER_DESKTOP`, `BoosterDesktopProps`.
 *   - State:   Stateless layout component.
 *
 * Connected Modules:
 *   - Upstream:   `SECTOR_PULSE_BAR.tsx`, `BOOSTER_TOOLBAR.tsx`,
 *                 `TOP_READY_STRIP.tsx`, `MOVER_ROW_CARD.tsx`,
 *                 `SETUP_COLUMN.tsx`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `INTRADAY_BOOSTER.tsx`.
 * ============================================================================
 */

import React from "react";
import type {
  BoosterDeskState,
  BoosterJournalDraft,
  BoosterOpenChartPayload,
  BoosterSetupCard,
} from "./BOOSTER_TYPES";
import { BOOSTER_TOOLBAR } from "./BOOSTER_TOOLBAR";
import { MOVER_ROW_CARD } from "./MOVER_ROW_CARD";
import { SECTOR_PULSE_BAR } from "./SECTOR_PULSE_BAR";
import { SETUP_COLUMN } from "./SETUP_COLUMN";
import { TOP_READY_STRIP } from "./TOP_READY_STRIP";

export interface BoosterDesktopProps {
  readonly desk: BoosterDeskState;
  readonly onInspect: (setup: BoosterSetupCard) => void;
  readonly onOpenChart?: (payload: BoosterOpenChartPayload) => void;
  readonly onLogToJournal?: (draft: BoosterJournalDraft) => void;
  readonly onInspectAi?: (symbol: string, setup: BoosterSetupCard) => void;
}

export const BOOSTER_DESKTOP: React.FC<BoosterDesktopProps> = React.memo(
  ({ desk, onInspect, onOpenChart, onLogToJournal, onInspectAi }) => {
    const { filters, buckets } = desk;
    const showIndex = filters.lane === "ALL" || filters.lane === "INDEX_OPT";
    const showStockOpt = filters.lane === "ALL" || filters.lane === "STOCK_OPT";
    const showCashEq = filters.lane === "ALL" || filters.lane === "CASH_EQ";

    return (
      <div className="sp-booster-desktop">
        <SECTOR_PULSE_BAR
          onSelectSector={(label) => desk.setFilters({ query: label })}
        />

        <BOOSTER_TOOLBAR
          filters={filters}
          scan={desk.scan}
          isMarketOpen={desk.isMarketOpen}
          sessionPhaseLabel={desk.sessionPhaseLabel}
          onChangeFilters={desk.setFilters}
          onResetFilters={desk.resetFilters}
          onRefresh={desk.refreshNow}
        />

        <TOP_READY_STRIP
          setups={buckets.topReady}
          scanning={desk.scan.scanning}
          onInspect={onInspect}
          onOpenChart={onOpenChart}
          onLogToJournal={onLogToJournal}
          onInspectAi={onInspectAi}
        />

        <div className="sp-booster-workspace">
          <aside
            className="sp-booster-movers-rail"
            aria-label="Top intraday gainers and losers"
          >
            <div className="sp-booster-panel">
              <div className="sp-booster-panel-title">
                Top Gainers
                <span className="sp-booster-count sp-booster-num">
                  {desk.gainers.length}
                </span>
              </div>
              {desk.gainers.length === 0 ? (
                <div className="sp-booster-empty is-compact">
                  Waiting for positive live quotes.
                </div>
              ) : (
                <div className="sp-booster-mover-list" role="list">
                  {desk.gainers.map((m) => (
                    <MOVER_ROW_CARD
                      key={m.symbol}
                      mover={m}
                      onOpenChart={onOpenChart}
                      onFilterSymbol={(sym) => desk.setFilters({ query: sym })}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="sp-booster-panel">
              <div className="sp-booster-panel-title">
                Top Losers
                <span className="sp-booster-count sp-booster-num">
                  {desk.losers.length}
                </span>
              </div>
              {desk.losers.length === 0 ? (
                <div className="sp-booster-empty is-compact">
                  Waiting for negative live quotes.
                </div>
              ) : (
                <div className="sp-booster-mover-list" role="list">
                  {desk.losers.map((m) => (
                    <MOVER_ROW_CARD
                      key={m.symbol}
                      mover={m}
                      onOpenChart={onOpenChart}
                      onFilterSymbol={(sym) => desk.setFilters({ query: sym })}
                    />
                  ))}
                </div>
              )}
            </div>
          </aside>

          <div className="sp-booster-boards">
            {showIndex && (
              <section
                className="sp-booster-section"
                aria-label="Index Options Board"
              >
                <div className="sp-booster-section-head">
                  <h2 className="sp-booster-section-title">
                    Index Options (1-ITM CE / PE)
                  </h2>
                  <span className="sp-booster-card-meta">
                    NIFTY · BANKNIFTY · SENSEX · FINNIFTY · MIDCPNIFTY
                  </span>
                </div>
                <div className="sp-booster-two-col">
                  <SETUP_COLUMN
                    title="Index CE · Buy Call"
                    subtitle="Bullish momentum / breakout"
                    tone="bull"
                    setups={buckets.indexCalls}
                    emptyText="No active Index Call setups."
                    onInspect={onInspect}
                    onOpenChart={onOpenChart}
                    onLogToJournal={onLogToJournal}
                    onInspectAi={onInspectAi}
                  />
                  <SETUP_COLUMN
                    title="Index PE · Buy Put"
                    subtitle="Bearish breakdown / rejection"
                    tone="bear"
                    setups={buckets.indexPuts}
                    emptyText="No active Index Put setups."
                    onInspect={onInspect}
                    onOpenChart={onOpenChart}
                    onLogToJournal={onLogToJournal}
                    onInspectAi={onInspectAi}
                  />
                </div>
              </section>
            )}

            {showStockOpt && (
              <section
                className="sp-booster-section"
                aria-label="F&O Stock Options Board"
              >
                <div className="sp-booster-section-head">
                  <h2 className="sp-booster-section-title">
                    F&amp;O Stock Options (ATM CE / PE)
                  </h2>
                  <span className="sp-booster-card-meta">
                    Real chain spread &amp; lot size checks
                  </span>
                </div>
                <div className="sp-booster-two-col">
                  <SETUP_COLUMN
                    title="Stock Inflow · Buy CE"
                    tone="bull"
                    setups={buckets.stockCalls}
                    emptyText="No active Stock Call setups."
                    onInspect={onInspect}
                    onOpenChart={onOpenChart}
                    onLogToJournal={onLogToJournal}
                    onInspectAi={onInspectAi}
                  />
                  <SETUP_COLUMN
                    title="Stock Outflow · Buy PE"
                    tone="bear"
                    setups={buckets.stockPuts}
                    emptyText="No active Stock Put setups."
                    onInspect={onInspect}
                    onOpenChart={onOpenChart}
                    onLogToJournal={onLogToJournal}
                    onInspectAi={onInspectAi}
                  />
                </div>
              </section>
            )}

            {showCashEq && (
              <section
                className="sp-booster-section"
                aria-label="Intraday Cash Equity Board"
              >
                <div className="sp-booster-section-head">
                  <h2 className="sp-booster-section-title">
                    Intraday Cash Equity (Spot Long / Short)
                  </h2>
                  <span className="sp-booster-card-meta">
                    Zero theta decay · Spot Entry / SL / T1
                  </span>
                </div>
                <div className="sp-booster-two-col">
                  <SETUP_COLUMN
                    title="Cash Long"
                    tone="bull"
                    setups={buckets.cashLongs}
                    emptyText="No active Cash Long setups."
                    onInspect={onInspect}
                    onOpenChart={onOpenChart}
                    onLogToJournal={onLogToJournal}
                    onInspectAi={onInspectAi}
                  />
                  <SETUP_COLUMN
                    title="Cash Short"
                    tone="bear"
                    setups={buckets.cashShorts}
                    emptyText="No active Cash Short setups."
                    onInspect={onInspect}
                    onOpenChart={onOpenChart}
                    onLogToJournal={onLogToJournal}
                    onInspectAi={onInspectAi}
                  />
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    );
  },
);

BOOSTER_DESKTOP.displayName = "BOOSTER_DESKTOP";
