// server/ENGINE/NEWS_FEED.mjs
/**
 * ============================================================================
 * FILE: server/ENGINE/NEWS_FEED.mjs — STEP 00 (FILE 09/18)
 * INDIAN MARKET NEWS & CORPORATE ANNOUNCEMENTS ENGINE (16 RSS + 2 AGGREGATORS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Aggregate, parse, sanitize, deduplicate, and classify real Indian equity
 *   market news and corporate announcements from 16 direct Indian financial
 *   RSS/Atom feeds plus 2 on-demand per-symbol aggregators (Google News India
 *   & Yahoo Finance NSE), backed by the shared bounded 4-worker HTTP pool and
 *   O(1) LRU + SWR singleflight cache store. Never fabricates headlines or
 *   artificial sentiment scores.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG)
 *              server/INSTRUMENTS_DATA.mjs (getInstrument, resolveInstrumentSymbol)
 *              server/UTILS/HTTP_CLIENT.mjs (fetchBoundedText, runBoundedPool)
 *              server/UTILS/CACHE_STORE.mjs (serverCacheRegistry, resolveSessionTtlMs)
 *   - Exports: DIRECT_NEWS_FEEDS, parseFeedXml, fetchMarketNews,
 *              fetchSymbolNews, warmNewsPool, getNewsFeedStatus,
 *              clearNewsCache
 *   - State:   Scoped LRU/SWR store ('news') in serverCacheRegistry and factual
 *              source-health telemetry (sourcesOk, sourcesFailed, poolSize,
 *              lastPoolAt, lastError).
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/HTTP_CLIENT.mjs, server/UTILS/CACHE_STORE.mjs
 *   - Used by: server/ROUTES/NEWS.mjs, server/ROUTES/STATUS.mjs,
 *              server/INDEX.mjs
 * ============================================================================
 */

import { CONFIG } from '../CONFIG.mjs';
import {
  getInstrument,
  resolveInstrumentSymbol,
} from '../INSTRUMENTS_DATA.mjs';
import {
  fetchBoundedText,
  runBoundedPool,
} from '../UTILS/HTTP_CLIENT.mjs';
import {
  resolveSessionTtlMs,
  serverCacheRegistry,
} from '../UTILS/CACHE_STORE.mjs';

const POOL_CACHE_KEY = 'news:pool:direct';
const SYMBOL_CACHE_PREFIX = 'news:sym:';

const MAX_XML_BYTES = CONFIG.CACHE?.NEWS_MAX_XML_BYTES ?? 2 * 1024 * 1024;
const NEWS_MAX_ENTRIES = CONFIG.CACHE?.NEWS_MAX_ENTRIES ?? 300;
const NEWS_MAX_INFLIGHT = 64;
const FEED_TIMEOUT_MS = 6_500;
const POOL_OPEN_TTL_MS = CONFIG.CACHE?.NEWS_POOL_TTL_MS ?? 3 * 60_000;
const POOL_CLOSED_TTL_MS = 10 * 60_000;
const POOL_SWR_MS = 5 * 60_000;
const SYMBOL_OPEN_TTL_MS = CONFIG.CACHE?.NEWS_SYMBOL_TTL_MS ?? 10 * 60_000;
const SYMBOL_CLOSED_TTL_MS = 20 * 60_000;
const SYMBOL_SWR_MS = 10 * 60_000;
const PARTIAL_RESULT_TTL_MS = 60_000;
const MAX_POOL_ITEMS = 450;
const MAX_ITEMS_PER_FEED = 35;
const JACCARD_DEDUP_THRESHOLD = 0.72;
const MAX_HEADLINE_AGE_MS = 14 * 24 * 60 * 60_000;

const FEED_HEADERS = Object.freeze({
  Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
  'User-Agent': 'Mozilla/5.0 (compatible; StockPulseNewsBot/2.0; +https://nseindia.com)',
});

/**
 * 16 direct Indian business & market RSS feeds across major domestic portals.
 */
export const DIRECT_NEWS_FEEDS = Object.freeze([
  Object.freeze({ id: 'et-stocks', source: 'Economic Times', url: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms' }),
  Object.freeze({ id: 'et-markets', source: 'Economic Times', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms' }),
  Object.freeze({ id: 'et-banking', source: 'Economic Times', url: 'https://economictimes.indiatimes.com/industry/banking/finance/rssfeeds/13358259.cms' }),
  Object.freeze({ id: 'et-industry', source: 'Economic Times', url: 'https://economictimes.indiatimes.com/industry/rssfeeds/13352306.cms' }),
  Object.freeze({ id: 'mc-latest', source: 'Moneycontrol', url: 'https://www.moneycontrol.com/rss/latestnews.xml' }),
  Object.freeze({ id: 'mc-market', source: 'Moneycontrol', url: 'https://www.moneycontrol.com/rss/marketreports.xml' }),
  Object.freeze({ id: 'mc-business', source: 'Moneycontrol', url: 'https://www.moneycontrol.com/rss/business.xml' }),
  Object.freeze({ id: 'mint-markets', source: 'Livemint', url: 'https://www.livemint.com/rss/markets' }),
  Object.freeze({ id: 'mint-companies', source: 'Livemint', url: 'https://www.livemint.com/rss/companies' }),
  Object.freeze({ id: 'mint-industry', source: 'Livemint', url: 'https://www.livemint.com/rss/industry' }),
  Object.freeze({ id: 'bs-markets', source: 'Business Standard', url: 'https://www.business-standard.com/rss/markets-106.rss' }),
  Object.freeze({ id: 'bs-companies', source: 'Business Standard', url: 'https://www.business-standard.com/rss/companies-101.rss' }),
  Object.freeze({ id: 'bl-markets', source: 'Hindu BusinessLine', url: 'https://www.thehindubusinessline.com/markets/feeder/default.rss' }),
  Object.freeze({ id: 'bl-companies', source: 'Hindu BusinessLine', url: 'https://www.thehindubusinessline.com/companies/feeder/default.rss' }),
  Object.freeze({ id: 'cnbc-market', source: 'CNBC TV18', url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml' }),
  Object.freeze({ id: 'zee-market', source: 'Zee Business', url: 'https://www.zeebiz.com/market-news.xml' }),
]);

/**
 * @typedef {'earnings' | 'dividend' | 'order-win' | 'regulatory' | 'block-deal' | 'm&a' | 'macro' | 'general'} NewsCategory
 */

/**
 * @typedef {Object} NewsHeadline
 * @property {string} title
 * @property {string} source
 * @property {string} link
 * @property {number} time
 * @property {NewsCategory} category
 */

/** @type {Readonly<Record<string, string>>} */
const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  mdash: '—',
  ndash: '–',
  hellip: '...',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  inr: '₹',
  rupee: '₹',
});

const ENTITY_RE = /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g;
const HTML_TAG_RE = /<[^>]+>/g;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]+/g;
const WHITESPACE_RE = /\s+/g;

/**
 * Single-pass safe HTML/XML entity decoder with surrogate & bounds validation.
 *
 * @param {string} raw
 * @returns {string}
 */
function decodeEntities(raw) {
  if (!raw || !raw.includes('&')) {
    return raw;
  }

  return raw.replace(ENTITY_RE, (full, body) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const cp = Number.parseInt(body.slice(2), 16);
      if (Number.isInteger(cp) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
        return String.fromCodePoint(cp);
      }
      return ' ';
    }

    if (body.startsWith('#')) {
      const cp = Number.parseInt(body.slice(1), 10);
      if (Number.isInteger(cp) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
        return String.fromCodePoint(cp);
      }
      return ' ';
    }

    const lower = body.toLowerCase();
    return Object.hasOwn(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : full;
  });
}

/**
 * Unwraps CDATA blocks, strips HTML tags, decodes entities, and normalizes whitespace.
 *
 * @param {string} raw
 * @returns {string}
 */
function cleanText(raw) {
  if (typeof raw !== 'string' || !raw) {
    return '';
  }

  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
  const decodedOnce = decodeEntities(withoutCdata);
  const stripped = decodedOnce.replace(HTML_TAG_RE, ' ');
  return decodeEntities(stripped)
    .replace(CONTROL_CHAR_RE, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();
}

/**
 * Strictly validates that an extracted headline link uses http: or https:.
 * Rejects javascript:, data:, or malformed URLs.
 *
 * @param {string} rawUrl
 * @returns {string}
 */
function sanitizeHttpUrl(rawUrl) {
  const cleaned = cleanText(rawUrl);
  if (!cleaned || cleaned.length > 2_048) {
    return '';
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

/**
 * Extracts inner text of the first matching XML tag within a block.
 *
 * @param {string} block
 * @param {string} tagName
 * @returns {string}
 */
function extractTagText(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = re.exec(block);
  return match ? match[1] : '';
}

/**
 * Extracts link URL supporting RSS `<link>url</link>`, `<guid isPermaLink="true">`,
 * and Atom `<link rel="alternate" href="url" />`.
 *
 * @param {string} block
 * @returns {string}
 */
function extractEntryLink(block) {
  const direct = sanitizeHttpUrl(extractTagText(block, 'link'));
  if (direct) {
    return direct;
  }

  const altAttr = /<link\b[^>]*\brel=["']alternate["'][^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  if (altAttr) {
    const url = sanitizeHttpUrl(altAttr[1]);
    if (url) {
      return url;
    }
  }

  const anyHref = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  if (anyHref) {
    const url = sanitizeHttpUrl(anyHref[1]);
    if (url) {
      return url;
    }
  }

  return sanitizeHttpUrl(extractTagText(block, 'guid'));
}

/**
 * Parses RSS/Atom date tags into Unix milliseconds; returns null if invalid.
 *
 * @param {string} block
 * @param {number} now
 * @returns {number | null}
 */
function extractTimestampMs(block, now) {
  const candidates = [
    extractTagText(block, 'pubDate'),
    extractTagText(block, 'published'),
    extractTagText(block, 'updated'),
    extractTagText(block, 'dc:date'),
  ];

  for (const raw of candidates) {
    const text = cleanText(raw);
    if (!text) {
      continue;
    }
    const parsed = Date.parse(text);
    if (Number.isFinite(parsed) && parsed > 0) {
      // Clamp minor clock skew from upstream publishers to current server time.
      return Math.min(parsed, now);
    }
  }

  return null;
}

/**
 * Assigns a factual corporate-announcement / market category tag using
 * explicit keyword rules (never fabricates bullish/bearish sentiment scores).
 *
 * @param {string} title
 * @returns {NewsCategory}
 */
function classifyHeadline(title) {
  const text = title.toLowerCase();

  if (/\b(q[1-4]|fy\d{2}|results?|earnings|profit|pat|ebitda|revenue|margin|quarterly)\b/.test(text)) {
    return 'earnings';
  }
  if (/\b(dividend|bonus issue|stock split|buyback|record date|ex-date)\b/.test(text)) {
    return 'dividend';
  }
  if (/\b(order win|bagged|wins order|contract worth|letter of award|loa|deal worth|secures order)\b/.test(text)) {
    return 'order-win';
  }
  if (/\b(sebi|rbi|usfda|cci|nclt|regulatory|penalty|approval|clearance|licence|license|ban|probe)\b/.test(text)) {
    return 'regulatory';
  }
  if (/\b(block deal|bulk deal|stake sale|promoter|qip|fii|dii|fundraise|preferential)\b/.test(text)) {
    return 'block-deal';
  }
  if (/\b(acquire|acquisition|merger|demerger|joint venture|jv|takeover|buyout|subsidiary)\b/.test(text)) {
    return 'm&a';
  }
  if (/\b(nifty|sensex|bank nifty|gdp|inflation|cpi|fed|repo rate|crude|rupee|us yield|tariff|budget)\b/.test(text)) {
    return 'macro';
  }
  return 'general';
}

/**
 * Splits trailing aggregator publisher suffixes (e.g. "Headline - Livemint")
 * when the feed is an aggregator like Google News.
 *
 * @param {string} title
 * @param {string} explicitSource
 * @param {string} fallbackSource
 * @returns {{ title: string, source: string }}
 */
function normalizeTitleAndSource(title, explicitSource, fallbackSource) {
  let finalTitle = title;
  let finalSource = explicitSource || fallbackSource;

  if (fallbackSource === 'Google News') {
    const sepIndex = finalTitle.lastIndexOf(' - ');
    if (sepIndex > 18) {
      const trailing = finalTitle.slice(sepIndex + 3).trim();
      if (trailing.length >= 2 && trailing.length <= 50) {
        finalTitle = finalTitle.slice(0, sepIndex).trim();
        if (!explicitSource) {
          finalSource = trailing;
        }
      }
    }
  }

  return {
    title: finalTitle,
    source: finalSource || fallbackSource || 'Market Wire',
  };
}

/**
 * Pure RSS 2.0, RDF, and Atom 1.0 XML parser & sanitizer.
 * Drops malformed, undated, or non-http(s) entries rather than fabricating fields.
 *
 * @param {string} xml
 * @param {string} fallbackSource
 * @param {number} [maxItems]
 * @returns {NewsHeadline[]}
 */
export function parseFeedXml(xml, fallbackSource, maxItems = MAX_ITEMS_PER_FEED) {
  if (typeof xml !== 'string' || !xml.trim()) {
    return [];
  }

  const now = Date.now();
  const minAllowedTime = now - MAX_HEADLINE_AGE_MS;
  const limit = Number.isInteger(maxItems) && maxItems > 0 ? maxItems : MAX_ITEMS_PER_FEED;

  const rssBlocks = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  const blocks =
    rssBlocks.length > 0
      ? rssBlocks
      : xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) || [];

  /** @type {NewsHeadline[]} */
  const items = [];

  for (const block of blocks) {
    if (items.length >= limit) {
      break;
    }

    const rawTitle = cleanText(extractTagText(block, 'title'));
    if (!rawTitle || rawTitle.length < 12) {
      continue;
    }

    const link = extractEntryLink(block);
    if (!link) {
      continue;
    }

    const time = extractTimestampMs(block, now);
    if (time === null || time < minAllowedTime) {
      continue;
    }

    const explicitSource = cleanText(extractTagText(block, 'source'));
    const normalized = normalizeTitleAndSource(rawTitle, explicitSource, fallbackSource);
    if (!normalized.title || normalized.title.length < 12) {
      continue;
    }

    items.push({
      title: normalized.title,
      source: normalized.source,
      link,
      time,
      category: classifyHeadline(normalized.title),
    });
  }

  return items;
}
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after',
  'amid', 'says', 'said', 'news', 'live', 'update', 'updates', 'today', 'india',
  'indian', 'share', 'shares', 'stock', 'stocks', 'price', 'market', 'markets',
  'ltd', 'limited', 'corp', 'corporation', 'inc', 'co', 'company', 'companies',
]);

const COMPANY_SUFFIX_RE =
  /\b(LIMITED|LTD\.?|INDIA|ENTERPRISES|ENTER\.?|INDUSTRIES|IND\.?|CORP\.?|CORPORATION|HOLDINGS|SERVICES|SERV\.?|SOLUTIONS|SOL\.?|TECHNO(?:LOGIES)?|FINANCIAL|FIN\.?|INSURANCE|INS\.?|CO\.?|THE|L|LT)\b/gi;

/**
 * Curated exact search aliases for core indices, NSE sector indices, and
 * short/special-char tickers where raw ticker text is ambiguous in prose.
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
const SYMBOL_EXTRA_TERMS = Object.freeze({
  NIFTY: ['NIFTY 50', 'NIFTY50', 'NSE NIFTY'],
  BANKNIFTY: ['BANK NIFTY', 'NIFTY BANK', 'BANKNIFTY'],
  FINNIFTY: ['FINNIFTY', 'FIN NIFTY', 'NIFTY FINANCIAL SERVICES'],
  MIDCPNIFTY: ['MIDCAP NIFTY', 'NIFTY MIDCAP', 'MIDCPNIFTY'],
  SENSEX: ['SENSEX', 'BSE SENSEX'],
  INDIAVIX: ['INDIA VIX', 'NIFTY VIX'],
  NIFTY_IT: ['NIFTY IT', 'IT STOCKS', 'IT INDEX'],
  NIFTY_AUTO: ['NIFTY AUTO', 'AUTO STOCKS', 'AUTO INDEX'],
  NIFTY_PHARMA: ['NIFTY PHARMA', 'PHARMA STOCKS'],
  NIFTY_PSU_BANK: ['PSU BANK', 'PSU BANKS', 'NIFTY PSU BANK'],
  NIFTY_PVT_BANK: ['PRIVATE BANK', 'PVT BANK', 'NIFTY PVT BANK'],
  NIFTY_FMCG: ['NIFTY FMCG', 'FMCG STOCKS'],
  NIFTY_METAL: ['NIFTY METAL', 'METAL STOCKS'],
  NIFTY_ENERGY: ['NIFTY ENERGY', 'ENERGY STOCKS'],
  NIFTY_OIL_GAS: ['OIL AND GAS', 'OIL & GAS', 'OMCS'],
  NIFTY_REALTY: ['NIFTY REALTY', 'REALTY STOCKS', 'REAL ESTATE'],
  NIFTY_DEFENCE: ['DEFENCE STOCKS', 'DEFENSE STOCKS', 'NIFTY DEFENCE'],
  LT: ['L&T', 'LARSEN & TOUBRO', 'LARSEN AND TOUBRO'],
  'M&M': ['M&M', 'MAHINDRA & MAHINDRA', 'MAHINDRA AND MAHINDRA'],
  'GVT&D': ['GVT&D', 'GE VERNOVA T&D', 'GE T&D'],
  TMPV: ['TATA MOTORS', 'TMPV'],
  ETERNAL: ['ETERNAL', 'ZOMATO'],
  LTM: ['LTIMINDTREE', 'LTM'],
  UNITDSPR: ['UNITED SPIRITS', 'USL'],
  DMART: ['DMART', 'D-MART', 'AVENUE SUPERMARTS'],
  PAYTM: ['PAYTM', 'ONE97', 'ONE 97 COMMUNICATIONS'],
  POLICYBZR: ['POLICYBAZAAR', 'PB FINTECH'],
  NAUKRI: ['INFO EDGE', 'NAUKRI'],
  NYKAA: ['NYKAA', 'FSN E-COMMERCE'],
  SBIN: ['SBI', 'STATE BANK OF INDIA', 'SBIN'],
  RELIANCE: ['RELIANCE INDUSTRIES', 'RIL', 'RELIANCE'],
  HDFCBANK: ['HDFC BANK', 'HDFCBANK'],
  ICICIBANK: ['ICICI BANK', 'ICICIBANK'],
  BHARTIARTL: ['BHARTI AIRTEL', 'AIRTEL'],
  HINDUNILVR: ['HUL', 'HINDUSTAN UNILEVER'],
  INDIGO: ['INDIGO', 'INTERGLOBE AVIATION'],
});

/**
 * Escapes regex metacharacters safely.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Tokenizes a headline into normalized informative terms for Jaccard dedup.
 *
 * @param {string} title
 * @returns {Set<string>}
 */
function headlineTokens(title) {
  const clean = title
    .toLowerCase()
    .replace(/\s[-|–—]\s[^-|–—]{2,36}$/i, '')
    .replace(/[^a-z0-9\s]/g, ' ');

  /** @type {Set<string>} */
  const tokens = new Set();
  for (const part of clean.split(/\s+/)) {
    if (part.length >= 3 && !STOP_WORDS.has(part)) {
      tokens.add(part);
    }
  }
  return tokens;
}

/**
 * Computes Jaccard similarity coefficient between two token sets.
 *
 * @param {Set<string>} a
 * @param {Set<string>} b
 * @returns {number}
 */
function jaccardSimilarity(a, b) {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }

  let intersection = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const token of small) {
    if (large.has(token)) {
      intersection += 1;
    }
  }

  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Deduplicates headlines by canonical URL, exact normalized title, and
 * Jaccard token overlap (>= 0.72), keeping the newest item first.
 *
 * @param {NewsHeadline[]} items
 * @param {number} [limit]
 * @returns {NewsHeadline[]}
 */
function deduplicateHeadlines(items, limit = MAX_POOL_ITEMS) {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  const sorted = [...items].sort((a, b) => b.time - a.time);
  /** @type {Set<string>} */
  const seenLinks = new Set();
  /** @type {Set<string>} */
  const seenExactTitles = new Set();
  /** @type {Array<{ item: NewsHeadline, tokens: Set<string> }>} */
  const accepted = [];

  for (const item of sorted) {
    if (accepted.length >= limit) {
      break;
    }

    const linkKey = item.link.split('#')[0].toLowerCase();
    if (seenLinks.has(linkKey)) {
      continue;
    }

    const titleKey = item.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (!titleKey || seenExactTitles.has(titleKey)) {
      continue;
    }

    const tokens = headlineTokens(item.title);
    let duplicate = false;
    if (tokens.size >= 3) {
      for (const prev of accepted) {
        if (prev.tokens.size >= 3 && jaccardSimilarity(tokens, prev.tokens) >= JACCARD_DEDUP_THRESHOLD) {
          duplicate = true;
          break;
        }
      }
    }

    if (duplicate) {
      continue;
    }

    seenLinks.add(linkKey);
    seenExactTitles.add(titleKey);
    accepted.push({ item, tokens });
  }

  return accepted.map((entry) => entry.item);
}

/**
 * Builds boundary-safe case-insensitive (and case-sensitive for 2-char tickers)
 * matchers for a symbol and its official company name.
 *
 * @param {string} symbol
 * @param {string} companyName
 * @returns {{ patterns: RegExp[], searchPhrase: string }}
 */
function buildSymbolMatchers(symbol, companyName) {
  /** @type {Set<string>} */
  const terms = new Set();

  if (Object.hasOwn(SYMBOL_EXTRA_TERMS, symbol)) {
    for (const alias of SYMBOL_EXTRA_TERMS[symbol]) {
      terms.add(alias);
    }
  }

  // Only match raw ticker case-insensitively when length >= 3 or contains non-letters (e.g. M&M).
  if (symbol.length >= 3 || /[^A-Z]/.test(symbol)) {
    terms.add(symbol);
    if (symbol.includes('_')) {
      terms.add(symbol.replace(/_/g, ' '));
    }
  }

  const cleanCompany = companyName
    .replace(COMPANY_SUFFIX_RE, ' ')
    .replace(/[^A-Za-z0-9&\s-]/g, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();

  if (cleanCompany.length >= 4) {
    terms.add(cleanCompany);
    const words = cleanCompany.split(' ').filter((w) => w.length >= 3);
    if (words.length >= 2) {
      terms.add(`${words[0]} ${words[1]}`);
    }
  }

  /** @type {RegExp[]} */
  const patterns = [];
  for (const term of terms) {
    const trimmed = term.trim();
    if (trimmed.length < 2) {
      continue;
    }
    const escaped = escapeRegex(trimmed).replace(/\s+/g, '\\s+');
    // Lookaround boundary matcher handles M&M, GVT&D, BAJAJ-AUTO safely.
    patterns.push(new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`, 'i'));
  }

  if (symbol.length === 2 && /^[A-Z]{2}$/.test(symbol)) {
    patterns.push(new RegExp(`(?<![A-Za-z0-9])${escapeRegex(symbol)}(?![A-Za-z0-9])`));
  }

  const searchPhrase = cleanCompany.length >= 4 ? cleanCompany : symbol;
  return { patterns, searchPhrase };
}

// ============================================================================
// SCOPED CACHE STORE & SOURCE HEALTH TELEMETRY
// ============================================================================

const newsCache = serverCacheRegistry.getOrCreate('news', {
  maxEntries: NEWS_MAX_ENTRIES,
  maxInflight: NEWS_MAX_INFLIGHT,
  defaultTtlMs: SYMBOL_OPEN_TTL_MS,
  defaultSwrMs: SYMBOL_SWR_MS,
});

const feedTelemetry = {
  sourcesTotal: DIRECT_NEWS_FEEDS.length,
  sourcesOk: 0,
  sourcesFailed: 0,
  failedSourceIds: /** @type {string[]} */ ([]),
  poolSize: 0,
  lastPoolAt: /** @type {number | null} */ (null),
  lastPoolDurationMs: /** @type {number | null} */ (null),
  lastError: /** @type {string | null} */ (null),
};

/**
 * Loads and deduplicates the 16-feed direct Indian business news pool via
 * bounded 4-worker concurrency and streaming 2 MB byte caps.
 *
 * @param {{ signal?: AbortSignal, forceRefresh?: boolean }} [options]
 * @returns {Promise<{ items: NewsHeadline[], sourcesOk: number, sourcesFailed: number }>}
 */
async function getDirectNewsPool({ signal, forceRefresh = false } = {}) {
  const ttlMs = resolveSessionTtlMs({
    openTtlMs: POOL_OPEN_TTL_MS,
    closedTtlMs: POOL_CLOSED_TTL_MS,
  });

  return newsCache.getOrLoad(
    POOL_CACHE_KEY,
    async (loadSignal) => {
      const startedAt = Date.now();
      const outcomes = await runBoundedPool(
        DIRECT_NEWS_FEEDS,
        async (feed) => {
          const { text } = await fetchBoundedText(feed.url, {
            headers: FEED_HEADERS,
            timeoutMs: FEED_TIMEOUT_MS,
            maxBytes: MAX_XML_BYTES,
            signal: loadSignal,
          });
          return parseFeedXml(text, feed.source, MAX_ITEMS_PER_FEED);
        },
        {
          concurrency: Math.min(4, Math.max(1, CONFIG.UPSTOX?.MAX_WORKERS ?? 4)),
          signal: loadSignal,
          stopOnAuthError: false,
        }
      );

      /** @type {NewsHeadline[]} */
      const collected = [];
      /** @type {string[]} */
      const failedIds = [];
      let sourcesOk = 0;

      for (let i = 0; i < outcomes.length; i += 1) {
        const outcome = outcomes[i];
        const feed = DIRECT_NEWS_FEEDS[i];
        if (outcome && outcome.ok) {
          sourcesOk += 1;
          collected.push(...outcome.value);
        } else {
          failedIds.push(feed.id);
        }
      }

      const items = deduplicateHeadlines(collected, MAX_POOL_ITEMS);
      const finishedAt = Date.now();

      feedTelemetry.sourcesOk = sourcesOk;
      feedTelemetry.sourcesFailed = failedIds.length;
      feedTelemetry.failedSourceIds = failedIds;
      feedTelemetry.poolSize = items.length;
      feedTelemetry.lastPoolAt = finishedAt;
      feedTelemetry.lastPoolDurationMs = finishedAt - startedAt;

      if (sourcesOk === 0) {
        const errMsg = 'All 16 direct financial news RSS feeds failed to respond.';
        feedTelemetry.lastError = errMsg;
        throw new Error(errMsg);
      }

      feedTelemetry.lastError = failedIds.length > 0
        ? `Partial feed degradation (${failedIds.length}/${DIRECT_NEWS_FEEDS.length} failed)`
        : null;

      return {
        items,
        sourcesOk,
        sourcesFailed: failedIds.length,
      };
    },
    {
      ttlMs,
      swrMs: POOL_SWR_MS,
      tags: ['news', 'news-pool'],
      forceRefresh,
      signal,
      shouldCache: (res) => Boolean(res && res.sourcesOk > 0 && res.items.length > 0),
    }
  );
}
/**
 * Builds the 2 on-demand per-symbol RSS aggregator URLs (Google News India &
 * Yahoo Finance NSE) for deep stock-specific coverage.
 *
 * @param {string} symbol
 * @param {string} searchPhrase
 * @param {boolean} isIndex
 * @returns {Array<{ source: string, url: string }>}
 */
function buildSymbolAggregatorUrls(symbol, searchPhrase, isIndex) {
  const queryParts = isIndex
    ? `"${searchPhrase}" India stock market`
    : `"${searchPhrase}" OR "${symbol}" NSE stock India`;

  const googleUrl =
    `https://news.google.com/rss/search?q=${encodeURIComponent(queryParts)}` +
    '&hl=en-IN&gl=IN&ceid=IN:en';

  /** @type {Array<{ source: string, url: string }>} */
  const feeds = [{ source: 'Google News', url: googleUrl }];

  if (!isIndex && /^[A-Z0-9&-]+$/.test(symbol)) {
    const yahooTicker = `${symbol}.NS`;
    feeds.push({
      source: 'Yahoo Finance',
      url: `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(yahooTicker)}&region=IN&lang=en-IN`,
    });
  }

  return feeds;
}

/**
 * Fetches general Indian stock market & corporate announcement headlines from
 * the cached 16-feed direct news pool.
 *
 * @param {number} [limit]
 * @param {{ signal?: AbortSignal, forceRefresh?: boolean }} [options]
 * @returns {Promise<NewsHeadline[]>}
 */
export async function fetchMarketNews(limit = 25, { signal, forceRefresh = false } = {}) {
  const safeLimit =
    Number.isFinite(limit) && limit > 0 ? Math.min(100, Math.floor(limit)) : 25;

  const pool = await getDirectNewsPool({ signal, forceRefresh });
  return pool.items.slice(0, safeLimit);
}

/**
 * Fetches deduplicated, sanitized news for a tracked symbol (or general market
 * when sym is omitted/MARKET), combining the 16-feed direct Indian market pool
 * with on-demand Google News India + Yahoo Finance NSE aggregators.
 *
 * Throws on complete upstream outage rather than returning fabricated headlines.
 *
 * @param {string} sym
 * @param {string} [name]
 * @param {number} [limit]
 * @param {{ signal?: AbortSignal, forceRefresh?: boolean }} [options]
 * @returns {Promise<NewsHeadline[]>}
 */
export async function fetchSymbolNews(
  sym,
  name = '',
  limit = 10,
  { signal, forceRefresh = false } = {}
) {
  const safeLimit =
    Number.isFinite(limit) && limit > 0 ? Math.min(50, Math.floor(limit)) : 10;

  const rawSym = typeof sym === 'string' ? sym.trim().toUpperCase() : '';
  if (!rawSym || rawSym === 'MARKET' || rawSym === 'ALL' || rawSym === 'GENERAL') {
    return fetchMarketNews(safeLimit, { signal, forceRefresh });
  }

  const canonicalSym = resolveInstrumentSymbol(rawSym) || rawSym;
  const record = getInstrument(canonicalSym);
  const officialName =
    (typeof name === 'string' && name.trim()) ||
    record?.name ||
    canonicalSym;
  const isIndex = Boolean(record?.isIndex);

  const cacheKey = `${SYMBOL_CACHE_PREFIX}${canonicalSym}`;
  const fullTtlMs = resolveSessionTtlMs({
    openTtlMs: SYMBOL_OPEN_TTL_MS,
    closedTtlMs: SYMBOL_CLOSED_TTL_MS,
  });

  const cachedBundle = await newsCache.getOrLoad(
    cacheKey,
    async (loadSignal) => {
      const { patterns, searchPhrase } = buildSymbolMatchers(canonicalSym, officialName);

      /** @type {NewsHeadline[]} */
      const matched = [];
      let succeededChannels = 0;
      let partialFailure = false;

      // 1. Filter cached 16-feed direct Indian financial news pool first.
      try {
        const pool = await getDirectNewsPool({ signal: loadSignal });
        succeededChannels += 1;
        if (pool.sourcesFailed > 0) {
          partialFailure = true;
        }
        for (const item of pool.items) {
          if (patterns.some((re) => re.test(item.title))) {
            matched.push(item);
          }
        }
      } catch {
        partialFailure = true;
      }

      // 2. Supplement with on-demand Google News India + Yahoo Finance NSE if needed.
      if (matched.length < Math.max(safeLimit, 12)) {
        const aggregators = buildSymbolAggregatorUrls(canonicalSym, searchPhrase, isIndex);
        const aggOutcomes = await runBoundedPool(
          aggregators,
          async (agg) => {
            const { text } = await fetchBoundedText(agg.url, {
              headers: FEED_HEADERS,
              timeoutMs: FEED_TIMEOUT_MS,
              maxBytes: MAX_XML_BYTES,
              signal: loadSignal,
            });
            return parseFeedXml(text, agg.source, 25);
          },
          {
            concurrency: 2,
            signal: loadSignal,
            stopOnAuthError: false,
          }
        );

        for (const outcome of aggOutcomes) {
          if (outcome && outcome.ok) {
            succeededChannels += 1;
            for (const item of outcome.value) {
              if (patterns.some((re) => re.test(item.title))) {
                matched.push(item);
              }
            }
          } else {
            partialFailure = true;
          }
        }
      }

      if (succeededChannels === 0) {
        throw new Error(`All news providers failed for ${canonicalSym}.`);
      }

      const deduped = deduplicateHeadlines(matched, 50);
      return {
        items: deduped,
        partialFailure,
      };
    },
    {
      ttlMs: fullTtlMs,
      swrMs: SYMBOL_SWR_MS,
      tags: ['news', 'news-symbol'],
      forceRefresh,
      signal,
      shouldCache: (res) => Boolean(res && (!res.partialFailure || res.items.length > 0)),
    }
  );

  // Shorten cache horizon on partial upstream failures so recovery stays fast.
  if (cachedBundle.partialFailure) {
    newsCache.set(cacheKey, cachedBundle, {
      ttlMs: PARTIAL_RESULT_TTL_MS,
      swrMs: PARTIAL_RESULT_TTL_MS,
      tags: ['news', 'news-symbol'],
    });
  }

  return cachedBundle.items.slice(0, safeLimit);
}

/**
 * Non-blocking boot pre-warmer for server/INDEX.mjs so first /api/news requests
 * return instantly from the 16-feed direct pool.
 *
 * @returns {Promise<{ ok: boolean, poolSize: number, sourcesOk: number, sourcesFailed: number }>}
 */
export async function warmNewsPool() {
  try {
    const pool = await getDirectNewsPool({ forceRefresh: false });
    return {
      ok: true,
      poolSize: pool.items.length,
      sourcesOk: pool.sourcesOk,
      sourcesFailed: pool.sourcesFailed,
    };
  } catch (err) {
    console.warn(
      '[NewsFeed] Background warm-up skipped:',
      err instanceof Error ? err.message : String(err)
    );
    return {
      ok: false,
      poolSize: 0,
      sourcesOk: feedTelemetry.sourcesOk,
      sourcesFailed: feedTelemetry.sourcesFailed,
    };
  }
}

/**
 * Returns factual news-engine health & cache telemetry for /api/status.
 */
export function getNewsFeedStatus() {
  return {
    sourcesTotal: feedTelemetry.sourcesTotal,
    sourcesOk: feedTelemetry.sourcesOk,
    sourcesFailed: feedTelemetry.sourcesFailed,
    failedSourceIds: [...feedTelemetry.failedSourceIds],
    poolSize: feedTelemetry.poolSize,
    lastPoolAt: feedTelemetry.lastPoolAt,
    lastPoolDurationMs: feedTelemetry.lastPoolDurationMs,
    lastError: feedTelemetry.lastError,
    cache: newsCache.getStats(),
  };
}

/**
 * Clears cached news entries and aborts any in-flight RSS fetches on shutdown.
 */
export function clearNewsCache() {
  newsCache.clear();
}
