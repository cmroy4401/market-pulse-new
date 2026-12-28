// src/HEADER_SHELL/INDICES_VIEW.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_VIEW.tsx — STEP 04 (FILE 14/20)
 * SEARCHABLE, EXPANDABLE INDEX DIRECTORY COMPONENT (SHARED_LIB & DATA_HUB)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the searchable, accordion-expandable Indian index directory using
 *   `ALL_MASTER_INDICES`, per-row `useSpotQuote`, and `SHARED_LIB` primitives:
 *     - Removes whole-store `state.quotes` subscription from the parent so
 *       single-symbol ticks only re-render that one row.
 *     - Auto-expands sections when searching so matches (including `VIX`)
 *       are always visible immediately.
 *     - Uses unique `key={row.symbol}` (safe for shared `FINNIFTY` /
 *       `NIFTY_FIN_SERVICE` instrumentKey), accessible `aria-controls` +
 *       panel `id`, chevron rotation, decorative `StockLogoBadge`, and live
 *       availability label.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `ALL_MASTER_INDICES`, `useSpotQuote` from `../DATA_HUB`;
 *              `ChevronDownIcon`, `DEFAULT_MISSING_DISPLAY`, `fmtPct`,
 *              `fmtPrice`, `SearchIcon`, `StockLogoBadge` from `../SHARED_LIB`;
 *              `buildIndicesViewSections` from `./INDICES_VIEW_MODEL`.
 *   - Exports: `INDICES_VIEW` (named) and `IndicesViewProps`.
 *   - State:   Local `query` string and `openSections` map.
 *
 * Connected Modules:
 *   - Consumed by: `index.ts` (20/20) and optional directory drawers.
 *   - Paired with: `HEADER_SHELL.css` (1/20) & `INDICES_VIEW_MODEL.ts` (13/20).
 * ============================================================================
 */

import { memo, useMemo, useState } from "react";
import { ALL_MASTER_INDICES, useSpotQuote } from "../DATA_HUB";
import {
  ChevronDownIcon,
  DEFAULT_MISSING_DISPLAY,
  fmtPct,
  fmtPrice,
  SearchIcon,
  StockLogoBadge,
} from "../SHARED_LIB";
import {
  buildIndicesViewSections,
  type IndicesDirectoryRow,
} from "./INDICES_VIEW_MODEL";

export interface IndicesViewProps {
  readonly onSelectIndex?: (symbol: string) => void;
  readonly className?: string;
}

interface IndexRowItemProps {
  readonly row: IndicesDirectoryRow;
  readonly onSelect?: (symbol: string) => void;
}

const EMPTY_QUOTES = Object.freeze({});

const IndexRowItem = memo(function IndexRowItem({
  row,
  onSelect,
}: IndexRowItemProps) {
  const spotQuote = useSpotQuote(row.symbol);

  const ltp =
    typeof spotQuote?.ltp === "number" && Number.isFinite(spotQuote.ltp)
      ? spotQuote.ltp
      : null;
  const pct =
    typeof spotQuote?.changePct === "number" &&
    Number.isFinite(spotQuote.changePct)
      ? spotQuote.changePct
      : null;
  const isAvailable = ltp !== null;

  const toneClass =
    pct === null || pct === 0
      ? "sp-delta--flat"
      : pct > 0
        ? "sp-delta--up"
        : "sp-delta--down";

  const content = (
    <>
      <div className="sp-index-card__top">
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
          }}
        >
          <StockLogoBadge symbol={row.symbol} size={20} decorative />
          <span className="sp-index-card__label">{row.label}</span>
        </span>
        <span className="sp-index-card__ltp sp-num">
          {ltp !== null ? fmtPrice(ltp, { decimals: 2 }) : DEFAULT_MISSING_DISPLAY}
        </span>
      </div>

      <div className="sp-index-card__bottom">
        <span className="sp-delta--flat" style={{ fontSize: 11 }}>
          {isAvailable ? row.symbol : "Quote unavailable"}
        </span>
        <span className={`sp-index-card__delta sp-num ${toneClass}`}>
          {pct !== null ? fmtPct(pct) : DEFAULT_MISSING_DISPLAY}
        </span>
      </div>
    </>
  );

  if (!onSelect) {
    return (
      <div className="sp-index-card" style={{ width: "100%" }}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelect(row.symbol)}
      className="sp-index-card"
      style={{ width: "100%" }}
    >
      {content}
    </button>
  );
});

/**
 * Searchable, expandable index directory backed by `ALL_MASTER_INDICES` and
 * per-row live `DATA_HUB` quotes.
 */
export function INDICES_VIEW({
  onSelectIndex,
  className = "",
}: IndicesViewProps) {
  const [query, setQuery] = useState("");
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    broad: true,
    sectoral: true,
    thematic: false,
  });

  const sections = useMemo(
    () => buildIndicesViewSections(EMPTY_QUOTES, ALL_MASTER_INDICES, query),
    [query],
  );

  const isSearching = query.trim().length > 0;

  const totalMatches = useMemo(
    () => sections.reduce((sum, sec) => sum + sec.rows.length, 0),
    [sections],
  );

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? true),
    }));
  };

  return (
    <section
      aria-label="Indices directory"
      className={`sp-indices-view ${className}`.trim()}
      style={{ display: "flex", flexDirection: "column", gap: 10 }}
    >
      <div className="sp-indices-search">
        <SearchIcon size={15} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search indices (NIFTY, BANK, VIX, IT...)"
          aria-label="Search indices"
          className="sp-indices-search__input"
        />
        <span className="sp-num sp-delta--flat" style={{ fontSize: 11 }}>
          {totalMatches}
        </span>
      </div>

      {totalMatches === 0 ? (
        <div
          role="status"
          className="sp-index-card"
          style={{ alignItems: "center", padding: 16 }}
        >
          <span className="sp-index-card__label">No matching indices</span>
          <span className="sp-delta--flat" style={{ fontSize: 12 }}>
            Try clearing the search query.
          </span>
        </div>
      ) : (
        sections.map((section) => {
          if (isSearching && section.rows.length === 0) {
            return null;
          }
          const isOpen = isSearching ? true : (openSections[section.key] ?? true);
          const panelId = `sp-indices-panel-${section.key}`;
          return (
            <div
              key={section.key}
              style={{
                border: "1px solid var(--hairline)",
                borderRadius: "var(--radius-sm, 6px)",
                background: "var(--surface)",
                overflow: "hidden",
              }}
            >
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => toggleSection(section.key)}
                className="sp-indices-accordion__trigger"
              >
                <span>
                  {section.title}{" "}
                  <span className="sp-num sp-delta--flat">
                    ({section.rows.length})
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={`sp-indices-accordion__chevron${isOpen ? " is-open" : ""}`}
                >
                  <ChevronDownIcon size={15} />
                </span>
              </button>

              {isOpen ? (
                <div
                  id={panelId}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                    gap: 8,
                    padding: 10,
                  }}
                >
                  {section.rows.map((row) => (
                    <IndexRowItem
                      key={row.symbol}
                      row={row}
                      onSelect={onSelectIndex}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })
      )}
    </section>
  );
}
