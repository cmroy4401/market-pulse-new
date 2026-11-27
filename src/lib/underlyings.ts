export interface Underlying {
  symbol: string;
  name: string;
  apiKey: string;
  lot: number;
  expiries?: string[];
  kind: 'index' | 'stock';
  exch: string;
  sector?: string;
  baskets?: string[];
}

export interface ThemeDirectory {
  sectors: Record<string, { label: string; count: number }>;
  baskets: Record<string, { label: string; count: number }>;
}

let universe: Underlying[] | null = null;
let themeDirectory: ThemeDirectory | null = null;
let loadPromise: Promise<Underlying[]> | null = null;

export const PINNED_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX'];
export const HEADER_MARKET_SYMBOLS = ['NIFTY', 'BANKNIFTY', 'SENSEX'];

const UNDERLYING_SEARCH_ALIASES: Record<string, string[]> = {
  INDHOTEL: ['INDIAN HOTELS CO', 'INDIAN HOTELS COMPANY'],
  POLYCAB: ['POLYCAB INDIA'],
};

const UNIVERSE_FETCH_ATTEMPTS = 3;
const UNIVERSE_RETRY_BASE_MS = 300;

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function fetchWithRetry(url: string): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < UNIVERSE_FETCH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, UNIVERSE_RETRY_BASE_MS * 3 ** (attempt - 1)));
    }
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!isRetryableStatus(res.status)) return res;
      lastError = new Error(`${url}: HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${url}: unreachable`);
}

export function loadUnderlyings(): Promise<Underlying[]> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const res = await fetchWithRetry('/underlyings.json');
      if (!res.ok) throw new Error(`underlyings.json: HTTP ${res.status}`);
      const payload = (await res.json()) as { underlyings?: Underlying[]; themes?: ThemeDirectory };
      const list = Array.isArray(payload.underlyings) ? payload.underlyings : [];
      const valid = list.filter(u =>
        u && typeof u.symbol === 'string' && typeof u.apiKey === 'string' && u.apiKey.includes(':') && u.lot > 0
      );

      if (valid.length === 0) {
        throw new Error(list.length === 0 ? 'underlyings.json: no entries' : `underlyings.json: all ${list.length} entries rejected`);
      }

      themeDirectory = payload.themes && typeof payload.themes === 'object' ? payload.themes : null;
      universe = valid;
      return valid;
    } catch (err) {
      console.error('[Underlyings] Failed to load universe:', err);
      universe = [];
      return [];
    }
  })();
  return loadPromise;
}

export function getThemeDirectory(): ThemeDirectory | null {
  return themeDirectory;
}

export function getUniverse(): Underlying[] {
  return universe ?? [];
}

export function searchUnderlyings(query: string, list: Underlying[], limit = 30): Underlying[] {
  const q = query.trim().toUpperCase();
  if (!q) return list.slice(0, limit);
  const compactQuery = q.replace(/[^A-Z0-9]/g, '');
  const tokens = q.split(/[^A-Z0-9]+/).filter(Boolean);
  const scored: { u: Underlying; score: number }[] = [];
  for (const u of list) {
    const sym = u.symbol.toUpperCase();
    const name = (u.name || '').toUpperCase();
    const aliases = (UNDERLYING_SEARCH_ALIASES[u.symbol] || []).join(' ').toUpperCase();
    const haystack = `${sym} ${name} ${aliases}`;
    const compactHaystack = haystack.replace(/[^A-Z0-9]/g, '');
    let score = -1;
    if (sym === q) score = 0;
    else if (sym.startsWith(q)) score = 1;
    else if (name.startsWith(q)) score = 1.5;
    else if (sym.includes(q)) score = 2;
    else if (name.includes(q)) score = 3;
    else if (aliases.includes(q)) score = 3.25;
    else if (compactQuery && compactHaystack.includes(compactQuery)) score = 3.5;
    else if (tokens.length > 1 && tokens.every(token => haystack.includes(token))) score = 4;
    if (score >= 0) scored.push({ u, score: score + (u.kind === 'index' ? 0 : 0.5) });
  }
  return scored.sort((a, b) => a.score - b.score || a.u.symbol.localeCompare(b.u.symbol)).slice(0, limit).map(s => s.u);
}

const RECENT_KEY = 'ui:underlying:recent';
const RECENT_LIMIT = 8;

export function getRecent(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}

export function pushRecent(symbol: string): void {
  if (PINNED_SYMBOLS.includes(symbol)) return;
  const next = [symbol, ...getRecent().filter(s => s !== symbol)].slice(0, RECENT_LIMIT);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch {}
}
