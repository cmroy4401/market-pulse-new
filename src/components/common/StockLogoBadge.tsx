// src/components/common/StockLogoBadge.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { loadUnderlyingLogos, underlyingLogoUrl } from '../../lib/underlyingLogos';

const NO_LOGO_SYMBOLS = new Set([
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'NIFTYNXT50',
  'SENSEX',
  'SENSEX50',
  'BANKEX',
  'INDIAVIX',
]);

const AUTO_PALETTES = [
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
];

const FAILED_LOGO_URLS = new Set<string>();

function paletteFor(symbol: string): string {
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) {
    hash = symbol.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AUTO_PALETTES[Math.abs(hash) % AUTO_PALETTES.length];
}

export const StockLogoBadge: React.FC<{ symbol: string; rounded?: 'md' | 'full' }> = React.memo(
  ({ symbol, rounded = 'md' }) => {
    const clean = symbol ? symbol.toUpperCase().trim() : '';
    const initialHeld = clean ? underlyingLogoUrl(clean) : null;
    const [held, setHeld] = useState<string | null>(initialHeld);
    const [manifestReady, setManifestReady] = useState<boolean>(() => Boolean(initialHeld));
    const [idx, setIdx] = useState(0);

    useEffect(() => {
      let cancelled = false;
      const syncHeld = underlyingLogoUrl(clean);
      setHeld(syncHeld);
      if (syncHeld) {
        setManifestReady(true);
        return undefined;
      }
      void loadUnderlyingLogos().then(() => {
        if (cancelled) return;
        setHeld(underlyingLogoUrl(clean));
        setManifestReady(true);
      });
      return () => {
        cancelled = true;
      };
    }, [clean]);

    const sources = useMemo(() => {
      if (!manifestReady || !clean) return [];
      const list: string[] = [];
      if (held && !FAILED_LOGO_URLS.has(held)) list.push(held);
      if (!NO_LOGO_SYMBOLS.has(clean)) {
        const upstoxUrl = `https://assets.upstox.com/market-quote/images/one-symbol/${encodeURIComponent(clean)}.svg`;
        if (!FAILED_LOGO_URLS.has(upstoxUrl)) list.push(upstoxUrl);
      }
      return Array.from(new Set(list));
    }, [manifestReady, held, clean]);

    useEffect(() => {
      setIdx(0);
    }, [clean, held, manifestReady]);

    const activeSrc = idx < sources.length ? sources[idx] : null;
    const radiusClass = rounded === 'full' ? 'rounded-full' : 'rounded-md';

    if (!activeSrc || !clean) {
      return (
        <span
          className={`w-5 h-5 ${radiusClass} border text-[9px] font-extrabold flex items-center justify-center shrink-0 ${paletteFor(clean)}`}
        >
          {clean ? clean.slice(0, 2) : '--'}
        </span>
      );
    }

    return (
      <span
        className={`w-5 h-5 ${radiusClass} bg-white border border-slate-700/40 overflow-hidden flex items-center justify-center shrink-0 p-0.5`}
      >
        <img
          key={activeSrc}
          src={activeSrc}
          alt={clean}
          className={`w-full h-full object-contain ${radiusClass}`}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => {
            FAILED_LOGO_URLS.add(activeSrc);
            setIdx((prev) => prev + 1);
          }}
        />
      </span>
    );
  }
);
StockLogoBadge.displayName = 'StockLogoBadge';