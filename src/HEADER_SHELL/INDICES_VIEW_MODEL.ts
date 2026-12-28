// src/HEADER_SHELL/INDICES_VIEW_MODEL.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_VIEW_MODEL.ts — STEP 04 (FILE 13/20)
 * PURE VIEW-MODEL BUILDER FOR SEARCHABLE, GROUPED INDEX DIRECTORY
 * ============================================================================
 *
 * Single Responsibility:
 *   Transform `ALL_MASTER_INDICES` catalogue entries (and optional live `Quote`
 *   records) into deterministically grouped, searchable, and sorted directory
 *   sections (`Broad Market`, `Sectoral`, `Thematic & Volatility`):
 *     - Uses real `MasterInstrument.name` (not nonexistent `.label`) and real
 *       `Quote.changePts` / `Quote.changePct`.
 *     - Classifies sections primarily by `item.category` (`core-index` and
 *       `extended-index` -> `"broad"`, `INDIAVIX` & thematic allowlist ->
 *       `"thematic"`, `sector-index` -> `"sectoral"`) — no substring `"IT"`
 *       misclassification bugs.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `MasterInstrument`, `Quote` from `../DATA_HUB`.
 *   - Exports: `IndicesSectionKey`, `IndicesDirectoryRow`,
 *              `IndicesDirectorySection`, `buildIndicesViewSections`.
 *   - State:   Pure functions; zero runtime or store state.
 *
 * Connected Modules:
 *   - Consumed by: `INDICES_VIEW.tsx` (14/20) and `index.ts` (20/20).
 * ============================================================================
 */

import type { MasterInstrument, Quote } from "../DATA_HUB";

export type IndicesSectionKey = "broad" | "sectoral" | "thematic";

export interface IndicesDirectoryRow {
  readonly symbol: string;
  readonly instrumentKey: string;
  readonly label: string;
  readonly section: IndicesSectionKey;
  readonly available: boolean;
  readonly ltp: number | null;
  readonly change: number | null;
  readonly changePercent: number | null;
  readonly quote: Quote | null;
}

export interface IndicesDirectorySection {
  readonly key: IndicesSectionKey;
  readonly title: string;
  readonly rows: readonly IndicesDirectoryRow[];
}

const SECTION_META: readonly {
  readonly key: IndicesSectionKey;
  readonly title: string;
}[] = Object.freeze([
  { key: "broad", title: "Broad Market" },
  { key: "sectoral", title: "Sectoral" },
  { key: "thematic", title: "Thematic & Volatility" },
]);

const THEMATIC_SYMBOLS: ReadonlySet<string> = new Set([
  "INDIAVIX",
  "NIFTY_PSE",
  "NIFTY_DEFENCE",
  "NIFTY_INDIA_MFG",
  "NIFTY_COMMODITIES",
  "NIFTY_CONSUMPTION",
]);

function normalizeKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function classifySection(item: MasterInstrument): IndicesSectionKey {
  const sym = normalizeKey(item.symbol ?? "").replace(/\s+/g, "_");
  if (THEMATIC_SYMBOLS.has(sym)) {
    return "thematic";
  }
  if (item.category === "core-index" || item.category === "extended-index") {
    return "broad";
  }
  if (item.category === "sector-index") {
    return "sectoral";
  }
  return "broad";
}

function buildQuoteLookup(
  quotes: Readonly<Record<string, Quote | undefined>>,
): ReadonlyMap<string, Quote> {
  const lookup = new Map<string, Quote>();
  for (const [key, quote] of Object.entries(quotes)) {
    if (!quote) continue;
    const norm = normalizeKey(key);
    if (norm && !lookup.has(norm)) {
      lookup.set(norm, quote);
    }
    if (quote.symbol) {
      const symNorm = normalizeKey(quote.symbol);
      if (symNorm && !lookup.has(symNorm)) {
        lookup.set(symNorm, quote);
      }
    }
  }
  return lookup;
}

function matchQuote(
  item: MasterInstrument,
  lookup: ReadonlyMap<string, Quote>,
): Quote | null {
  const candidates: string[] = [item.symbol, item.instrumentKey];
  if (Array.isArray(item.aliases)) {
    for (const alias of item.aliases) candidates.push(alias);
  }
  for (const candidate of candidates) {
    const norm = normalizeKey(candidate ?? "");
    if (!norm) continue;
    const hit = lookup.get(norm);
    if (hit) return hit;
  }
  return null;
}

function compareRows(a: IndicesDirectoryRow, b: IndicesDirectoryRow): number {
  if (a.available !== b.available) {
    return a.available ? -1 : 1;
  }
  return a.symbol.localeCompare(b.symbol, "en-IN", { sensitivity: "base" });
}

/**
 * Builds deterministically grouped, filtered, and sorted index directory
 * sections from quotes (optional) and the canonical index catalogue.
 */
export function buildIndicesViewSections(
  quotes: Readonly<Record<string, Quote | undefined>>,
  catalogue: readonly MasterInstrument[],
  searchQuery: string,
): readonly IndicesDirectorySection[] {
  const query = normalizeKey(searchQuery);
  const hasQuotes = Object.keys(quotes).length > 0;
  const lookup = hasQuotes ? buildQuoteLookup(quotes) : null;

  const buckets: Record<IndicesSectionKey, IndicesDirectoryRow[]> = {
    broad: [],
    sectoral: [],
    thematic: [],
  };

  for (const item of catalogue) {
    const symbol = String(item.symbol ?? "").trim();
    if (!symbol) continue;

    const label = String(item.name ?? symbol).trim();
    const aliasText = Array.isArray(item.aliases) ? item.aliases.join(" ") : "";

    if (query) {
      const haystack = normalizeKey(
        `${symbol} ${label} ${item.instrumentKey ?? ""} ${item.sector ?? ""} ${aliasText}`,
      );
      if (!haystack.includes(query)) continue;
    }

    const quote = lookup ? matchQuote(item, lookup) : null;
    const ltp = readFiniteNumber(quote?.ltp);
    const change = readFiniteNumber(quote?.changePts);
    const changePercent = readFiniteNumber(quote?.changePct);
    const available = quote !== null && ltp !== null;

    const section = classifySection(item);
    buckets[section].push({
      symbol,
      instrumentKey: String(item.instrumentKey ?? symbol),
      label,
      section,
      available,
      ltp,
      change,
      changePercent,
      quote,
    });
  }

  return SECTION_META.map((meta) => ({
    key: meta.key,
    title: meta.title,
    rows: Object.freeze([...buckets[meta.key]].sort(compareRows)),
  }));
}
