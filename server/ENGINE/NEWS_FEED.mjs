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
 *   O(1) LRU + SWR singleflight cache store. Never fabricates headlines,
 *   source counts, or artificial sentiment scores.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG)
 *              server/INSTRUMENTS_DATA.mjs (getInstrument, resolveInstrumentSymbol)
 *              server/UTILS/HTTP_CLIENT.mjs (fetchBoundedText, runBoundedPool)
 *              server/UTILS/CACHE_STORE.mjs (serverCacheRegistry, resolveSessionTtlMs)
 *   - Exports: DIRECT_NEWS_FEEDS, parseFeedXml, fetchMarketNews,
 *              fetchSymbolNews, warmNewsPool, getNewsFeedStatus,
 *              getSymbolNewsStatus, clearNewsCache
 *   - State:   Scoped LRU/SWR store ('news') in serverCacheRegistry, bounded
 *              per-symbol telemetry Map (max 256), and factual direct-feed +
 *              aggregator health telemetry (sourcesOk, sourcesFailed,
 *              failedSourceIds, lastFeedErrors, lastAggregatorErrors,
 *              poolSize, lastPoolAt, lastError).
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
const MAX_SYMBOL_TELEMETRY = 256;
const FEED_TIMEOUT_MS = 8_000;
const TRANSIENT_RETRY_DELAY_MS = 450;
const POOL_OPEN_TTL_MS = CONFIG.CACHE?.NEWS_POOL_TTL_MS ?? 3 * 60_000;
const POOL_CLOSED_TTL_MS = 10 * 60_000;
const POOL_SWR_MS = 5 * 60_000;
const SYMBOL_OPEN_TTL_MS = CONFIG.CACHE?.NEWS_SYMBOL_TTL_MS ?? 10 * 60_000;
const SYMBOL_CLOSED_TTL_MS = 20 * 60_000;
const SYMBOL_SWR_MS = 10 * 60_000;
const PARTIAL_RESULT_TTL_MS = 60_000;
const MAX_POOL_ITEMS = 450;
const MAX_ITEMS_PER_FEED = 35;
const JACCARD_DEDUP_THRESHOLD = 0.58;
const OVERLAP_DEDUP_THRESHOLD = 0.68;
const EVENT_DEDUP_WINDOW_MS = 6 * 60 * 60_000;
const LIVEBLOG_DEDUP_WINDOW_MS = 2 * 60 * 60_000;
const SYMBOL_RECENT_WINDOW_MS = 7 * 24 * 60 * 60_000;
const MAX_HEADLINE_AGE_MS = 14 * 24 * 60 * 60_000;

const FEED_HEADERS = Object.freeze({
  Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
  'Accept-Language': 'en-IN,en;q=0.9',
  'Cache-Control': 'no-cache',
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
});

/**
 * 16 direct Indian business & market RSS feeds across verified domestic portals.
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
  Object.freeze({ id: 'cnbc-business', source: 'CNBC TV18', url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/business.xml' }),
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

const XML_FEED_ROOT_RE = /<(?:rss|feed|rdf:RDF|channel|item|entry)\b/i;
const XML_ITEM_OR_ENTRY_RE = /<(?:item|entry)(?:\s|>)/i;

const QUOTE_PAGE_NOISE_PATTERNS = Object.freeze([
  /share\s+price\s+(?:today|live)\s*[-|–—].*stock\s+price\s+live/i,
  /stock\s+price\s+live\s+(?:nse\s*\/\s*bse|bse\s*\/\s*nse|chart|updates?\s*$)/i,
  /\b(?:share|stock)\s+price\s+(?:today|live)\s*[-|–—]?\s*(?:nse|bse)(?:\s*\/\s*(?:nse|bse))?\s*$/i,
  /\blive\s+(?:share|stock)\s+price\s+(?:today\s+)?(?:nse|bse)\b/i,
  /\b(?:share|stock)\s+price\s*[-|–—:]\s*live\b/i,
  /\bstock\s+price\s*(?:&|and)\s*chart\b/i,
  /\boption\s+chain\s*[-|–—:]\s*live\b/i,
  /\boption\s+chain\s+data\b/i,
  /\bmarket\s+cap\s*[-|–—:]\s*(?:nse|bse)\s*:/i,
  /^.{2,65}\b(?:share|stock)\s+price(?:\s+today|\s+live)?\s*$/i,
]);

const NON_MARKET_TITLE_PATTERNS = Object.freeze([
  /\bgoes\s+viral\b/i,
  /\btrain\s+routes?,?\s+timings?\b/i,
  /\btimings?\s+and\s+fares?\b/i,
  /\bhow\s+to\s+book\s+tickets?\b/i,
  /^how\s+much\s+does\s+.{2,40}\s+pay\b/i,
  /\bsalary\s+reaches\b/i,
  /\ba\s+new\s+picture\s+of\s+healthcare\b/i,
  /\bbring(?:s|ing)?\s+relief\s+to\s+ordinary\s+families\b/i,
  /\b(?:bitcoin|ethereum|dogecoin|solana|crypto(?:currency)?)\b/i,
  /\b(?:arabica\s+coffee|robusta\s+coffee|grains?\s+and\s+soybeans?|soybean\s+futures?|cocoa\s+futures?)\b/i,
  /\bsports\s+streamer\b/i,
  /\bneeds\s+to\s+shrink\s+or\s+die\b/i,
  /\b(?:horoscope|zodiac|astrology|box\s+office|movie\s+review|web\s+series\s+review|cricket\s+score|ipl\s+schedule|recipe)\b/i,
  /\b(?:sponsored|advertorial|brand\s+connect|brand\s+story|partner\s+content)\b/i,
]);

const NON_MARKET_URL_RE =
  /\/(?:brand-connect|advertorial|partner-content|sponsored|lifestyle|travel|entertainment|sports|astrology|recipes|horoscope|cryptocurrency|crypto)\//i;

const INDIAN_EQUITY_CONTEXT_RE =
  /\b(nse|bse|nifty|sensex|dalal\s+street|auto\s+stocks?|bank\s+stocks?|it\s+stocks?|pharma\s+stocks?|metal\s+stocks?|shares?|stocks?|equities|gain(?:s|ed)?|fall(?:s|ed)?|rally|rallies|surge[sd]?|slump(?:s|ed)?|top\s+gainers?|top\s+losers?|q[1-4]|fy\d{2}|results?|earnings|crore|lakh|rs\.?|₹|sebi|rbi|tamo|eicher|tata)\b/i;

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'igshid',
]);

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
  const stripped = withoutCdata.replace(HTML_TAG_RE, ' ');
  return decodeEntities(stripped)
    .replace(CONTROL_CHAR_RE, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();
}

/**
 * Strictly validates that an extracted headline link uses http: or https:.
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
 * Canonicalizes a link for deduplication by dropping hash and tracking params.
 *
 * @param {string} rawUrl
 * @returns {string}
 */
function canonicalizeLinkKey(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return parsed.href.toLowerCase();
  } catch {
    return rawUrl.split('#')[0].replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * Verifies a response body looks like an RSS/Atom/RDF feed rather than an
 * HTTP-200 HTML WAF challenge page.
 *
 * @param {string} text
 * @returns {boolean}
 */
function looksLikeXmlFeed(text) {
  if (typeof text !== 'string' || text.length < 32) {
    return false;
  }
  const head = text.slice(0, 2_048);
  if (/^\s*<!doctype\s+html/i.test(head) || /^\s*<html[\s>]/i.test(head)) {
    return false;
  }
  return XML_FEED_ROOT_RE.test(head) || XML_ITEM_OR_ENTRY_RE.test(text);
}

/**
 * Detects static ticker/live-quote/option-chain/market-cap SEO pages while
 * keeping genuine market news intact.
 *
 * @param {string} title
 * @returns {boolean}
 */
function isQuotePageNoise(title) {
  return QUOTE_PAGE_NOISE_PATTERNS.some((re) => re.test(title));
}

/**
 * Detects obvious non-market lifestyle, crypto, global soft-commodity, viral,
 * or advertorial PR items for the general Indian equity market pool.
 *
 * @param {string} title
 * @param {string} link
 * @returns {boolean}
 */
function isNonMarketNoise(title, link) {
  if (NON_MARKET_URL_RE.test(link)) {
    return true;
  }
  return NON_MARKET_TITLE_PATTERNS.some((re) => re.test(title));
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
 * Extracts link URL supporting RSS `<link>`, `<guid>`, and Atom `<link href>`.
 *
 * @param {string} block
 * @returns {string}
 */
function extractEntryLink(block) {
  const direct = sanitizeHttpUrl(extractTagText(block, 'link'));
  if (direct) {
    return direct;
  }

  const linkTags = block.match(/<link\b[^>]*\/?>/gi) || [];
  for (const tag of linkTags) {
    if (/\brel=["']alternate["']/i.test(tag)) {
      const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(tag);
      if (hrefMatch) {
        const url = sanitizeHttpUrl(hrefMatch[1]);
        if (url) {
          return url;
        }
      }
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
    const normalized = text.replace(/\bIST\b/i, '+0530');
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(parsed, now);
    }
  }

  return null;
}

/**
 * Assigns a factual corporate-announcement or macro category using explicit
 * keyword rules (never fabricates bullish/bearish sentiment scores).
 * Index names (Nifty/Sensex) intentionally do NOT trigger 'macro' so daily
 * top-gainers/losers lists stay in 'general'.
 *
 * @param {string} title
 * @returns {NewsCategory}
 */
function classifyHeadline(title) {
  const text = title.toLowerCase();

  if (/\b(q[1-4]|h[12]\s*fy\d{2}|fy\d{2}|results?|earnings|net\s+profit|profit|pat|ebitda|ebit|revenue|margin|quarterly|eps)\b/.test(text)) {
    return 'earnings';
  }
  if (/\b(dividend|bonus\s+issue|stock\s+split|buyback|record\s+date|ex-date)\b/.test(text)) {
    return 'dividend';
  }
  if (/\b(order\s+win|bagged|wins?\s+order|contract\s+worth|letter\s+of\s+award|\bloa\b|deal\s+worth|secures?\s+order)\b/.test(text)) {
    return 'order-win';
  }
  if (/\b(sebi|rbi|usfda|cci|nclt|high\s+court|supreme\s+court|\bhc\b|tribunal|securities\s+appellate|tax\s+notice|service\s+tax|gst\s+notice|reform\s+bill|fdi\s+limit|banking\s+laws?|ordinance|regulatory|penalty|approval|clearance|licen[cs]e|debars?|probe|quashes?)\b/.test(text)) {
    return 'regulatory';
  }
  if (/\b(block\s+deal|bulk\s+deal|stake\s+sale|promoter|qip|fii|dii|fundraise|preferential)\b/.test(text)) {
    return 'block-deal';
  }
  if (/\b(acquir(?:e|es|ed|ing)|acquisition|merg(?:e|es|er|ed)|demerg(?:e|es|er|ed)|joint\s+ventures?|\bjv\b|takeover|buyout|subsidiary)\b/.test(text) || /\b(?:to\s+buy|buys?)\b.{1,48}\bstakes?\b/.test(text)) {
    return 'm&a';
  }
  if (/\b(gdp|inflation|cpi|wpi|iip|pmi|fed|fomc|ecb|repo\s+rate|monetary\s+policy|interest\s+rate|crude|brent|natural\s+gas|gold|silver|copper|rupee|usd\/inr|us\s+yield|bond\s+yield|treasury|tariff|fiscal\s+deficit|budget|wall\s+street)\b/.test(text)) {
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
 * Drops malformed, undated, non-http(s), or static SEO/quote-page entries.
 *
 * @param {string} xml
 * @param {string} fallbackSource
 * @param {number} [maxItems]
 * @param {{ filterMarketNoise?: boolean }} [options]
 * @returns {NewsHeadline[]}
 */
export function parseFeedXml(
  xml,
  fallbackSource,
  maxItems = MAX_ITEMS_PER_FEED,
  options = {}
) {
  if (typeof xml !== 'string' || !xml.trim()) {
    return [];
  }

  const now = Date.now();
  const minAllowedTime = now - MAX_HEADLINE_AGE_MS;
  const limit = Number.isInteger(maxItems) && maxItems > 0 ? maxItems : MAX_ITEMS_PER_FEED;
  const filterMarketNoise = Boolean(options.filterMarketNoise);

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

    if (isQuotePageNoise(normalized.title)) {
      continue;
    }

    if (filterMarketNoise && isNonMarketNoise(normalized.title, link)) {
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

const ENTITY_STOP_WORDS = new Set([
  ...STOP_WORDS,
  'all', 'among', 'auto', 'bank', 'banks', 'banking', 'bars', 'billion', 'bond',
  'bonus', 'bse', 'buy', 'calls', 'can', 'ceo', 'cfo', 'chairman', 'change',
  'changes', 'check', 'chief', 'china', 'core', 'crore', 'customers', 'data',
  'deal', 'deals', 'dec', 'december', 'delhi', 'details', 'dip', 'director',
  'dollar', 'dual', 'edge', 'energy', 'exit', 'feb', 'february', 'fii', 'dii',
  'fine', 'first', 'former', 'friday', 'fund', 'funds', 'funding', 'fy26', 'fy27',
  'global', 'gold', 'govt', 'government', 'group', 'guide', 'health', 'healthcare',
  'here', 'high', 'higher', 'hold', 'how', 'infra', 'inflation', 'investors', 'ipo',
  'issue', 'jan', 'january', 'july', 'june', 'key', 'know', 'lakh', 'launch',
  'launches', 'lead', 'leadership', 'listing', 'lower', 'mar', 'march', 'may',
  'media', 'metal', 'million', 'monday', 'money', 'month', 'more', 'motor',
  'motors', 'motorcycles', 'mumbai', 'names', 'new', 'nifty', 'not', 'notice',
  'nov', 'oct', 'oil', 'one', 'only', 'open', 'option', 'order', 'orders', 'pat',
  'percent', 'pharma', 'plan', 'plans', 'power', 'profit', 'public', 'punjab',
  'push', 'quarter', 'quarterly', 'raise', 'rbi', 'reaches', 'real', 'realty',
  'relief', 'report', 'results', 'returns', 'revenue', 'revises', 'rupee', 'rules',
  'saturday', 'sebi', 'sell', 'sensex', 'sept', 'sep', 'service', 'services',
  'should', 'silver', 'solid', 'stake', 'stakes', 'steel', 'sunday', 'taps',
  'tax', 'tech', 'telangana', 'thursday', 'top', 'trading', 'tuesday', 'two',
  'upcoming', 'veteran', 'watch', 'wednesday', 'week', 'what', 'who', 'why', 'year',
  'business', 'industry', 'industries', 'products', 'consumer', 'enterprises',
  'solutions', 'technologies', 'ventures', 'holdings', 'finance', 'financial',
  'capital', 'credit', 'insurance', 'equity', 'equities', 'court', 'allow',
  'allows', 'alleged', 'illegal', 'tips', 'executive', 'design', 'food', 'foods',
  'april', 'august', 'november', 'october', 'september', 'national', 'international',
]);

const LEGAL_SUFFIX_RE =
  /\b(?:LIMITED|LTD\.?|PRIVATE|PVT\.?|CORP\.?|CORPORATION|INC\.?|COMPANY|CO\.?|THE|LT)\b|(?<!&)\bL\b(?!&)/gi;

/**
 * Short or word-colliding NSE tickers where raw ticker text alone can match
 * unrelated foreign firms or ordinary English prose.
 */
const AMBIGUOUS_RAW_TICKERS = new Set([
  'M&M',
  'IDEA',
  'OIL',
  'AMBER',
  'BEL',
  'HAL',
  'LTF',
  'LTM',
  'CUB',
  'SRF',
  'UPL',
  'KEI',
  'PNB',
  'IOC',
  'PFC',
  'BSE',
  'VMM',
]);

/**
 * Curated exact search aliases & unambiguous anchors for indices and tricky tickers.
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
  'M&M': ['MAHINDRA & MAHINDRA', 'MAHINDRA AND MAHINDRA'],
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
  IDEA: ['VODAFONE IDEA', 'VIL'],
  OIL: ['OIL INDIA'],
  AMBER: ['AMBER ENTERPRISES'],
});

/**
 * Guarded brand-root matchers for conglomerate flagships: allows shorthand
 * brand mentions (e.g. "Mahindra EV Unit" for M&M) while rejecting listed
 * sister companies (e.g. "Tech Mahindra", "Kotak Mahindra").
 *
 * @type {Readonly<Record<string, { root: string, exclude: RegExp }>>}
 */
const SYMBOL_BRAND_ROOTS = Object.freeze({
  'M&M': Object.freeze({
    root: 'MAHINDRA',
    exclude: /\b(?:tech\s+mahindra|kotak\s+mahindra|mahindra\s+(?:logistics|holidays|lifespace|finance|financial|epc|cie|accenture))\b/i,
  }),
});

/**
 * Known foreign/sister collision patterns for ambiguous raw tickers.
 *
 * @type {Readonly<Record<string, RegExp>>}
 */
const SYMBOL_FOREIGN_COLLISIONS = Object.freeze({
  'M&M': /\bm&m(?:'s|\s+industr|\s+cand|\s+chocol|\s+mars|\s+packaging|\s+financial)\b/i,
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
 * Normalizes smart apostrophes & strips possessive `'s` for token extraction.
 *
 * @param {string} title
 * @returns {string}
 */
function normalizeApostrophes(title) {
  return title
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/'s\b/gi, '');
}

/**
 * Tokenizes a headline into normalized informative terms for Jaccard dedup.
 *
 * @param {string} title
 * @returns {Set<string>}
 */
function headlineTokens(title) {
  const clean = normalizeApostrophes(title)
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
 * Extracts rare capitalized entity tokens (e.g. "Norton", "Ducati", "TVS")
 * to catch cross-source paraphrased reports of the same corporate event.
 *
 * @param {string} title
 * @returns {Set<string>}
 */
function extractRareEntities(title) {
  const cleaned = normalizeApostrophes(title)
    .replace(/\s[-|–—]\s[^-|–—]{2,36}$/i, '')
    .replace(/[^A-Za-z0-9\s]/g, ' ');

  /** @type {Set<string>} */
  const entities = new Set();
  for (const part of cleaned.split(/\s+/)) {
    if (part.length < 3 || !/[A-Z]/.test(part)) {
      continue;
    }
    const lower = part.toLowerCase();
    if (/^\d+$/.test(lower) || ENTITY_STOP_WORDS.has(lower)) {
      continue;
    }
    entities.add(lower);
  }
  return entities;
}

/**
 * Maps a headline to a coarse event bucket for same-window dedup.
 *
 * @param {string} title
 * @returns {string | null}
 */
function getEventSignature(title) {
  const t = title.toLowerCase();
  if (/\bstock\s+market\s+live\b|\b(?:sensex|nifty)\s+today\b.*\blive\b|\bmarket\s+live\s+updates?\b/.test(t)) {
    return 'market-liveblog';
  }
  if (/\b(ceo|cfo|coo|cto|managing\s+director|chairman|leadership|takes\s+charge|appointed|appoints|names?|taps|resigns?|steps\s+down)\b/.test(t)) {
    return 'leadership';
  }
  if (/\b(acquir(?:e|es|ed|ing)|acquisition|merg(?:e|es|er|ed)|demerg(?:e|es|er|ed)|joint\s+ventures?|jv|takeover|buyout|stakes?)\b/.test(t)) {
    return 'm&a';
  }
  if (/\b(sebi|rbi|usfda|cci|nclt|high\s+court|supreme\s+court|\bhc\b|tribunal|tax\s+notice|gst\s+notice|penalty|quashes?)\b/.test(t)) {
    return 'regulatory';
  }
  if (/\b(q[1-4]|h[12]\s*fy\d{2}|results?|earnings|profit|pat|ebitda|revenue)\b/.test(t)) {
    return 'earnings';
  }
  if (/\b(ipo|public\s+issue|price\s+band|drhp|rhp|listing)\b/.test(t)) {
    return 'ipo';
  }
  if (/\b(dividend|bonus\s+issue|stock\s+split|buyback)\b/.test(t)) {
    return 'dividend';
  }
  return null;
}

/**
 * Counts intersecting items between two sets efficiently.
 *
 * @param {Set<string>} a
 * @param {Set<string>} b
 * @returns {number}
 */
function countIntersection(a, b) {
  let count = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) {
    if (large.has(item)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Deduplicates headlines by canonical URL, exact normalized title, Jaccard /
 * overlap similarity, 2-hour liveblog collapse, and 6-hour rare-entity +
 * event-signature matching. Keeps the newest item first.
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
  /** @type {Array<{ item: NewsHeadline, tokens: Set<string>, entities: Set<string>, eventSig: string | null }>} */
  const accepted = [];

  for (const item of sorted) {
    if (accepted.length >= limit) {
      break;
    }

    const linkKey = canonicalizeLinkKey(item.link);
    if (seenLinks.has(linkKey)) {
      continue;
    }

    const titleKey = normalizeApostrophes(item.title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (!titleKey || seenExactTitles.has(titleKey)) {
      continue;
    }

    const tokens = headlineTokens(item.title);
    const entities = extractRareEntities(item.title);
    const eventSig = getEventSignature(item.title);

    let duplicate = false;
    for (const prev of accepted) {
      const timeGap = Math.abs(item.time - prev.item.time);

      if (
        eventSig === 'market-liveblog' &&
        prev.eventSig === 'market-liveblog' &&
        timeGap <= LIVEBLOG_DEDUP_WINDOW_MS
      ) {
        duplicate = true;
        break;
      }

      if (tokens.size >= 3 && prev.tokens.size >= 3) {
        const shared = countIntersection(tokens, prev.tokens);
        const union = tokens.size + prev.tokens.size - shared;
        const jaccard = union > 0 ? shared / union : 0;
        const overlap = shared / Math.min(tokens.size, prev.tokens.size);
        if (
          jaccard >= JACCARD_DEDUP_THRESHOLD ||
          (shared >= 4 && overlap >= OVERLAP_DEDUP_THRESHOLD && timeGap <= EVENT_DEDUP_WINDOW_MS)
        ) {
          duplicate = true;
          break;
        }
      }

      if (
        entities.size >= 2 &&
        prev.entities.size >= 2 &&
        timeGap <= EVENT_DEDUP_WINDOW_MS
      ) {
        const sharedEntities = countIntersection(entities, prev.entities);
        if (
          sharedEntities >= 3 ||
          (sharedEntities >= 2 && eventSig !== null && eventSig === prev.eventSig)
        ) {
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
    accepted.push({ item, tokens, entities, eventSig });
  }

  return accepted.map((entry) => entry.item);
}

/**
 * Compiles a boundary-safe regex term (handles M&M, GVT&D, BAJAJ-AUTO safely).
 *
 * @param {string} term
 * @param {string} [flags]
 * @returns {RegExp | null}
 */
function compileBoundaryRegex(term, flags = 'i') {
  const trimmed = term.trim();
  if (trimmed.length < 2) {
    return null;
  }
  const escaped = escapeRegex(trimmed).replace(/\s+/g, '\\s+');
  return new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`, flags);
}

/**
 * Cleans official NSE company legal suffixes without stripping core identity
 * words such as INDIA, BANK, or OIL (e.g. keeps "BANK OF INDIA" intact).
 *
 * @param {string} companyName
 * @returns {string}
 */
function cleanCompanyName(companyName) {
  return companyName
    .replace(/\(\s*I\s*\)/gi, ' ')
    .replace(LEGAL_SUFFIX_RE, ' ')
    .replace(/[^A-Za-z0-9&\s-]/g, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();
}

/**
 * Builds strict, sister-guarded brand-root, and context-gated matchers so
 * tickers like M&M, IDEA, and OIL do not pull sister-firm or foreign stories.
 *
 * @param {string} symbol
 * @param {string} companyName
 * @returns {{
 *   strictPatterns: RegExp[],
 *   brandRoot: { pattern: RegExp, exclude: RegExp } | null,
 *   ambiguousPatterns: RegExp[],
 *   foreignCollisionRe: RegExp | null,
 *   searchPhrase: string,
 *   isAmbiguousTicker: boolean
 * }}
 */
function buildSymbolMatchers(symbol, companyName) {
  /** @type {Set<string>} */
  const strictTerms = new Set();
  /** @type {Set<string>} */
  const ambiguousTerms = new Set();

  const isAmbiguousTicker = AMBIGUOUS_RAW_TICKERS.has(symbol);

  if (Object.hasOwn(SYMBOL_EXTRA_TERMS, symbol)) {
    for (const alias of SYMBOL_EXTRA_TERMS[symbol]) {
      strictTerms.add(alias);
    }
  }

  if (symbol.length >= 3 || /[^A-Z]/.test(symbol)) {
    if (isAmbiguousTicker) {
      ambiguousTerms.add(symbol);
    } else {
      strictTerms.add(symbol);
    }
    if (symbol.includes('_')) {
      strictTerms.add(symbol.replace(/_/g, ' '));
    }
  }

  const cleanCompany = cleanCompanyName(companyName);
  if (cleanCompany.length >= 4) {
    strictTerms.add(cleanCompany);
    if (cleanCompany.includes('&')) {
      strictTerms.add(cleanCompany.replace(/\s*&\s*/g, ' AND '));
    }
    const words = cleanCompany.split(' ').filter(Boolean);
    if (
      words.length >= 2 &&
      words[0].length >= 3 &&
      words[1].length >= 3 &&
      !/^(OF|AND|FOR|THE|IN|ON|AT)$/i.test(words[1])
    ) {
      strictTerms.add(`${words[0]} ${words[1]}`);
    }
  }

  /** @type {RegExp[]} */
  const strictPatterns = [];
  for (const term of strictTerms) {
    const re = compileBoundaryRegex(term, 'i');
    if (re) {
      strictPatterns.push(re);
    }
  }

  /** @type {RegExp[]} */
  const ambiguousPatterns = [];
  for (const term of ambiguousTerms) {
    const re = compileBoundaryRegex(term, 'i');
    if (re) {
      ambiguousPatterns.push(re);
    }
  }

  if (symbol.length === 2 && /^[A-Z]{2}$/.test(symbol)) {
    const exactCaseRe = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(symbol)}(?![A-Za-z0-9])`);
    ambiguousPatterns.push(exactCaseRe);
  }

  /** @type {{ pattern: RegExp, exclude: RegExp } | null} */
  let brandRoot = null;
  if (Object.hasOwn(SYMBOL_BRAND_ROOTS, symbol)) {
    const spec = SYMBOL_BRAND_ROOTS[symbol];
    const rootRe = compileBoundaryRegex(spec.root, 'i');
    if (rootRe) {
      brandRoot = { pattern: rootRe, exclude: spec.exclude };
    }
  }

  const foreignCollisionRe = Object.hasOwn(SYMBOL_FOREIGN_COLLISIONS, symbol)
    ? SYMBOL_FOREIGN_COLLISIONS[symbol]
    : null;

  const searchPhrase = cleanCompany.length >= 4 ? cleanCompany : symbol;
  return {
    strictPatterns,
    brandRoot,
    ambiguousPatterns,
    foreignCollisionRe,
    searchPhrase,
    isAmbiguousTicker,
  };
}

/**
 * Checks whether a headline genuinely belongs to the tracked symbol.
 * Blocks static SEO pages, sister-company leaks, and foreign homonyms.
 *
 * @param {NewsHeadline} item
 * @param {ReturnType<typeof buildSymbolMatchers>} matchers
 * @param {string} channelSource
 * @returns {boolean}
 */
function matchesSymbolHeadline(item, matchers, channelSource) {
  const title = item.title;
  if (isQuotePageNoise(title)) {
    return false;
  }

  if (matchers.strictPatterns.some((re) => re.test(title))) {
    return true;
  }

  if (
    matchers.brandRoot &&
    matchers.brandRoot.pattern.test(title) &&
    !matchers.brandRoot.exclude.test(title)
  ) {
    return true;
  }

  // Yahoo Finance `.NS` feeds occasionally leak US homonym tickers; require strict/brand anchor.
  if (channelSource === 'Yahoo Finance') {
    return false;
  }

  if (matchers.foreignCollisionRe && matchers.foreignCollisionRe.test(title)) {
    return false;
  }

  return (
    matchers.ambiguousPatterns.some((re) => re.test(title)) &&
    INDIAN_EQUITY_CONTEXT_RE.test(title)
  );
}
/**
 * Formats a concise factual failure code for feed telemetry without leaking secrets.
 *
 * @param {unknown} err
 * @returns {string}
 */
function formatFeedError(err) {
  if (!err || typeof err !== 'object') {
    return String(err || 'UNKNOWN_ERROR').slice(0, 80);
  }
  const obj = /** @type {{ status?: unknown, statusCode?: unknown, code?: unknown, name?: unknown, message?: unknown }} */ (err);
  const status = typeof obj.status === 'number'
    ? obj.status
    : typeof obj.statusCode === 'number'
      ? obj.statusCode
      : 0;
  if (status >= 400) {
    return `HTTP_${status}`;
  }
  if (obj.name === 'TimeoutError' || obj.name === 'AbortError' || obj.code === 'ETIMEDOUT') {
    return 'TIMEOUT';
  }
  if (typeof obj.code === 'string' && obj.code) {
    return obj.code.slice(0, 48);
  }
  const msg = typeof obj.message === 'string' ? obj.message : String(err);
  const httpMatch = /\bHTTP\s+(\d{3})\b/i.exec(msg);
  if (httpMatch) {
    return `HTTP_${httpMatch[1]}`;
  }
  return msg.slice(0, 80) || 'FETCH_ERROR';
}

/**
 * Determines whether a feed failure merits a single quick retry.
 * Never retries 401/403/404 or non-XML WAF blocks.
 *
 * @param {unknown} err
 * @param {AbortSignal | undefined} signal
 * @returns {boolean}
 */
function isTransientFeedError(err, signal) {
  if (signal?.aborted) {
    return false;
  }
  const tag = formatFeedError(err);
  if (
    tag === 'HTTP_401' ||
    tag === 'HTTP_403' ||
    tag === 'HTTP_404' ||
    tag === 'HTTP_406' ||
    tag === 'HTTP_410' ||
    tag === 'NON_XML_RESPONSE' ||
    tag === 'EMPTY_FEED'
  ) {
    return false;
  }
  return (
    tag === 'TIMEOUT' ||
    tag === 'HTTP_429' ||
    tag === 'HTTP_500' ||
    tag === 'HTTP_502' ||
    tag === 'HTTP_503' ||
    tag === 'HTTP_504' ||
    tag === 'ECONNRESET' ||
    tag === 'EAI_AGAIN' ||
    tag === 'UND_ERR_SOCKET' ||
    /fetch\s+failed|socket\s+hang\s+up|network/i.test(tag)
  );
}

/**
 * Abort-safe delay helper for single transient feed retries.
 *
 * @param {number} ms
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<void>}
 */
function sleepAbortable(ms, signal) {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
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
  lastFeedErrors: /** @type {Record<string, string>} */ ({}),
  lastAggregatorErrors: /** @type {Record<string, { error: string, symbol: string, at: number }>} */ ({}),
  poolSize: 0,
  lastPoolAt: /** @type {number | null} */ (null),
  lastPoolDurationMs: /** @type {number | null} */ (null),
  lastError: /** @type {string | null} */ (null),
};

/**
 * Bounded per-symbol news telemetry (max 256 canonical tickers).
 *
 * @type {Map<string, {
 *   sourcesOk: number,
 *   sourcesTotal: number,
 *   sourcesFailed: number,
 *   failedSources: string[],
 *   failedFeedErrors: Record<string, string>,
 *   fetchedAt: number,
 *   poolSourcesOk: number,
 *   poolSourcesTotal: number
 * }>}
 */
const symbolTelemetry = new Map();

/**
 * Stores bounded per-symbol telemetry using insertion-order eviction.
 *
 * @param {string} symbol
 * @param {{
 *   sourcesOk: number,
 *   sourcesTotal: number,
 *   sourcesFailed: number,
 *   failedSources: string[],
 *   failedFeedErrors: Record<string, string>,
 *   fetchedAt: number,
 *   poolSourcesOk: number,
 *   poolSourcesTotal: number
 * }} entry
 */
function recordSymbolTelemetry(symbol, entry) {
  if (symbolTelemetry.has(symbol)) {
    symbolTelemetry.delete(symbol);
  } else if (symbolTelemetry.size >= MAX_SYMBOL_TELEMETRY) {
    const oldest = symbolTelemetry.keys().next().value;
    if (oldest !== undefined) {
      symbolTelemetry.delete(oldest);
    }
  }
  symbolTelemetry.set(symbol, entry);
}

/**
 * Fetches, validates XML, and parses a feed with 1 transient retry.
 *
 * @param {{ id: string, source: string, url: string }} feed
 * @param {AbortSignal | undefined} loadSignal
 * @param {{ maxItems: number, filterMarketNoise: boolean, requireItems: boolean }} opts
 * @returns {Promise<NewsHeadline[]>}
 */
async function fetchSingleXmlFeed(feed, loadSignal, opts) {
  let attempt = 0;
  while (true) {
    try {
      const { text } = await fetchBoundedText(feed.url, {
        headers: FEED_HEADERS,
        timeoutMs: FEED_TIMEOUT_MS,
        maxBytes: MAX_XML_BYTES,
        signal: loadSignal,
      });

      if (!looksLikeXmlFeed(text)) {
        const err = new Error('NON_XML_RESPONSE');
        err.code = 'NON_XML_RESPONSE';
        throw err;
      }

      if (opts.requireItems && !XML_ITEM_OR_ENTRY_RE.test(text)) {
        const err = new Error('EMPTY_FEED');
        err.code = 'EMPTY_FEED';
        throw err;
      }

      return parseFeedXml(text, feed.source, opts.maxItems, {
        filterMarketNoise: opts.filterMarketNoise,
      });
    } catch (err) {
      if (attempt === 0 && isTransientFeedError(err, loadSignal)) {
        attempt += 1;
        await sleepAbortable(TRANSIENT_RETRY_DELAY_MS, loadSignal);
        if (loadSignal?.aborted) {
          throw err;
        }
        continue;
      }
      throw err;
    }
  }
}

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
        async (feed) =>
          fetchSingleXmlFeed(feed, loadSignal, {
            maxItems: MAX_ITEMS_PER_FEED,
            filterMarketNoise: true,
            requireItems: true,
          }),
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
      /** @type {Record<string, string>} */
      const nextErrors = {};
      let sourcesOk = 0;

      for (let i = 0; i < outcomes.length; i += 1) {
        const outcome = outcomes[i];
        const feed = DIRECT_NEWS_FEEDS[i];
        if (outcome && outcome.ok) {
          sourcesOk += 1;
          collected.push(...outcome.value);
        } else {
          failedIds.push(feed.id);
          nextErrors[feed.id] = formatFeedError(outcome?.error);
        }
      }

      const items = deduplicateHeadlines(collected, MAX_POOL_ITEMS);
      const finishedAt = Date.now();

      feedTelemetry.sourcesOk = sourcesOk;
      feedTelemetry.sourcesFailed = failedIds.length;
      feedTelemetry.failedSourceIds = failedIds;
      feedTelemetry.lastFeedErrors = nextErrors;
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
 * Yahoo Finance NSE) with proper operator grouping and 7-day recency bias.
 *
 * @param {string} symbol
 * @param {string} searchPhrase
 * @param {boolean} isIndex
 * @param {boolean} isAmbiguousTicker
 * @returns {Array<{ id: string, source: string, url: string }>}
 */
function buildSymbolAggregatorUrls(symbol, searchPhrase, isIndex, isAmbiguousTicker) {
  const queryParts = isIndex
    ? `"${searchPhrase}" India stock market when:7d`
    : isAmbiguousTicker
      ? `"${searchPhrase}" (NSE OR BSE OR stock OR share OR India) when:7d`
      : `("${searchPhrase}" OR "${symbol}") (NSE OR BSE OR stock OR share OR India) when:7d`;

  const googleUrl =
    `https://news.google.com/rss/search?q=${encodeURIComponent(queryParts)}` +
    '&hl=en-IN&gl=IN&ceid=IN:en';

  /** @type {Array<{ id: string, source: string, url: string }>} */
  const feeds = [{ id: 'google-news-in', source: 'Google News', url: googleUrl }];

  if (!isIndex && /^[A-Z0-9&-]+$/.test(symbol)) {
    const yahooTicker = `${symbol}.NS`;
    feeds.push({
      id: 'yahoo-finance-ns',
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
 * Prefers articles published in the last 7 days by default when available;
 * pass `{ includeStale: true }` (e.g. `?sinceHours=336`) to keep the full
 * 14-day cache window. Throws on complete upstream outage rather than
 * returning fabricated headlines.
 *
 * @param {string} sym
 * @param {string} [name]
 * @param {number} [limit]
 * @param {{ signal?: AbortSignal, forceRefresh?: boolean, includeStale?: boolean }} [options]
 * @returns {Promise<NewsHeadline[]>}
 */
export async function fetchSymbolNews(
  sym,
  name = '',
  limit = 10,
  { signal, forceRefresh = false, includeStale = false } = {}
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
      const matchers = buildSymbolMatchers(canonicalSym, officialName);

      /** @type {NewsHeadline[]} */
      const matched = [];
      let succeededChannels = 0;
      let totalChannels = 1;
      /** @type {string[]} */
      const failedSources = [];
      /** @type {Record<string, string>} */
      const failedFeedErrors = {};
      let partialFailure = false;
      let poolSourcesOk = feedTelemetry.sourcesOk;
      let poolSourcesTotal = DIRECT_NEWS_FEEDS.length;

      // 1. Filter cached 16-feed direct Indian financial news pool first.
      try {
        const pool = await getDirectNewsPool({ signal: loadSignal });
        succeededChannels += 1;
        poolSourcesOk = pool.sourcesOk;
        poolSourcesTotal = DIRECT_NEWS_FEEDS.length;
        if (pool.sourcesFailed > 0) {
          partialFailure = true;
        }
        for (const item of pool.items) {
          if (matchesSymbolHeadline(item, matchers, item.source)) {
            matched.push(item);
          }
        }
      } catch (err) {
        partialFailure = true;
        failedSources.push('direct-pool');
        failedFeedErrors['direct-pool'] = formatFeedError(err);
      }

      // 2. Supplement with on-demand Google News India + Yahoo Finance NSE if needed.
      if (matched.length < Math.max(safeLimit, 12)) {
        const aggregators = buildSymbolAggregatorUrls(
          canonicalSym,
          matchers.searchPhrase,
          isIndex,
          matchers.isAmbiguousTicker
        );
        totalChannels += aggregators.length;

        const aggOutcomes = await runBoundedPool(
          aggregators,
          async (agg) =>
            fetchSingleXmlFeed(agg, loadSignal, {
              maxItems: 25,
              filterMarketNoise: false,
              requireItems: false,
            }),
          {
            concurrency: 2,
            signal: loadSignal,
            stopOnAuthError: false,
          }
        );

        const aggAt = Date.now();
        for (let i = 0; i < aggOutcomes.length; i += 1) {
          const outcome = aggOutcomes[i];
          const agg = aggregators[i];
          if (outcome && outcome.ok) {
            succeededChannels += 1;
            delete feedTelemetry.lastAggregatorErrors[agg.id];
            for (const item of outcome.value) {
              if (matchesSymbolHeadline(item, matchers, agg.source)) {
                matched.push(item);
              }
            }
          } else {
            partialFailure = true;
            const errTag = formatFeedError(outcome?.error);
            failedSources.push(agg.id);
            failedFeedErrors[agg.id] = errTag;
            feedTelemetry.lastAggregatorErrors[agg.id] = {
              error: errTag,
              symbol: canonicalSym,
              at: aggAt,
            };
          }
        }
      }

      if (succeededChannels === 0) {
        throw new Error(`All news providers failed for ${canonicalSym}.`);
      }

      const deduped = deduplicateHeadlines(matched, 50);
      const fetchedAt = Date.now();

      recordSymbolTelemetry(canonicalSym, {
        sourcesOk: succeededChannels,
        sourcesTotal: totalChannels,
        sourcesFailed: failedSources.length,
        failedSources,
        failedFeedErrors,
        fetchedAt,
        poolSourcesOk,
        poolSourcesTotal,
      });

      return {
        items: deduped,
        partialFailure,
        ttlShortened: false,
        fetchedAt,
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

  // Apply the shorter recovery TTL exactly once (avoids infinite sliding cache).
  if (
    cachedBundle.partialFailure &&
    !cachedBundle.ttlShortened &&
    cachedBundle.items.length > 0
  ) {
    cachedBundle.ttlShortened = true;
    newsCache.set(cacheKey, cachedBundle, {
      ttlMs: PARTIAL_RESULT_TTL_MS,
      swrMs: PARTIAL_RESULT_TTL_MS,
      tags: ['news', 'news-symbol'],
    });
  }

  let output = cachedBundle.items;
  if (!includeStale && output.length > 0) {
    const recentFloor = Date.now() - SYMBOL_RECENT_WINDOW_MS;
    const recentOnly = output.filter((item) => item.time >= recentFloor);
    if (recentOnly.length > 0) {
      output = recentOnly;
    }
  }

  return output.slice(0, safeLimit);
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
 * Returns factual news-engine health & cache telemetry for /api/status and
 * /api/news/sources.
 */
export function getNewsFeedStatus() {
  /** @type {Record<string, { error: string, symbol: string, at: number }>} */
  const aggErrors = {};
  for (const [id, info] of Object.entries(feedTelemetry.lastAggregatorErrors)) {
    aggErrors[id] = { ...info };
  }

  return {
    sourcesTotal: feedTelemetry.sourcesTotal,
    sourcesOk: feedTelemetry.sourcesOk,
    sourcesFailed: feedTelemetry.sourcesFailed,
    failedSourceIds: [...feedTelemetry.failedSourceIds],
    lastFeedErrors: { ...feedTelemetry.lastFeedErrors },
    lastAggregatorErrors: aggErrors,
    poolSize: feedTelemetry.poolSize,
    lastPoolAt: feedTelemetry.lastPoolAt,
    lastPoolDurationMs: feedTelemetry.lastPoolDurationMs,
    lastError: feedTelemetry.lastError,
    cache: newsCache.getStats(),
  };
}

/**
 * Returns factual per-symbol fetch telemetry for /api/news/:symbol without
 * altering fetchSymbolNews()'s array return contract.
 *
 * @param {string} sym
 */
export function getSymbolNewsStatus(sym) {
  if (typeof sym !== 'string' || !sym.trim()) {
    return null;
  }
  const canonical = resolveInstrumentSymbol(sym.trim().toUpperCase()) || sym.trim().toUpperCase();
  const entry = symbolTelemetry.get(canonical);
  if (!entry) {
    return null;
  }
  return {
    ...entry,
    failedSources: [...entry.failedSources],
    failedFeedErrors: { ...entry.failedFeedErrors },
  };
}

/**
 * Clears cached news entries, symbol telemetry, and aborts in-flight fetches.
 */
export function clearNewsCache() {
  symbolTelemetry.clear();
  feedTelemetry.lastAggregatorErrors = {};
  newsCache.clear();
}
