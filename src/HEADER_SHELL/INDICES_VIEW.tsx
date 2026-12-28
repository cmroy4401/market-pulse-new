// src/HEADER_SHELL/INDICES_VIEW.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_VIEW.tsx — STEP 04 (FILE 14/20)
 * SEARCHABLE, EXPANDABLE INDEX DIRECTORY COMPONENT (SHARED_LIB & DATA_HUB)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the searchable, accordion-expandable Indian index directory using
 *   `buildIndicesViewSections`, `MASTER_INDICES`, `useMarketStore`, and
 *   `SHARED_LIB` primitives (`StockLogoBadge`, `SearchIcon`, `ChevronDownIcon`,
 *   `fmtPrice`, `fmtPct`, `DEFAULT_MISSING_DISPLAY`):
 *     - Filters across symbols, labels, instrument keys, and aliases without
 *       fabricating LTP or delta values.
 *     - Exposes accessible `aria-expanded` section headers and an explicit
 *       empty-search state.
 *     - Forwards optional `onSelectIndex(symbol)` callbacks.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `MASTER_INDICES`, `useMarketStore`, `useSpotQuote` from
 *              `../DATA_HUB`; `ChevronDownIcon`, `DEFAULT_MISSING_DISPLAY`,
 *              `fmtPct`, `fmtPrice`, `SearchIcon`, `StockLogoBadge` from
 *              `../SHARED_LIB`; `buildIndicesViewSections` from
 *              `./INDICES_VIEW_MODEL`.
 *   - Exports: `INDICES_VIEW` (named) and `IndicesViewProps`.
 *   - State:   Local `query` string (`useState`) and `openSections` map
 *              (`Record<string, boolean>`).
 *
 * Connected Modules:
 *   - Consumed by: `index.ts` (20/20) and optional directory drawers.
 *   - Paired with: `HEADER_SHELL.css` (1/20) & `INDICES_VIEW_MODEL.ts` (13/20).
 * ============================================================================
 */

import { useMemo, useState } from "react";
import { MASTER_INDICES, useMarketStore, useSpotQuote } from "../DATA_HUB";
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

function IndexRowItem({ row, onSelect }: IndexRowItemProps) {
  const spotQuote = useSpotQuote(row.symbol);
  const effectiveQuote = spotQuote ?? row.quote;

  const ltp =
    typeof effectiveQuote?.ltp === "number" && Number.isFinite(effectiveQuote.ltp)
      ? effectiveQuote.ltp
      : row.ltp;
  const pct =
    typeof effectiveQuote?.changePercent === "number" &&
    Number.isFinite(effectiveQuote.changePercent)
      ? effectiveQuote.changePercent
      : row.changePercent;

  const toneClass =
    pct === null || pct === 0
      ? "sp-delta--flat"
      : pct > 0
        ? "sp-delta--up"
        : "sp-delta--down";

  return (
    <button
      type="button"
      onClick={() => onSelect?.(row.symbol)}
      className="sp-index-card"
      style={{ width: "100%" }}
    >
      <div className="sp-index-card__top">
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
          }}
        >
          <StockLogoBadge symbol={row.symbol} size={20} />
          <span className="sp-index-card__label">{row.label}</span>
        </span>
        <span className="sp-index-card__ltp sp-num">
          {ltp !== null ? fmtPrice(ltp, { decimals: 2 }) : DEFAULT_MISSING_DISPLAY}
        </span>
      </div>

      <div className="sp-index-card__bottom">
        <span className="sp-delta--flat" style={{ fontSize: 11 }}>
          {row.available ? row.symbol : "Quote unavailable"}
        </span>
        <span className={`sp-index-card__delta sp-num ${toneClass}`}>
          {pct !== null ? fmtPct(pct) : DEFAULT_MISSING_DISPLAY}
        </span>
      </div>
    </button>
  );
}

/**
 * Searchable, expandable index directory backed by `MASTER_INDICES` and live
 * `DATA_HUB` quotes.
 */
export function INDICES_VIEW({
  onSelectIndex,
  className = "",
}: IndicesViewProps) {
  const quotes = useMarketStore((state) => state.quotes);
  const [query, setQuery] = useState("");
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    broad: true,
    sectoral: true,
    thematic: false,
  });

  const sections = useMemo(
    () => buildIndicesViewSections(quotes, MASTER_INDICES, query),
    [quotes, query],
  );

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
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "8px 10px",
          borderRadius: "var(--radius-sm, 6px)",
          border: "1px solid var(--line)",
          background: "var(--surface-card)",
        }}
      >
        <SearchIcon size={15} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search indices (NIFTY, BANK, VIX, IT...)"
          aria-label="Search indices"
          style={{
            flex: 1,
            minWidth: 0,
            border: 0,
            background: "transparent",
            color: "var(--text)",
            fontSize: "var(--text-dense, 13px)",
            outline: "none",
          }}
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
          const isOpen = openSections[section.key] ?? true;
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
                onClick={() => toggleSection(section.key)}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "10px 12px",
                  border: 0,
                  background: "var(--surface-raised)",
                  color: "var(--text)",
                  fontSize: "var(--text-caption, 12px)",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                <span>
                  {section.title}{" "}
                  <span className="sp-num sp-delta--flat">
                    ({section.rows.length})
                  </span>
                </span>
                <ChevronDownIcon size={15} />
              </button>

              {isOpen ? (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                    gap: 8,
                    padding: 10,
                  }}
                >
                  {section.rows.map((row) => (
                    <IndexRowItem
                      key={row.instrumentKey}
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
