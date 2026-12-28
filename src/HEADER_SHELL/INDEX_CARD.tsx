// src/HEADER_SHELL/INDEX_CARD.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDEX_CARD.tsx — STEP 04 (FILE 10/20)
 * MEMOIZED INDEX CARD & TICKER PILL COMPONENT (ZERO FAKE FALLBACKS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render a memoized index readout in either `"grid"` card mode (for
 *   `INDICES_GRID`) or `"ticker"` pill mode (for `INDICES_TICKER`):
 *     - Reads only finite numeric `ltp`, `change`, and `changePercent` from
 *       `Quote`; shows `DEFAULT_MISSING_DISPLAY` (`—`) when missing.
 *     - Applies `--up-text` / `--down-text` semantic classes via `HEADER_SHELL.css`
 *       and fires a subtle one-shot tick-flash class (`"up" | "down" | null`)
 *       only on genuine finite LTP changes without mutating layout.
 *     - Uses `TrendUpIcon` / `TrendDownIcon` from `../SHARED_LIB` and avoids
 *       any legacy store, service, or hardcoded price state.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `Quote` from `../DATA_HUB`; `DEFAULT_MISSING_DISPLAY`,
 *              `fmtPct`, `fmtPrice`, `TrendDownIcon`, `TrendUpIcon` from
 *              `../SHARED_LIB`; `ShellIndexConfigItem` from `./INDICES_CONFIG`.
 *   - Exports: `INDEX_CARD` (named), `IndexCardVariant`, `IndexCardProps`.
 *   - State:   Local `flashDir` (`"up" | "down" | null`) + `prevLtpRef` and
 *              `flashTimerRef` with deterministic unmount cleanup.
 *
 * Connected Modules:
 *   - Consumed by: `INDICES_GRID.tsx` (11/20), `INDICES_TICKER.tsx` (12/20),
 *                  and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20) & `INDICES_CONFIG.ts` (9/20).
 * ============================================================================
 */

import { memo, useEffect, useRef, useState } from "react";
import type { Quote } from "../DATA_HUB";
import {
  DEFAULT_MISSING_DISPLAY,
  fmtPct,
  fmtPrice,
  TrendDownIcon,
  TrendUpIcon,
} from "../SHARED_LIB";
import type { ShellIndexConfigItem } from "./INDICES_CONFIG";

export type IndexCardVariant = "grid" | "ticker";

export interface IndexCardProps {
  readonly config: ShellIndexConfigItem;
  readonly quote: Quote | null | undefined;
  readonly variant?: IndexCardVariant;
  readonly onSelect?: (symbol: string) => void;
  readonly className?: string;
}

type FlashDirection = "up" | "down" | null;

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Memoized index card/pill displaying real quote LTP and delta or `—`.
 */
export const INDEX_CARD = memo(function INDEX_CARD({
  config,
  quote,
  variant = "grid",
  onSelect,
  className = "",
}: IndexCardProps) {
  const ltp = readFiniteNumber(quote?.ltp);
  const change = readFiniteNumber(quote?.change);
  const changePct = readFiniteNumber(quote?.changePercent);

  const [flashDir, setFlashDir] = useState<FlashDirection>(null);
  const prevLtpRef = useRef<number | null>(ltp);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const prev = prevLtpRef.current;
    prevLtpRef.current = ltp;

    if (prev !== null && ltp !== null && ltp !== prev) {
      const nextFlash: FlashDirection = ltp > prev ? "up" : "down";
      setFlashDir(nextFlash);
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      flashTimerRef.current = window.setTimeout(() => {
        setFlashDir(null);
        flashTimerRef.current = null;
      }, 560);
    }
  }, [ltp]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    };
  }, []);

  const direction: FlashDirection =
    change !== null && change !== 0
      ? change > 0
        ? "up"
        : "down"
      : changePct !== null && changePct !== 0
        ? changePct > 0
          ? "up"
          : "down"
        : null;

  const deltaClass =
    direction === "up"
      ? "sp-delta--up"
      : direction === "down"
        ? "sp-delta--down"
        : "sp-delta--flat";

  const flashClass =
    flashDir === "up"
      ? "sp-flash-up"
      : flashDir === "down"
        ? "sp-flash-down"
        : "";

  const ltpDisplay =
    ltp !== null
      ? fmtPrice(ltp, { decimals: config.symbol === "INDIA VIX" ? 2 : 2 })
      : DEFAULT_MISSING_DISPLAY;

  const pctDisplay =
    changePct !== null ? fmtPct(changePct) : DEFAULT_MISSING_DISPLAY;

  const ptsDisplay =
    change !== null
      ? `${change > 0 ? "+" : ""}${fmtPrice(change, { decimals: 2 })}`
      : null;

  const handleClick = () => {
    onSelect?.(config.symbol);
  };

  if (variant === "ticker") {
    return (
      <button
        type="button"
        onClick={handleClick}
        title={`${config.fullLabel} (${config.symbol})`}
        className={`sp-ticker__item ${flashClass} ${className}`.trim()}
      >
        <span className="sp-index-card__label">{config.shortLabel}</span>
        <span className="sp-index-card__ltp sp-num">{ltpDisplay}</span>
        <span className={`sp-index-card__delta sp-num ${deltaClass}`}>
          {pctDisplay}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title={`${config.fullLabel} (${config.symbol})`}
      className={`sp-index-card ${flashClass} ${className}`.trim()}
    >
      <div className="sp-index-card__top">
        <span className="sp-index-card__label">{config.shortLabel}</span>
        {direction === "up" ? (
          <TrendUpIcon size={13} />
        ) : direction === "down" ? (
          <TrendDownIcon size={13} />
        ) : null}
      </div>

      <div className="sp-index-card__bottom">
        <span className="sp-index-card__ltp sp-num">{ltpDisplay}</span>
        <span className={`sp-index-card__delta sp-num ${deltaClass}`}>
          {ptsDisplay ? `${ptsDisplay} (${pctDisplay})` : pctDisplay}
        </span>
      </div>
    </button>
  );
});
