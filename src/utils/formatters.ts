function unitMantissa(abs: number, unit: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(abs / (unit / f)) / f;
}

export function fmtNum(num: number | undefined | null, decimals = 2): string {
  if (num === undefined || num === null || isNaN(num)) return '—';
  if (num === 0) return '0';

  const absNum = Math.abs(num);
  const sign = num < 0 ? '-' : '';

  if (absNum >= 1_000) {
    if (absNum < 100_000) {
      const k = unitMantissa(absNum, 1_000, 1);
      if (k < 100) return sign + k.toFixed(1) + 'K';
    }
    if (absNum < 10_000_000) {
      const l = unitMantissa(absNum, 100_000, 1);
      if (l < 100) return sign + l.toFixed(1) + 'L';
    }
    return sign + unitMantissa(absNum, 10_000_000, 2).toFixed(2) + 'Cr';
  }
  return sign + plainFormat(decimals).format(absNum);
}

const PLAIN_FORMATS = new Map<number, Intl.NumberFormat>();
function plainFormat(maximumFractionDigits: number): Intl.NumberFormat {
  let format = PLAIN_FORMATS.get(maximumFractionDigits);
  if (!format) {
    format = new Intl.NumberFormat('en-IN', { maximumFractionDigits, useGrouping: false });
    PLAIN_FORMATS.set(maximumFractionDigits, format);
  }
  return format;
}
const PRICE_FORMAT = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
});

export function fmtOiLakh(num: number | undefined | null): string {
  if (num === undefined || num === null || isNaN(num)) return '—';
  if (num === 0) return '0';

  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';

  if (abs >= 1_000) {
    if (abs < 100_000) {
      const k = unitMantissa(abs, 1_000, 1);
      if (k < 100) return sign + k.toFixed(1) + 'K';
    }
    if (abs < 10_000_000) {
      const l = unitMantissa(abs, 100_000, 2);
      if (l < 100) return sign + l.toFixed(2) + 'L';
    }
    return sign + unitMantissa(abs, 10_000_000, 2).toFixed(2) + 'Cr';
  }
  return sign + String(Math.round(abs));
}

export function fmtCompact(value: number | undefined | null): string {
  if (value === undefined || value === null || isNaN(value)) return '0';
  return plainFormat(0).format(value);
}

export function fmtPrice(price: number | undefined | null): string {
  if (price === undefined || price === null || isNaN(price)) return '—';
  return PRICE_FORMAT.format(price);
}

export function fmtLevel(level: number | undefined | null): string {
  if (level === undefined || level === null || isNaN(level)) return '—';
  return plainFormat(0).format(Math.round(level));
}

export function fmtIv(iv: number | undefined | null): string {
  if (iv === undefined || iv === null || !Number.isFinite(iv) || iv <= 0) return '—';
  return `${iv.toFixed(2)}%`;
}

export function fmtIvChange(delta: number | undefined | null): string {
  if (delta === undefined || delta === null || !Number.isFinite(delta)) return '—';
  const digits = Math.abs(delta).toFixed(2);
  if (Number(digits) === 0) return `${digits} pts`;
  return `${delta < 0 ? '−' : '+'}${digits} pts`;
}

export function optionSideLabel(
  side: string | null | undefined,
  opts: { plural?: boolean; case?: 'title' | 'lower' | 'upper' } = {}
): string {
  const token = (side ?? '').trim().toUpperCase();
  const isCall = token === 'CE' || token === 'CALL' || token === 'CALLS';
  const base = isCall ? 'Call' : 'Put';
  const word = opts.plural ? `${base}s` : base;
  if (opts.case === 'lower') return word.toLowerCase();
  if (opts.case === 'upper') return word.toUpperCase();
  return word;
}
