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
 *     - Reads real `ltp`, `changePts`, and `changePct` from `Quote`; shows
 *       `DEFAULT_MISSING_DISPLAY` (`—`) when missing or non-finite.
 *     - Fires a GPU-safe one-shot tick-flash on finite LTP changes (skipped on
 *       marquee clones via `disableFlash`).
 *     - Renders a non-interactive `<div>` when `onSelect` is omitted and
 *       supports `tabIndex` override for inert marquee clones.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `Quote` from `../DATA_HUB`; `DEFAULT_MISSING_DISPLAY`,
 *              `fmtPct`, `fmtPrice`, `TrendDownIcon`, `TrendUpIcon` from
 *              `../SHARED_LIB`; `ShellIndexConfigItem` from `./INDICES_CONFIG`.
 *   - Exports: `INDEX_CARD` (named), `IndexCardVariant`, `IndexCardProps`.
 *   - State:   Local `flashState` (`dir` + monotonic `seq` to restart CSS
 *              animation cleanly on consecutive same-direction ticks).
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
  readonly disableFlash?: boolean;
  readonly tabIndex?: number;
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
  disableFlash = false,
  tabIndex,
  className = "",
}: IndexCardProps) {
  const ltp = readFiniteNumber(quote?.ltp);
  const change = readFiniteNumber(quote?.changePts);
  const changePct = readFiniteNumber(quote?.changePct);

  const [flashState, setFlashState] = useState<{ dir: FlashDirection; seq: number }>({
    dir: null,
    seq: 0,
  });
  const prevLtpRef = useRef<number | null>(ltp);
  const flashTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const prev = prevLtpRef.current;
    prevLtpRef.current = ltp;

    if (disableFlash || prev === null || ltp === null || ltp === prev) {
      return;
    }

    const nextFlash: FlashDirection = ltp > prev ? "up" : "down";
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    // Clear then re-apply on the next animation frame so consecutive
    // same-direction ticks restart the keyframe flash reliably.
    setFlashState((cur) => ({ dir: null, seq: cur.seq + 1 }));
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      setFlashState((cur) => ({ dir: nextFlash, seq: cur.seq }));
      flashTimerRef.current = window.setTimeout(() => {
        setFlashState((cur) => ({ dir: null, seq: cur.seq }));
        flashTimerRef.current = null;
      }, 560);
    });
  }, [ltp, disableFlash]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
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
    flashState.dir === "up"
      ? "sp-flash-up"
      : flashState.dir === "down"
        ? "sp-flash-down"
        : "";

  const ltpDisplay =
    ltp !== null ? fmtPrice(ltp, { decimals: 2 }) : DEFAULT_MISSING_DISPLAY;

  const pctDisplay =
    changePct !== null ? fmtPct(changePct) : DEFAULT_MISSING_DISPLAY;

  const ptsDisplay =
    change !== null
      ? `${change > 0 ? "+" : ""}${fmtPrice(change, { decimals: 2 })}`
      : null;

  const titleText = `${config.fullLabel} (${config.symbol})`;

  if (variant === "ticker") {
    const tickerClasses = `sp-ticker__item ${flashClass} ${className}`.trim();
    const content = (
      <>
        <span className="sp-index-card__label">{config.shortLabel}</span>
        <span className="sp-index-card__ltp sp-num">{ltpDisplay}</span>
        <span className={`sp-index-card__delta sp-num ${deltaClass}`}>
          {pctDisplay}
        </span>
      </>
    );

    if (!onSelect) {
      return (
        <div
          title={titleText}
          data-flash-seq={flashState.seq}
          className={tickerClasses}
        >
          {content}
        </div>
      );
    }

    return (
      <button
        type="button"
        tabIndex={tabIndex}
        onClick={() => onSelect(config.symbol)}
        title={titleText}
        data-flash-seq={flashState.seq}
        className={tickerClasses}
      >
        {content}
      </button>
    );
  }

  const cardClasses = `sp-index-card ${flashClass} ${className}`.trim();
  const cardContent = (
    <>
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
    </>
  );

  if (!onSelect) {
    return (
      <div
        title={titleText}
        data-flash-seq={flashState.seq}
        className={cardClasses}
      >
        {cardContent}
      </div>
    );
  }

  return (
    <button
      type="button"
      tabIndex={tabIndex}
      onClick={() => onSelect(config.symbol)}
      title={titleText}
      data-flash-seq={flashState.seq}
      className={cardClasses}
    >
      {cardContent}
    </button>
  );
});
