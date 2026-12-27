// src/SHARED_LIB/LOGOS/index.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/LOGOS/index.ts — STEP 02 (FILE 18/37)
 * LOGOS SUB-BARREL EXPORT (SINGLE ENTRY POINT FOR UNDERLYINGS, LOGOS & BADGE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Public tree-shakeable barrel re-exporting all live underlyings discovery
 *   helpers, command-palette search & recent store APIs, zero-fetch embedded
 *   brand logo manifest utilities, asset preloader, and the memoized
 *   `StockLogoBadge` component from `UNDERLYINGS_LOADER.ts`,
 *   `LOGO_MANIFEST.ts`, and `STOCK_LOGO_BADGE.tsx`.
 *   Zero runtime side-effects and zero duplicate symbol collisions.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  Named exports from `./UNDERLYINGS_LOADER`, `./LOGO_MANIFEST`,
 *              and `./STOCK_LOGO_BADGE`.
 *   - Exports: 34 underlyings/search/recent runtime exports + 11 types,
 *              25 logo-manifest/preloader runtime exports + 10 types, and
 *              5 badge runtime exports + 3 types (64 values + 24 types total).
 *   - State:   None (stateless pure ES module barrel).
 *
 * Connected Modules:
 *   - Imports: `./UNDERLYINGS_LOADER`, `./LOGO_MANIFEST`, `./STOCK_LOGO_BADGE`.
 *   - Used by: `src/SHARED_LIB/index.ts`, `HEADER_SHELL/`, `PROFILE_PAGE/`,
 *              `AI_AGENTS/`, `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`,
 *              and `STEP 10 Market Bridge` via `@/SHARED_LIB`.
 * ============================================================================
 */

// 15. Live Underlyings Facade, Baskets, Search & Recent Store
export {
  HEADER_MARKET_SYMBOLS,
  OPTION_PINNED_SYMBOLS,
  PINNED_SYMBOLS,
  RECENT_STORAGE_KEY,
  RECENT_UNDERLYINGS_LIMIT,
  clearRecent,
  disposeUnderlyingsLoader,
  getBasketIds,
  getBasketLabel,
  getPinnedUnderlyings,
  getRecent,
  getRecentEntries,
  getRecentVersion,
  getSectorIds,
  getSectorLabel,
  getThemeDirectory,
  getUnderlyingByQuoteSymbol,
  getUnderlyingBySymbol,
  getUnderlyingPeers,
  getUnderlyingsByBasket,
  getUnderlyingsByKind,
  getUnderlyingsBySector,
  getUnderlyingsSnapshot,
  getUnderlyingsVersion,
  getUniverse,
  isUnderlyingsSynced,
  loadUnderlyings,
  normalizeUnderlyingSymbol,
  pushRecent,
  removeRecent,
  searchUnderlyings,
  searchUnderlyingsDetailed,
  subscribeRecent,
  subscribeUnderlyings,
} from './UNDERLYINGS_LOADER';

export type {
  MatchSpan,
  RecentSymbolEntry,
  ThemeDirectory,
  ThemeDirectoryEntry,
  Underlying,
  UnderlyingCategory,
  UnderlyingKind,
  UnderlyingMatchTier,
  UnderlyingSearchHit,
  UnderlyingSearchOptions,
  UnderlyingsFacadeSnapshot,
} from './UNDERLYINGS_LOADER';

// 16. Zero-Fetch Local Brand Logo Registry & Bounded Preloader
export {
  LOGO_BASE_PATH,
  LOGO_MANIFEST_PATH,
  buildLogoAssetUrl,
  clearFailedLogoUrls,
  clearLogoAssetCache,
  disposeLogoManifest,
  getAllLogoSymbols,
  getLogoAssetStatus,
  getLogoCount,
  getLogoEntry,
  getLogoManifestSnapshot,
  getLogoManifestStats,
  getLogoManifestVersion,
  hasLogoEntry,
  isLogoManifestLoaded,
  isLogoUrlFailed,
  isLogoUrlLoaded,
  loadUnderlyingLogos,
  markLogoUrlFailed,
  markLogoUrlLoaded,
  preloadUnderlyingLogos,
  registerLogoEntries,
  resolveLogoBasePath,
  subscribeLogoManifest,
  underlyingLogoUrl,
} from './LOGO_MANIFEST';

export type {
  LogoAssetFormat,
  LogoAssetKind,
  LogoAssetStatus,
  LogoManifestSnapshot,
  LogoManifestStats,
  PreloadLogosOptions,
  PreloadLogosResult,
  RegisterLogoInput,
  UnderlyingLogo,
  UnderlyingLogoEntry,
} from './LOGO_MANIFEST';

// 17. Shared Stock & Index Logo Badge UI
export {
  BADGE_SIZE_PX,
  StockLogoBadge,
  getSymbolMonogram,
  getSymbolPaletteClass,
  resolveBadgeSymbol,
} from './STOCK_LOGO_BADGE';

export type {
  StockBadgeRadius,
  StockBadgeSize,
  StockLogoBadgeProps,
} from './STOCK_LOGO_BADGE';
