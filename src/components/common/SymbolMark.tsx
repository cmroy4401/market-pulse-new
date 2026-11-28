import { useEffect, useState } from 'react';
import { loadUnderlyingLogos, underlyingLogoUrl } from '../../lib/underlyingLogos';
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

export function SymbolMark({ symbol, kind = 'stock', size = 22, src, showTitle = true, className = '' }: SymbolMarkProps) {
  const monogram = symbolMonogram(symbol);
  const [held, setHeld] = useState<string | null>(() => underlyingLogoUrl(symbol));
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [wide, setWide] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setLoaded(false);
    setWide(false);
    setHeld(underlyingLogoUrl(symbol));
    void loadUnderlyingLogos().then(() => { if (!cancelled) setHeld(underlyingLogoUrl(symbol)); });
    return () => { cancelled = true; };
  }, [symbol]);

  const art = failed ? null : src ?? held;
  useEffect(() => { setLoaded(false); }, [art]);

  return (
    <span
      className={`ui-symbol-mark is-${kind}${art && loaded ? ' has-art' : ''}${wide ? ' is-wide' : ''}${className ? ` ${className}` : ''}`}
      style={{ ['--mark-size' as string]: `${size}px` }}
      role="img"
      aria-label={symbol}
      title={showTitle ? symbol : undefined}
    >
      <span className="ui-symbol-mark__text" aria-hidden="true">{monogram}</span>
      {art && <img
        className="ui-symbol-mark__art"
        src={art}
        alt=""
        aria-hidden="true"
        loading="lazy"
        onError={() => setFailed(true)}
        onLoad={event => {
          const image = event.currentTarget;
          if (image.naturalWidth && image.naturalHeight) setWide(image.naturalWidth / image.naturalHeight > 1.6);
          setLoaded(true);
        }}
      />}
    </span>
  );
}
