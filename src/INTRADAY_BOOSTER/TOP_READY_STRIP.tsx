// src/INTRADAY_BOOSTER/TOP_READY_STRIP.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/TOP_READY_STRIP.tsx — STEP 07 (FILE 11/20)
 * PRIORITY STRIP FOR TOP ARMED & READY SETUPS
 * ============================================================================
 *
 * Single Responsibility:
 *   Surface the highest-ranked actionable (`TRIGGERED` / `ARMED`) intraday
 *   setups across all active lanes in a scannable horizontal/grid priority
 *   strip with an honest empty state when no setup clears `R:R >= 1.5`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `SETUP_CARD` from `./SETUP_CARD`.
 *   - Exports: `TOP_READY_STRIP`, `TopReadyStripProps`.
 *   - State:   Stateless presentation component.
 *
 * Connected Modules:
 *   - Upstream:   `SETUP_CARD.tsx`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `BOOSTER_DESKTOP.tsx`, `BOOSTER_MOBILE.tsx`.
 * ============================================================================
 */

import React from "react";
import type {
  BoosterJournalDraft,
  BoosterOpenChartPayload,
  BoosterSetupCard,
} from "./BOOSTER_TYPES";
import { SETUP_CARD } from "./SETUP_CARD";

export interface TopReadyStripProps {
  readonly setups: readonly BoosterSetupCard[];
  readonly scanning: boolean;
  readonly onInspect: (setup: BoosterSetupCard) => void;
  readonly onOpenChart?: (payload: BoosterOpenChartPayload) => void;
  readonly onLogToJournal?: (draft: BoosterJournalDraft) => void;
  readonly onInspectAi?: (symbol: string, setup: BoosterSetupCard) => void;
}

export const TOP_READY_STRIP: React.FC<TopReadyStripProps> = React.memo(
  ({
    setups,
    scanning,
    onInspect,
    onOpenChart,
    onLogToJournal,
    onInspectAi,
  }) => {
    return (
      <section
        className="sp-booster-section"
        aria-label="Top Ready Intraday Setups"
      >
        <div className="sp-booster-section-head">
          <h2 className="sp-booster-section-title">Top Ready Setups</h2>
          <span className="sp-booster-count sp-booster-num">
            {scanning ? "Scanning…" : `${setups.length} active`}
          </span>
        </div>

        {setups.length === 0 ? (
          <div className="sp-booster-empty">
            {scanning
              ? "Scanning live candles and real option chains across active symbols…"
              : "No setup currently clears the Armed/Ready gate (R:R >= 1.5 with live structure). Watch the lane boards below or refresh."}
          </div>
        ) : (
          <div className="sp-booster-ready-grid">
            {setups.map((setup) => (
              <SETUP_CARD
                key={setup.id}
                setup={setup}
                compact
                onInspect={onInspect}
                onOpenChart={onOpenChart}
                onLogToJournal={onLogToJournal}
                onInspectAi={onInspectAi}
              />
            ))}
          </div>
        )}
      </section>
    );
  },
);

TOP_READY_STRIP.displayName = "TOP_READY_STRIP";
