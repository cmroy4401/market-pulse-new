// src/AI_AGENTS/NEWS_MATCHER.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/NEWS_MATCHER.ts — STEP 06 (FILE 04/16)
 * REAL /api/news FETCHER & STOCK / INDEX / SECTOR CROSS-MATCHER
 * ============================================================================
 *
 * Single Responsibility:
 *   Fetch live headlines from backend `GET /api/news` (with 2m client cache),
 *   match each headline strictly against `DATA_HUB` master symbols/names/
 *   sectors, and classify honest keyword sentiment (`BULLISH` | `BEARISH` |
 *   `NEUTRAL`). Never invents fake headlines when offline.
 * ============================================================================
 */

import {
  ALL_MASTER_INDICES,
  MASTER_SECTOR_BOARD,
  MASTER_STOCKS,
  buildApiUrl,
} from "../DATA_HUB";
import { AI_CONFIG } from "./AI_CONFIG";
import type { MatchedNewsItem, NewsSentiment } from "./AI_TYPES";

const BULL_WORDS = [
  "surge", "rally", "jump", "gain", "rise", "beat", "strong", "growth",
  "profit", "upgrade", "buy", "order win", "record", "expansion", "approval",
  "outperform", "bullish", "breakout", "dividend", "bonus",
];

const BEAR_WORDS = [
  "fall", "drop", "slump", "plunge", "loss", "miss", "weak", "downgrade",
  "sell", "probe", "penalty", "fine", "lawsuit", "crash", "cut", "delay",
  "bearish", "warning", "debt", "fraud", "recall", "ban",
];

function classifySentiment(title: string): NewsSentiment {
  const lower = title.toLowerCase();
  let score = 0;
  for (const w of BULL_WORDS) {
    if (lower.includes(w)) score += 1;
  }
  for (const w of BEAR_WORDS) {
    if (lower.includes(w)) score -= 1;
  }
  if (score > 0) return "BULLISH";
  if (score < 0) return "BEARISH";
  return "NEUTRAL";
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchEntities(title: string): {
  readonly symbols: readonly string[];
  readonly sectors: readonly string[];
} {
  const upper = title.toUpperCase();
  const lower = title.toLowerCase();
  const symbols: string[] = [];
  const sectors: string[] = [];

  for (const idx of ALL_MASTER_INDICES) {
    const clean = idx.symbol.replace(/_/g, " ");
    if (
      (idx.symbol.length >= 4 && upper.includes(idx.symbol)) ||
      (clean.length >= 5 && upper.includes(clean))
    ) {
      if (!symbols.includes(idx.symbol)) symbols.push(idx.symbol);
    }
  }

  for (const stk of MASTER_STOCKS) {
    if (symbols.length >= 6) break;
    const sym = stk.symbol.toUpperCase();
    const symHit =
      sym.length >= 3 && new RegExp(`\\b${escapeRegExp(sym)}\\b`).test(upper);
    const shortName = stk.name.split(/\s+/)[0]?.toLowerCase() ?? "";
    const nameHit =
      shortName.length >= 5 &&
      !["india", "indian", "state", "bharat", "national", "power", "bank"].includes(shortName) &&
      lower.includes(shortName);

    if (symHit || nameHit) {
      if (!symbols.includes(sym)) symbols.push(sym);
      if (stk.sector && !sectors.includes(stk.sector)) {
        sectors.push(stk.sector);
      }
    }
  }

  for (const card of MASTER_SECTOR_BOARD) {
    const label = card.sector.toLowerCase();
    if (label.length >= 4 && lower.includes(label) && !sectors.includes(card.sector)) {
      sectors.push(card.sector);
    }
  }

  return { symbols, sectors };
}

interface RawNewsEntry {
  readonly title?: unknown;
  readonly source?: unknown;
  readonly link?: unknown;
  readonly time?: unknown;
  readonly category?: unknown;
}

const newsCache = new Map<string, { at: number; items: readonly MatchedNewsItem[] }>();

export function parseNewsPayload(raw: unknown): readonly MatchedNewsItem[] {
  const list: RawNewsEntry[] = [];
  if (Array.isArray(raw)) {
    list.push(...(raw as RawNewsEntry[]));
  } else if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec.items)) list.push(...(rec.items as RawNewsEntry[]));
    else if (Array.isArray(rec.news)) list.push(...(rec.news as RawNewsEntry[]));
    else if (Array.isArray(rec.articles)) list.push(...(rec.articles as RawNewsEntry[]));
  }

  const seen = new Set<string>();
  const out: MatchedNewsItem[] = [];

  for (const entry of list) {
    const title = typeof entry?.title === "string" ? entry.title.trim() : "";
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());

    const source =
      typeof entry?.source === "string" && entry.source.trim()
        ? entry.source.trim()
        : "Market Wire";
    const link = typeof entry?.link === "string" ? entry.link.trim() : "";
    const time =
      typeof entry?.time === "number" && Number.isFinite(entry.time)
        ? entry.time
        : typeof entry?.time === "string" && Number.isFinite(Date.parse(entry.time))
          ? Date.parse(entry.time)
          : null;
    const category =
      typeof entry?.category === "string" && entry.category.trim()
        ? entry.category.trim()
        : "market";

    const matched = matchEntities(title);
    out.push({
      title,
      source,
      link,
      time,
      category,
      matchedSymbols: matched.symbols,
      matchedSectors: matched.sectors,
      sentiment: classifySentiment(title),
    });
  }

  return out;
}

/**
 * Fetches live headlines for a specific symbol (or general market wire when
 * omitted). Returns cached entries for 2m to keep mobile/API usage tiny.
 */
export async function fetchMatchedNews(
  symbol?: string | null,
  signal?: AbortSignal,
): Promise<readonly MatchedNewsItem[]> {
  const key = symbol ? symbol.trim().toUpperCase() : "__MARKET__";
  const cached = newsCache.get(key);
  if (cached && Date.now() - cached.at < AI_CONFIG.newsCacheTtlMs) {
    return cached.items;
  }

  const path =
    key === "__MARKET__" ? "/api/news" : `/api/news/${encodeURIComponent(key)}`;
  const url = buildApiUrl(path);

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
    });
    if (!res.ok) return cached?.items ?? [];
    const data: unknown = await res.json();
    const items = parseNewsPayload(data).slice(0, AI_CONFIG.maxNewsItemsPerMatch * 2);
    newsCache.set(key, { at: Date.now(), items });
    return items;
  } catch {
    return cached?.items ?? [];
  }
}

export function clearNewsMatcherCache(): void {
  newsCache.clear();
}
