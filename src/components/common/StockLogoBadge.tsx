// src/components/common/StockLogoBadge.tsx
import React, { useState } from 'react';

const LOGO_FAIL = new Set<string>();
const NO_LOGO_SYMBOLS = new Set([
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'SENSEX',
  'INDIAVIX',
]);

export const StockLogoBadge: React.FC<{ symbol: string; rounded?: 'md' | 'full' }> = React.memo(
  ({ symbol, rounded = 'md' }) => {
    const clean = symbol ? symbol.toUpperCase().trim() : '';
    const url = clean
      ? `https://assets.upstox.com/market-quote/images/one-symbol/${clean}.svg`
      : '';
    const skipImg = !clean || NO_LOGO_SYMBOLS.has(clean) || LOGO_FAIL.has(clean);

    const [imgErr, setImgErr] = useState(skipImg);
    const radiusClass = rounded === 'full' ? 'rounded-full' : 'rounded-md';

    if (imgErr || skipImg) {
      return (
        <span
          className={`w-5 h-5 ${radiusClass} bg-slate-800 border border-slate-600/50 text-[9px] font-extrabold text-slate-300 flex items-center justify-center shrink-0`}
        >
          {clean ? clean.slice(0, 2) : '--'}
        </span>
      );
    }

    return (
      <span
        className={`w-5 h-5 ${radiusClass} bg-slate-900 border border-slate-700/60 overflow-hidden flex items-center justify-center shrink-0 p-0.5`}
      >
        <img
          src={url}
          alt={clean}
          className={`w-full h-full object-contain ${radiusClass}`}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => {
            LOGO_FAIL.add(clean);
            setImgErr(true);
          }}
        />
      </span>
    );
  }
);
StockLogoBadge.displayName = 'StockLogoBadge';