// src/STOCKS_TAB/index.ts
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/index.ts — STEP 08 (FILE 10/10)
 * PUBLIC BARREL FOR `src/STOCKS_TAB/`
 * ============================================================================
 *
 * Single Responsibility:
 *   Expose one clean CSS import (`./STOCKS_TAB.css`) and explicit named value
 *   + `export type` exports for every module in `src/STOCKS_TAB/`.
 *   Zero `export *` collisions, `verbatimModuleSyntax` clean.
 * ============================================================================
 */

import "./STOCKS_TAB.css";

export type {
  SectorGroupView,
  SectorSortMode,
  SectorStockRow,
  StockSubTab,
  StocksTabProps,
  StocksViewProps,
} from "./STOCKS_TYPES";

export {
  buildSectorDirectory,
  countMatchedStocks,
  filterAndSortSectors,
} from "./STOCKS_VIEW_MODEL";

export { SECTOR_ICON, getSectorToneClass } from "./SECTOR_ICONS";
export type { SectorIconProps } from "./SECTOR_ICONS";

export { STOCK_ROW_CARD } from "./STOCK_ROW_CARD";
export type { StockRowCardProps } from "./STOCK_ROW_CARD";

export { SECTOR_ACCORDION } from "./SECTOR_ACCORDION";
export type { SectorAccordionProps } from "./SECTOR_ACCORDION";

export { STOCKS_DESKTOP } from "./STOCKS_DESKTOP";
export { STOCKS_MOBILE } from "./STOCKS_MOBILE";
export { STOCKS_TAB, default } from "./STOCKS_TAB";
