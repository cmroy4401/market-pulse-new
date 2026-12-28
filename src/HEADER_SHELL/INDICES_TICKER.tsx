// src/HEADER_SHELL/INDICES_TICKER.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_TICKER.tsx — STEP 04 (FILE 12/20)
 * GPU-COMPOSITED LOOPING INDICES TICKER STRIP (REDUCED-MOTION SAFE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the horizontal looping index ticker shown on non-Intraday tabs:
 *     - Reads `TICKER_INDICES` quotes via `useCoreIndexQuotes` and
 *       `useMarketShallow` (`state.quotes`) with alias-safe resolution.
 *     - Uses `.sp-ticker__track` (`translate3d` GPU marquee) with a cloned
 *       group for seamless looping; pauses on hover/focus-within and hides
 *       the clone under `prefers-reduced-motion: reduce` so users keep a
 *       clean static scrollable strip.
 *     - Never fabricates LTP, change, or status labels.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `Quote`, `useCoreIndexQuotes`, `useMarketShallow` from
 *              `../DATA_HUB`; `TICKER_INDICES`, `resolveIndexLookupKeys`,
 *              `ShellIndexConfigItem` from `./INDICES_CONFIG`; `INDEX_CARD`
 *              from `./INDEX_CARD`.
 *   - Exports: `INDICES_TICKER` (named) and `IndicesTickerProps`.
 *   - State:   Stateless selector-driven view (`useMemo` quote mapping).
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
  resolveIndexLookupKeys,
  type ShellIndexConfigItem,
  TICKER_INDICES,
} from "./INDICES_CONFIG";

export interface IndicesTickerProps {
  readonly onSelectIndex?: (symbol: string) => void;
  readonly className?: string;
}

function normalizeLookupKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

function resolveQuoteForTicker(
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
 * Seamless GPU-composited indices ticker strip with reduced-motion fallback.
 */
export function INDICES_TICKER({
  onSelectIndex,
  className = "",
}: IndicesTickerProps) {
  const coreQuotes = useCoreIndexQuotes();
  const storeQuotes = useMarketShallow((state) => state.quotes);

  const items = useMemo(
    () =>
      TICKER_INDICES.map((config) => ({
        config,
        quote: resolveQuoteForTicker(config, coreQuotes, storeQuotes),
      })),
    [coreQuotes, storeQuotes],
  );

  return (
    <section
      aria-label="Live market indices ticker"
      className={`sp-ticker ${className}`.trim()}
    >
      <div className="sp-ticker__track">
        <div className="sp-ticker__group">
          {items.map(({ config, quote }) => (
            <INDEX_CARD
              key={config.symbol}
              config={config}
              quote={quote}
              variant="ticker"
              onSelect={onSelectIndex}
            />
          ))}
        </div>

        <div
          aria-hidden="true"
          className="sp-ticker__group sp-ticker__group--clone"
        >
          {items.map(({ config, quote }) => (
            <INDEX_CARD
              key={`clone-${config.symbol}`}
              config={config}
              quote={quote}
              variant="ticker"
              onSelect={onSelectIndex}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
