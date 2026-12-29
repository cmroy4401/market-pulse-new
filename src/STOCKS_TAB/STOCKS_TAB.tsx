// src/STOCKS_TAB/STOCKS_TAB.tsx
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/STOCKS_TAB.tsx — STEP 08 (FILE 08/10)
 * ROOT STOCKS & SECTORS TAB PAGE COMPONENT
 * ============================================================================
 *
 * Single Responsibility:
 *   Orchestrate the `Stocks` workspace wired strictly to `DATA_HUB`,
 *   `SHARED_LIB`, `HEADER_SHELL` (`INDICES_VIEW`), and `STYLES_LIB`:
 *     - `PageBar` (`infoKey="Stocks"`) with live breadth subtitle.
 *     - Responsive switch between `STOCKS_DESKTOP` and `STOCKS_MOBILE` via
 *       `useIsMobile`.
 *     - Optional `onOpenChart(symbol)` callback for cutover linking to
 *       `CHART_PAGE`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useMarketBreadth`, `useMarketStore` from `../DATA_HUB`;
 *              `PageBar`, `useIsMobile` from `../SHARED_LIB`.
 *   - Exports: `STOCKS_TAB`, default export.
 *   - State:   Sub-tab, search query, sort mode, expanded sector slug map.
 *
 * Connected Modules:
 *   - Upstream:   `../DATA_HUB`, `../SHARED_LIB`, `STOCKS_VIEW_MODEL.ts`,
 *                 `STOCKS_DESKTOP.tsx`, `STOCKS_MOBILE.tsx`,
 *                 `STOCKS_TYPES.ts`.
 *   - Downstream: `index.ts`, `src/App.tsx` (at cutover).
 * ============================================================================
 */

import React, { useCallback, useMemo, useState } from "react";
import { useMarketBreadth, useMarketStore } from "../DATA_HUB";
import { PageBar, useIsMobile } from "../SHARED_LIB";
import { STOCKS_DESKTOP } from "./STOCKS_DESKTOP";
import { STOCKS_MOBILE } from "./STOCKS_MOBILE";
import type {
  SectorSortMode,
  StockSubTab,
  StocksTabProps,
  StocksViewProps,
} from "./STOCKS_TYPES";
import {
  buildSectorDirectory,
  countMatchedStocks,
  filterAndSortSectors,
} from "./STOCKS_VIEW_MODEL";

export const STOCKS_TAB: React.FC<StocksTabProps> = ({
  initialSubTab = "SECTOR",
  onOpenChart,
}) => {
  const isMobile = useIsMobile();
  const quotes = useMarketStore((s) => s.quotes);
  const breadth = useMarketBreadth();

  const [activeSubTab, setActiveSubTab] = useState<StockSubTab>(initialSubTab);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SectorSortMode>("NAME");
  const [expandedSectors, setExpandedSectors] = useState<
    Readonly<Record<string, boolean>>
  >({});

  const allGroups = useMemo(() => buildSectorDirectory(quotes), [quotes]);

  const filteredSectors = useMemo(
    () => filterAndSortSectors(allGroups, searchQuery, sortMode),
    [allGroups, searchQuery, sortMode],
  );

  const totalMatchedStocks = useMemo(
    () => countMatchedStocks(filteredSectors),
    [filteredSectors],
  );

  const onToggleSector = useCallback((slug: string) => {
    setExpandedSectors((prev) => ({ ...prev, [slug]: !prev[slug] }));
  }, []);

  const onExpandAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const g of filteredSectors) next[g.slug] = true;
    setExpandedSectors(next);
  }, [filteredSectors]);

  const onCollapseAll = useCallback(() => {
    setExpandedSectors({});
  }, []);

  const viewProps: StocksViewProps = {
    activeSubTab,
    onSubTabChange: setActiveSubTab,
    searchQuery,
    onSearchChange: setSearchQuery,
    sortMode,
    onSortModeChange: setSortMode,
    isSearching: searchQuery.trim().length > 0,
    filteredSectors,
    totalMatchedStocks,
    expandedSectors,
    onToggleSector,
    onExpandAll,
    onCollapseAll,
    onOpenChart,
  };

  const subtitle = `${breadth.advances}↑ ${breadth.declines}↓ · ${breadth.quotedCount}/${breadth.totalTracked} live`;

  return (
    <main className="sp-stocks-page" aria-label="Stocks and Sectors directory">
      <PageBar
        current="Stocks"
        infoKey="Stocks"
        subtitle={subtitle}
      />

      <div className="sp-stocks-body">
        {isMobile ? (
          <STOCKS_MOBILE {...viewProps} />
        ) : (
          <STOCKS_DESKTOP {...viewProps} />
        )}
      </div>
    </main>
  );
};

export default STOCKS_TAB;
