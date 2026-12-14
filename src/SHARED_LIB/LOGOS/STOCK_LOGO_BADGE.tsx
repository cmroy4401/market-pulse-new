// src/SHARED_LIB/LOGOS/STOCK_LOGO_BADGE.tsx

import React, {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type SyntheticEvent,
} from 'react';
import {
  getLogoManifestVersion,
  isLogoManifestLoaded,
  loadUnderlyingLogos,
  markLogoUrlFailed,
  subscribeLogoManifest,
  underlyingLogoUrl,
} from './LOGO_MANIFEST';

/**
 * ============================================================================
 * SHARED STOCK & INDEX LOGO BADGE UI
 * Single Responsibility: Renders a zero-flash local brand logo from
 * LOGO_MANIFEST with synchronous cached-image detection, 0x0 naturalWidth
 * verification, polymorphic sizing (preset or exact px), instant deterministic
 * monogram fallback, and zero external CDN requests.
 * Benchmarked: Radix UI Avatar (`img.complete` + naturalWidth verification) &
 * React 19 `useSyncExternalStore` for 220+ stock rows.
 * ============================================================================
 */

export type StockBadgeSize = 'xs' | 'sm' | 'md' | 'lg';
export type StockBadgeRadius = 'md' | 'full';

export interface StockLogoBadgeProps {
  readonly symbol: string;
  /** Preset size token ('xs'|'sm'|'md'|'lg') or exact pixel dimension (e.g. 14, 18, 22). Default: 'sm'. */
  readonly size?: StockBadgeSize | number;
  readonly rounded?: StockBadgeRadius;
  readonly showTitle?: boolean;
  readonly className?: string;
}

const INDEX_MONOGRAMS: Readonly<Record<string, string>> = Object.freeze({
  NIFTY: 'NF',
  'NIFTY 50': 'NF',
  NIFTY50: 'NF',
  BANKNIFTY: 'BN',
  'BANK NIFTY': 'BN',
  'NIFTY BANK': 'BN',
  FINNIFTY: 'FN',
  'FIN NIFTY': 'FN',
  MIDCPNIFTY: 'MC',
  'MIDCAP NIFTY': 'MC',
  NIFTYNXT50: 'N5',
  SENSEX: 'SX',
  SENSEX50: 'S5',
  BANKEX: 'BX',
  FOCIT: 'IT',
  INDIAVIX: 'VX',
  'INDIA VIX': 'VX',
});

const AUTO_PALETTES: readonly string[] = Object.freeze([
  'bg-[#581c87]/35 text-purple-300 border-purple-500/40',
  'bg-[#065f46]/35 text-emerald-300 border-emerald-500/40',
  'bg-[#0e7490]/35 text-cyan-300 border-cyan-500/40',
  'bg-[#9a3412]/35 text-orange-300 border-orange-500/40',
  'bg-[#78350f]/35 text-amber-300 border-amber-500/40',
  'bg-[#1e40af]/35 text-blue-300 border-blue-500/40',
  'bg-[#701a75]/35 text-fuchsia-300 border-fuchsia-500/40',
  'bg-[#0f766e]/35 text-teal-300 border-teal-500/40',
  'bg-[#831843]/35 text-rose-300 border-rose-500/40',
  'bg-[#1e3a8a]/35 text-indigo-300 border-indigo-500/40',
]);

const SIZE_CLASSES: Readonly<Record<StockBadgeSize, string>> = Object.freeze({
  xs: 'w-4 h-4 text-[8px]',
  sm: 'w-5 h-5 text-[9px]',
  md: 'w-6 h-6 text-[10px]',
  lg: 'w-8 h-8 text-xs',
});

/** Global memory cache of already-decoded local logo URLs for zero-flash re-mounts. */
const loadedLogoUrls = new Set<string>();
const MAX_LOADED_CACHE = 400;

const getServerManifestVersion = (): number => 0;

function stripExchangePrefix(raw: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE):/, '')
    .replace(/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX)[|:]/, '')
    .trim();
}

function getPaletteClass(symbol: string): string {
  if (!symbol) return AUTO_PALETTES[0];
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) {
    hash = symbol.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AUTO_PALETTES[Math.abs(hash) % AUTO_PALETTES.length];
}

function rememberLoadedUrl(url: string): void {
  if (loadedLogoUrls.has(url)) return;
  if (loadedLogoUrls.size >= MAX_LOADED_CACHE) {
    const oldest = loadedLogoUrls.values().next().value;
    if (oldest) loadedLogoUrls.delete(oldest);
  }
  loadedLogoUrls.add(url);
}

export function getSymbolMonogram(symbol: string): string {
  const clean = stripExchangePrefix(symbol);
  if (!clean) return '--';
  if (INDEX_MONOGRAMS[clean]) return INDEX_MONOGRAMS[clean];
  const alnum = clean.replace(/[^A-Z0-9]/g, '');
  return alnum.slice(0, 2) || '--';
}

export const StockLogoBadge: React.FC<StockLogoBadgeProps> = React.memo(
  ({
    symbol,
    size = 'sm',
    rounded = 'md',
    showTitle = false,
    className = '',
  }) => {
    const clean = stripExchangePrefix(symbol);

    const manifestVersion = useSyncExternalStore(
      subscribeLogoManifest,
      getLogoManifestVersion,
      getServerManifestVersion
    );

    const logoUrl =
      manifestVersion >= 0 && clean ? underlyingLogoUrl(clean) : null;

    const [loadedUrl, setLoadedUrl] = useState<string | null>(() =>
      logoUrl && loadedLogoUrls.has(logoUrl) ? logoUrl : null
    );

    useEffect(() => {
      if (!clean || isLogoManifestLoaded()) return undefined;
      const controller = new AbortController();
      void loadUnderlyingLogos(false, controller.signal).catch(() => {
        // Ignored on unmount abort or transient error — monogram remains visible
      });
      return () => {
        controller.abort();
      };
    }, [clean]);

    useEffect(() => {
      if (logoUrl && loadedLogoUrls.has(logoUrl) && loadedUrl !== logoUrl) {
        setLoadedUrl(logoUrl);
      }
    }, [logoUrl, loadedUrl]);

    const handleImageFailure = useCallback((url: string) => {
      loadedLogoUrls.delete(url);
      markLogoUrlFailed(url);
      setLoadedUrl(null);
    }, []);

    // Radix Avatar pattern: immediately mark ready if browser already decoded image with valid >0 dimensions
    const handleImgRef = useCallback(
      (img: HTMLImageElement | null) => {
        if (!img || !logoUrl) return;
        if (img.complete) {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            rememberLoadedUrl(logoUrl);
            setLoadedUrl((prev) => (prev === logoUrl ? prev : logoUrl));
          }
        }
      },
      [logoUrl]
    );

    const handleImgLoad = useCallback(
      (event: SyntheticEvent<HTMLImageElement>) => {
        if (!logoUrl) return;
        const img = event.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          rememberLoadedUrl(logoUrl);
          setLoadedUrl(logoUrl);
        } else {
          handleImageFailure(logoUrl);
        }
      },
      [logoUrl, handleImageFailure]
    );

    const isImageReady = Boolean(
      logoUrl && (loadedUrl === logoUrl || loadedLogoUrls.has(logoUrl))
    );

    const isNumericSize =
      typeof size === 'number' && Number.isFinite(size) && size > 0;
    const pixelSize = isNumericSize ? Math.max(12, Math.round(size)) : 0;

    const sizeClass = isNumericSize
      ? ''
      : SIZE_CLASSES[size as StockBadgeSize] ?? SIZE_CLASSES.sm;

    const inlineSizeStyle: CSSProperties | undefined = isNumericSize
      ? {
          width: `${pixelSize}px`,
          height: `${pixelSize}px`,
          fontSize: `${Math.max(8, Math.round(pixelSize * 0.45))}px`,
        }
      : undefined;

    const radiusClass = rounded === 'full' ? 'rounded-full' : 'rounded-md';
    const monogram = getSymbolMonogram(clean);

    return (
      <span
        role="img"
        aria-label={clean || 'Instrument logo'}
        title={showTitle && clean ? clean : undefined}
        style={inlineSizeStyle}
        className={`relative inline-flex items-center justify-center shrink-0 overflow-hidden select-none border ${sizeClass} ${radiusClass} ${
          isImageReady
            ? 'bg-white border-slate-700/40 p-0.5'
            : `${getPaletteClass(clean)} font-extrabold leading-none`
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
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={handleImgLoad}
            onError={() => handleImageFailure(logoUrl)}
            className={`absolute inset-0 w-full h-full object-contain p-0.5 transition-opacity duration-150 ${radiusClass} ${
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