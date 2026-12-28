// src/HEADER_SHELL/INDICES_TICKER.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_TICKER.tsx — STEP 04 (FILE 12/20)
 * GPU-COMPOSITED LOOPING INDICES TICKER STRIP (REDUCED-MOTION & A11Y SAFE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the horizontal looping index ticker shown on non-Intraday tabs:
 *     - Uses per-symbol `useSpotQuote(config.symbol)` subscriptions (zero
 *       whole-store `state.quotes` tick storms!).
 *     - Marks cloned loop items `inert`, `tabIndex={-1}`, and `disableFlash`
 *       so invisible clones are unreachable by keyboard and avoid duplicate
 *       flash timers.
 *     - Pauses on hover/focus-within and switches to a static scrollable strip
 *       under `prefers-reduced-motion: reduce`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `useSpotQuote` from `../DATA_HUB`; `TICKER_INDICES`,
 *              `ShellIndexConfigItem` from `./INDICES_CONFIG`; `INDEX_CARD`.
 *   - Exports: `INDICES_TICKER` (named) and `IndicesTickerProps`.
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
import { TICKER_INDICES, type ShellIndexConfigItem } from "./INDICES_CONFIG";

export interface IndicesTickerProps {
  readonly onSelectIndex?: (symbol: string) => void;
  readonly className?: string;
}

interface TickerSlotProps {
  readonly config: ShellIndexConfigItem;
  readonly onSelect?: (symbol: string) => void;
  readonly isClone?: boolean;
}

const IndexTickerSlot = memo(function IndexTickerSlot({
  config,
  onSelect,
  isClone = false,
}: TickerSlotProps) {
  const quote = useSpotQuote(config.symbol);
  return (
    <INDEX_CARD
      config={config}
      quote={quote}
      variant="ticker"
      onSelect={onSelect}
      disableFlash={isClone}
      tabIndex={isClone ? -1 : undefined}
    />
  );
});

/**
 * Seamless GPU-composited indices ticker strip with reduced-motion fallback.
 */
export function INDICES_TICKER({
  onSelectIndex,
  className = "",
}: IndicesTickerProps) {
  return (
    <section
      aria-label="Live market indices ticker"
      className={`sp-ticker ${className}`.trim()}
    >
      <div className="sp-ticker__track">
        <div className="sp-ticker__group">
          {TICKER_INDICES.map((config) => (
            <IndexTickerSlot
              key={config.symbol}
              config={config}
              onSelect={onSelectIndex}
            />
          ))}
        </div>

        <div
          aria-hidden="true"
          inert={true}
          className="sp-ticker__group sp-ticker__group--clone"
        >
          {TICKER_INDICES.map((config) => (
            <IndexTickerSlot
              key={`clone-${config.symbol}`}
              config={config}
              onSelect={onSelectIndex}
              isClone={true}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
