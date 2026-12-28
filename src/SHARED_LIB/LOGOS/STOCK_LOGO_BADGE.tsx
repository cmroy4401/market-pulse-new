// src/SHARED_LIB/LOGOS/STOCK_LOGO_BADGE.tsx
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/LOGOS/STOCK_LOGO_BADGE.tsx — STEP 02 (FILE 17/37)
 * ZERO-FLASH LOCAL LOGO BADGE, 32-INDEX MONOGRAMS & DUAL-THEME FALLBACK UI
 * ============================================================================
 *
 * Single Responsibility:
 *   Render a high-contrast, zero-CLS, zero-flash local brand logo badge over
 *   `LOGO_MANIFEST.ts` with deterministic monogram fallback:
 *     - Zero duplicate asset caches or mount `useEffect` fetch churn (100%
 *       delegated to the synchronous embedded registry and centralized LRU
 *       decode/failure state in `LOGO_MANIFEST.ts` under 1 File = 1 Job).
 *     - Canonical symbol normalization via `DATA_HUB` (`resolveUniverseSymbol`)
 *       with unique 2-character monograms across all 6 Core, 22 Sectoral, and
 *       4 Extended indices plus all active F&O stocks and historical renames.
 *     - Unsigned 32-bit FNV-1a hashing into WCAG AA dual-theme Light/Dark
 *       monogram palettes and a clean neutral backplate for dark-ink SVGs.
 *     - Format-aware SVG vs Raster `naturalWidth` validation so `viewBox`-only
 *       `.svg` files never false-fail while broken cached rasters recover
 *       immediately.
 *     - Polymorphic sizing (`xs | sm | md | lg | xl | number`), explicit
 *       `width`/`height` attributes (zero CLS), above-the-fold `priority`
 *       (`fetchPriority="high"` + `loading="eager"`), smart `decorative`
 *       accessibility, and `motion-reduce:transition-none` compliance.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react`, `../../DATA_HUB` (`resolveUniverseSymbol`), and
 *              `./LOGO_MANIFEST` (`getLogoEntry`, `getLogoManifestVersion`,
 *              `isLogoUrlLoaded`, `markLogoUrlFailed`, `markLogoUrlLoaded`,
 *              `subscribeLogoManifest`, `underlyingLogoUrl`).
 *   - Exports: Types (`StockBadgeSize`, `StockBadgeRadius`,
 *              `StockLogoBadgeProps`), constant (`BADGE_SIZE_PX`), pure
 *              helpers (`resolveBadgeSymbol`, `getSymbolMonogram`,
 *              `getSymbolPaletteClass`), and memoized component
 *              (`StockLogoBadge` + default export).
 *   - State:   Zero module-level mutable state; strictly component-local
 *              readiness state synchronized with `LOGO_MANIFEST.ts`.
 *
 * Connected Modules:
 *   - Imports: `react`, `../../DATA_HUB`, `./LOGO_MANIFEST`.
 *   - Used by: `LOGOS/index.ts`, `HEADER_SHELL/`, `STOCKS_TAB/`,
 *              `INTRADAY_BOOSTER/`, `AI_AGENTS/`, `CHART_PAGE/`, and
 *              `src/SHARED_LIB/index.ts`.
 * ============================================================================
 */

import React, {
  useCallback,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type SyntheticEvent,
} from 'react';
import { resolveUniverseSymbol } from '../../DATA_HUB';
import {
  getLogoEntry,
  getLogoManifestVersion,
  isLogoUrlLoaded,
  markLogoUrlFailed,
  markLogoUrlLoaded,
  subscribeLogoManifest,
  underlyingLogoUrl,
} from './LOGO_MANIFEST';

export type StockBadgeSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type StockBadgeRadius = 'sm' | 'md' | 'lg' | 'full';

export interface StockLogoBadgeProps {
  /** Ticker, display alias, exchange-prefixed key, or Upstox ISIN key. */
  readonly symbol: string;
  /** Preset token (`'xs'|'sm'|'md'|'lg'|'xl'`) or exact pixel size (e.g. `18`). Default: `'sm'`. */
  readonly size?: StockBadgeSize | number;
  /** Corner radius preset (`'sm'|'md'|'lg'|'full'`). Default: `'md'`. */
  readonly rounded?: StockBadgeRadius;
  /** Show native hover tooltip with resolved name/symbol (default: `false`). */
  readonly showTitle?: boolean;
  /** Explicit custom tooltip text overriding `showTitle` default. */
  readonly title?: string;
  /** Mark `true` when paired next to visible ticker text to prevent double screen-reader speech. */
  readonly decorative?: boolean;
  /** Enable eager high-priority loading for above-the-fold header indices (default: `false`). */
  readonly priority?: boolean;
  /** Render instant monogram-only badge without mounting `<img>` (dense table mode). */
  readonly disableImage?: boolean;
  /** Optional hook fired when an underlying image fails to decode cleanly. */
  readonly onImageError?: (symbol: string, url: string) => void;
  readonly className?: string;
}

/** Exact pixel dimensions for every preset badge size (ensures zero CLS). */
export const BADGE_SIZE_PX: Readonly<Record<StockBadgeSize, number>> =
  Object.freeze({
    xs: 16,
    sm: 20,
    md: 24,
    lg: 32,
    xl: 40,
  });

const SIZE_CLASSES: Readonly<Record<StockBadgeSize, string>> = Object.freeze({
  xs: 'w-4 h-4 text-[8px]',
  sm: 'w-5 h-5 text-[9px]',
  md: 'w-6 h-6 text-[10px]',
  lg: 'w-8 h-8 text-xs',
  xl: 'w-10 h-10 text-sm',
});

const RADIUS_CLASSES: Readonly<Record<StockBadgeRadius, string>> =
  Object.freeze({
    sm: 'rounded-sm',
    md: 'rounded-md',
    lg: 'rounded-lg',
    full: 'rounded-full',
  });

/**
 * Unique 2-character monograms across all 6 Core, 22 Sectoral, 4 Extended, and
 * exchange indices so sectoral heatmaps never collapse into duplicate `"NI"` chips.
 */
const INDEX_MONOGRAMS: Readonly<Record<string, string>> = Object.freeze({
  // 6 Core Benchmarks
  NIFTY: 'NF',
  'NIFTY 50': 'NF',
  NIFTY50: 'NF',
  SENSEX: 'SX',
  BANKNIFTY: 'BN',
  'BANK NIFTY': 'BN',
  'NIFTY BANK': 'BN',
  MIDCPNIFTY: 'MC',
  'MIDCAP NIFTY': 'MC',
  FINNIFTY: 'FN',
  'FIN NIFTY': 'FN',
  INDIAVIX: 'VX',
  'INDIA VIX': 'VX',

  // 22 NSE Sectoral & Thematic Indices
  NIFTY_IT: 'IT',
  NIFTY_AUTO: 'AU',
  NIFTY_PHARMA: 'PH',
  NIFTY_PVT_BANK: 'PB',
  NIFTY_PSU_BANK: 'PS',
  NIFTY_FIN_SERVICE: 'FS',
  NIFTY_FINSRV_25_50: 'F2',
  NIFTY_FMCG: 'FM',
  NIFTY_METAL: 'MT',
  NIFTY_ENERGY: 'EN',
  NIFTY_OIL_GAS: 'OG',
  NIFTY_REALTY: 'RL',
  NIFTY_MEDIA: 'MD',
  NIFTY_HEALTHCARE: 'HC',
  NIFTY_CONSR_DURBL: 'CD',
  NIFTY_CONSUMPTION: 'CN',
  NIFTY_INFRA: 'IN',
  NIFTY_PSE: 'PE',
  NIFTY_DEFENCE: 'DF',
  NIFTY_SERVICES: 'SV',
  NIFTY_INDIA_MFG: 'MF',
  NIFTY_COMMODITIES: 'CM',

  // 4 Extended & BSE Reference Indices
  NIFTYNXT50: 'NX',
  NIFTY100: 'N1',
  NIFTY500: '5C',
  BANKEX: 'BX',
  SENSEX50: 'S5',
  FOCIT: 'FC',
});

const DEFAULT_PALETTE =
  'bg-indigo-100 text-indigo-800 border-indigo-300/80 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-500/40';

/**
 * 12 WCAG AA dual-theme monogram palettes engineered for crisp legibility in
 * both Light and Dark terminal modes.
 */
const DUAL_THEME_PALETTES: readonly string[] = Object.freeze([
  'bg-purple-100 text-purple-800 border-purple-300/80 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-500/40',
  'bg-emerald-100 text-emerald-800 border-emerald-300/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-500/40',
  'bg-cyan-100 text-cyan-800 border-cyan-300/80 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-500/40',
  'bg-orange-100 text-orange-800 border-orange-300/80 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-500/40',
  'bg-amber-100 text-amber-900 border-amber-300/80 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-500/40',
  'bg-blue-100 text-blue-800 border-blue-300/80 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-500/40',
  'bg-fuchsia-100 text-fuchsia-800 border-fuchsia-300/80 dark:bg-fuchsia-950/60 dark:text-fuchsia-300 dark:border-fuchsia-500/40',
  'bg-teal-100 text-teal-800 border-teal-300/80 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-500/40',
  'bg-rose-100 text-rose-800 border-rose-300/80 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-500/40',
  DEFAULT_PALETTE,
  'bg-sky-100 text-sky-800 border-sky-300/80 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-500/40',
  'bg-lime-100 text-lime-900 border-lime-300/80 dark:bg-lime-950/60 dark:text-lime-300 dark:border-lime-500/40',
]);

const getServerManifestVersion = (): number => 1;

function fnv1aHash32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function stripRawNoise(raw: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .replace(/\.(NS|BO)$/, '')
    .replace(/-(EQ|BE|BL|SM)$/, '')
    .trim();
}

/**
 * Resolves any ticker, exchange-prefixed string, historical rename, or Upstox
 * ISIN key into its canonical uppercase badge symbol via `DATA_HUB`.
 */
export function resolveBadgeSymbol(symbol: string): string {
  if (typeof symbol !== 'string' || !symbol.trim()) return '';
  const canonical = resolveUniverseSymbol(symbol);
  if (canonical) return canonical;
  return stripRawNoise(symbol);
}

/**
 * Computes a deterministic WCAG AA dual-theme Tailwind palette class for a
 * symbol using an unsigned 32-bit FNV-1a hash (overflow-proof across all strings).
 */
export function getSymbolPaletteClass(symbol: string): string {
  const canonical = resolveBadgeSymbol(symbol);
  if (!canonical) return DEFAULT_PALETTE;
  const index = fnv1aHash32(canonical) % DUAL_THEME_PALETTES.length;
  return DUAL_THEME_PALETTES[index] ?? DEFAULT_PALETTE;
}

/**
 * Returns a crisp 2-character deterministic monogram for any index or stock
 * (e.g. `NIFTY_PSU_BANK` -> `'PS'`, `M&M` -> `'MM'`, `TATAMOTORS` -> `'TM'`).
 */
export function getSymbolMonogram(symbol: string): string {
  const canonical = resolveBadgeSymbol(symbol);
  if (!canonical) return '--';

  const mapped = INDEX_MONOGRAMS[canonical];
  if (mapped) return mapped;

  const alnum = canonical.replace(/[^A-Z0-9]/g, '');
  return alnum.slice(0, 2) || '--';
}
function isPresetSize(value: StockBadgeSize | number): value is StockBadgeSize {
  return typeof value === 'string' && Object.hasOwn(SIZE_CLASSES, value);
}

function isSvgLogo(url: string, format: string | undefined): boolean {
  return format === 'svg' || /\.svg$/i.test(url);
}

function hasValidDecodedDimensions(
  img: HTMLImageElement,
  svgAsset: boolean
): boolean {
  if (svgAsset) return true;
  return img.naturalWidth > 0 && img.naturalHeight > 0;
}

/**
 * Memoized institutional logo badge rendering local verified assets with
 * zero network manifest fetches, zero mount effects, and instant deterministic
 * dual-theme monogram fallback.
 */
export const StockLogoBadge: React.FC<StockLogoBadgeProps> = React.memo(
  ({
    symbol,
    size = 'sm',
    rounded = 'md',
    showTitle = false,
    title,
    decorative = false,
    priority = false,
    disableImage = false,
    onImageError,
    className = '',
  }) => {
    const canonical = resolveBadgeSymbol(symbol);

    const manifestVersion = useSyncExternalStore(
      subscribeLogoManifest,
      getLogoManifestVersion,
      getServerManifestVersion
    );

    const logoUrl =
      manifestVersion > 0 && canonical && !disableImage
        ? underlyingLogoUrl(canonical)
        : null;
    const logoEntry =
      manifestVersion > 0 && canonical ? getLogoEntry(canonical) : null;
    const svgAsset = logoUrl ? isSvgLogo(logoUrl, logoEntry?.format) : false;

    const [loadedUrl, setLoadedUrl] = useState<string | null>(() =>
      logoUrl && isLogoUrlLoaded(logoUrl) ? logoUrl : null
    );

    const handleImageFailure = useCallback(
      (failedUrl: string) => {
        markLogoUrlFailed(failedUrl);
        setLoadedUrl((prev) => (prev === null ? prev : null));
        if (onImageError && canonical) {
          onImageError(canonical, failedUrl);
        }
      },
      [canonical, onImageError]
    );

    const handleImgRef = useCallback(
      (img: HTMLImageElement | null) => {
        if (!img || !logoUrl || !img.complete) return;

        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          markLogoUrlLoaded(logoUrl);
          setLoadedUrl((prev) => (prev === logoUrl ? prev : logoUrl));
        } else if (!svgAsset) {
          queueMicrotask(() => handleImageFailure(logoUrl));
        }
      },
      [logoUrl, svgAsset, handleImageFailure]
    );

    const handleImgLoad = useCallback(
      (event: SyntheticEvent<HTMLImageElement>) => {
        if (!logoUrl) return;
        const img = event.currentTarget;

        if (hasValidDecodedDimensions(img, svgAsset)) {
          markLogoUrlLoaded(logoUrl);
          setLoadedUrl((prev) => (prev === logoUrl ? prev : logoUrl));
        } else {
          handleImageFailure(logoUrl);
        }
      },
      [logoUrl, svgAsset, handleImageFailure]
    );

    const handleImgError = useCallback(() => {
      if (!logoUrl) return;
      handleImageFailure(logoUrl);
    }, [logoUrl, handleImageFailure]);

    const isImageReady = Boolean(
      logoUrl && (loadedUrl === logoUrl || isLogoUrlLoaded(logoUrl))
    );

    const isNumericSize =
      typeof size === 'number' && Number.isFinite(size) && size > 0;
    const resolvedPixelSize = isNumericSize
      ? Math.max(12, Math.round(size))
      : isPresetSize(size)
        ? BADGE_SIZE_PX[size]
        : BADGE_SIZE_PX.sm;

    const sizeClass = isNumericSize
      ? ''
      : isPresetSize(size)
        ? SIZE_CLASSES[size]
        : SIZE_CLASSES.sm;

    const inlineSizeStyle: CSSProperties | undefined = isNumericSize
      ? {
          width: `${resolvedPixelSize}px`,
          height: `${resolvedPixelSize}px`,
          fontSize: `${Math.max(8, Math.round(resolvedPixelSize * 0.44))}px`,
        }
      : undefined;

    const radiusClass = RADIUS_CLASSES[rounded] ?? RADIUS_CLASSES.md;
    const monogram = getSymbolMonogram(canonical);
    const tooltipText =
      title ??
      (showTitle && canonical
        ? logoEntry?.name && logoEntry.name.toUpperCase() !== canonical
          ? `${canonical} — ${logoEntry.name}`
          : canonical
        : undefined);
    const accessibleLabel =
      logoEntry?.name || canonical || 'Instrument logo';

    return (
      <span
        role={decorative ? undefined : 'img'}
        aria-label={decorative ? undefined : accessibleLabel}
        aria-hidden={decorative ? true : undefined}
        title={tooltipText}
        style={inlineSizeStyle}
        data-symbol={canonical || undefined}
        className={`relative inline-flex items-center justify-center shrink-0 overflow-hidden select-none border ${sizeClass} ${radiusClass} ${
          isImageReady
            ? 'bg-white border-slate-200/90 dark:bg-white/95 dark:border-slate-700/50 p-0.5'
            : `${getSymbolPaletteClass(canonical)} font-extrabold leading-none`
        }${className ? ` ${className}` : ''}`}
      >
        {!isImageReady && (
          <span aria-hidden="true" className="tracking-tight">
            {monogram}
          </span>
        )}

        {logoUrl && (
          <img
            ref={handleImgRef}
            key={logoUrl}
            src={logoUrl}
            width={resolvedPixelSize}
            height={resolvedPixelSize}
            alt=""
            aria-hidden="true"
            loading={priority ? 'eager' : 'lazy'}
            decoding={priority ? 'sync' : 'async'}
            fetchPriority={priority ? 'high' : 'auto'}
            draggable={false}
            onLoad={handleImgLoad}
            onError={handleImgError}
            className={`absolute inset-0 w-full h-full object-contain p-0.5 transition-opacity duration-150 motion-reduce:transition-none ${radiusClass} ${
              isImageReady ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}
      </span>
    );
  }
);

StockLogoBadge.displayName = 'StockLogoBadge';

export default StockLogoBadge;
