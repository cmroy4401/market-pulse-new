// src/CHART_PAGE/OI_WALL_HEATMAP.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/OI_WALL_HEATMAP.tsx — STEP 09 (FILE 14/19)
 * LIVE OPTION CHAIN OI & ΔOI STRIKE WALL HEATMAP (ZERO FAKE ORDERBOOK)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render authentic strike-level Call vs Put OI walls and Max Pain directly
 *   from `DATA_HUB` Option Chain (`loadSymbolOptionChain` +
 *   `subscribeOptionChainSymbol`), clearly distinguishing F&O instruments from
 *   non-F&O cash equities (zero fabricated L3 walls!).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `loadSymbolOptionChain`, `subscribeOptionChainSymbol`,
 *              `type OptionChainDeskBundle` from `../DATA_HUB`;
 *              `fmtNum`, `fmtPct` from `../SHARED_LIB`.
 *   - Exports: `OiWallHeatmapProps`, `OI_WALL_HEATMAP`.
 *   - State:   Local `bundle` + `loading` + `error` state per symbol.
 *
 * Connected Modules:
 *   - Upstream:   `src/DATA_HUB`, `src/SHARED_LIB`.
 *   - Downstream: `CHART_SIDE_PANEL.tsx`, `CHART_PAGE.tsx`.
 * ============================================================================
 */

import { memo, useEffect, useState } from "react";
import {
  getCachedOptionChainBundle,
  loadSymbolOptionChain,
  subscribeOptionChainSymbol,
  type OptionChainDeskBundle,
} from "../DATA_HUB";
import { fmtNum, fmtPct, fmtPrice } from "../SHARED_LIB";

export interface OiWallHeatmapProps {
  readonly symbol: string;
  readonly onBundleLoaded?: (bundle: OptionChainDeskBundle | null) => void;
}

export const OI_WALL_HEATMAP = memo(function OI_WALL_HEATMAP({
  symbol,
  onBundleLoaded,
}: OiWallHeatmapProps) {
  const [bundle, setBundle] = useState<OptionChainDeskBundle | null>(() =>
    getCachedOptionChainBundle(symbol),
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return;
    let cancelled = false;
    setError(null);

    const cached = getCachedOptionChainBundle(sym);
    if (cached) {
      setBundle(cached);
      onBundleLoaded?.(cached);
    } else {
      setLoading(true);
    }

    const syncFresh = async () => {
      try {
        const fresh = await loadSymbolOptionChain(sym);
        if (cancelled) return;
        setBundle(fresh);
        onBundleLoaded?.(fresh);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setBundle(null);
        onBundleLoaded?.(null);
        setError(
          err instanceof Error
            ? err.message
            : "No option chain available for this symbol.",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void syncFresh();
    const unsub = subscribeOptionChainSymbol(sym, () => {
      const next = getCachedOptionChainBundle(sym);
      if (next && !cancelled) {
        setBundle(next);
        onBundleLoaded?.(next);
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [symbol, onBundleLoaded]);

  if (loading && !bundle) {
    return (
      <div className="sp-chart-panel-empty">
        Loading live Option Chain OI walls for {symbol}…
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="sp-chart-panel-empty">
        <strong>No Option Chain</strong>
        <p>
          {error ??
            `${symbol} appears to be a cash-only equity. Live OI walls are shown for F&O indices and stocks only.`}
        </p>
      </div>
    );
  }

  const maxCallOi = Math.max(
    1,
    ...bundle.topCallWalls.map((w) => w.oi),
  );
  const maxPutOi = Math.max(
    1,
    ...bundle.topPutWalls.map((w) => w.oi),
  );
  const maxPain = bundle.analytics?.oiWalls.maxPain ?? null;
  const pcr = bundle.analytics?.pcr.oi ?? null;

  return (
    <div className="sp-chart-oi-wrap">
      <div className="sp-chart-oi-meta sp-chart-num">
        <div>
          <span className="sp-chart-meta-lbl">Expiry</span>
          <strong>{bundle.expiry}</strong>
        </div>
        <div>
          <span className="sp-chart-meta-lbl">Max Pain</span>
          <strong>{maxPain !== null ? fmtPrice(maxPain) : "—"}</strong>
        </div>
        <div>
          <span className="sp-chart-meta-lbl">PCR</span>
          <strong
            className={
              pcr !== null
                ? pcr >= 1.1
                  ? "sp-chart-pos"
                  : pcr <= 0.8
                    ? "sp-chart-neg"
                    : ""
                : ""
            }
          >
            {pcr !== null ? pcr.toFixed(2) : "—"}
          </strong>
        </div>
      </div>

      <section aria-label="Call OI resistance walls" className="sp-chart-oi-sec">
        <h4 className="sp-chart-oi-head sp-chart-neg">Call OI Walls (Resistance)</h4>
        {bundle.topCallWalls.length === 0 ? (
          <p className="sp-chart-muted">No call walls reported.</p>
        ) : (
          bundle.topCallWalls.map((wall) => (
            <div key={`ce-${wall.strike}`} className="sp-chart-oi-row sp-chart-num">
              <span className="sp-chart-oi-strike">{fmtPrice(wall.strike)}</span>
              <div className="sp-chart-oi-bar-bg">
                <div
                  className="sp-chart-oi-bar-call"
                  style={{ width: `${Math.round((wall.oi / maxCallOi) * 100)}%` }}
                />
              </div>
              <span className="sp-chart-oi-val">
                {fmtNum(wall.oi)}
                {wall.oiSharePct !== null ? ` (${fmtPct(wall.oiSharePct, { sign: "never" })})` : ""}
              </span>
            </div>
          ))
        )}
      </section>

      <section aria-label="Put OI support walls" className="sp-chart-oi-sec">
        <h4 className="sp-chart-oi-head sp-chart-pos">Put OI Walls (Support)</h4>
        {bundle.topPutWalls.length === 0 ? (
          <p className="sp-chart-muted">No put walls reported.</p>
        ) : (
          bundle.topPutWalls.map((wall) => (
            <div key={`pe-${wall.strike}`} className="sp-chart-oi-row sp-chart-num">
              <span className="sp-chart-oi-strike">{fmtPrice(wall.strike)}</span>
              <div className="sp-chart-oi-bar-bg">
                <div
                  className="sp-chart-oi-bar-put"
                  style={{ width: `${Math.round((wall.oi / maxPutOi) * 100)}%` }}
                />
              </div>
              <span className="sp-chart-oi-val">
                {fmtNum(wall.oi)}
                {wall.oiSharePct !== null ? ` (${fmtPct(wall.oiSharePct, { sign: "never" })})` : ""}
              </span>
            </div>
          ))
        )}
      </section>

      <p className="sp-chart-footnote">
        Source: Live Upstox Option Chain (zero synthetic/fake depth walls).
      </p>
    </div>
  );
});
