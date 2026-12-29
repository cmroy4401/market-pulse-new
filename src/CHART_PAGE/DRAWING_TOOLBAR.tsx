// src/CHART_PAGE/DRAWING_TOOLBAR.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/DRAWING_TOOLBAR.tsx — STEP 09 (FILE 12/19)
 * BUILT-IN KLINECHART DRAWING TOOL RAIL WITH PER-SYMBOL PERSISTENCE CONTROLS
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide a clean vertical (desktop) / scrollable horizontal (mobile) rail
 *   wrapping KLineChart v10.1.2 built-in drawing tools, magnet mode toggle,
 *   saved drawing counter for the active symbol, and 2-step inline Clear
 *   Drawings confirmation (zero `window.confirm`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `klinecharts` `OverlayMode`; `Button` & icons from
 *              `../SHARED_LIB`.
 *   - Exports: `DrawingToolDef`, `BUILTIN_DRAWING_TOOLS`,
 *              `DrawingToolbarProps`, `DRAWING_TOOLBAR`.
 *   - State:   Local `confirmClear` boolean for 2-step delete confirmation.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`.
 *   - Downstream: `CHART_PAGE.tsx`.
 * ============================================================================
 */

import { memo, useState } from "react";
import type { OverlayMode } from "klinecharts";
import { Button, CloseIcon } from "../SHARED_LIB";

export interface DrawingToolDef {
  readonly name: string;
  readonly shortLabel: string;
  readonly title: string;
}

export const BUILTIN_DRAWING_TOOLS: readonly DrawingToolDef[] = Object.freeze([
  { name: "segment", shortLabel: "TL", title: "Trend Line (Segment)" },
  { name: "rayLine", shortLabel: "Ray", title: "Ray Line" },
  { name: "straightLine", shortLabel: "Line", title: "Extended Straight Line" },
  { name: "horizontalStraightLine", shortLabel: "H", title: "Horizontal S/R Line" },
  { name: "horizontalRayLine", shortLabel: "HR", title: "Horizontal Ray" },
  { name: "verticalStraightLine", shortLabel: "V", title: "Vertical Time Line" },
  { name: "parallelStraightLine", shortLabel: "∥", title: "Parallel Channel" },
  { name: "priceChannelLine", shortLabel: "Ch", title: "Price Channel" },
  { name: "fibonacciLine", shortLabel: "Fib", title: "Fibonacci Retracement" },
  { name: "priceLine", shortLabel: "₹", title: "Price Label Line" },
  { name: "brush", shortLabel: "✎", title: "Freehand Brush" },
  { name: "simpleAnnotation", shortLabel: "T", title: "Text Annotation" },
]);

export interface DrawingToolbarProps {
  readonly symbol: string;
  readonly activeTool: string | null;
  readonly magnetMode: OverlayMode;
  readonly savedCount: number;
  readonly onSelectTool: (toolName: string) => void;
  readonly onCancelTool: () => void;
  readonly onCycleMagnet: () => void;
  readonly onClearSymbolDrawings: () => void;
  readonly className?: string;
}

export const DRAWING_TOOLBAR = memo(function DRAWING_TOOLBAR({
  symbol,
  activeTool,
  magnetMode,
  savedCount,
  onSelectTool,
  onCancelTool,
  onCycleMagnet,
  onClearSymbolDrawings,
  className = "",
}: DrawingToolbarProps) {
  const [confirmClear, setConfirmClear] = useState<boolean>(false);

  const magnetLabel =
    magnetMode === "strong_magnet"
      ? "M++"
      : magnetMode === "weak_magnet"
        ? "M+"
        : "M";

  return (
    <aside
      aria-label={`Drawing tools for ${symbol}`}
      className={`sp-chart-draw-rail ${className}`.trim()}
    >
      <div className="sp-chart-draw-group">
        {BUILTIN_DRAWING_TOOLS.map((tool) => {
          const isActive = activeTool === tool.name;
          return (
            <button
              key={tool.name}
              type="button"
              title={tool.title}
              aria-label={tool.title}
              aria-pressed={isActive}
              className={`sp-chart-draw-btn${isActive ? " is-active" : ""}`}
              onClick={() => (isActive ? onCancelTool() : onSelectTool(tool.name))}
            >
              {tool.shortLabel}
            </button>
          );
        })}
      </div>

      <div className="sp-chart-draw-divider" aria-hidden="true" />

      <div className="sp-chart-draw-group">
        <button
          type="button"
          title={`Magnet mode: ${magnetMode.replace("_", " ")} (click to cycle)`}
          aria-label={`Magnet mode ${magnetMode}`}
          aria-pressed={magnetMode !== "normal"}
          className={`sp-chart-draw-btn${magnetMode !== "normal" ? " is-active" : ""}`}
          onClick={onCycleMagnet}
        >
          {magnetLabel}
        </button>

        <span
          className="sp-chart-draw-count sp-chart-num"
          title={`${savedCount} saved drawing(s) permanently stored for ${symbol}`}
        >
          {savedCount}
        </span>

        {savedCount > 0 ? (
          confirmClear ? (
            <div className="sp-chart-draw-confirm">
              <Button
                size="XS"
                intent="critical"
                aria-label={`Confirm delete all drawings for ${symbol}`}
                onClick={() => {
                  onClearSymbolDrawings();
                  setConfirmClear(false);
                }}
              >
                Del
              </Button>
              <Button
                size="XS"
                intent="secondary"
                iconOnly={true}
                aria-label="Cancel clear drawings"
                onClick={() => setConfirmClear(false)}
                leadingIcon={<CloseIcon size={12} />}
              />
            </div>
          ) : (
            <button
              type="button"
              title={`Clear all saved drawings for ${symbol}`}
              aria-label={`Clear all saved drawings for ${symbol}`}
              className="sp-chart-draw-btn sp-chart-draw-btn--danger"
              onClick={() => setConfirmClear(true)}
            >
              ✕
            </button>
          )
        ) : null}
      </div>
    </aside>
  );
});
