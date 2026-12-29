// src/STOCKS_TAB/STOCKS_MOBILE.tsx
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/STOCKS_MOBILE.tsx — STEP 08 (FILE 07/10)
 * 360PX-SAFE MOBILE STOCKS & SECTORS LAYOUT
 * ============================================================================
 *
 * Single Responsibility:
 *   Render a compact, touch-friendly (`44px` coarse-pointer targets) mobile
 *   view for `SECTOR` and `INDICES`, reusing `INDICES_VIEW` from
 *   `../HEADER_SHELL` with zero horizontal page overflow.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `INDICES_VIEW` from `../HEADER_SHELL`; `CapsuleSegmented`,
 *              `CloseIcon`, `SearchIcon` from `../SHARED_LIB`;
 *              `SECTOR_ACCORDION`.
 *   - Exports: `STOCKS_MOBILE`.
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

export const STOCKS_MOBILE: React.FC<StocksViewProps> = React.memo(
  ({
    activeSubTab,
    onSubTabChange,
    searchQuery,
    onSearchChange,
    sortMode,
    onSortModeChange,
    isSearching,
    filteredSectors,
    expandedSectors,
    onToggleSector,
    onOpenChart,
  }) => {
    return (
      <div className="sp-stocks-mobile">
        <div className="sp-stocks-mobile-top">
          <CapsuleSegmented
            options={SUB_TAB_OPTIONS}
            value={activeSubTab}
            onChange={onSubTabChange}
            ariaLabel="Stocks directory view"
            size="S"
          />

          {activeSubTab === "SECTOR" && (
            <div className="sp-stocks-mobile-controls">
              <div className="sp-stocks-search is-fluid">
                <SearchIcon
                  size={14}
                  aria-hidden="true"
                  className="sp-stocks-search-icon"
                />
                <input
                  type="search"
                  className="sp-stocks-search-input is-fluid"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search stock or sector…"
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
                <option value="NAME">Name</option>
                <option value="CHANGE">% Chg</option>
                <option value="BREADTH">A/D</option>
                <option value="COUNT">Count</option>
              </select>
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

STOCKS_MOBILE.displayName = "STOCKS_MOBILE";
