// src/INTRADAY_BOOSTER/BOOSTER_MOBILE.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/BOOSTER_MOBILE.tsx — STEP 07 (FILE 17/20)
 * 360PX-SAFE MOBILE TABBED INTRADAY BOOSTER VIEW
 * ============================================================================
 *
 * Single Responsibility:
 *   Present the Intraday Booster comfortably on phones (`360px+`) using a
 *   `CapsuleSegmented` tab switcher (`Ready | Movers | Index | Stocks | Cash`)
 *   with `44px` coarse-pointer targets and zero horizontal page overflow.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `CapsuleSegmented` from `../SHARED_LIB`; sibling booster UI.
 *   - Exports: `BOOSTER_MOBILE`, `BoosterMobileProps`.
 *   - State:   Local active `BoosterMobileTab`.
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `BOOSTER_TOOLBAR.tsx`,
 *                 `MOVER_ROW_CARD.tsx`, `SECTOR_PULSE_BAR.tsx`,
 *                 `SETUP_COLUMN.tsx`, `TOP_READY_STRIP.tsx`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `INTRADAY_BOOSTER.tsx`.
 * ============================================================================
 */

import React, { useState } from "react";
import { CapsuleSegmented, type CapsuleSegmentedOption } from "../SHARED_LIB";
import type {
  BoosterDeskState,
  BoosterJournalDraft,
  BoosterMobileTab,
  BoosterOpenChartPayload,
  BoosterSetupCard,
} from "./BOOSTER_TYPES";
import { BOOSTER_TOOLBAR } from "./BOOSTER_TOOLBAR";
import { MOVER_ROW_CARD } from "./MOVER_ROW_CARD";
import { SECTOR_PULSE_BAR } from "./SECTOR_PULSE_BAR";
import { SETUP_COLUMN } from "./SETUP_COLUMN";
import { TOP_READY_STRIP } from "./TOP_READY_STRIP";

export interface BoosterMobileProps {
  readonly desk: BoosterDeskState;
  readonly onInspect: (setup: BoosterSetupCard) => void;
  readonly onOpenChart?: (payload: BoosterOpenChartPayload) => void;
  readonly onLogToJournal?: (draft: BoosterJournalDraft) => void;
  readonly onInspectAi?: (symbol: string, setup: BoosterSetupCard) => void;
}

const MOBILE_TABS: readonly CapsuleSegmentedOption<BoosterMobileTab>[] = [
  { value: "READY", label: "Ready", labelText: "Ready" },
  { value: "MOVERS", label: "Movers", labelText: "Movers" },
  { value: "INDEX", label: "Index", labelText: "Index" },
  { value: "STOCKS", label: "Stocks", labelText: "Stocks" },
  { value: "CASH", label: "Cash", labelText: "Cash" },
];

export const BOOSTER_MOBILE: React.FC<BoosterMobileProps> = React.memo(
  ({ desk, onInspect, onOpenChart, onLogToJournal, onInspectAi }) => {
    const [tab, setTab] = useState<BoosterMobileTab>("READY");
    const { buckets } = desk;

    return (
      <div className="sp-booster-mobile">
        <SECTOR_PULSE_BAR
          onSelectSector={(label) => {
            desk.setFilters({ query: label });
            setTab("READY");
          }}
        />

        <div className="sp-booster-mobile-tabs">
          <CapsuleSegmented
            options={MOBILE_TABS}
            value={tab}
            onChange={setTab}
            ariaLabel="Intraday Booster sections"
            size="S"
          />
        </div>

        <BOOSTER_TOOLBAR
          filters={desk.filters}
          scan={desk.scan}
          isMarketOpen={desk.isMarketOpen}
          sessionPhaseLabel={desk.sessionPhaseLabel}
          onChangeFilters={desk.setFilters}
          onResetFilters={desk.resetFilters}
          onRefresh={desk.refreshNow}
        />

        {tab === "READY" && (
          <TOP_READY_STRIP
            setups={buckets.topReady}
            scanning={desk.scan.scanning}
            onInspect={onInspect}
            onOpenChart={onOpenChart}
            onLogToJournal={onLogToJournal}
            onInspectAi={onInspectAi}
          />
        )}

        {tab === "MOVERS" && (
          <div className="sp-booster-stack">
            <div className="sp-booster-panel">
              <div className="sp-booster-panel-title">
                Top Gainers ({desk.gainers.length})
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
                      onFilterSymbol={(sym) => {
                        desk.setFilters({ query: sym });
                        setTab("READY");
                      }}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="sp-booster-panel">
              <div className="sp-booster-panel-title">
                Top Losers ({desk.losers.length})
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
                      onFilterSymbol={(sym) => {
                        desk.setFilters({ query: sym });
                        setTab("READY");
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "INDEX" && (
          <div className="sp-booster-stack">
            <SETUP_COLUMN
              title="Index CE · Buy Call"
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
              tone="bear"
              setups={buckets.indexPuts}
              emptyText="No active Index Put setups."
              onInspect={onInspect}
              onOpenChart={onOpenChart}
              onLogToJournal={onLogToJournal}
              onInspectAi={onInspectAi}
            />
          </div>
        )}

        {tab === "STOCKS" && (
          <div className="sp-booster-stack">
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
        )}

        {tab === "CASH" && (
          <div className="sp-booster-stack">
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
        )}
      </div>
    );
  },
);

BOOSTER_MOBILE.displayName = "BOOSTER_MOBILE";
