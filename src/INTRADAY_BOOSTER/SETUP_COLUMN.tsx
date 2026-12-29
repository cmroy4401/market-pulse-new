// src/INTRADAY_BOOSTER/SETUP_COLUMN.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/SETUP_COLUMN.tsx — STEP 07 (FILE 12/20)
 * REUSABLE BULLISH / BEARISH SETUP COLUMN
 * ============================================================================
 *
 * Single Responsibility:
 *   Render one directional board column (e.g., `Index CE · Buy Call`,
 *   `Stock Outflow · Buy PE`, `Cash Equity · Long`) with consistent header,
 *   tone accent, counter badge, empty/scanning states, and `SETUP_CARD` list.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `SETUP_CARD` from `./SETUP_CARD`.
 *   - Exports: `SETUP_COLUMN`, `SetupColumnProps`.
 *   - State:   Stateless memoized presentation component.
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

export interface SetupColumnProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly tone: "bull" | "bear";
  readonly setups: readonly BoosterSetupCard[];
  readonly emptyText: string;
  readonly onInspect: (setup: BoosterSetupCard) => void;
  readonly onOpenChart?: (payload: BoosterOpenChartPayload) => void;
  readonly onLogToJournal?: (draft: BoosterJournalDraft) => void;
  readonly onInspectAi?: (symbol: string, setup: BoosterSetupCard) => void;
}

export const SETUP_COLUMN: React.FC<SetupColumnProps> = React.memo(
  ({
    title,
    subtitle,
    tone,
    setups,
    emptyText,
    onInspect,
    onOpenChart,
    onLogToJournal,
    onInspectAi,
  }) => {
    return (
      <div className={`sp-booster-col is-${tone}`}>
        <div className="sp-booster-col-head">
          <div>
            <h3 className="sp-booster-col-title">{title}</h3>
            {subtitle && (
              <span className="sp-booster-col-sub">{subtitle}</span>
            )}
          </div>
          <span className="sp-booster-count sp-booster-num">
            {setups.length}
          </span>
        </div>

        {setups.length === 0 ? (
          <div className="sp-booster-empty is-compact">{emptyText}</div>
        ) : (
          <div className="sp-booster-col-list">
            {setups.map((setup) => (
              <SETUP_CARD
                key={setup.id}
                setup={setup}
                onInspect={onInspect}
                onOpenChart={onOpenChart}
                onLogToJournal={onLogToJournal}
                onInspectAi={onInspectAi}
              />
            ))}
          </div>
        )}
      </div>
    );
  },
);

SETUP_COLUMN.displayName = "SETUP_COLUMN";
