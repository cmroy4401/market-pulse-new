// src/CHART_PAGE/CHART_TOP_BAR.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CHART_TOP_BAR.tsx — STEP 09 (FILE 16/19)
 * SYMBOL PICKER, TIMEFRAME PILLS, 1|2 SPLIT VIEW & 1-CLICK "SCAN CHART" BAR
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the compact top chart toolbar for the active pane:
 *     - Live symbol combobox autocomplete (`searchUnderlyings` + `StockLogoBadge`)
 *     - Timeframe selector pills (`1m | 3m | 5m | 15m | 30m | 1H | 4H | 1D | 1W`)
 *     - Prominent 1-click **`Scan Chart`** button (NSBOT-style BOS/CHoCH/OB/FVG + R:R)
 *     - `1 | 2` Split View toggle + Replay toggle + Side Panel toggle + Fit/Shot
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `../SHARED_LIB` (`Button`, `CapsuleSegmented`, `SearchIcon`,
 *              `StockLogoBadge`, `searchUnderlyings`, `useOutsideDismiss`).
 *   - Exports: `ChartTopBarProps`, `CHART_TOP_BAR`.
 *   - State:   Local symbol search query & combobox open state.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `./CHART_TYPES`.
 *   - Downstream: `CHART_PAGE.tsx`.
 * ============================================================================
 */

import { memo, useMemo, useRef, useState } from "react";
import {
  CapsuleSegmented,
  SearchIcon,
  SlidersIcon,
  StockLogoBadge,
  searchUnderlyings,
  useOutsideDismiss,
  type CapsuleSegmentedOption,
  type Underlying,
} from "../SHARED_LIB";
import {
  CHART_TIMEFRAME_SPECS,
  type ChartSplitMode,
  type ChartTimeframe,
} from "./CHART_TYPES";

export interface ChartTopBarProps {
  readonly activeSymbol: string;
  readonly activeTimeframe: ChartTimeframe;
  readonly splitMode: ChartSplitMode;
  readonly syncSymbol: boolean;
  readonly smcScanActive: boolean;
  readonly replayEnabled: boolean;
  readonly drawToolsOpen: boolean;
  readonly sidePanelOpen: boolean;
  readonly isLoading: boolean;
  readonly onChangeSymbol: (symbol: string) => void;
  readonly onChangeTimeframe: (tf: ChartTimeframe) => void;
  readonly onChangeSplitMode: (mode: ChartSplitMode) => void;
  readonly onToggleSyncSymbol: () => void;
  readonly onScanChart: () => void;
  readonly onToggleReplay: () => void;
  readonly onToggleDrawTools: () => void;
  readonly onToggleSidePanel: () => void;
}

const SPLIT_OPTIONS: readonly CapsuleSegmentedOption<"1" | "2">[] =
  Object.freeze([
    { value: "1", label: "1" },
    { value: "2", label: "2" },
  ]);

export const CHART_TOP_BAR = memo(function CHART_TOP_BAR({
  activeSymbol,
  activeTimeframe,
  splitMode,
  syncSymbol,
  smcScanActive,
  replayEnabled,
  drawToolsOpen,
  sidePanelOpen,
  onChangeSymbol,
  onChangeTimeframe,
  onChangeSplitMode,
  onToggleSyncSymbol,
  onScanChart,
  onToggleReplay,
  onToggleDrawTools,
  onToggleSidePanel,
}: ChartTopBarProps) {
  const [query, setQuery] = useState<string>("");
  const [open, setOpen] = useState<boolean>(false);
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useOutsideDismiss(open, boxRef, () => {
    setOpen(false);
    setActiveIdx(-1);
  });

  const matches = useMemo<readonly Underlying[]>(() => {
    if (!open) return [];
    return searchUnderlyings(query, undefined, { limit: 10 });
  }, [open, query]);

  const commitSymbol = (sym: string) => {
    onChangeSymbol(sym.toUpperCase());
    setQuery("");
    setOpen(false);
    setActiveIdx(-1);
  };

  return (
    <div className="sp-chart-topbar">
      {/* Symbol Search Combobox */}
      <div ref={boxRef} className="sp-chart-sym-picker">
        <button
          type="button"
          className="sp-chart-sym-trigger"
          aria-expanded={open}
          aria-haspopup="listbox"
          onClick={() => {
            setOpen((prev) => !prev);
            setActiveIdx(-1);
          }}
        >
          <StockLogoBadge symbol={activeSymbol} size="xs" decorative={true} />
          <span className="sp-chart-sym-label">{activeSymbol}</span>
          <SearchIcon size={13} />
        </button>

        {open ? (
          <div className="sp-chart-sym-dropdown">
            <input
              type="text"
              autoFocus={true}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={matches.length > 0}
              aria-controls="sp-chart-sym-listbox"
              placeholder="Search NIFTY, BANKNIFTY, INOXWIND..."
              className="sp-chart-sym-input"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value.toUpperCase());
                setActiveIdx(-1);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setOpen(false);
                } else if (e.key === "ArrowDown" && matches.length > 0) {
                  e.preventDefault();
                  setActiveIdx((prev) => (prev + 1) % matches.length);
                } else if (e.key === "ArrowUp" && matches.length > 0) {
                  e.preventDefault();
                  setActiveIdx((prev) =>
                    prev <= 0 ? matches.length - 1 : prev - 1,
                  );
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const chosen =
                    activeIdx >= 0 ? matches[activeIdx]?.symbol : query.trim();
                  if (chosen) commitSymbol(chosen);
                }
              }}
            />
            <ul
              id="sp-chart-sym-listbox"
              role="listbox"
              aria-label="Matching stocks and indices"
              className="sp-chart-sym-list"
            >
              {matches.length === 0 ? (
                <li className="sp-chart-sym-empty">No matching symbol</li>
              ) : (
                matches.map((item, idx) => (
                  <li key={item.apiKey}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={
                        activeIdx === idx || item.symbol === activeSymbol
                      }
                      className={`sp-chart-sym-option${
                        activeIdx === idx ? " is-active" : ""
                      }`}
                      onClick={() => commitSymbol(item.symbol)}
                    >
                      <StockLogoBadge
                        symbol={item.symbol}
                        size="xs"
                        decorative={true}
                      />
                      <span className="sp-chart-sym-opt-code">{item.symbol}</span>
                      <span className="sp-chart-sym-opt-name">{item.name}</span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        ) : null}
      </div>

      {/* Timeframe Pills */}
      <div
        className="sp-chart-tf-strip"
        role="group"
        aria-label="Chart timeframe selector"
      >
        {CHART_TIMEFRAME_SPECS.map((spec) => {
          const active = spec.tf === activeTimeframe;
          return (
            <button
              key={spec.tf}
              type="button"
              aria-pressed={active}
              className={`sp-chart-tf-btn${active ? " is-active" : ""}`}
              onClick={() => onChangeTimeframe(spec.tf)}
            >
              {spec.label}
            </button>
          );
        })}
      </div>

      {/* Compact Actions: Draw Tools + Scan + Replay + Split + Panel */}
      <div className="sp-chart-top-actions">
        <button
          type="button"
          title="Drawing tools"
          aria-label="Toggle drawing tools"
          aria-pressed={drawToolsOpen}
          className={`sp-chart-tf-btn sp-chart-icon-btn${drawToolsOpen ? " is-active" : ""}`}
          onClick={onToggleDrawTools}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 18 18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12.5 3.5l2 2L6.5 13.5 3.5 14.5l1-3z" />
          </svg>
        </button>

        <button
          type="button"
          className={`sp-chart-tf-btn${smcScanActive ? " is-active" : ""}`}
          aria-pressed={smcScanActive}
          onClick={onScanChart}
          title="Run SMC Scan"
        >
          {smcScanActive ? "SMC" : "Scan"}
        </button>

        <button
          type="button"
          className={`sp-chart-tf-btn${replayEnabled ? " is-active" : ""}`}
          aria-pressed={replayEnabled}
          onClick={onToggleReplay}
          title="Replay candles"
        >
          Replay
        </button>

        <div className="sp-chart-split-wrap">
          <CapsuleSegmented
            options={SPLIT_OPTIONS}
            value={String(splitMode) as "1" | "2"}
            onChange={(val) => onChangeSplitMode(val === "2" ? 2 : 1)}
            size="XS"
            role="radiogroup"
            ariaLabel="Chart pane split mode"
          />
          {splitMode === 2 ? (
            <button
              type="button"
              aria-pressed={syncSymbol}
              title="Sync symbol across both chart panes"
              className={`sp-chart-tf-btn${syncSymbol ? " is-active" : ""}`}
              onClick={onToggleSyncSymbol}
            >
              Sync
            </button>
          ) : null}
        </div>

        <button
          type="button"
          title={sidePanelOpen ? "Hide chart panel" : "Show chart panel"}
          aria-label={sidePanelOpen ? "Hide chart panel" : "Show chart panel"}
          aria-pressed={sidePanelOpen}
          className={`sp-chart-tf-btn sp-chart-icon-btn${sidePanelOpen ? " is-active" : ""}`}
          onClick={onToggleSidePanel}
        >
          <SlidersIcon size={13} />
        </button>
      </div>
    </div>
  );
});
