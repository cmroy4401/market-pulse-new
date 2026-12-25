// server/ROUTES/INSTRUMENTS.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/INSTRUMENTS.mjs — STEP 00 (FILE 16/18)
 * /api/instruments LIVE CATALOGUE, SEARCH, SECTORS & ROTATION SYNC ROUTE
 * ============================================================================
 *
 * Single Responsibility:
 *   Serve the live spot-only instrument catalogue (Core Indices, Sector
 *   Indices, and active F&O equities) synchronized dynamically with
 *   INSTRUMENTS_DATA.mjs rotations:
 *     - GET/HEAD /api/instruments (revision-keyed bounded 4-slot LRU UTF-8 +
 *       lazy gzip Buffer cache, RFC 9110 weak ETag 304, ?category=, ?sector=,
 *       ?compact=1, ?includeKeys=0).
 *     - GET/HEAD /api/instruments/search?q=...&limit=...&category=...
 *       (pre-normalized ranked search with variant-safe SHA-1 ETag: exact
 *       symbol -> resolved alias -> symbol prefix -> alias match -> word
 *       start -> substring / multi-token).
 *     - GET/HEAD /api/instruments/sectors[/:sector] (stock-only grouped sector
 *       counts + linked benchmark indexSymbol, slug-safe matching, optional
 *       member records).
 *     - GET/HEAD /api/instruments/status (live revision, dynamic counts,
 *       catalogue metadata & scheduler sync state with telemetry-bound ETag).
 *     - GET/HEAD /api/instruments/:symbol (O(1) single-instrument record +
 *       optional ?peers=1 pure same-sector stock peers).
 *     - POST /api/instruments/sync (singleflight + cooldown-guarded rotation
 *       hook with optional constant-time SHA-256 INSTRUMENTS_SYNC_KEY auth).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (getIstDateKey)
 *              server/INSTRUMENTS_DATA.mjs (ALL_INSTRUMENTS,
 *                SECTOR_INDEX_BY_SECTOR, TRACKED_INDICES,
 *                TRACKED_SECTOR_INDICES, TRACKED_STOCKS, getInstrument,
 *                getInstrumentCatalogueStatus, isSpotInstrumentKey,
 *                resolveInstrumentSymbol, subscribeCatalogue)
 *              server/ROUTES/QUOTES.mjs (ALLOWED_CATEGORIES, acceptsGzip,
 *                isEtagFresh)
 *              Injected callbacks (getSchedulerState, triggerSync,
 *                isShuttingDown)
 *   - Exports: MAX_SEARCH_LIMIT, MAX_BUFFER_SLOTS, DEFAULT_SYNC_COOLDOWN_MS,
 *              slugifySector, parseInstrumentsRoutePath, projectInstrument,
 *              buildSectorGroups, rankInstrumentSearch, createInstrumentsRoute
 *   - State:   Reactive revision-indexed catalogue snapshot (instruments,
 *              search entries, O(1) category & sector Maps), bounded 4-slot
 *              LRU serialized Buffer Map, singleflight sync flag & cooldown
 *              timestamp, catalogue listener unsubscribe handle, and counters.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/ROUTES/QUOTES.mjs
 *   - Used by: server/INDEX.mjs
 * ============================================================================
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { getIstDateKey } from '../CONFIG.mjs';
import {
  ALL_INSTRUMENTS,
  SECTOR_INDEX_BY_SECTOR,
  TRACKED_INDICES,
  TRACKED_SECTOR_INDICES,
  TRACKED_STOCKS,
  getInstrument,
  getInstrumentCatalogueStatus,
  isSpotInstrumentKey,
  resolveInstrumentSymbol,
  subscribeCatalogue,
} from '../INSTRUMENTS_DATA.mjs';
import {
  ALLOWED_CATEGORIES,
  acceptsGzip,
  isEtagFresh,
} from './QUOTES.mjs';

export const MAX_SEARCH_LIMIT = 50;
export const MAX_BUFFER_SLOTS = 4;
export const DEFAULT_SYNC_COOLDOWN_MS = 60_000;

const INSTRUMENTS_PREFIX = '/api/instruments';
const DEFAULT_SEARCH_LIMIT = 20;
const DEFAULT_PEER_LIMIT = 15;
const MAX_PEER_LIMIT = 30;
const MAX_QUERY_LENGTH = 64;
const GZIP_MIN_BYTES = 1_024;
const RETRY_AFTER_SEC = '5';
const UNCLASSIFIED_SECTOR = 'Unclassified';
const UNCLASSIFIED_SLUG = 'unclassified';

const STATIC_SUBROUTES = new Set(['search', 'sectors', 'status', 'sync']);

const CATEGORY_SORT_RANK = Object.freeze({
  'core-index': 0,
  'sector-index': 1,
  stock: 2,
});

const BASE_SECURITY_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Origin, Accept-Encoding',
});

const ERROR_CACHE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
});

const CATALOGUE_CACHE_HEADERS = Object.freeze({
  'Cache-Control': 'public, max-age=60, must-revalidate',
});

/**
 * @typedef {'core-index' | 'sector-index' | 'stock'} InstrumentCategory
 */

/**
 * @typedef {'root' | 'search' | 'sectors' | 'status' | 'sync' | 'symbol' | 'unknown'} InstrumentsRouteKind
 */

/**
 * @typedef {Object} ParsedInstrumentsPath
 * @property {InstrumentsRouteKind} route
 * @property {boolean} hasSegment
 * @property {string} rawValue
 * @property {boolean} invalidEncoding
 * @property {boolean} extraSegments
 */

/**
 * @typedef {Object} NormalizedInstrument
 * @property {string} symbol
 * @property {string} name
 * @property {string} instrumentKey
 * @property {InstrumentCategory} category
 * @property {boolean} isIndex
 * @property {string | null} sector
 * @property {string | null} sectorSlug
 * @property {number | null} lotSize
 * @property {string | null} exchange
 * @property {readonly string[]} aliases
 */

/**
 * @typedef {Object} SearchIndexEntry
 * @property {NormalizedInstrument} item
 * @property {string} symbolLower
 * @property {string} symbolCompact
 * @property {string} nameLower
 * @property {string} sectorLower
 * @property {readonly string[]} aliasesLower
 * @property {readonly string[]} nameWords
 * @property {string} haystack
 */

/**
 * @typedef {Object} SectorGroup
 * @property {string} sector
 * @property {string} slug
 * @property {string | null} indexSymbol
 * @property {number} count
 * @property {string[]} symbols
 * @property {NormalizedInstrument[]} items
 */

/**
 * @typedef {Object} BufferCacheEntry
 * @property {string} etag
 * @property {Buffer} rawBuf
 * @property {Buffer | null} gzipBuf
 */

/**
 * Runtime guard for plain non-array objects.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Parses truthy query flags ("1", "true", "yes").
 *
 * @param {string | null} value
 * @returns {boolean}
 */
function isTruthyParam(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

/**
 * Parses falsy query flags ("0", "false", "no").
 *
 * @param {string | null} value
 * @returns {boolean}
 */
function isFalsyParam(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === '0' || normalized === 'false' || normalized === 'no';
}

/**
 * Safely parses a request URL without throwing on malformed query strings.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {URL | null | undefined} providedUrl
 * @returns {URL}
 */
function resolveRequestUrl(req, providedUrl) {
  if (providedUrl instanceof URL) {
    return providedUrl;
  }
  try {
    return new URL(req.url || INSTRUMENTS_PREFIX, 'http://localhost');
  } catch {
    return new URL(INSTRUMENTS_PREFIX, 'http://localhost');
  }
}

/**
 * Safely decodes one URL path segment, flagging malformed percent-encoding.
 *
 * @param {string} rawSegment
 * @returns {{ value: string, invalid: boolean }}
 */
function decodePathSegment(rawSegment) {
  try {
    const decoded = decodeURIComponent(rawSegment).trim();
    return { value: decoded, invalid: decoded.length === 0 };
  } catch {
    return { value: '', invalid: true };
  }
}

/**
 * Builds a deterministic weak SHA-1 ETag from a tag string.
 *
 * @param {string} prefix
 * @param {string} fingerprint
 * @returns {string}
 */
function buildWeakEtag(prefix, fingerprint) {
  const hash = createHash('sha1').update(fingerprint).digest('hex').slice(0, 14);
  return `W/"${prefix}-${hash}"`;
}

/**
 * Converts a sector label into a canonical URL-safe slug.
 * Example: "Oil & Gas" -> "oil-and-gas".
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function slugifySector(raw) {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Parses `/api/instruments` paths, matching static sub-routes (`search`,
 * `sectors`, `status`, `sync`) strictly before dynamic `:symbol`.
 *
 * @param {string} pathname
 * @returns {ParsedInstrumentsPath}
 */
export function parseInstrumentsRoutePath(pathname) {
  if (typeof pathname !== 'string' || !pathname) {
    return {
      route: 'unknown',
      hasSegment: false,
      rawValue: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  const clean = pathname.replace(/\/+$/, '');
  if (clean === INSTRUMENTS_PREFIX) {
    return {
      route: 'root',
      hasSegment: false,
      rawValue: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  if (!clean.startsWith(`${INSTRUMENTS_PREFIX}/`)) {
    return {
      route: 'unknown',
      hasSegment: false,
      rawValue: '',
      invalidEncoding: false,
      extraSegments: false,
    };
  }

  const tail = clean.slice(INSTRUMENTS_PREFIX.length + 1);
  const parts = tail.split('/');
  const firstRaw = parts[0] || '';
  const firstDecoded = decodePathSegment(firstRaw);

  if (firstDecoded.invalid) {
    return {
      route: STATIC_SUBROUTES.has(firstRaw.toLowerCase())
        ? /** @type {InstrumentsRouteKind} */ (firstRaw.toLowerCase())
        : 'symbol',
      hasSegment: true,
      rawValue: '',
      invalidEncoding: true,
      extraSegments: parts.length > 2,
    };
  }

  const firstLower = firstDecoded.value.toLowerCase();

  // Match static sub-routes strictly before dynamic `:symbol`.
  if (STATIC_SUBROUTES.has(firstLower)) {
    const routeKind = /** @type {'search' | 'sectors' | 'status' | 'sync'} */ (firstLower);

    if (parts.length === 1) {
      return {
        route: routeKind,
        hasSegment: false,
        rawValue: '',
        invalidEncoding: false,
        extraSegments: false,
      };
    }

    if (routeKind !== 'sectors' || parts.length > 2) {
      return {
        route: routeKind,
        hasSegment: true,
        rawValue: '',
        invalidEncoding: false,
        extraSegments: true,
      };
    }

    const sectorDecoded = decodePathSegment(parts[1] || '');
    return {
      route: 'sectors',
      hasSegment: true,
      rawValue: sectorDecoded.value,
      invalidEncoding: sectorDecoded.invalid,
      extraSegments: false,
    };
  }

  if (parts.length > 1) {
    return {
      route: 'symbol',
      hasSegment: true,
      rawValue: '',
      invalidEncoding: false,
      extraSegments: true,
    };
  }

  return {
    route: 'symbol',
    hasSegment: true,
    rawValue: firstDecoded.value,
    invalidEncoding: false,
    extraSegments: false,
  };
}

/**
 * Extracts an optional verified sector string from an instrument record.
 *
 * @param {Record<string, unknown>} raw
 * @returns {string | null}
 */
function extractSectorLabel(raw) {
  const candidates = [raw.sector, raw.sectorName, raw.industry];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

/**
 * Extracts an optional exchange label from either the record or instrument key.
 *
 * @param {Record<string, unknown>} raw
 * @param {string} instrumentKey
 * @returns {string | null}
 */
function extractExchange(raw, instrumentKey) {
  if (typeof raw.exchange === 'string' && raw.exchange.trim()) {
    return raw.exchange.trim().toUpperCase();
  }
  const sep = instrumentKey.indexOf('_');
  if (sep > 0) {
    return instrumentKey.slice(0, sep).toUpperCase();
  }
  return null;
}

/**
 * Projects one normalized instrument into an API output object without
 * mutating the cached catalogue entry.
 *
 * @param {NormalizedInstrument} item
 * @param {{ compact?: boolean, includeKeys?: boolean }} [options]
 * @returns {Record<string, unknown>}
 */
export function projectInstrument(
  item,
  { compact = false, includeKeys = true } = {}
) {
  /** @type {Record<string, unknown>} */
  const out = {
    symbol: item.symbol,
    name: item.name,
    category: item.category,
    isIndex: item.isIndex,
  };

  if (includeKeys) {
    out.instrumentKey = item.instrumentKey;
  }

  if (item.sector !== null) {
    out.sector = item.sector;
  }
  if (item.lotSize !== null) {
    out.lotSize = item.lotSize;
  }

  if (!compact) {
    out.sectorSlug = item.sectorSlug;
    out.exchange = item.exchange;
    if (item.aliases.length > 0) {
      out.aliases = item.aliases;
    }
  }

  return out;
}

/**
 * Normalizes raw `?category=` query string into canonical category filter token.
 *
 * @param {string | null} rawCategory
 * @returns {{ ok: true, value: 'all' | 'core-index' | 'sector-index' | 'indices' | 'stock' } | { ok: false, error: string }}
 */
function normalizeCategoryFilter(rawCategory) {
  if (rawCategory === null || rawCategory.trim() === '') {
    return { ok: true, value: 'all' };
  }
  const key = rawCategory.trim().toLowerCase();
  if (key === 'all') {
    return { ok: true, value: 'all' };
  }
  if (key === 'core-index' || key === 'core') {
    return { ok: true, value: 'core-index' };
  }
  if (key === 'sector-index' || key === 'sector') {
    return { ok: true, value: 'sector-index' };
  }
  if (key === 'indices' || key === 'index') {
    return { ok: true, value: 'indices' };
  }
  if (key === 'stock' || key === 'stocks' || key === 'fno' || key === 'equity') {
    return { ok: true, value: 'stock' };
  }
  return {
    ok: false,
    error: `Invalid category "${rawCategory.slice(0, 32)}". Allowed: all, ${ALLOWED_CATEGORIES.join(', ')}.`,
  };
}

/**
 * Checks whether an instrument belongs to a canonical category filter.
 *
 * @param {NormalizedInstrument} item
 * @param {'all' | 'core-index' | 'sector-index' | 'indices' | 'stock'} category
 * @returns {boolean}
 */
function matchesCategory(item, category) {
  if (category === 'all') {
    return true;
  }
  if (category === 'indices') {
    return item.category === 'core-index' || item.category === 'sector-index';
  }
  return item.category === category;
}

/**
 * Groups equity instruments by canonical sector label (keeping untagged
 * equities honestly inside "Unclassified" so totals never silently drop rows)
 * and links each group's primary benchmark `indexSymbol` without polluting
 * stock member lists or peer counts.
 *
 * @param {readonly NormalizedInstrument[]} instruments
 * @returns {{
 *   groups: SectorGroup[],
 *   bySlug: Map<string, SectorGroup>
 * }}
 */
export function buildSectorGroups(instruments) {
  /** @type {Map<string, string>} */
  const indexBySlug = new Map();
  for (const [sectorLabel, idxSym] of Object.entries(SECTOR_INDEX_BY_SECTOR)) {
    const slug = slugifySector(sectorLabel);
    if (slug) {
      indexBySlug.set(slug, idxSym);
    }
  }

  for (const item of instruments) {
    if (
      item &&
      typeof item === 'object' &&
      item.category === 'sector-index' &&
      item.sectorSlug &&
      !indexBySlug.has(item.sectorSlug)
    ) {
      indexBySlug.set(item.sectorSlug, item.symbol);
    }
  }

  /** @type {Map<string, SectorGroup>} */
  const bySlug = new Map();

  for (const item of instruments) {
    if (!item || typeof item !== 'object' || item.category !== 'stock') {
      continue;
    }

    const label = item.sector || UNCLASSIFIED_SECTOR;
    const slug = item.sectorSlug || UNCLASSIFIED_SLUG;

    let group = bySlug.get(slug);
    if (!group) {
      group = {
        sector: label,
        slug,
        indexSymbol: slug === UNCLASSIFIED_SLUG ? null : indexBySlug.get(slug) || null,
        count: 0,
        symbols: [],
        items: [],
      };
      bySlug.set(slug, group);
    }

    group.count += 1;
    group.symbols.push(item.symbol);
    group.items.push(item);
  }

  const groups = [...bySlug.values()].sort((a, b) => {
    if (a.slug === UNCLASSIFIED_SLUG && b.slug !== UNCLASSIFIED_SLUG) {
      return 1;
    }
    if (b.slug === UNCLASSIFIED_SLUG && a.slug !== UNCLASSIFIED_SLUG) {
      return -1;
    }
    return a.sector.localeCompare(b.sector);
  });

  for (const group of groups) {
    group.symbols.sort((a, b) => a.localeCompare(b));
    group.items.sort((a, b) => a.symbol.localeCompare(b.symbol));
  }

  return { groups, bySlug };
}
/**
 * Pure ranked search across pre-normalized instrument index entries.
 * Tiers: exact symbol (1000) -> resolved alias (900) -> symbol prefix (750) ->
 * alias prefix/match (600) -> name word start (400) -> substring (200) ->
 * multi-token match (180).
 *
 * @param {readonly SearchIndexEntry[]} indexEntries
 * @param {string} rawQuery
 * @param {{
 *   category?: 'all' | 'core-index' | 'sector-index' | 'indices' | 'stock',
 *   limit?: number,
 *   resolvedAliasSymbol?: string | null
 * }} [options]
 * @returns {Array<{ item: NormalizedInstrument, score: number }>}
 */
export function rankInstrumentSearch(indexEntries, rawQuery, options = {}) {
  const q = typeof rawQuery === 'string' ? rawQuery.trim().slice(0, MAX_QUERY_LENGTH) : '';
  if (!q || !Array.isArray(indexEntries) || indexEntries.length === 0) {
    return [];
  }

  const category = options.category || 'all';
  const limit = Math.max(
    1,
    Math.min(
      MAX_SEARCH_LIMIT,
      Number.isFinite(options.limit) ? Math.floor(options.limit) : DEFAULT_SEARCH_LIMIT
    )
  );
  const resolvedUpper =
    typeof options.resolvedAliasSymbol === 'string' && options.resolvedAliasSymbol.trim()
      ? options.resolvedAliasSymbol.trim().toUpperCase()
      : null;

  const qLower = q.toLowerCase();
  const qCompact = qLower.replace(/[^a-z0-9&]+/g, '');
  const qTokens = qLower.split(/\s+/).filter((t) => t.length >= 2);

  /** @type {Array<{ item: NormalizedInstrument, score: number }>} */
  const matches = [];

  for (const entry of indexEntries) {
    const item = entry.item;
    if (!matchesCategory(item, category)) {
      continue;
    }

    let score = 0;

    if (entry.symbolLower === qLower) {
      score = 1_000;
    } else if (resolvedUpper !== null && item.symbol === resolvedUpper) {
      score = 900;
    } else if (
      entry.symbolLower.startsWith(qLower) ||
      (qCompact.length >= 2 && entry.symbolCompact.startsWith(qCompact))
    ) {
      score = 750;
    } else if (
      entry.aliasesLower.some((a) => a === qLower || a.startsWith(qLower))
    ) {
      score = 600;
    } else if (
      entry.nameLower.startsWith(qLower) ||
      entry.nameWords.some((w) => w.startsWith(qLower))
    ) {
      score = 400;
    } else if (
      entry.symbolLower.includes(qLower) ||
      entry.nameLower.includes(qLower) ||
      (entry.sectorLower && entry.sectorLower.includes(qLower)) ||
      entry.aliasesLower.some((a) => a.includes(qLower))
    ) {
      score = 200;
    } else if (
      qTokens.length >= 2 &&
      qTokens.every((tok) => entry.haystack.includes(tok))
    ) {
      score = 180;
    }

    if (score > 0) {
      matches.push({ item, score });
    }
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    const rankA = CATEGORY_SORT_RANK[a.item.category] ?? 9;
    const rankB = CATEGORY_SORT_RANK[b.item.category] ?? 9;
    if (rankA !== rankB) {
      return rankA - rankB;
    }
    if (a.item.symbol.length !== b.item.symbol.length) {
      return a.item.symbol.length - b.item.symbol.length;
    }
    return a.item.symbol.localeCompare(b.item.symbol);
  });

  return matches.slice(0, limit);
}

/**
 * Constant-time SHA-256 comparison for optional INSTRUMENTS_SYNC_KEY protection.
 * When INSTRUMENTS_SYNC_KEY is not configured in the environment, returns ok=true
 * and callers rely on singleflight + cooldown guards.
 *
 * @param {import('node:http').IncomingMessage} req
 * @returns {{ ok: boolean, keyConfigured: boolean }}
 */
function verifySyncAuth(req) {
  const configured = (process.env.INSTRUMENTS_SYNC_KEY || '').trim();
  if (!configured) {
    return { ok: true, keyConfigured: false };
  }

  const xSyncKey = req?.headers?.['x-sync-key'];
  const authHeader = req?.headers?.authorization;
  let supplied = '';

  if (typeof xSyncKey === 'string' && xSyncKey.trim()) {
    supplied = xSyncKey.trim();
  } else if (Array.isArray(xSyncKey) && typeof xSyncKey[0] === 'string') {
    supplied = xSyncKey[0].trim();
  } else if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
    supplied = authHeader.replace(/^Bearer\s+/i, '').trim();
  }

  if (!supplied) {
    return { ok: false, keyConfigured: true };
  }

  const expectedDigest = createHash('sha256').update(configured, 'utf8').digest();
  const suppliedDigest = createHash('sha256').update(supplied, 'utf8').digest();
  return {
    ok: timingSafeEqual(expectedDigest, suppliedDigest),
    keyConfigured: true,
  };
}

/**
 * Parses bounded positive integer query parameters cleanly.
 *
 * @param {string | null} raw
 * @param {number} fallback
 * @param {number} maxVal
 * @returns {number}
 */
function parseBoundedLimit(raw, fallback, maxVal) {
  if (raw === null || raw.trim() === '') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return fallback;
  }
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 1) {
    return fallback;
  }
  return Math.min(maxVal, n);
}

/**
 * Writes a JSON error response with strict no-store headers, honoring HEAD.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {number} statusCode
 * @param {Record<string, unknown>} payload
 * @param {Record<string, string>} [extraHeaders]
 */
function writeErrorJson(req, res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded || res.destroyed) {
    return;
  }

  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    ...BASE_SECURITY_HEADERS,
    ...ERROR_CACHE_HEADERS,
    'Content-Length': String(body.byteLength),
    ...extraHeaders,
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  res.end(body);
}

/**
 * Reads live catalogue revision safely from INSTRUMENTS_DATA.mjs.
 *
 * @returns {{ revision: number, meta: Record<string, unknown> }}
 */
function readCatalogueMeta() {
  const raw = getInstrumentCatalogueStatus();
  const meta = isPlainObject(raw) ? raw : {};
  const rev = typeof meta.revision === 'number' && Number.isFinite(meta.revision)
    ? meta.revision
    : 0;
  return { revision: rev, meta };
}

/**
 * Builds the live normalized snapshot & pre-lowercased search index from
 * INSTRUMENTS_DATA.mjs arrays. Strictly spot-only.
 *
 * @param {number} revision
 */
function buildCatalogueSnapshot(revision) {
  /** @type {Map<string, InstrumentCategory>} */
  const categoryBySymbol = new Map();

  for (const item of TRACKED_INDICES) {
    if (isPlainObject(item) && typeof item.symbol === 'string') {
      categoryBySymbol.set(item.symbol.trim().toUpperCase(), 'core-index');
    }
  }
  for (const item of TRACKED_SECTOR_INDICES) {
    if (isPlainObject(item) && typeof item.symbol === 'string') {
      const sym = item.symbol.trim().toUpperCase();
      if (!categoryBySymbol.has(sym)) {
        categoryBySymbol.set(sym, 'sector-index');
      }
    }
  }
  for (const item of TRACKED_STOCKS) {
    if (isPlainObject(item) && typeof item.symbol === 'string') {
      const sym = item.symbol.trim().toUpperCase();
      if (!categoryBySymbol.has(sym)) {
        categoryBySymbol.set(sym, 'stock');
      }
    }
  }

  /** @type {NormalizedInstrument[]} */
  const instruments = [];
  /** @type {Map<string, NormalizedInstrument>} */
  const bySymbol = new Map();
  let nonSpotFilteredCount = 0;

  for (const raw of ALL_INSTRUMENTS) {
    if (!isPlainObject(raw)) {
      continue;
    }

    const symbol = typeof raw.symbol === 'string' ? raw.symbol.trim().toUpperCase() : '';
    const instrumentKey =
      typeof raw.instrumentKey === 'string' ? raw.instrumentKey.trim() : '';

    if (!symbol || !instrumentKey) {
      continue;
    }

    if (!isSpotInstrumentKey(instrumentKey)) {
      nonSpotFilteredCount += 1;
      continue;
    }

    if (bySymbol.has(symbol)) {
      continue;
    }

    const mappedCategory = categoryBySymbol.get(symbol);
    const isIndex =
      mappedCategory === 'core-index' ||
      mappedCategory === 'sector-index' ||
      Boolean(raw.isIndex);
    /** @type {InstrumentCategory} */
    const category =
      mappedCategory || (isIndex ? 'core-index' : 'stock');

    const name =
      typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : symbol;
    const sector = extractSectorLabel(raw);
    const sectorSlug = sector ? slugifySector(sector) : null;
    const lotCandidate =
      typeof raw.lotSize === 'number' && Number.isInteger(raw.lotSize) && raw.lotSize > 0
        ? raw.lotSize
        : null;
    const exchange = extractExchange(raw, instrumentKey);
    const aliases = Array.isArray(raw.aliases)
      ? raw.aliases
          .filter((a) => typeof a === 'string' && a.trim())
          .map((a) => a.trim())
      : [];

    /** @type {NormalizedInstrument} */
    const normalized = {
      symbol,
      name,
      instrumentKey,
      category,
      isIndex,
      sector,
      sectorSlug,
      lotSize: lotCandidate,
      exchange,
      aliases,
    };

    instruments.push(normalized);
    bySymbol.set(symbol, normalized);
  }

  instruments.sort((a, b) => {
    const rankA = CATEGORY_SORT_RANK[a.category] ?? 9;
    const rankB = CATEGORY_SORT_RANK[b.category] ?? 9;
    return rankA - rankB || a.symbol.localeCompare(b.symbol);
  });

  /** @type {SearchIndexEntry[]} */
  const searchEntries = instruments.map((item) => {
    const symbolLower = item.symbol.toLowerCase();
    const symbolCompact = symbolLower.replace(/[^a-z0-9&]+/g, '');
    const nameLower = item.name.toLowerCase();
    const sectorLower = item.sector ? item.sector.toLowerCase() : '';
    const aliasesLower = item.aliases.map((a) => a.toLowerCase());
    const nameWords = nameLower.split(/[^a-z0-9&]+/).filter(Boolean);
    const haystack = [symbolLower, nameLower, sectorLower, ...aliasesLower]
      .filter(Boolean)
      .join(' ');

    return {
      item,
      symbolLower,
      symbolCompact,
      nameLower,
      sectorLower,
      aliasesLower,
      nameWords,
      haystack,
    };
  });

  const sectorData = buildSectorGroups(instruments);

  return {
    revision,
    instruments,
    bySymbol,
    searchEntries,
    sectors: sectorData.groups,
    sectorsBySlug: sectorData.bySlug,
    nonSpotFilteredCount,
    counts: {
      coreIndicesCount: TRACKED_INDICES.length,
      sectorIndicesCount: TRACKED_SECTOR_INDICES.length,
      stocksCount: TRACKED_STOCKS.length,
      totalUniqueSpotCount: instruments.length,
    },
  };
}

/**
 * Creates the `/api/instruments` route dispatcher wired reactively to
 * `INSTRUMENTS_DATA.mjs` catalogue rotations.
 *
 * @param {{
 *   getSchedulerState?: () => Record<string, unknown> | null,
 *   triggerSync?: (opts?: { reason?: string }) => Promise<unknown>,
 *   isShuttingDown?: () => boolean,
 *   syncCooldownMs?: number
 * }} [deps]
 */
export function createInstrumentsRoute(deps = {}) {
  const {
    getSchedulerState,
    triggerSync,
    isShuttingDown,
  } = deps;

  const syncCooldownMs = Math.max(
    1_000,
    Number.isFinite(deps.syncCooldownMs)
      ? Math.floor(deps.syncCooldownMs)
      : DEFAULT_SYNC_COOLDOWN_MS
  );

  /** @type {ReturnType<typeof buildCatalogueSnapshot> | null} */
  let snapshotCache = null;
  let indexDirty = true;

  /**
   * Bounded 4-slot LRU serialized Buffer cache keyed by catalogue revision
   * & high-hit root/category variants.
   *
   * @type {Map<string, BufferCacheEntry>}
   */
  const fullBufferCache = new Map();

  let syncInFlight = false;
  let lastSyncTriggerAt = 0;

  const stats = {
    requestsTotal: 0,
    fullServedCount: 0,
    searchServedCount: 0,
    sectorsServedCount: 0,
    singleServedCount: 0,
    statusServedCount: 0,
    syncTriggeredCount: 0,
    syncThrottledCount: 0,
    syncRejectedCount: 0,
    notModified304Count: 0,
    gzipServedCount: 0,
  };

  // Reactively invalidate cached buffers and indexes on daily catalogue rotation.
  const unsubscribeCatalogue = subscribeCatalogue(() => {
    indexDirty = true;
    fullBufferCache.clear();
  });

  /**
   * Safely checks whether the server is draining for shutdown.
   *
   * @returns {boolean}
   */
  function checkShuttingDown() {
    if (typeof isShuttingDown !== 'function') {
      return false;
    }
    try {
      return Boolean(isShuttingDown());
    } catch {
      return false;
    }
  }

  /**
   * Safely reads the optional daily rotation scheduler state.
   *
   * @returns {Record<string, unknown> | null}
   */
  function readSchedulerState() {
    if (typeof getSchedulerState !== 'function') {
      return null;
    }
    try {
      const value = getSchedulerState();
      return isPlainObject(value) ? value : null;
    } catch {
      return null;
    }
  }

  /**
   * Returns the up-to-date revision-locked catalogue index snapshot.
   */
  function getSnapshot() {
    const { revision, meta } = readCatalogueMeta();
    if (indexDirty || !snapshotCache || snapshotCache.revision !== revision) {
      snapshotCache = buildCatalogueSnapshot(revision);
      indexDirty = false;
      fullBufferCache.clear();
    }
    return { snapshot: snapshotCache, meta };
  }

  /**
   * Reads or promotes one entry from the bounded 4-slot LRU buffer cache.
   *
   * @param {string} key
   * @returns {BufferCacheEntry | null}
   */
  function getBufferedEntry(key) {
    const existing = fullBufferCache.get(key);
    if (!existing) {
      return null;
    }
    fullBufferCache.delete(key);
    fullBufferCache.set(key, existing);
    return existing;
  }

  /**
   * Stores one serialized Buffer entry, evicting the oldest slot past 4 entries.
   *
   * @param {string} key
   * @param {BufferCacheEntry} entry
   */
  function setBufferedEntry(key, entry) {
    if (fullBufferCache.has(key)) {
      fullBufferCache.delete(key);
    } else if (fullBufferCache.size >= MAX_BUFFER_SLOTS) {
      const oldestKey = fullBufferCache.keys().next().value;
      if (oldestKey !== undefined) {
        fullBufferCache.delete(oldestKey);
      }
    }
    fullBufferCache.set(key, entry);
  }

  /**
   * Sends a pre-encoded UTF-8 Buffer with RFC 9110 weak ETag 304 support and
   * adaptive gzip compression (>= 1 KB, Vary: Accept-Encoding).
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {{
   *   etag: string,
   *   rawBuf: Buffer,
   *   cacheHeaders?: Readonly<Record<string, string>>,
   *   getGzipBuf?: () => Buffer
   * }} payload
   */
  function sendCachedBuffer(req, res, payload) {
    if (res.writableEnded || res.destroyed) {
      return;
    }

    const cacheHeaders = payload.cacheHeaders || CATALOGUE_CACHE_HEADERS;

    if (isEtagFresh(req.headers['if-none-match'], payload.etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...cacheHeaders,
        ETag: payload.etag,
        Vary: 'Origin, Accept-Encoding',
      });
      res.end();
      return;
    }

    const useGzip = payload.rawBuf.byteLength >= GZIP_MIN_BYTES && acceptsGzip(req);
    let wireBuf = payload.rawBuf;
    /** @type {Record<string, string>} */
    const headers = {
      ...BASE_SECURITY_HEADERS,
      ...cacheHeaders,
      ETag: payload.etag,
    };

    if (useGzip) {
      wireBuf =
        typeof payload.getGzipBuf === 'function'
          ? payload.getGzipBuf()
          : gzipSync(payload.rawBuf, { level: 4 });
      headers['Content-Encoding'] = 'gzip';
      stats.gzipServedCount += 1;
    }

    headers['Content-Length'] = String(wireBuf.byteLength);
    res.writeHead(200, headers);

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    res.end(wireBuf);
  }
  /**
   * Serves GET/HEAD `/api/instruments/status`.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  function handleStatus(req, res) {
    const { snapshot, meta } = getSnapshot();
    stats.statusServedCount += 1;

    const payload = {
      schema: 1,
      date: getIstDateKey(),
      at: Date.now(),
      revision: snapshot.revision,
      counts: snapshot.counts,
      sectorGroupsCount: snapshot.sectors.length,
      nonSpotFilteredCount: snapshot.nonSpotFilteredCount,
      syncInFlight,
      meta,
      scheduler: readSchedulerState(),
    };

    const statusFingerprint =
      `r${snapshot.revision}|s${syncInFlight ? 1 : 0}|g${snapshot.sectors.length}|` +
      `v${meta.lastVerifiedAt ?? 0}|p${meta.lastSyncPass ?? ''}|e${meta.lastSyncError ?? ''}`;

    sendCachedBuffer(req, res, {
      etag: buildWeakEtag('inst-st', statusFingerprint),
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
      cacheHeaders: ERROR_CACHE_HEADERS,
    });
  }

  /**
   * Serves GET/HEAD `/api/instruments/sectors` and `/api/instruments/sectors/:sector`.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {ParsedInstrumentsPath} pathInfo
   * @param {URL} url
   */
  function handleSectors(req, res, pathInfo, url) {
    const { snapshot } = getSnapshot();
    const compact = isTruthyParam(url.searchParams.get('compact'));
    const includeKeys = !isFalsyParam(url.searchParams.get('includeKeys'));
    const includeItems = !isFalsyParam(url.searchParams.get('includeItems'));

    stats.sectorsServedCount += 1;

    if (pathInfo.hasSegment) {
      const targetSlug = slugifySector(pathInfo.rawValue);
      const group = targetSlug ? snapshot.sectorsBySlug.get(targetSlug) : null;

      if (!group) {
        writeErrorJson(req, res, 404, {
          ok: false,
          code: 'SECTOR_NOT_FOUND',
          error: `No tracked sector found matching "${pathInfo.rawValue.slice(0, 48)}".`,
          available: snapshot.sectors.map((g) => g.slug),
        });
        return;
      }

      const today = getIstDateKey();
      const etag =
        `W/"inst-sec-${today}-r${snapshot.revision}-${group.slug}-` +
        `c${compact ? 1 : 0}-k${includeKeys ? 1 : 0}"`;

      const payload = {
        schema: 1,
        revision: snapshot.revision,
        date: today,
        sector: group.sector,
        slug: group.slug,
        indexSymbol: group.indexSymbol,
        count: group.count,
        symbols: group.symbols,
        items: group.items.map((item) =>
          projectInstrument(item, { compact, includeKeys })
        ),
      };

      sendCachedBuffer(req, res, {
        etag,
        rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
      });
      return;
    }

    const today = getIstDateKey();
    const etag =
      `W/"inst-secs-${today}-r${snapshot.revision}-i${includeItems ? 1 : 0}-` +
      `c${compact ? 1 : 0}-k${includeKeys ? 1 : 0}"`;

    if (isEtagFresh(req.headers['if-none-match'], etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...CATALOGUE_CACHE_HEADERS,
        ETag: etag,
        Vary: 'Origin, Accept-Encoding',
      });
      res.end();
      return;
    }

    const payload = {
      schema: 1,
      revision: snapshot.revision,
      date: getIstDateKey(),
      count: snapshot.sectors.length,
      sectors: snapshot.sectors.map((g) => {
        /** @type {Record<string, unknown>} */
        const entry = {
          sector: g.sector,
          slug: g.slug,
          indexSymbol: g.indexSymbol,
          count: g.count,
          symbols: g.symbols,
        };
        if (includeItems) {
          entry.items = g.items.map((item) =>
            projectInstrument(item, { compact, includeKeys })
          );
        }
        return entry;
      }),
    };

    sendCachedBuffer(req, res, {
      etag,
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
    });
  }

  /**
   * Serves GET/HEAD `/api/instruments/search?q=...&limit=...&category=...`.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} url
   */
  function handleSearch(req, res, url) {
    const rawQuery = (url.searchParams.get('q') || '').trim();
    if (!rawQuery) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'QUERY_REQUIRED',
        error: 'Provide a search term via ?q= parameter.',
      });
      return;
    }

    const catParsed = normalizeCategoryFilter(url.searchParams.get('category'));
    if (!catParsed.ok) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_CATEGORY',
        error: catParsed.error,
        allowed: ['all', ...ALLOWED_CATEGORIES],
      });
      return;
    }

    const limit = parseBoundedLimit(
      url.searchParams.get('limit'),
      DEFAULT_SEARCH_LIMIT,
      MAX_SEARCH_LIMIT
    );
    const compact = isTruthyParam(url.searchParams.get('compact'));
    const includeKeys = !isFalsyParam(url.searchParams.get('includeKeys'));

    const { snapshot } = getSnapshot();
    const resolvedAlias = resolveInstrumentSymbol(rawQuery);
    const ranked = rankInstrumentSearch(snapshot.searchEntries, rawQuery, {
      category: catParsed.value,
      limit,
      resolvedAliasSymbol: resolvedAlias,
    });

    stats.searchServedCount += 1;

    const queryClipped = rawQuery.slice(0, MAX_QUERY_LENGTH);
    const payload = {
      schema: 1,
      revision: snapshot.revision,
      query: queryClipped,
      category: catParsed.value,
      limit,
      count: ranked.length,
      results: ranked.map((entry) => ({
        score: entry.score,
        ...projectInstrument(entry.item, { compact, includeKeys }),
      })),
    };

    const searchFingerprint =
      `r${snapshot.revision}|q:${queryClipped.toLowerCase()}|cat:${catParsed.value}|` +
      `l:${limit}|c:${compact ? 1 : 0}|k:${includeKeys ? 1 : 0}|n:${ranked.length}`;

    sendCachedBuffer(req, res, {
      etag: buildWeakEtag('inst-q', searchFingerprint),
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
    });
  }

  /**
   * Serves O(1) GET/HEAD `/api/instruments/:symbol` with optional `?peers=1`
   * (strictly same-sector stock peers — never polluted by index entries).
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} rawSymbol
   * @param {URL} url
   */
  function handleSingleSymbol(req, res, rawSymbol, url) {
    const { snapshot } = getSnapshot();
    const canonical = resolveInstrumentSymbol(rawSymbol);
    const item = canonical ? snapshot.bySymbol.get(canonical) ?? null : null;

    if (!canonical || !item || !getInstrument(canonical)) {
      writeErrorJson(req, res, 404, {
        ok: false,
        code: 'UNKNOWN_SYMBOL',
        error: `Unknown or untracked spot instrument: ${rawSymbol.slice(0, 48)}`,
      });
      return;
    }

    const compact = isTruthyParam(url.searchParams.get('compact'));
    const includeKeys = !isFalsyParam(url.searchParams.get('includeKeys'));
    const includePeers = isTruthyParam(url.searchParams.get('peers'));
    const peerLimit = parseBoundedLimit(
      url.searchParams.get('peerLimit'),
      DEFAULT_PEER_LIMIT,
      MAX_PEER_LIMIT
    );

    /** @type {Record<string, unknown>} */
    const payload = {
      schema: 1,
      revision: snapshot.revision,
      symbol: canonical,
      instrument: projectInstrument(item, { compact, includeKeys }),
    };

    if (includePeers) {
      const group = item.sectorSlug
        ? snapshot.sectorsBySlug.get(item.sectorSlug)
        : null;
      const peers = group
        ? group.items
            .filter((p) => p.symbol !== canonical)
            .slice(0, peerLimit)
            .map((p) => projectInstrument(p, { compact, includeKeys }))
        : [];
      payload.peers = peers;
      payload.peerCount = peers.length;
    }

    stats.singleServedCount += 1;

    sendCachedBuffer(req, res, {
      etag:
        `W/"inst-s-r${snapshot.revision}-${canonical}-` +
        `c${compact ? 1 : 0}-k${includeKeys ? 1 : 0}-p${includePeers ? peerLimit : 0}"`,
      rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
    });
  }

  /**
   * Handles protected `POST /api/instruments/sync` rotation trigger with
   * optional constant-time INSTRUMENTS_SYNC_KEY auth, singleflight & cooldown.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  async function handleSync(req, res) {
    if (req.method !== 'POST') {
      writeErrorJson(
        req,
        res,
        405,
        { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Use POST to trigger catalogue sync.' },
        { Allow: 'POST' }
      );
      return;
    }

    const auth = verifySyncAuth(req);
    if (!auth.ok) {
      stats.syncRejectedCount += 1;
      writeErrorJson(req, res, 403, {
        ok: false,
        code: 'FORBIDDEN',
        error: 'Invalid or missing catalogue sync credentials.',
      });
      return;
    }

    if (typeof triggerSync !== 'function') {
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'SYNC_NOT_CONFIGURED',
          error: 'Catalogue sync handler is not wired on this server.',
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
      return;
    }

    if (syncInFlight) {
      stats.syncThrottledCount += 1;
      writeErrorJson(
        req,
        res,
        409,
        {
          ok: false,
          code: 'SYNC_IN_PROGRESS',
          error: 'Catalogue rotation sync is already running.',
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
      return;
    }

    const now = Date.now();
    const elapsed = now - lastSyncTriggerAt;
    if (lastSyncTriggerAt > 0 && elapsed < syncCooldownMs) {
      const waitSec = String(Math.max(1, Math.ceil((syncCooldownMs - elapsed) / 1_000)));
      stats.syncThrottledCount += 1;
      writeErrorJson(
        req,
        res,
        429,
        {
          ok: false,
          code: 'SYNC_COOLDOWN',
          error: `Catalogue sync was triggered recently; retry in ${waitSec}s.`,
        },
        { 'Retry-After': waitSec }
      );
      return;
    }

    syncInFlight = true;
    lastSyncTriggerAt = now;
    stats.syncTriggeredCount += 1;

    try {
      const result = await triggerSync({ reason: 'manual-api' });
      const { snapshot } = getSnapshot();

      const body = Buffer.from(
        JSON.stringify({
          ok: true,
          at: Date.now(),
          revision: snapshot.revision,
          counts: snapshot.counts,
          result: result ?? null,
        }),
        'utf8'
      );

      if (!res.writableEnded && !res.destroyed) {
        res.writeHead(200, {
          ...BASE_SECURITY_HEADERS,
          ...ERROR_CACHE_HEADERS,
          'Content-Length': String(body.byteLength),
        });
        res.end(body);
      }
    } catch (err) {
      console.warn(
        '[Route:INSTRUMENTS] Manual sync failed:',
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(
        req,
        res,
        503,
        {
          ok: false,
          code: 'SYNC_FAILED',
          error: 'Catalogue rotation sync failed; previous active catalogue retained.',
        },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
    } finally {
      syncInFlight = false;
    }
  }

  /**
   * Serves GET/HEAD `/api/instruments` using the bounded 4-slot LRU buffer cache
   * for root & `?category=` hits, and direct projection for `?sector=` filters.
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} url
   */
  function handleRootCatalogue(req, res, url) {
    const catParsed = normalizeCategoryFilter(url.searchParams.get('category'));
    if (!catParsed.ok) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_CATEGORY',
        error: catParsed.error,
        allowed: ['all', ...ALLOWED_CATEGORIES],
      });
      return;
    }

    const compact = isTruthyParam(url.searchParams.get('compact'));
    const includeKeys = !isFalsyParam(url.searchParams.get('includeKeys'));
    const rawSector = (url.searchParams.get('sector') || '').trim();
    const { snapshot, meta } = getSnapshot();

    stats.fullServedCount += 1;

    // Arbitrary ?sector= queries bypass the 4-slot full-buffer cache to avoid churn.
    if (rawSector) {
      const targetSlug = slugifySector(rawSector);
      const group = targetSlug ? snapshot.sectorsBySlug.get(targetSlug) : null;
      if (!group) {
        writeErrorJson(req, res, 404, {
          ok: false,
          code: 'SECTOR_NOT_FOUND',
          error: `No tracked sector found matching "${rawSector.slice(0, 48)}".`,
          available: snapshot.sectors.map((g) => g.slug),
        });
        return;
      }

      const filtered =
        catParsed.value === 'sector-index' || catParsed.value === 'indices'
          ? snapshot.instruments.filter(
              (item) =>
                item.sectorSlug === group.slug &&
                matchesCategory(item, catParsed.value)
            )
          : group.items.filter((item) => matchesCategory(item, catParsed.value));

      const today = getIstDateKey();
      const etag =
        `W/"inst-secf-${today}-r${snapshot.revision}-${group.slug}-${catParsed.value}-` +
        `c${compact ? 1 : 0}-k${includeKeys ? 1 : 0}"`;

      const payload = {
        schema: 1,
        revision: snapshot.revision,
        date: today,
        category: catParsed.value,
        sector: group.sector,
        sectorSlug: group.slug,
        indexSymbol: group.indexSymbol,
        count: filtered.length,
        counts: snapshot.counts,
        instruments: filtered.map((item) =>
          projectInstrument(item, { compact, includeKeys })
        ),
      };

      sendCachedBuffer(req, res, {
        etag,
        rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
      });
      return;
    }

    const today = getIstDateKey();
    const metaTag = createHash('sha1')
      .update(
        `${meta.lastVerifiedAt || ''}|${meta.lastSyncPass || ''}|${meta.lastSyncError || ''}`
      )
      .digest('hex')
      .slice(0, 8);
    const variant = `${catParsed.value}-c${compact ? 1 : 0}-k${includeKeys ? 1 : 0}`;
    const cacheKey = `r${snapshot.revision}:${today}:${metaTag}:${variant}`;
    const etag = `W/"inst-${today}-r${snapshot.revision}-${metaTag}-${variant}"`;

    if (isEtagFresh(req.headers['if-none-match'], etag)) {
      stats.notModified304Count += 1;
      res.writeHead(304, {
        ...CATALOGUE_CACHE_HEADERS,
        ETag: etag,
        Vary: 'Origin, Accept-Encoding',
      });
      res.end();
      return;
    }

    let entry = getBufferedEntry(cacheKey);
    if (!entry) {
      const items =
        catParsed.value === 'all'
          ? snapshot.instruments
          : snapshot.instruments.filter((item) => matchesCategory(item, catParsed.value));

      /** @type {Record<string, unknown>} */
      const payload = {
        schema: 1,
        revision: snapshot.revision,
        date: today,
        category: catParsed.value,
        spotOnly: true,
        count: items.length,
        counts: snapshot.counts,
        instruments: items.map((item) =>
          projectInstrument(item, { compact, includeKeys })
        ),
      };

      if (!compact) {
        payload.meta = meta;
        payload.sectorGroupsCount = snapshot.sectors.length;
      }

      entry = {
        etag,
        rawBuf: Buffer.from(JSON.stringify(payload), 'utf8'),
        gzipBuf: null,
      };
      setBufferedEntry(cacheKey, entry);
    }

    const activeEntry = entry;
    sendCachedBuffer(req, res, {
      etag: activeEntry.etag,
      rawBuf: activeEntry.rawBuf,
      getGzipBuf: () => {
        if (!activeEntry.gzipBuf) {
          activeEntry.gzipBuf = gzipSync(activeEntry.rawBuf, { level: 4 });
        }
        return activeEntry.gzipBuf;
      },
    });
  }

  /**
   * Primary HTTP dispatcher for `/api/instruments` and all sub-routes:
   *   - GET/HEAD `/api/instruments`
   *   - GET/HEAD `/api/instruments/search`
   *   - GET/HEAD `/api/instruments/sectors[/:sector]`
   *   - GET/HEAD `/api/instruments/status`
   *   - GET/HEAD `/api/instruments/:symbol`
   *   - POST     `/api/instruments/sync`
   *
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {URL} [parsedUrl]
   */
  async function handleInstruments(req, res, parsedUrl) {
    stats.requestsTotal += 1;

    if (checkShuttingDown()) {
      writeErrorJson(
        req,
        res,
        503,
        { ok: false, code: 'SERVER_SHUTTING_DOWN', error: 'Server is shutting down.' },
        { 'Retry-After': RETRY_AFTER_SEC }
      );
      return;
    }

    const url = resolveRequestUrl(req, parsedUrl);
    const pathInfo = parseInstrumentsRoutePath(url.pathname);

    if (pathInfo.route === 'unknown' || pathInfo.extraSegments) {
      writeErrorJson(req, res, 404, {
        ok: false,
        code: 'NOT_FOUND',
        error: 'Invalid instruments route path.',
      });
      return;
    }

    if (pathInfo.invalidEncoding) {
      writeErrorJson(req, res, 400, {
        ok: false,
        code: 'INVALID_PARAMETER',
        error: 'Malformed encoding in URL path.',
      });
      return;
    }

    if (pathInfo.route === 'sync') {
      await handleSync(req, res);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writeErrorJson(
        req,
        res,
        405,
        { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' },
        { Allow: 'GET, HEAD' }
      );
      return;
    }

    try {
      if (pathInfo.route === 'status') {
        handleStatus(req, res);
        return;
      }
      if (pathInfo.route === 'sectors') {
        handleSectors(req, res, pathInfo, url);
        return;
      }
      if (pathInfo.route === 'search') {
        handleSearch(req, res, url);
        return;
      }
      if (pathInfo.route === 'symbol') {
        handleSingleSymbol(req, res, pathInfo.rawValue, url);
        return;
      }
      handleRootCatalogue(req, res, url);
    } catch (err) {
      console.warn(
        '[Route:INSTRUMENTS] Unexpected handler failure:',
        err instanceof Error ? err.message : String(err)
      );
      writeErrorJson(req, res, 500, {
        ok: false,
        code: 'INSTRUMENTS_INTERNAL_ERROR',
        error: 'Unable to serve instrument catalogue at this moment.',
      });
    }
  }

  /**
   * Returns factual /api/instruments throughput, compression & revision stats.
   */
  function getRouteStats() {
    const { revision } = readCatalogueMeta();
    return {
      ...stats,
      catalogueRevision: revision,
      syncInFlight,
      syncCooldownMs,
      maxBufferSlots: MAX_BUFFER_SLOTS,
      bufferSlotsActive: fullBufferCache.size,
    };
  }

  /**
   * Unsubscribes from catalogue rotations and clears cached buffers on shutdown.
   */
  function destroy() {
    unsubscribeCatalogue();
    fullBufferCache.clear();
    snapshotCache = null;
    indexDirty = true;
  }

  return {
    handleInstruments,
    getRouteStats,
    destroy,
  };
}
