// src/CHART_PAGE/CHART_SIDE_PANEL.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/CHART_SIDE_PANEL.tsx — STEP 09 (FILE 15/19)
 * RESPONSIVE SIDE PANEL (DESKTOP) / BOTTOM-SHEET DRAWER (MOBILE)
 * ============================================================================
 *
 * Single Responsibility:
 *   Expose 5 crisp tabs via `CapsuleSegmented` (`SIGNAL | SMC | OVERLAYS | OI | INDICATORS`):
 *     - `SIGNAL`: Active #1 Red/Green R:R Box card (`Strategy Engine` vs `SMC Scan`)
 *     - `SMC`:    NSBOT-style Scan Chart summary (BOS/CHoCH, Bull/Bear OB & FVG counts)
 *     - `OVERLAYS`: Toggle GEX, VP, TPO, Signal Box, SMC, Hide Mitigated, OI, Journal, CVD
 *     - `OI`:     Live `OI_WALL_HEATMAP`
 *     - `INDICATORS`: Built-in KLineChart v10 main & sub-pane indicator toggles
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `../SHARED_LIB` (`Button`, `CapsuleSegmented`, `CloseIcon`,
 *              `fmtPct`, `fmtPrice`, `fmtR`, `useDialog`, `useIsMobile`,
 *              `useOutsideDismiss`).
 *   - Exports: `ChartSidePanelProps`, `CHART_SIDE_PANEL`.
 *   - State:   Local `tab` (`ChartSideTab`).
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `./OI_WALL_HEATMAP`, `./CHART_TYPES`.
 *   - Downstream: `CHART_PAGE.tsx`.
 * ============================================================================
 */

import { memo, useRef, useState } from "react";
import type { OptionChainDeskBundle } from "../DATA_HUB";
import {
  Button,
  CapsuleSegmented,
  CloseIcon,
  fmtPrice,
  fmtR,
  useDialog,
  useIsMobile,
  useOutsideDismiss,
  type CapsuleSegmentedOption,
} from "../SHARED_LIB";
import {
  BUILTIN_MAIN_INDICATORS,
  BUILTIN_SUB_INDICATORS,
  type ActiveRrBox,
  type ChartOverlayToggles,
  type ChartSideTab,
  type ChartStrategyEvalResult,
  type CvdSeriesResult,
  type SmcScanResult,
} from "./CHART_TYPES";
import { OI_WALL_HEATMAP } from "./OI_WALL_HEATMAP";

export interface ChartSidePanelProps {
  readonly open: boolean;
  readonly symbol: string;
  readonly overlays: ChartOverlayToggles;
  readonly activeIndicators: readonly string[];
  readonly strategyEval: ChartStrategyEvalResult;
  readonly smcScan: SmcScanResult | null;
  readonly activeRrBox: ActiveRrBox | null;
  readonly cvdResult: CvdSeriesResult;
  readonly savedDrawingCount: number;
  readonly onClose: () => void;
  readonly onToggleOverlay: (key: keyof ChartOverlayToggles) => void;
  readonly onToggleIndicator: (name: string) => void;
  readonly onRunSmcScan: () => void;
  readonly onClearSmcScan: () => void;
  readonly onOiBundleLoaded?: (bundle: OptionChainDeskBundle | null) => void;
}

const SIDE_TAB_OPTIONS: readonly CapsuleSegmentedOption<ChartSideTab>[] =
  Object.freeze([
    { value: "SIGNAL", label: "Signal" },
    { value: "SMC", label: "SMC" },
    { value: "OVERLAYS", label: "Layers" },
    { value: "OI", label: "OI" },
    { value: "INDICATORS", label: "Ind" },
  ]);

const OVERLAY_ITEMS: readonly {
  readonly key: keyof ChartOverlayToggles;
  readonly label: string;
  readonly hint: string;
}[] = Object.freeze([
  { key: "gex", label: "Dealer GEX Levels", hint: "Zero-Gamma Flip & Call/Put walls" },
  { key: "volumeProfile", label: "Volume Profile", hint: "POC / VAH / VAL (box-free)" },
  { key: "tpo", label: "Market Profile TPO", hint: "TPO POC & Initial Balance" },
  { key: "signalBox", label: "Active #1 R:R Box", hint: "Single highest-ranked setup (RR ≥ 1.5)" },
  { key: "smcScan", label: "SMC Auto-Structure", hint: "BOS / CHoCH / Bull-Bear OB & FVG" },
  { key: "hideMitigatedSmc", label: "Hide Mitigated SMC", hint: "Show only fresh OB & open FVG" },
  { key: "oiWalls", label: "OI Wall Price Lines", hint: "Plot Call/Put OI walls on chart" },
  { key: "journalMarkers", label: "Journal Markers", hint: "Trade Entry/Exit/SL from Profile" },
  { key: "cvdPane", label: "Est. CVD Strip", hint: "OHLCV-estimated bar delta summary" },
]);

export const CHART_SIDE_PANEL = memo(function CHART_SIDE_PANEL({
  open,
  symbol,
  overlays,
  activeIndicators,
  strategyEval,
  smcScan,
  activeRrBox,
  cvdResult,
  savedDrawingCount,
  onClose,
  onToggleOverlay,
  onToggleIndicator,
  onRunSmcScan,
  onClearSmcScan,
  onOiBundleLoaded,
}: ChartSidePanelProps) {
  const isMobile = useIsMobile();
  const [tab, setTab] = useState<ChartSideTab>("SIGNAL");
  const panelRef = useRef<HTMLDivElement | null>(null);

  useDialog(open && isMobile, onClose, {
    ref: panelRef,
    lockScroll: isMobile,
    closeOnEscape: true,
  });

  useOutsideDismiss(open && isMobile, panelRef, () => {
    onClose();
  });

  if (!open) return null;

  const content = (
    <div
      ref={panelRef}
      className={`sp-chart-side-panel${isMobile ? " is-sheet" : ""}`}
      role={isMobile ? "dialog" : "complementary"}
      aria-modal={isMobile ? true : undefined}
      aria-label={`Chart tools and analytics for ${symbol}`}
    >
      <header className="sp-chart-side-head">
        <div>
          <h3 className="sp-chart-side-title">{symbol}</h3>
          <span className="sp-chart-muted sp-chart-num">
            {strategyEval.regime} • {savedDrawingCount} saved drawing{savedDrawingCount === 1 ? "" : "s"}
          </span>
        </div>
        <Button
          size="XS"
          intent="tertiary"
          iconOnly={true}
          aria-label="Close chart panel"
          onClick={onClose}
          leadingIcon={<CloseIcon size={14} />}
        />
      </header>

      <div className="sp-chart-side-tabs">
        <CapsuleSegmented
          options={SIDE_TAB_OPTIONS}
          value={tab}
          onChange={setTab}
          size="XS"
          role="radiogroup"
          ariaLabel="Chart side panel sections"
        />
      </div>

      <div className="sp-chart-side-body">
        {tab === "SIGNAL" ? (
          <div className="sp-chart-stack">
            {activeRrBox ? (
              <div
                className={`sp-chart-signal-card ${
                  activeRrBox.side === "LONG" ? "is-long" : "is-short"
                }`}
              >
                <div className="sp-chart-signal-top">
                  <span className="sp-chart-badge">
                    {activeRrBox.source === "SMC_SCAN"
                      ? "SMC Scan Box"
                      : "Strategy Engine #1"}
                  </span>
                  <strong
                    className={
                      activeRrBox.side === "LONG" ? "sp-chart-pos" : "sp-chart-neg"
                    }
                  >
                    {activeRrBox.side}
                  </strong>
                </div>
                <div className="sp-chart-signal-name">{activeRrBox.title}</div>
                <div className="sp-chart-signal-grid sp-chart-num">
                  <div>
                    <span>Entry</span>
                    <strong>{fmtPrice(activeRrBox.entry)}</strong>
                  </div>
                  <div>
                    <span>Stop Loss</span>
                    <strong className="sp-chart-neg">
                      {fmtPrice(activeRrBox.protectedSl)}
                    </strong>
                  </div>
                  <div>
                    <span>Target 1</span>
                    <strong className="sp-chart-pos">
                      {fmtPrice(activeRrBox.target1)}
                    </strong>
                  </div>
                  <div>
                    <span>R:R</span>
                    <strong>1 : {activeRrBox.rr.toFixed(2)}</strong>
                  </div>
                </div>
                {activeRrBox.target2 !== undefined ? (
                  <div className="sp-chart-muted sp-chart-num">
                    Target 2: {fmtPrice(activeRrBox.target2)}
                    {activeRrBox.confidence !== undefined
                      ? ` • Score ${Math.round(activeRrBox.confidence)}`
                      : ""}
                  </div>
                ) : null}
                {activeRrBox.reasons.length > 0 ? (
                  <ul className="sp-chart-reason-list">
                    {activeRrBox.reasons.map((r, idx) => (
                      <li key={`${idx}-${r}`}>{r}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <div className="sp-chart-panel-empty">
                <strong>No Active R:R Box</strong>
                <p>
                  Evaluated {strategyEval.evaluatedCount} strategies. No setup
                  currently clears minimum structural R:R (≥ 1.5). Try clicking{" "}
                  <strong>Scan Chart</strong> for SMC BOS/CHoCH/OB/FVG structure.
                </p>
              </div>
            )}

            {strategyEval.primarySignal ? (
              <div className="sp-chart-mini-note sp-chart-num">
                Primary strategy R:{" "}
                <strong>{fmtR(strategyEval.primarySignal.rr)}</strong> • Runners-up:{" "}
                {strategyEval.runnerUpCount}
              </div>
            ) : null}

            {overlays.cvdPane ? (
              <div className="sp-chart-cvd-box">
                <div className="sp-chart-signal-top">
                  <strong>Cumulative Delta</strong>
                  <span className="sp-chart-badge">{cvdResult.label}</span>
                </div>
                {cvdResult.available ? (
                  <div className="sp-chart-signal-grid sp-chart-num">
                    <div>
                      <span>Last Bar Δ</span>
                      <strong
                        className={
                          (cvdResult.latestDelta ?? 0) >= 0
                            ? "sp-chart-pos"
                            : "sp-chart-neg"
                        }
                      >
                        {cvdResult.latestDelta ?? 0}
                      </strong>
                    </div>
                    <div>
                      <span>CVD</span>
                      <strong
                        className={
                          (cvdResult.latestCvd ?? 0) >= 0
                            ? "sp-chart-pos"
                            : "sp-chart-neg"
                        }
                      >
                        {cvdResult.latestCvd ?? 0}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <p className="sp-chart-muted">{cvdResult.reason}</p>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === "SMC" ? (
          <div className="sp-chart-stack">
            <div className="sp-chart-smc-actions">
              <Button size="SM" intent="primary" onClick={onRunSmcScan}>
                Scan Chart
              </Button>
              {overlays.smcScan ? (
                <Button size="SM" intent="secondary" onClick={onClearSmcScan}>
                  Clear Scan
                </Button>
              ) : null}
            </div>

            {smcScan ? (
              <div className="sp-chart-smc-grid sp-chart-num">
                <div className="sp-chart-stat-box">
                  <span>Bias</span>
                  <strong
                    className={
                      smcScan.summary.trendBias === "BULL"
                        ? "sp-chart-pos"
                        : smcScan.summary.trendBias === "BEAR"
                          ? "sp-chart-neg"
                          : ""
                    }
                  >
                    {smcScan.summary.trendBias}
                  </strong>
                </div>
                <div className="sp-chart-stat-box">
                  <span>BOS / CHoCH</span>
                  <strong>
                    {smcScan.summary.bosCount} / {smcScan.summary.chochCount}
                  </strong>
                </div>
                <div className="sp-chart-stat-box">
                  <span>Bull / Bear OB</span>
                  <strong>
                    <span className="sp-chart-pos">
                      {smcScan.summary.activeBullObCount}
                    </span>{" "}
                    /{" "}
                    <span className="sp-chart-neg">
                      {smcScan.summary.activeBearObCount}
                    </span>
                  </strong>
                </div>
                <div className="sp-chart-stat-box">
                  <span>Bull / Bear FVG</span>
                  <strong>
                    <span className="sp-chart-pos">
                      {smcScan.summary.activeBullFvgCount}
                    </span>{" "}
                    /{" "}
                    <span className="sp-chart-neg">
                      {smcScan.summary.activeBearFvgCount}
                    </span>
                  </strong>
                </div>
              </div>
            ) : (
              <div className="sp-chart-panel-empty">
                <p>
                  Click <strong>Scan Chart</strong> to auto-detect causal BOS,
                  CHoCH, Bull/Bear Order Blocks, Bull/Bear FVGs, and draw the #1
                  Red/Green R:R Box.
                </p>
              </div>
            )}

            <label className="sp-chart-toggle-row">
              <input
                type="checkbox"
                checked={overlays.hideMitigatedSmc}
                onChange={() => onToggleOverlay("hideMitigatedSmc")}
              />
              <span>Hide mitigated / filled zones</span>
            </label>

            {smcScan?.summary.lastEvent ? (
              <div className="sp-chart-mini-note sp-chart-num">
                Latest:{" "}
                <strong>
                  {smcScan.summary.lastEvent.side}{" "}
                  {smcScan.summary.lastEvent.kind}
                </strong>{" "}
                @ {fmtPrice(smcScan.summary.lastEvent.level)}
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === "OVERLAYS" ? (
          <div className="sp-chart-stack">
            {OVERLAY_ITEMS.map((item) => (
              <label key={item.key} className="sp-chart-toggle-row">
                <input
                  type="checkbox"
                  checked={overlays[item.key]}
                  onChange={() => onToggleOverlay(item.key)}
                />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
              </label>
            ))}
          </div>
        ) : null}

        {tab === "OI" ? (
          <OI_WALL_HEATMAP
            symbol={symbol}
            onBundleLoaded={onOiBundleLoaded}
          />
        ) : null}

        {tab === "INDICATORS" ? (
          <div className="sp-chart-stack">
            <h4 className="sp-chart-ind-group">Main Pane Overlays</h4>
            <div className="sp-chart-ind-chips">
              {BUILTIN_MAIN_INDICATORS.map((name) => {
                const active = activeIndicators.includes(name);
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={active}
                    className={`sp-chart-chip${active ? " is-active" : ""}`}
                    onClick={() => onToggleIndicator(name)}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
            <h4 className="sp-chart-ind-group">Sub-Pane Oscillators</h4>
            <div className="sp-chart-ind-chips">
              {BUILTIN_SUB_INDICATORS.map((name) => {
                const active = activeIndicators.includes(name);
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={active}
                    className={`sp-chart-chip${active ? " is-active" : ""}`}
                    onClick={() => onToggleIndicator(name)}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );

  if (isMobile) {
    return (
      <div className="sp-chart-sheet-backdrop" role="presentation">
        {content}
      </div>
    );
  }

  return content;
});
