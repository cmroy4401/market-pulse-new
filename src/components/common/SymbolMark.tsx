import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { loadUnderlyingLogos, underlyingLogoUrl } from '@/lib/underlyingLogos';
import './symbol-mark.css';

const INDEX_MONOGRAM: Record<string, string> = {
  NIFTY: 'NF',
  BANKNIFTY: 'BN',
  FINNIFTY: 'FN',
  MIDCPNIFTY: 'MC',
  NIFTYNXT50: 'N5',
  SENSEX: 'SX',
  SENSEX50: 'S5',
  BANKEX: 'BX',
  FOCIT: 'IT',
};

const INDEX_SET = new Set(Object.keys(INDEX_MONOGRAM));

const AUTO_PALETTE = [
  { bg: 'rgba(16, 185, 129, 0.22)', fg: '#34d399', ring: 'rgba(16, 185, 129, 0.5)' },
  { bg: 'rgba(59, 130, 246, 0.22)', fg: '#60a5fa', ring: 'rgba(59, 130, 246, 0.5)' },
  { bg: 'rgba(168, 85, 247, 0.22)', fg: '#c084fc', ring: 'rgba(168, 85, 247, 0.5)' },
  { bg: 'rgba(245, 158, 11, 0.22)', fg: '#fbbf24', ring: 'rgba(245, 158, 11, 0.5)' },
  { bg: 'rgba(244, 63, 94, 0.22)', fg: '#fb7185', ring: 'rgba(244, 63, 94, 0.5)' },
  { bg: 'rgba(6, 182, 212, 0.22)', fg: '#22d3ee', ring: 'rgba(6, 182, 212, 0.5)' },
  { bg: 'rgba(99, 102, 241, 0.22)', fg: '#818cf8', ring: 'rgba(99, 102, 241, 0.5)' },
  { bg: 'rgba(236, 72, 153, 0.22)', fg: '#f472b6', ring: 'rgba(236, 72, 153, 0.5)' },
];

function autoPaletteFor(symbol: string) {
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) {
    hash = (hash * 31 + symbol.charCodeAt(i)) >>> 0;
  }
  return AUTO_PALETTE[hash % AUTO_PALETTE.length];
}

export function symbolMonogram(symbol: string): string {
  const key = (symbol || '').trim().toUpperCase();
  if (INDEX_MONOGRAM[key]) return INDEX_MONOGRAM[key];
  const letters = key.replace(/[^A-Z0-9]/g, '');
  return letters.slice(0, 2) || '—';
}

interface SymbolMarkProps {
  symbol: string;
  kind?: 'index' | 'stock';
  size?: number;
  src?: string;
  showTitle?: boolean;
  className?: string;
}

export function SymbolMark({
  symbol,
  kind = 'stock',
  size = 22,
  src,
  showTitle = true,
  className = '',
}: SymbolMarkProps) {
  const clean = (symbol || '').trim().toUpperCase();
  const monogram = symbolMonogram(symbol);
  const [held, setHeld] = useState<string | null>(() => underlyingLogoUrl(symbol));
  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [wide, setWide] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setHeld(underlyingLogoUrl(symbol));
    void loadUnderlyingLogos().then(() => {
      if (!cancelled) setHeld(underlyingLogoUrl(symbol));
    });
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  const sources = useMemo(() => {
    const list: string[] = [];
    if (src) list.push(src);
    if (held) list.push(held);
    if (clean) {
      list.push(
        `/brand/underlyings/${clean}.png`,
        `/brand/underlyings/${clean}.jpg`,
        `/brand/underlyings/${clean}.svg`,
      );
      if (kind !== 'index' && !INDEX_SET.has(clean)) {
        list.push(`https://assets.upstox.com/market-quote/images/one-symbol/${encodeURIComponent(clean)}.svg`);
      }
    }
    return Array.from(new Set(list));
  }, [src, held, clean, kind]);

  useEffect(() => {
    setIdx(0);
    setLoaded(false);
    setWide(false);
  }, [symbol, src, held]);

  const art = idx < sources.length ? sources[idx] : null;
  const hasArt = Boolean(art && loaded);
  const palette = autoPaletteFor(clean);

  const style: CSSProperties = hasArt
    ? { ['--mark-size' as string]: `${size}px` }
    : {
        ['--mark-size' as string]: `${size}px`,
        background: palette.bg,
        color: palette.fg,
        boxShadow: `inset 0 0 0 1px ${palette.ring}`,
      };

  return (
    <span
      className={`ui-symbol-mark is-${kind}${hasArt ? ' has-art' : ''}${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      role="img"
      aria-label={symbol}
      title={showTitle ? symbol : undefined}
    >
      <span className="ui-symbol-mark__text" aria-hidden="true">
        {monogram}
      </span>
      {art && (
        <img
          key={art}
          className="ui-symbol-mark__art"
          src={art}
          alt=""
          aria-hidden="true"
          loading="lazy"
          onError={() => {
            setLoaded(false);
            setWide(false);
            setIdx((prev) => prev + 1);
          }}
          onLoad={(event) => {
            const image = event.currentTarget;
            if (image.naturalWidth && image.naturalHeight) {
              setWide(image.naturalWidth / image.naturalHeight > 1.6);
            }
            setLoaded(true);
          }}
        />
      )}
    </span>
  );
}