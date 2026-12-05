import { useEffect, useMemo, useState } from 'react';
import {
  loadUnderlyingLogos,
  logoFor,
  monogramFor,
  subscribeUnderlyingLogos,
  type LogoSurface,
} from '@/lib/underlyingLogos';
import './symbol-mark.css';

interface SymbolMarkProps {
  symbol: string;
  size?: number;
  className?: string;
}

const BADGE_PALETTE = [
  { bg: 'rgba(16, 185, 129, 0.18)', border: 'rgba(16, 185, 129, 0.45)', fg: '#34d399' },
  { bg: 'rgba(59, 130, 246, 0.18)', border: 'rgba(59, 130, 246, 0.45)', fg: '#60a5fa' },
  { bg: 'rgba(168, 85, 247, 0.18)', border: 'rgba(168, 85, 247, 0.45)', fg: '#c084fc' },
  { bg: 'rgba(245, 158, 11, 0.18)', border: 'rgba(245, 158, 11, 0.45)', fg: '#fbbf24' },
  { bg: 'rgba(244, 63, 94, 0.18)', border: 'rgba(244, 63, 94, 0.45)', fg: '#fb7185' },
  { bg: 'rgba(6, 182, 212, 0.18)', border: 'rgba(6, 182, 212, 0.45)', fg: '#22d3ee' },
  { bg: 'rgba(99, 102, 241, 0.18)', border: 'rgba(99, 102, 241, 0.45)', fg: '#818cf8' },
  { bg: 'rgba(236, 72, 153, 0.18)', border: 'rgba(236, 72, 153, 0.45)', fg: '#f472b6' },
];

function badgeStyleFor(symbol: string) {
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) {
    hash = (hash * 31 + symbol.charCodeAt(i)) >>> 0;
  }
  return BADGE_PALETTE[hash % BADGE_PALETTE.length];
}

export function SymbolMark({ symbol, size = 24, className }: SymbolMarkProps) {
  const [, bump] = useState(0);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    loadUnderlyingLogos();
    return subscribeUnderlyingLogos(() => bump((n) => n + 1));
  }, []);

  const entry = logoFor(symbol);
  const clean = symbol.trim().toUpperCase();

  // Smart fallback chain: manifest -> local .png -> local .jpg -> local .svg -> Tickertape CDN
  const sources = useMemo(() => {
    const list: string[] = [];
    if (entry?.src) list.push(entry.src);
    if (clean) {
      list.push(
        `/brand/underlyings/${clean}.png`,
        `/brand/underlyings/${clean}.jpg`,
        `/brand/underlyings/${clean}.svg`,
        `https://assets.tickertape.in/stock-logos/${encodeURIComponent(clean)}.png`,
      );
    }
    return Array.from(new Set(list));
  }, [entry?.src, clean]);

  useEffect(() => {
    setIdx(0);
  }, [symbol, entry?.src]);

  const activeSrc = idx < sources.length ? sources[idx] : null;
  const surface: LogoSurface | undefined = activeSrc
    ? activeSrc.endsWith('.jpg')
      ? 'light'
      : entry?.surface ?? 'light'
    : undefined;

  const palette = badgeStyleFor(clean);
  const style = activeSrc
    ? { width: size, height: size }
    : {
        width: size,
        height: size,
        background: palette.bg,
        borderColor: palette.border,
        color: palette.fg,
      };

  const classes = [
    'ui-symbol-mark',
    activeSrc ? 'has-logo' : 'is-monogram',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      className={classes}
      style={style}
      data-surface={surface}
      aria-hidden="true"
    >
      {activeSrc ? (
        <img
          src={activeSrc}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setIdx((prev) => prev + 1)}
        />
      ) : (
        <span className="ui-symbol-mark__mono">{monogramFor(symbol)}</span>
      )}
    </span>
  );
}