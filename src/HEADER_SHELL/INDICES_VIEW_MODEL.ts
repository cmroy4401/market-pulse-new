// src/HEADER_SHELL/INDICES_VIEW_MODEL.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_VIEW_MODEL.ts — STEP 04 (FILE 13/20)
 * PURE VIEW-MODEL BUILDER FOR SEARCHABLE, GROUPED INDEX DIRECTORY
 * ============================================================================
 *
 * Single Responsibility:
 *   Transform live `Quote` records and `MASTER_INDICES` catalogue entries into
 *   deterministically grouped, searchable, and sorted directory sections
 *   (`Broad Market`, `Sectoral`, `Thematic / Volatility`) with zero React,
 *   DOM, or fabricated market numbers:
 *     - Normalizes alias/instrument-key lookups without mutating input maps.
 *     - Marks missing or non-finite quotes as `available: false` and sorts
 *       them deterministically after available instruments.
 *     - Filters across symbol, label, category, and alias tokens for
 *       `INDICES_VIEW.tsx`.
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

function normalizeKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function classifySection(item: MasterInstrument): IndicesSectionKey {
  const hay = normalizeKey(
    `${item.symbol ?? ""} ${item.label ?? ""} ${item.category ?? ""}`,
  );
  if (
    hay.includes("VIX") ||
    hay.includes("CPSE") ||
    hay.includes("PSE") ||
    hay.includes("MNC") ||
    hay.includes("COMMODIT") ||
    hay.includes("INDIA MFG") ||
    hay.includes("THEMATIC")
  ) {
    return "thematic";
  }
  if (
    hay.includes("BANK") ||
    hay.includes("IT") ||
    hay.includes("AUTO") ||
    hay.includes("PHARMA") ||
    hay.includes("FMCG") ||
    hay.includes("METAL") ||
    hay.includes("ENERGY") ||
    hay.includes("REALTY") ||
    hay.includes("MEDIA") ||
    hay.includes("PSU") ||
    hay.includes("FIN SERVICE") ||
    hay.includes("HEALTHCARE") ||
    hay.includes("CONSUMER") ||
    hay.includes("OIL") ||
    hay.includes("INFRA") ||
    hay.includes("SECTOR")
  ) {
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
 * sections from live quotes and the canonical index catalogue.
 */
export function buildIndicesViewSections(
  quotes: Readonly<Record<string, Quote | undefined>>,
  catalogue: readonly MasterInstrument[],
  searchQuery: string,
): readonly IndicesDirectorySection[] {
  const query = normalizeKey(searchQuery);
  const lookup = buildQuoteLookup(quotes);

  const buckets: Record<IndicesSectionKey, IndicesDirectoryRow[]> = {
    broad: [],
    sectoral: [],
    thematic: [],
  };

  for (const item of catalogue) {
    const symbol = String(item.symbol ?? "").trim();
    if (!symbol) continue;

    const label = String(item.label ?? symbol).trim();
    const aliasText = Array.isArray(item.aliases) ? item.aliases.join(" ") : "";

    if (query) {
      const haystack = normalizeKey(
        `${symbol} ${label} ${item.instrumentKey ?? ""} ${aliasText}`,
      );
      if (!haystack.includes(query)) continue;
    }

    const quote = matchQuote(item, lookup);
    const ltp = readFiniteNumber(quote?.ltp);
    const change = readFiniteNumber(quote?.change);
    const changePercent = readFiniteNumber(quote?.changePercent);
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
