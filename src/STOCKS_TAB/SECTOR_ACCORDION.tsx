// src/STOCKS_TAB/SECTOR_ACCORDION.tsx
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/SECTOR_ACCORDION.tsx — STEP 08 (FILE 05/10)
 * EXPANDABLE SECTOR ACCORDION WITH LIVE BREADTH & 2-COLUMN SPLIT
 * ============================================================================
 *
 * Single Responsibility:
 *   Render one collapsible NSE sector card displaying canonical icon, sector
 *   name, constituent count, live index/mean % change, Adv/Dec breadth counts,
 *   and (when expanded or searching) its sorted Bullish / Bearish constituent
 *   stocks via `STOCK_ROW_CARD`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `ChevronDownIcon`, `fmtPct` from `../SHARED_LIB`;
 *              `SECTOR_ICON`, `getSectorToneClass`, `STOCK_ROW_CARD`.
 *   - Exports: `SECTOR_ACCORDION`, `SectorAccordionProps`.
 *   - State:   Stateless controlled accordion component.
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `SECTOR_ICONS.tsx`, `STOCK_ROW_CARD.tsx`,
 *                 `STOCKS_TYPES.ts`.
 *   - Downstream: `STOCKS_DESKTOP.tsx`, `STOCKS_MOBILE.tsx`.
 * ============================================================================
 */

import React from "react";
import { ChevronDownIcon, fmtPct } from "../SHARED_LIB";
import { SECTOR_ICON, getSectorToneClass } from "./SECTOR_ICONS";
import { STOCK_ROW_CARD } from "./STOCK_ROW_CARD";
import type { SectorGroupView } from "./STOCKS_TYPES";

export interface SectorAccordionProps {
  readonly group: SectorGroupView;
  readonly expanded: boolean;
  readonly onToggle: (slug: string) => void;
  readonly onOpenChart?: (symbol: string) => void;
}

export const SECTOR_ACCORDION: React.FC<SectorAccordionProps> = React.memo(
  ({ group, expanded, onToggle, onOpenChart }) => {
    const toneClass = getSectorToneClass(group.indexChangePct);
    const panelId = `sp-stocks-panel-${group.slug}`;
    const hasLiveBreadth = group.advances > 0 || group.declines > 0 || group.unchanged > 0;
    const chgText =
      group.indexChangePct !== null
        ? fmtPct(group.indexChangePct, { sign: "exceptZero" })
        : "—";

    return (
      <article
        className={`sp-stocks-accordion ${expanded ? "is-open" : ""}`}
        aria-label={group.sector}
      >
        <button
          type="button"
          className="sp-stocks-acc-head"
          onClick={() => onToggle(group.slug)}
          aria-expanded={expanded}
          aria-controls={panelId}
        >
          <span className="sp-stocks-acc-left">
            <span className={`sp-stocks-acc-icon ${toneClass}`}>
              <SECTOR_ICON slug={group.slug} size={14} />
            </span>
            <span className="sp-stocks-acc-titles">
              <span className="sp-stocks-acc-name">{group.sector}</span>
              <span className="sp-stocks-acc-meta sp-stocks-num">
                {group.totalStocks} stocks · {group.indexSymbol}
              </span>
            </span>
          </span>

          <span className="sp-stocks-acc-right sp-stocks-num">
            <span className={`sp-stocks-acc-chg ${toneClass}`}>{chgText}</span>
            <span className="sp-stocks-acc-ad">
              {hasLiveBreadth ? (
                <>
                  <span className="sp-stocks-pos">{group.advances}↑</span>
                  <span className="sp-stocks-neg">{group.declines}↓</span>
                </>
              ) : (
                <span className="sp-stocks-muted">—↑ —↓</span>
              )}
            </span>
            <ChevronDownIcon
              size={16}
              aria-hidden="true"
              className={`sp-stocks-acc-chev ${expanded ? "is-open" : ""}`}
            />
          </span>
        </button>

        {expanded && (
          <div id={panelId} className="sp-stocks-acc-body">
            <div className="sp-stocks-split-grid">
              <div className="sp-stocks-col">
                <div className="sp-stocks-col-head">
                  <span className="sp-stocks-pos">
                    Advancing / Flat ({group.gainers.length})
                  </span>
                </div>
                {group.gainers.length === 0 ? (
                  <div className="sp-stocks-col-empty">
                    No advancing stocks in this view.
                  </div>
                ) : (
                  <div className="sp-stocks-rows">
                    {group.gainers.map((s) => (
                      <STOCK_ROW_CARD
                        key={s.symbol}
                        stock={s}
                        side="gain"
                        onOpenChart={onOpenChart}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="sp-stocks-col">
                <div className="sp-stocks-col-head">
                  <span className="sp-stocks-neg">
                    Declining ({group.losers.length})
                  </span>
                </div>
                {group.losers.length === 0 ? (
                  <div className="sp-stocks-col-empty">
                    No declining stocks in this view.
                  </div>
                ) : (
                  <div className="sp-stocks-rows">
                    {group.losers.map((s) => (
                      <STOCK_ROW_CARD
                        key={s.symbol}
                        stock={s}
                        side="loss"
                        onOpenChart={onOpenChart}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </article>
    );
  },
);

SECTOR_ACCORDION.displayName = "SECTOR_ACCORDION";
