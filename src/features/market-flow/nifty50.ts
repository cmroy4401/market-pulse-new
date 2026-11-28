export type FlowUniverse = 'nifty50' | 'fno';

const NIFTY50_SYMBOLS = new Set([
  'NIFTY',
  'ADANIENT', 'ADANIPORTS', 'APOLLOHOSP', 'ASIANPAINT', 'AXISBANK',
  'BAJAJ-AUTO', 'BAJFINANCE', 'BAJAJFINSV', 'BEL', 'BHARTIARTL',
  'BPCL', 'BRITANNIA', 'CIPLA', 'COALINDIA', 'DRREDDY',
  'EICHERMOT', 'ETERNAL', 'GRASIM', 'HCLTECH', 'HDFCBANK',
  'HDFCLIFE', 'HEROMOTOCO', 'HINDALCO', 'HINDUNILVR', 'ICICIBANK',
  'INDUSINDBK', 'INFY', 'ITC', 'JIOFIN', 'JSWSTEEL',
  'KOTAKBANK', 'LT', 'M&M', 'MARUTI', 'NESTLEIND',
  'NTPC', 'ONGC', 'POWERGRID', 'RELIANCE', 'SBILIFE',
  'SBIN', 'SHRIRAMFIN', 'SUNPHARMA', 'TATACONSUM', 'TATAMOTORS',
  'TATASTEEL', 'TCS', 'TECHM', 'TITAN', 'TRENT',
  'ULTRACEMCO', 'WIPRO',
]);

const STORAGE_KEY = 'mp.flow.universe';

export function inUniverse(symbol: string, universe: FlowUniverse): boolean {
  if (universe === 'fno') return true;
  return NIFTY50_SYMBOLS.has(symbol.toUpperCase());
}

export function loadUniverse(): FlowUniverse {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'nifty50' || saved === 'fno') return saved;
  } catch {
    // ignore storage errors
  }
  return 'fno';
}

export function saveUniverse(universe: FlowUniverse): void {
  try {
    localStorage.setItem(STORAGE_KEY, universe);
  } catch {
    // ignore storage errors
  }
}
