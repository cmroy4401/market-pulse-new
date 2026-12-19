/**
 * FILE: server/NEWS_FEED.mjs — Financial news RSS aggregator
 *
 * Direct publisher feeds + Yahoo Finance + Google News searches.
 *
 * No API key, external npm dependency, fabricated headlines,
 * or sentiment score.
 *
 * RSS formats and publishers change; regex-based parsing is
 * intentionally limited.
 */

const POOL_TTL_MS = 5 * 60_000;
const SYMBOL_CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 300;
const MAX_XML_BYTES = 2_000_000;

// Configured sources are not a guarantee that every feed remains available.
const DIRECT_FINANCE_FEEDS = Object.freeze([
  {
    source: 'Moneycontrol',
    url: 'https://www.moneycontrol.com/rss/latestnews.xml',
  },
  {
    source: 'Moneycontrol',
    url: 'https://www.moneycontrol.com/rss/marketreports.xml',
  },
  {
    source: 'Economic Times',
    url: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms',
  },
  {
    source: 'LiveMint',
    url: 'https://www.livemint.com/rss/markets',
  },
  {
    source: 'LiveMint',
    url: 'https://www.livemint.com/rss/companies',
  },
  {
    source: 'Financial Express',
    url: 'https://www.financialexpress.com/market/feed/',
  },
  {
    source: 'Bloomberg',
    url: 'https://feeds.bloomberg.com/markets/news.rss',
  },
  {
    source: 'Business Standard',
    url: 'https://www.business-standard.com/rss/markets-106.rss',
  },
  {
    source: 'Business Standard',
    url: 'https://www.business-standard.com/rss/companies-101.rss',
  },
  {
    source: 'CNBC-TV18',
    url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml',
  },
  {
    source: 'BusinessLine',
    url: 'https://www.thehindubusinessline.com/markets/feeder/default.rss',
  },
  {
    source: 'BusinessLine',
    url: 'https://www.thehindubusinessline.com/companies/feeder/default.rss',
  },
  {
    source: 'NDTV Profit',
    url: 'https://feeds.feedburner.com/ndtvprofit-latest',
  },
  {
    source: 'Zee Business',
    url: 'https://www.zeebiz.com/companies.xml',
  },
  {
    source: 'Business Today',
    url: 'https://www.businesstoday.in/rssfeeds/?id=home',
  },
  {
    source: 'Investing.com India',
    url: 'https://in.investing.com/rss/news_25.rss',
  },
]);

// Google News finance search prioritizes these publisher domains.
const FINANCE_DOMAINS = Object.freeze([
  'bloomberg.com',
  'moneycontrol.com',
  'economictimes.indiatimes.com',
  'livemint.com',
  'business-standard.com',
  'cnbctv18.com',
  'thehindubusinessline.com',
  'ndtvprofit.com',
  'financialexpress.com',
  'businesstoday.in',
  'zeebiz.com',
  'reuters.com',
]);

// Yahoo symbols are used only for Yahoo Finance headline searches.
// Actual market prices still come from the market-data provider.
const YAHOO_INDEX_MAP = Object.freeze({
  NIFTY: '^NSEI',
  BANKNIFTY: '^NSEBANK',
  SENSEX: '^BSESN',
  FINNIFTY: 'NIFTY_FIN_SERVICE.NS',
  MIDCPNIFTY: 'NIFTY_MID_SELECT.NS',
  INDIAVIX: '^INDIAVIX',
});

const INDEX_SYMBOLS = new Set(
  Object.keys(YAHOO_INDEX_MAP)
);

let poolCache = null;
let poolInFlight = null;

const symbolCache = new Map();

/**
 * Decode common XML entities and strip basic markup.
 */
function decodeXml(value = '') {
  return String(value)
    .replace(
      /<!\[CDATA\[([\s\S]*?)\]\]>/g,
      '$1'
    )
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(
      /&#(\d+);|&#x([0-9a-f]+);/gi,
      (match, dec, hex) => {
        const cp = parseInt(
          dec || hex,
          dec ? 10 : 16
        );

        const valid =
          cp > 0 &&
          cp <= 0x10ffff &&
          !(cp >= 0xd800 && cp <= 0xdfff);

        return valid
          ? String.fromCodePoint(cp)
          : match;
      }
    )
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract a simple RSS tag value.
 */
function extractTag(block, tag) {
  const expression = new RegExp(
    `<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}\\s*>`,
    'i'
  );

  const match = block.match(expression);

  return match
    ? decodeXml(match[1])
    : '';
}

/**
 * Only expose HTTP(S) article links.
 */
function safeLink(value) {
  try {
    const url = new URL(value);

    return ['http:', 'https:'].includes(url.protocol)
      ? url.href
      : '';
  } catch {
    return '';
  }
}

/**
 * Parse basic RSS <item> entries.
 *
 * This lightweight parser does not claim full RSS/Atom support.
 */
function parseRssXml(xml, fallbackSource) {
  const items = [];

  const itemRegex =
    /<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi;

  let match;

  while (
    (match = itemRegex.exec(xml)) !== null
  ) {
    const block = match[1];

    let title = extractTag(block, 'title');

    const sourceTag = extractTag(
      block,
      'source'
    );

    if (!title) {
      continue;
    }

    // Google titles sometimes repeat the source at the end.
    if (
      sourceTag &&
      title.endsWith(` - ${sourceTag}`)
    ) {
      title = title
        .slice(0, -sourceTag.length - 3)
        .trim();
    }

    const ts = Date.parse(
      extractTag(block, 'pubDate')
    );

    const description = extractTag(
      block,
      'description'
    );

    items.push({
      title,

      source:
        sourceTag || fallbackSource,

      link: safeLink(
        extractTag(block, 'link')
      ),

      time: Number.isFinite(ts)
        ? new Date(ts).toISOString()
        : '',

      ts: Number.isFinite(ts)
        ? ts
        : 0,

      haystack:
        `${title} ${description}`.toLowerCase(),
    });
  }

  return items;
}

/**
 * Fetch one RSS source.
 *
 * A valid empty RSS feed is a success with zero items.
 * Network errors, HTTP errors and unsupported responses are failures.
 */
async function fetchRss(
  url,
  source,
  timeoutMs = 6_000
) {
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0',

        Accept:
          'application/rss+xml, application/xml, text/xml;q=0.9',
      },

      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      throw new Error(
        `HTTP ${response.status}`
      );
    }

    const length = Number(
      response.headers.get('content-length')
    );

    if (length > MAX_XML_BYTES) {
      throw new Error('Feed too large');
    }

    const xml = await response.text();

    if (
      Buffer.byteLength(xml, 'utf8') >
      MAX_XML_BYTES
    ) {
      throw new Error('Feed too large');
    }

    /*
     * A valid RSS feed can contain zero items.
     * An HTML error page must not be treated as a successful feed.
     */
    const hasRssRoot =
      /<rss(?:\s|>)|<rdf:RDF(?:\s|>)/i.test(xml);

    const hasChannel =
      /<channel(?:\s|>)/i.test(xml);

    if (!hasRssRoot || !hasChannel) {
      throw new Error(
        'Unsupported or invalid RSS feed'
      );
    }

    return {
      ok: true,
      items: parseRssXml(xml, source),
    };
  } catch (err) {
    return {
      ok: false,
      items: [],

      error: String(
        err?.message || 'Fetch failed'
      ),
    };
  }
}

/**
 * Fetch direct publisher feeds as a shared pool.
 *
 * Results are cached for five minutes. When the cache expires,
 * old data is not silently returned as fresh after a failed refresh.
 */
async function getDirectFinancePool() {
  if (
    poolCache &&
    Date.now() - poolCache.at < POOL_TTL_MS
  ) {
    return poolCache.result;
  }

  if (poolInFlight) {
    return poolInFlight;
  }

  poolInFlight = (async () => {
    const feeds = await Promise.all(
      DIRECT_FINANCE_FEEDS.map((feed) =>
        fetchRss(feed.url, feed.source)
      )
    );

    const succeeded = feeds.filter(
      (feed) => feed.ok
    ).length;

    const result = {
      ok: succeeded > 0,

      succeeded,

      failed: feeds.length - succeeded,

      items: feeds
        .flatMap((feed) => feed.items)
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 450),
    };

    /*
     * Cache only when at least one direct feed succeeded.
     * Completely failed refreshes do not extend old cache freshness.
     */
    if (result.ok) {
      poolCache = {
        at: Date.now(),
        result,
      };
    }

    return result;
  })().finally(() => {
    poolInFlight = null;
  });

  return poolInFlight;
}

/**
 * Escape user-supplied text before using it in a regular expression.
 */
function escapeRegExp(value) {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    '\\$&'
  );
}

/**
 * Build search matchers for direct-feed headlines.
 */
function buildMatchers(sym, name) {
  const shortName = name
    .replace(
      /\b(limited|ltd\.?|corporation|corp\.?|india|industries|enterprises|company|co\.?)\b/gi,
      ''
    )
    .replace(/[.,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let words;

  if (INDEX_SYMBOLS.has(sym)) {
    words =
      sym === 'BANKNIFTY'
        ? [
            'bank nifty',
            'banknifty',
            'banking stocks',
            'rbi',
            'nifty',
          ]
        : sym === 'SENSEX'
          ? [
              'sensex',
              'bse',
              'nifty',
              'stock market',
            ]
          : sym === 'FINNIFTY'
            ? [
                'finnifty',
                'financial services',
                'nbfc',
                'rbi',
                'nifty',
              ]
            : [
                'nifty',
                'sensex',
                'dalal street',
                'fii',
                'rbi',
                'sebi',
                'rupee',
                'crude',
              ];
  } else {
    words = [
      sym.length >= 2 ? sym : '',

      shortName.length >= 4
        ? shortName
        : '',
    ].filter(Boolean);
  }

  return {
    shortName,

    patterns: words.map(
      (word) =>
        new RegExp(
          `\\b${escapeRegExp(word)}\\b`,
          'i'
        )
    ),
  };
}

/**
 * Construct a Google News RSS URL.
 */
function googleUrl(query) {
  return (
    'https://news.google.com/rss/search?q=' +
    encodeURIComponent(query) +
    '&hl=en-IN&gl=IN&ceid=IN:en'
  );
}

/**
 * Build finance-domain and general Google News searches.
 */
function makeQueries(sym, shortName) {
  const idx = INDEX_SYMBOLS.has(sym);

  const term = idx
    ? `"${sym}" OR "stock market" India`
    : shortName &&
        shortName.toUpperCase() !== sym
      ? `("${shortName}" OR ${sym})`
      : `${sym} share`;

  const sites = FINANCE_DOMAINS
    .map((domain) => `site:${domain}`)
    .join(' OR ');

  const general = idx
    ? term
    : shortName &&
        shortName.toUpperCase() !== sym
      ? `"${shortName}" OR ${sym} NSE`
      : `${sym} stock OR share NSE`;

  return {
    finance: googleUrl(
      `${term} (${sites}) when:14d`
    ),

    general: googleUrl(
      `${general} when:14d`
    ),
  };
}

/**
 * Fetch financial headlines for a symbol.
 *
 * Existing NEWS route expects an array.
 *
 * If every source fails, throw an error so the route does not
 * incorrectly report a successful empty result.
 *
 * Partial source failures are logged. Exposing per-source status
 * in the API response requires a later NEWS route change.
 */
export async function fetchSymbolNews(
  sym,
  name = '',
  limit = 10
) {
  const cleanSym = String(sym || '')
    .toUpperCase()
    .trim();

  const cleanName = String(name || '')
    .trim();

  if (!cleanSym) {
    return [];
  }

  const n = Number(limit);

  const safeLimit =
    Number.isFinite(n) && n > 0
      ? Math.min(30, Math.round(n))
      : 10;

  /*
   * Include name because it affects matching and Google searches.
   */
  const cacheKey = JSON.stringify([
    cleanSym,
    cleanName.toLowerCase(),
    safeLimit,
  ]);

  const hit = symbolCache.get(cacheKey);

  if (
    hit &&
    Date.now() - hit.at < SYMBOL_CACHE_TTL_MS
  ) {
    // Return copies so callers cannot mutate the cached objects.
    return hit.items.map(
      (item) => ({ ...item })
    );
  }

  if (hit) {
    symbolCache.delete(cacheKey);
  }

  const {
    patterns,
    shortName,
  } = buildMatchers(cleanSym, cleanName);

  const queries = makeQueries(
    cleanSym,
    shortName
  );

  const ySym =
    YAHOO_INDEX_MAP[cleanSym] ||
    `${cleanSym}.NS`;

  const yahoo =
    'https://feeds.finance.yahoo.com/rss/2.0/headline?s=' +
    encodeURIComponent(ySym) +
    '&region=IN&lang=en-IN';

  /*
   * Direct publishers, Yahoo and both Google searches run in parallel.
   */
  const [pool, y, gf, gg] = await Promise.all([
    getDirectFinancePool(),

    fetchRss(
      yahoo,
      'Yahoo Finance',
      5_500
    ),

    fetchRss(
      queries.finance,
      'Google Finance News'
    ),

    fetchRss(
      queries.general,
      'Google News'
    ),
  ]);

  const direct = pool.items.filter(
    (item) =>
      patterns.some(
        (re) => re.test(item.haystack)
      )
  );

  const successCount =
    pool.succeeded +
    [y, gf, gg].filter(
      (result) => result.ok
    ).length;

  const failCount =
    pool.failed +
    [y, gf, gg].filter(
      (result) => !result.ok
    ).length;

  if (!successCount) {
    throw new Error(
      'All configured news sources are unavailable'
    );
  }

  if (failCount) {
    console.warn(
      `[NewsFeed] ${failCount} source request(s) failed; ` +
      `${successCount} succeeded.`
    );
  }

  const merged = [
    ...direct,
    ...y.items,
    ...gf.items,
    ...gg.items,
  ].sort(
    (a, b) => b.ts - a.ts
  );

  const seen = new Set();
  const out = [];

  for (const item of merged) {
    // Approximate headline deduplication.
    const key = item.title
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 55);

    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);

    out.push({
      title: item.title,
      source: item.source,
      link: item.link,
      time: item.time,
    });

    if (out.length >= safeLimit) {
      break;
    }
  }

  /*
   * Do not keep partial results in symbol cache for 15 minutes:
   * failed sources should get a chance to recover on a later request.
   */
  if (!failCount) {
    symbolCache.set(cacheKey, {
      at: Date.now(),

      items: out.map(
        (item) => ({ ...item })
      ),
    });

    if (symbolCache.size > MAX_CACHE_ENTRIES) {
      const oldestKey =
        symbolCache.keys().next().value;

      symbolCache.delete(oldestKey);
    }
  }

  return out;
}