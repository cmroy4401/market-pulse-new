// src/HEADER_SHELL/INDICES_GRID.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_GRID.tsx — STEP 04 (FILE 11/20)
 * RESPONSIVE CORE INDICES GRID FOR INTRADAY TAB (PER-SLOT SUBSCRIPTIONS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the compact core-indices grid shown on `/intraday` (and `/`) using
 *   per-symbol `useSpotQuote(config.symbol)` subscriptions so a tick on one
 *   index NEVER re-renders unrelated index tiles:
 *     - Resolves each `GRID_INDICES` slot by canonical `DATA_HUB` symbol.
 *     - Renders memoized `INDEX_CARD` tiles (`variant="grid"`) and forwards
 *       optional `onSelectIndex(symbol)` callbacks.
 *     - Never fabricates or hardcodes LTP, delta, or fallback prices.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useSpotQuote` from `../DATA_HUB`; `GRID_INDICES`,
 *              `ShellIndexConfigItem` from `./INDICES_CONFIG`; `INDEX_CARD`.
 *   - Exports: `INDICES_GRID` (named) and `IndicesGridProps`.
 *   - State:   Isolated per-slot Zustand selector subscription.
 *
 * Connected Modules:
 *   - Consumed by: `APP_SHELL.tsx` (19/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20), `INDICES_CONFIG.ts` (9/20),
 *                  and `INDEX_CARD.tsx` (10/20).
 * ============================================================================
 */

import { memo } from "react";
import { useSpotQuote } from "../DATA_HUB";
import { INDEX_CARD } from "./INDEX_CARD";
import { GRID_INDICES, type ShellIndexConfigItem } from "./INDICES_CONFIG";

export interface IndicesGridProps {
  readonly onSelectIndex?: (symbol: string) => void;
  readonly className?: string;
}

interface GridSlotProps {
  readonly config: ShellIndexConfigItem;
  readonly onSelect?: (symbol: string) => void;
}

const IndexGridSlot = memo(function IndexGridSlot({
  config,
  onSelect,
}: GridSlotProps) {
  const quote = useSpotQuote(config.symbol);
  return (
    <INDEX_CARD
      config={config}
      quote={quote}
      variant="grid"
      onSelect={onSelect}
    />
  );
});

/**
 * Responsive grid of core Indian indices displayed on the Intraday tab.
 */
export function INDICES_GRID({
  onSelectIndex,
  className = "",
}: IndicesGridProps) {
  return (
    <section
      aria-label="Core market indices"
      className={`sp-indices-grid ${className}`.trim()}
    >
      {GRID_INDICES.map((config) => (
        <IndexGridSlot
          key={config.symbol}
          config={config}
          onSelect={onSelectIndex}
        />
      ))}
    </section>
  );
}
