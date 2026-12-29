// src/INTRADAY_BOOSTER/BOOSTER_TOOLBAR.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/BOOSTER_TOOLBAR.tsx — STEP 07 (FILE 14/20)
 * STICKY LANE, SIDE, STAGE & SEARCH FILTER TOOLBAR
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide clean, touch-friendly filtering and scan controls across all
 *   3 execution lanes (`ALL | INDEX OPT | STOCK OPT | CASH EQ`), direction,
 *   stage, text search, manual refresh, and live session status pill.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `Button`, `CapsuleSegmented`, `RefreshIcon`, `SearchIcon`,
 *              `CloseIcon`, `formatISTClock` from `../SHARED_LIB`.
 *   - Exports: `BOOSTER_TOOLBAR`, `BoosterToolbarProps`.
 *   - State:   Stateless controlled toolbar component.
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `BOOSTER_DESKTOP.tsx`, `BOOSTER_MOBILE.tsx`.
 * ============================================================================
 */

import React from "react";
import {
  Button,
  CapsuleSegmented,
  CloseIcon,
  RefreshIcon,
  SearchIcon,
  formatISTClock,
  type CapsuleSegmentedOption,
} from "../SHARED_LIB";
import type {
  BoosterFilters,
  BoosterLaneFilter,
  BoosterScanProgress,
  BoosterSideFilter,
  BoosterStageFilter,
} from "./BOOSTER_TYPES";

export interface BoosterToolbarProps {
  readonly filters: BoosterFilters;
  readonly scan: BoosterScanProgress;
  readonly isMarketOpen: boolean;
  readonly sessionPhaseLabel: string;
  readonly onChangeFilters: (patch: Partial<BoosterFilters>) => void;
  readonly onResetFilters: () => void;
  readonly onRefresh: () => void;
}

const LANE_OPTIONS: readonly CapsuleSegmentedOption<BoosterLaneFilter>[] = [
  { value: "ALL", label: "All", labelText: "All" },
  { value: "INDEX_OPT", label: "Index Opt", labelText: "Index Opt" },
  { value: "STOCK_OPT", label: "Stock Opt", labelText: "Stock Opt" },
  { value: "CASH_EQ", label: "Cash Eq", labelText: "Cash Eq" },
];

export const BOOSTER_TOOLBAR: React.FC<BoosterToolbarProps> = React.memo(
  ({
    filters,
    scan,
    isMarketOpen,
    sessionPhaseLabel,
    onChangeFilters,
    onResetFilters,
    onRefresh,
  }) => {
    const hasCustomFilters =
      filters.lane !== "ALL" ||
      filters.side !== "ALL" ||
      filters.stage !== "ALL" ||
      filters.query.trim().length > 0;

    return (
      <div
        className="sp-booster-toolbar"
        role="region"
        aria-label="Intraday Booster filters and controls"
      >
        <div className="sp-booster-toolbar-left">
          <CapsuleSegmented
            options={LANE_OPTIONS}
            value={filters.lane}
            onChange={(val) => onChangeFilters({ lane: val })}
            ariaLabel="Filter by trading lane"
            size="S"
          />

          <select
            className="sp-booster-select"
            aria-label="Filter by direction"
            value={filters.side}
            onChange={(e) =>
              onChangeFilters({ side: e.target.value as BoosterSideFilter })
            }
          >
            <option value="ALL">All Sides</option>
            <option value="LONG">Bullish (CE / Long)</option>
            <option value="SHORT">Bearish (PE / Short)</option>
          </select>

          <select
            className="sp-booster-select"
            aria-label="Filter by setup stage"
            value={filters.stage}
            onChange={(e) =>
              onChangeFilters({ stage: e.target.value as BoosterStageFilter })
            }
          >
            <option value="ALL">All Stages</option>
            <option value="ACTIONABLE">Ready + Armed</option>
            <option value="TRIGGERED">Ready Only</option>
            <option value="ARMED">Armed Only</option>
            <option value="WATCH">Watch Only</option>
            <option value="COOLDOWN">Cooldown</option>
          </select>
        </div>

        <div className="sp-booster-toolbar-right">
          <div className="sp-booster-search">
            <SearchIcon
              size={14}
              aria-hidden="true"
              className="sp-booster-search-icon"
            />
            <input
              type="search"
              value={filters.query}
              onChange={(e) => onChangeFilters({ query: e.target.value })}
              placeholder="Symbol, sector, strategy…"
              aria-label="Search setups"
              className="sp-booster-search-input"
            />
            {filters.query && (
              <button
                type="button"
                className="sp-booster-search-clear"
                onClick={() => onChangeFilters({ query: "" })}
                aria-label="Clear search"
              >
                <CloseIcon size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          {hasCustomFilters && (
            <Button size="SM" intent="tertiary" onClick={onResetFilters}>
              Reset
            </Button>
          )}

          <span
            className={`sp-booster-session ${isMarketOpen ? "is-open" : "is-closed"}`}
          >
            {sessionPhaseLabel}
          </span>

          <Button
            size="SM"
            intent="secondary"
            onClick={onRefresh}
            disabled={scan.scanning}
            aria-label="Refresh intraday scan"
          >
            <RefreshIcon size={14} aria-hidden="true" />
            <span className="sp-booster-num">
              {scan.scanning
                ? `${scan.completedSymbols}/${scan.totalSymbols}`
                : scan.lastScanAtMs
                  ? formatISTClock(scan.lastScanAtMs, {
                      includeSeconds: false,
                    })
                  : "Scan"}
            </span>
          </Button>
        </div>
      </div>
    );
  },
);

BOOSTER_TOOLBAR.displayName = "BOOSTER_TOOLBAR";
