// src/HEADER_SHELL/INDICES_GRID.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_GRID.tsx — STEP 04 (FILE 11/20)
 * RESPONSIVE CORE INDICES GRID FOR INTRADAY TAB (SHALLOW-SELECTOR SAFE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the compact core-indices grid shown on `/intraday` (and `/`) using
 *   targeted/shallow `DATA_HUB` selectors so tick updates on one symbol do
 *   not force unrelated cards to re-render:
 *     - Resolves each `GRID_INDICES` slot against `useCoreIndexQuotes` and
 *       `useMarketShallow` quote lookup via `resolveIndexLookupKeys`.
 *     - Renders memoized `INDEX_CARD` tiles (`variant="grid"`) and forwards
 *       optional `onSelectIndex(symbol)` callbacks.
 *     - Never fabricates or hardcodes LTP, delta, or fallback prices.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `Quote`, `useCoreIndexQuotes`, `useMarketShallow` from
 *              `../DATA_HUB`; `GRID_INDICES`, `resolveIndexLookupKeys`,
 *              `ShellIndexConfigItem` from `./INDICES_CONFIG`; `INDEX_CARD`
 *              from `./INDEX_CARD`.
 *   - Exports: `INDICES_GRID` (named) and `IndicesGridProps`.
 *   - State:   Stateless selector-driven view (`useMemo` quote index map).
 *
 * Connected Modules:
 *   - Consumed by: `APP_SHELL.tsx` (19/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20), `INDICES_CONFIG.ts` (9/20),
 *                  and `INDEX_CARD.tsx` (10/20).
 * ============================================================================
 */

import { useMemo } from "react";
import {
  type Quote,
  useCoreIndexQuotes,
  useMarketShallow,
} from "../DATA_HUB";
import { INDEX_CARD } from "./INDEX_CARD";
import {
  GRID_INDICES,
  resolveIndexLookupKeys,
  type ShellIndexConfigItem,
} from "./INDICES_CONFIG";

export interface IndicesGridProps {
  readonly onSelectIndex?: (symbol: string) => void;
  readonly className?: string;
}

function normalizeLookupKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

function resolveQuoteForSlot(
  config: ShellIndexConfigItem,
  coreQuotes: Readonly<Record<string, Quote | undefined>>,
  storeQuotes: Readonly<Record<string, Quote | undefined>>,
): Quote | undefined {
  const keys = resolveIndexLookupKeys(config);
  for (const key of keys) {
    const direct = coreQuotes[key] ?? storeQuotes[key];
    if (direct) return direct;
  }

  const normalizedTargets = new Set(keys.map(normalizeLookupKey));
  for (const [k, q] of Object.entries(coreQuotes)) {
    if (q && normalizedTargets.has(normalizeLookupKey(k))) return q;
  }
  for (const [k, q] of Object.entries(storeQuotes)) {
    if (q && normalizedTargets.has(normalizeLookupKey(k))) return q;
  }
  return undefined;
}

/**
 * Responsive grid of core Indian indices displayed on the Intraday tab.
 */
export function INDICES_GRID({
  onSelectIndex,
  className = "",
}: IndicesGridProps) {
  const coreQuotes = useCoreIndexQuotes();
  const storeQuotes = useMarketShallow((state) => state.quotes);

  const slots = useMemo(
    () =>
      GRID_INDICES.map((config) => ({
        config,
        quote: resolveQuoteForSlot(config, coreQuotes, storeQuotes),
      })),
    [coreQuotes, storeQuotes],
  );

  return (
    <section
      aria-label="Core market indices"
      className={`sp-indices-grid ${className}`.trim()}
    >
      {slots.map(({ config, quote }) => (
        <INDEX_CARD
          key={config.symbol}
          config={config}
          quote={quote}
          variant="grid"
          onSelect={onSelectIndex}
        />
      ))}
    </section>
  );
}
