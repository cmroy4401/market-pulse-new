// src/STOCKS_TAB/STOCKS_TYPES.ts
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/STOCKS_TYPES.ts — STEP 08 (FILE 01/10)
 * SHARED CONTRACTS FOR THE MODULAR STOCKS & SECTORS DIRECTORY
 * ============================================================================
 *
 * Single Responsibility:
 *   Define all immutable TypeScript contracts shared across `src/STOCKS_TAB/`:
 *     - Sub-tabs (`SECTOR` | `INDICES`).
 *     - Sector sort modes (`NAME` | `CHANGE` | `BREADTH` | `COUNT`).
 *     - Enriched sector group & constituent stock view-model items derived
 *       strictly from `DATA_HUB` master universe and live quotes.
 *     - Optional cross-page navigation callback (`onOpenChart`) so this
 *       module never creates circular imports with `CHART_PAGE`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Type-only imports from `../DATA_HUB`.
 *   - Exports: `StockSubTab`, `SectorSortMode`, `SectorStockRow`,
 *              `SectorGroupView`, `StocksViewProps`, `StocksTabProps`.
 *   - State:   Zero runtime state (pure type module).
 *
 * Connected Modules:
 *   - Upstream:   `../DATA_HUB`.
 *   - Downstream: All modules inside `src/STOCKS_TAB/`.
 * ============================================================================
 */

import type { Quote } from "../DATA_HUB";

export type StockSubTab = "SECTOR" | "INDICES";

export type SectorSortMode = "NAME" | "CHANGE" | "BREADTH" | "COUNT";

export interface SectorStockRow {
  readonly symbol: string;
  readonly name: string;
  readonly sector: string;
  readonly lotSize: number | null;
  readonly ltp: number | null;
  readonly changePct: number | null;
  readonly changePts: number | null;
  /** Normalized `[0..1]` magnitude bar ratio relative to sector max abs %. */
  readonly barRatio: number;
  readonly quote: Quote | null;
}

export interface SectorGroupView {
  readonly slug: string;
  readonly sector: string;
  readonly shortLabel: string;
  readonly displayName: string;
  readonly indexSymbol: string;
  readonly quoteSymbol: string;
  readonly indexChangePct: number | null;
  readonly totalStocks: number;
  readonly quotedCount: number;
  readonly advances: number;
  readonly declines: number;
  readonly unchanged: number;
  readonly stocks: readonly SectorStockRow[];
  readonly gainers: readonly SectorStockRow[];
  readonly losers: readonly SectorStockRow[];
}

export interface StocksViewProps {
  readonly activeSubTab: StockSubTab;
  readonly onSubTabChange: (tab: StockSubTab) => void;
  readonly searchQuery: string;
  readonly onSearchChange: (q: string) => void;
  readonly sortMode: SectorSortMode;
  readonly onSortModeChange: (mode: SectorSortMode) => void;
  readonly isSearching: boolean;
  readonly filteredSectors: readonly SectorGroupView[];
  readonly totalMatchedStocks: number;
  readonly expandedSectors: Readonly<Record<string, boolean>>;
  readonly onToggleSector: (slug: string) => void;
  readonly onExpandAll: () => void;
  readonly onCollapseAll: () => void;
  readonly onOpenChart?: (symbol: string) => void;
}

export interface StocksTabProps {
  readonly initialSubTab?: StockSubTab;
  readonly onOpenChart?: (symbol: string) => void;
}
