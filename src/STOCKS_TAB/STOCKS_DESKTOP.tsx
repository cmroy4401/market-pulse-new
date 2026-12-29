// src/STOCKS_TAB/STOCKS_DESKTOP.tsx
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/STOCKS_DESKTOP.tsx — STEP 08 (FILE 06/10)
 * DESKTOP STOCKS & SECTORS WORKSPACE LAYOUT
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the desktop view of `STOCKS_TAB`:
 *     - Sub-tab switcher (`SECTOR | INDICES`) via `CapsuleSegmented`.
 *     - Live search input, sort selector (`NAME | CHANGE | BREADTH | COUNT`),
 *       and Expand All / Collapse All buttons when viewing sectors.
 *     - Reuses `INDICES_VIEW` from `../HEADER_SHELL` cleanly for `INDICES`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `INDICES_VIEW` from `../HEADER_SHELL`; `Button`,
 *              `CapsuleSegmented`, `CloseIcon`, `SearchIcon` from
 *              `../SHARED_LIB`; `SECTOR_ACCORDION`.
 *   - Exports: `STOCKS_DESKTOP`.
 *   - State:   Stateless controlled layout component.
 *
 * Connected Modules:
 *   - Upstream:   `../HEADER_SHELL`, `../SHARED_LIB`, `SECTOR_ACCORDION.tsx`,
 *                 `STOCKS_TYPES.ts`.
 *   - Downstream: `STOCKS_TAB.tsx`.
 * ============================================================================
 */

import React from "react";
import { INDICES_VIEW } from "../HEADER_SHELL";
import {
  Button,
  CapsuleSegmented,
  CloseIcon,
  SearchIcon,
  type CapsuleSegmentedOption,
} from "../SHARED_LIB";
import { SECTOR_ACCORDION } from "./SECTOR_ACCORDION";
import type {
  SectorSortMode,
  StockSubTab,
  StocksViewProps,
} from "./STOCKS_TYPES";

const SUB_TAB_OPTIONS: readonly CapsuleSegmentedOption<StockSubTab>[] = [
  { value: "SECTOR", label: "Sectors", labelText: "Sectors" },
  { value: "INDICES", label: "Indices", labelText: "Indices" },
];

export const STOCKS_DESKTOP: React.FC<StocksViewProps> = React.memo(
  ({
    activeSubTab,
    onSubTabChange,
    searchQuery,
    onSearchChange,
    sortMode,
    onSortModeChange,
    isSearching,
    filteredSectors,
    totalMatchedStocks,
    expandedSectors,
    onToggleSector,
    onExpandAll,
    onCollapseAll,
    onOpenChart,
  }) => {
    return (
      <div className="sp-stocks-desktop">
        <div className="sp-stocks-toolbar">
          <div className="sp-stocks-toolbar-left">
            <CapsuleSegmented
              options={SUB_TAB_OPTIONS}
              value={activeSubTab}
              onChange={onSubTabChange}
              ariaLabel="Stocks directory view"
              size="S"
            />
            {activeSubTab === "SECTOR" && (
              <span className="sp-stocks-summary sp-stocks-num">
                {filteredSectors.length} sectors · {totalMatchedStocks} stocks
              </span>
            )}
          </div>

          {activeSubTab === "SECTOR" && (
            <div className="sp-stocks-toolbar-right">
              <div className="sp-stocks-search">
                <SearchIcon
                  size={14}
                  aria-hidden="true"
                  className="sp-stocks-search-icon"
                />
                <input
                  type="search"
                  className="sp-stocks-search-input"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search stock, symbol, sector…"
                  aria-label="Search stocks or sectors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="sp-stocks-search-clear"
                    onClick={() => onSearchChange("")}
                    aria-label="Clear search"
                  >
                    <CloseIcon size={12} aria-hidden="true" />
                  </button>
                )}
              </div>

              <select
                className="sp-stocks-select"
                value={sortMode}
                onChange={(e) =>
                  onSortModeChange(e.target.value as SectorSortMode)
                }
                aria-label="Sort sectors"
              >
                <option value="NAME">Sort: Name</option>
                <option value="CHANGE">Sort: % Change</option>
                <option value="BREADTH">Sort: Adv / Dec</option>
                <option value="COUNT">Sort: Stock Count</option>
              </select>

              <Button size="SM" intent="tertiary" onClick={onExpandAll}>
                Expand
              </Button>
              <Button size="SM" intent="tertiary" onClick={onCollapseAll}>
                Collapse
              </Button>
            </div>
          )}
        </div>

        {activeSubTab === "SECTOR" ? (
          filteredSectors.length === 0 ? (
            <div className="sp-stocks-empty">
              No stocks or sectors match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            <div className="sp-stocks-list">
              {filteredSectors.map((group) => (
                <SECTOR_ACCORDION
                  key={group.slug}
                  group={group}
                  expanded={isSearching || Boolean(expandedSectors[group.slug])}
                  onToggle={onToggleSector}
                  onOpenChart={onOpenChart}
                />
              ))}
            </div>
          )
        ) : (
          <INDICES_VIEW onSelectIndex={onOpenChart} />
        )}
      </div>
    );
  },
);

STOCKS_DESKTOP.displayName = "STOCKS_DESKTOP";
