/**
 * All-in-One Indian Financial News Aggregator for AI News & Events Agent.
 *
 * Sources (all free RSS, zero external packages, parallel with safe fallback):
 *  1. Direct Indian Finance RSS Pool (cached 5 min):
 *     - Moneycontrol (Latest + Markets)
 *     - The Economic Times (Markets / Stocks)
 *     - LiveMint (Markets + Companies)
 *     - Financial Express (Markets)
 *  2. Direct Yahoo Finance RSS (per NSE stock / index):
 *     - feeds.finance.yahoo.com/rss/2.0/headline?s=SYMBOL.NS
 *  3. Google News India RSS (both Finance-domain prioritized + General NSE news):
 *     - Covers Moneycontrol, ET, LiveMint, Business Standard, FE, CNBC-TV18 & general India news.
 */

const POOL_TTL_MS = 5 * 60_000;
const SYMBOL_CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 300;

const DIRECT_FINANCE_FEEDS = [
  { source: 'Moneycontrol', url: 'https://www.moneycontrol.com/rss/latestnews.xml' },
  { source: 'Moneycontrol', url: 'https://www.moneycontrol.com/rss/marketreports.xml' },
  { source: 'Economic Times', url: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms' },
  { source: 'LiveMint', url: 'https://www.livemint.com/rss/markets' },
  { source: 'LiveMint', url: 'https://www.livemint.com/rss/companies' },
  { source: 'Financial Express', url: 'https://www.financialexpress.com/market/feed/' },
];

const FINANCE_DOMAINS = [
  'moneycontrol.com',
  'economictimes.indiatimes.com',
  'livemint.com',
  'business-standard.com',
  'financialexpress.com',
  'cnbctv18.com',
];

const YAHOO_INDEX_MAP = {
  NIFTY: '^NSEI',
  BANKNIFTY: '^NSEBANK',
  SENSEX: '^BSESN',
  FINNIFTY: 'NIFTY_FIN_SERVICE.NS',
  MIDCPNIFTY: 'NIFTY_MID_SELECT.NS',
  INDIAVIX: '^INDIAVIX',
};

const INDEX_SYMBOLS = new Set(Object.keys(YAHOO_INDEX_MAP));

let poolCache = { at: 0, items: [] };
let poolInFlight = null;
const symbolCache = new Map();

function decodeXml(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(re);
  return m ? decodeXml(m[1]) : '';
}

function parseRssXml(xml, fallbackSource) {
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    let title = extractTag(block, 'title');
    const sourceTag = extractTag(block, 'source');
    const source = sourceTag || fallbackSource;
    const link = extractTag(block, 'link');
    const pubDate = extractTag(block, 'pubDate');
    const description = extractTag(block, 'description');

    if (!title) continue;
    if (sourceTag && title.endsWith(` - ${sourceTag}`)) {
      title = title.slice(0, -sourceTag.length - 3).trim();
    }

    const parsedTime = Date.parse(pubDate);
    items.push({
      title,
      source,
      link,
      time: Number.isFinite(parsedTime) ? new Date(parsedTime).toISOString() : '',
      ts: Number.isFinite(parsedTime) ? parsedTime : 0,
      haystack: `${title} ${description}`.toLowerCase(),
    });
  }

  return items;
}

async function fetchRss(url, fallbackSource, timeoutMs = 6_000) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  return parseRssXml(xml, fallbackSource);
}

/** 1. Shared Direct Indian Finance Pool (Moneycontrol + ET + LiveMint + FE) */
async function getDirectFinancePool() {
  if (poolCache.items.length > 0 && Date.now() - poolCache.at < POOL_TTL_MS) {
    return poolCache.items;
  }
  if (poolInFlight) return poolInFlight;

  poolInFlight = (async () => {
    const settled = await Promise.allSettled(
      DIRECT_FINANCE_FEEDS.map((f) => fetchRss(f.url, f.source, 6_000))
    );

    const combined = [];
    for (const r of settled) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        combined.push(...r.value);
      }
    }

    combined.sort((a, b) => b.ts - a.ts);
    if (combined.length > 0) {
      poolCache = { at: Date.now(), items: combined.slice(0, 260) };
    }
    return poolCache.items;
  })().finally(() => {
    poolInFlight = null;
  });

  return poolInFlight;
}

/** 2. Direct Yahoo Finance RSS for the exact NSE stock or index */
async function fetchYahooFinanceNews(cleanSym) {
  const ySym = YAHOO_INDEX_MAP[cleanSym] || `${cleanSym}.NS`;
  const url = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(ySym)}&region=IN&lang=en-IN`;
  try {
    return await fetchRss(url, 'Yahoo Finance', 5_500);
  } catch {
    return [];
  }
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildMatchers(sym, name) {
  const cleanSym = String(sym || '').toUpperCase().trim();
  const shortName = String(name || '')
    .replace(/\b(limited|ltd\.?|corporation|corp\.?|india|industries|enterprises|company|co\.?)\b/gi, '')
    .replace(/[.,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const patterns = [];

  if (INDEX_SYMBOLS.has(cleanSym)) {
    const idxWords =
      cleanSym === 'BANKNIFTY'
        ? ['bank nifty', 'banknifty', 'banking stocks', 'rbi', 'nifty']
        : cleanSym === 'SENSEX'
          ? ['sensex', 'bse', 'nifty', 'stock market']
          : cleanSym === 'FINNIFTY'
            ? ['finnifty', 'financial services', 'nbfc', 'rbi', 'nifty']
            : ['nifty', 'sensex', 'dalal street', 'fii', 'rbi', 'sebi'];
    for (const w of idxWords) patterns.push(new RegExp(`\\b${escapeRegExp(w)}\\b`, 'i'));
    return { patterns, shortName };
  }

  // Whole-word match so short tickers like HAL, BEL, OIL, ITC never false-match
  if (cleanSym.length >= 2) {
    patterns.push(new RegExp(`\\b${escapeRegExp(cleanSym)}\\b`, 'i'));
  }
  if (shortName.length >= 4 && shortName.toUpperCase() !== cleanSym) {
    patterns.push(new RegExp(`\\b${escapeRegExp(shortName)}\\b`, 'i'));
  }

  return { patterns, shortName };
}

/** 3A. Google News India — Finance websites prioritized */
async function fetchGoogleFinanceNews(cleanSym, shortName) {
  const sites = FINANCE_DOMAINS.map((d) => `site:${d}`).join(' OR ');
  const term = INDEX_SYMBOLS.has(cleanSym)
    ? `"${cleanSym}" OR "stock market" India`
    : shortName && shortName.toUpperCase() !== cleanSym
      ? `("${shortName}" OR ${cleanSym})`
      : `${cleanSym} share`;

  const query = `${term} (${sites}) when:14d`;
  const url =
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}` +
    `&hl=en-IN&gl=IN&ceid=IN:en`;

  try {
    return await fetchRss(url, 'Google Finance News', 6_000);
  } catch {
    return [];
  }
}

/** 3B. Google News India — General NSE stock/market news */
async function fetchGoogleGeneralNews(cleanSym, shortName) {
  const term = INDEX_SYMBOLS.has(cleanSym)
    ? `"${cleanSym}" OR "stock market" India`
    : shortName && shortName.toUpperCase() !== cleanSym
      ? `"${shortName}" OR ${cleanSym} NSE`
      : `${cleanSym} stock OR share NSE`;

  const query = `${term} when:14d`;
  const url =
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}` +
    `&hl=en-IN&gl=IN&ceid=IN:en`;

  try {
    return await fetchRss(url, 'Google News', 6_000);
  } catch {
    return [];
  }
}

export async function fetchSymbolNews(sym, name = '', limit = 10) {
  const cleanSym = String(sym || '').toUpperCase().trim();
  if (!cleanSym) return [];

  const cacheKey = `${cleanSym}|${limit}`;
  const hit = symbolCache.get(cacheKey);
  if (hit && Date.now() - hit.at < SYMBOL_CACHE_TTL_MS) {
    return hit.items;
  }

  const { patterns, shortName } = buildMatchers(cleanSym, name);

  // Run all sources in parallel: Direct Indian RSS Pool + Yahoo Finance + Google Finance + Google General
  const [poolRes, yahooRes, googleFinRes, googleGenRes] = await Promise.allSettled([
    getDirectFinancePool(),
    fetchYahooFinanceNews(cleanSym),
    fetchGoogleFinanceNews(cleanSym, shortName),
    fetchGoogleGeneralNews(cleanSym, shortName),
  ]);

  const pool = poolRes.status === 'fulfilled' ? poolRes.value : [];
  const directMatches = pool.filter((item) => patterns.some((re) => re.test(item.haystack)));
  const yahooItems = yahooRes.status === 'fulfilled' ? yahooRes.value : [];
  const googleFinItems = googleFinRes.status === 'fulfilled' ? googleFinRes.value : [];
  const googleGenItems = googleGenRes.status === 'fulfilled' ? googleGenRes.value : [];

  // Merge all, sort newest first, and deduplicate by normalized title
  const merged = [...directMatches, ...yahooItems, ...googleFinItems, ...googleGenItems]
    .sort((a, b) => b.ts - a.ts);

  const seen = new Set();
  const out = [];

  for (const it of merged) {
    const key = it.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 55);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      title: it.title,
      source: it.source,
      link: it.link,
      time: it.time,
    });
    if (out.length >= limit) break;
  }

  symbolCache.set(cacheKey, { at: Date.now(), items: out });
  if (symbolCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = symbolCache.keys().next().value;
    if (oldestKey) symbolCache.delete(oldestKey);
  }

  return out;
}