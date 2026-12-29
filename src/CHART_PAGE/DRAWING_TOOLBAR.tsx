// src/CHART_PAGE/DRAWING_TOOLBAR.tsx
/**
 * ============================================================================
 * FILE: src/CHART_PAGE/DRAWING_TOOLBAR.tsx — STEP 09 (FILE 12/19)
 * TRADINGVIEW-STYLE SVG DRAWING TOOL RAIL (PER-SYMBOL PERSISTENT)
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide a clean vertical (desktop) / scrollable horizontal (mobile) rail
 *   wrapping KLineChart v10.1.2 built-in drawing tools with crisp 16×16
 *   TradingView-style inline SVG icons, magnet mode toggle, saved drawing
 *   counter for the active symbol, and 2-step inline Clear confirmation.
 * ============================================================================
 */

import { memo, useState, type ReactNode } from "react";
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

function renderToolIcon(name: string): ReactNode {
  const common = {
    width: 15,
    height: 15,
    viewBox: "0 0 18 18",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  switch (name) {
    case "segment":
      return (
        <svg {...common}>
          <line x1="3.5" y1="14.5" x2="14.5" y2="3.5" />
          <circle cx="3.5" cy="14.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="14.5" cy="3.5" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case "rayLine":
      return (
        <svg {...common}>
          <line x1="3" y1="14.5" x2="15.5" y2="2.5" />
          <circle cx="3.5" cy="14" r="1.4" fill="currentColor" stroke="none" />
          <polyline points="11.5,2.5 15.5,2.5 15.5,6.5" />
        </svg>
      );
    case "straightLine":
      return (
        <svg {...common}>
          <line x1="2" y1="15.5" x2="16" y2="2.5" />
          <circle cx="6.5" cy="11.3" r="1.3" fill="currentColor" stroke="none" />
          <circle cx="11.5" cy="6.7" r="1.3" fill="currentColor" stroke="none" />
        </svg>
      );
    case "horizontalStraightLine":
      return (
        <svg {...common}>
          <line x1="2" y1="9" x2="16" y2="9" />
          <circle cx="9" cy="9" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case "horizontalRayLine":
      return (
        <svg {...common}>
          <circle cx="4" cy="9" r="1.4" fill="currentColor" stroke="none" />
          <line x1="4" y1="9" x2="16" y2="9" />
          <polyline points="13,6.5 16,9 13,11.5" />
        </svg>
      );
    case "verticalStraightLine":
      return (
        <svg {...common}>
          <line x1="9" y1="2" x2="9" y2="16" />
          <circle cx="9" cy="9" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case "parallelStraightLine":
      return (
        <svg {...common}>
          <line x1="2.5" y1="11.5" x2="13.5" y2="3" />
          <line x1="4.5" y1="15" x2="15.5" y2="6.5" />
        </svg>
      );
    case "priceChannelLine":
      return (
        <svg {...common}>
          <line x1="2.5" y1="10.5" x2="13.5" y2="3" strokeDasharray="2 2" />
          <line x1="4.5" y1="15" x2="15.5" y2="7.5" />
          <line x1="2.5" y1="10.5" x2="4.5" y2="15" opacity="0.5" />
          <line x1="13.5" y1="3" x2="15.5" y2="7.5" opacity="0.5" />
        </svg>
      );
    case "fibonacciLine":
      return (
        <svg {...common}>
          <line x1="2.5" y1="3.5" x2="15.5" y2="3.5" />
          <line x1="2.5" y1="7.2" x2="15.5" y2="7.2" strokeDasharray="2 1.5" />
          <line x1="2.5" y1="10.8" x2="15.5" y2="10.8" strokeDasharray="2 1.5" />
          <line x1="2.5" y1="14.5" x2="15.5" y2="14.5" />
        </svg>
      );
    case "priceLine":
      return (
        <svg {...common}>
          <path d="M3 9h7l4.5-3.5v7L10 9" />
          <circle cx="11.5" cy="9" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case "brush":
      return (
        <svg {...common}>
          <path d="M12.5 3.5l2 2L6.5 13.5 3.5 14.5l1-3z" />
        </svg>
      );
    case "simpleAnnotation":
      return (
        <svg {...common}>
          <line x1="4" y1="4" x2="14" y2="4" />
          <line x1="9" y1="4" x2="9" y2="14.5" />
          <line x1="6.5" y1="14.5" x2="11.5" y2="14.5" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <line x1="3" y1="15" x2="15" y2="3" />
        </svg>
      );
  }
}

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
      ? "Strong Magnet"
      : magnetMode === "weak_magnet"
        ? "Weak Magnet"
        : "Magnet Off";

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
              {renderToolIcon(tool.name)}
            </button>
          );
        })}
      </div>

      <div className="sp-chart-draw-divider" aria-hidden="true" />

      <div className="sp-chart-draw-group">
        <button
          type="button"
          title={`${magnetLabel} (click to cycle)`}
          aria-label={magnetLabel}
          aria-pressed={magnetMode !== "normal"}
          className={`sp-chart-draw-btn${magnetMode !== "normal" ? " is-active" : ""}`}
          onClick={onCycleMagnet}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 18 18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 3v6a4 4 0 0 0 8 0V3" />
            <line x1="3.5" y1="6" x2="6.5" y2="6" />
            <line x1="11.5" y1="6" x2="14.5" y2="6" />
          </svg>
        </button>

        {activeTool ? (
          <button
            type="button"
            title="Cancel active drawing tool"
            aria-label="Cancel active drawing tool"
            className="sp-chart-draw-btn sp-chart-draw-btn--danger"
            onClick={onCancelTool}
          >
            <CloseIcon size={13} />
          </button>
        ) : null}

        <span
          className="sp-chart-draw-count sp-chart-num"
          title={`${savedCount} persistent drawing(s) saved for ${symbol}`}
        >
          {savedCount}
        </span>

        {savedCount > 0 ? (
          confirmClear ? (
            <div className="sp-chart-draw-confirm">
              <Button
                size="XS"
                intent="critical"
                onClick={() => {
                  onClearSymbolDrawings();
                  setConfirmClear(false);
                }}
              >
                Clear
              </Button>
              <Button
                size="XS"
                intent="secondary"
                onClick={() => setConfirmClear(false)}
              >
                No
              </Button>
            </div>
          ) : (
            <button
              type="button"
              title={`Delete all saved drawings for ${symbol}`}
              aria-label={`Delete all saved drawings for ${symbol}`}
              className="sp-chart-draw-btn sp-chart-draw-btn--danger"
              onClick={() => setConfirmClear(true)}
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
                <path d="M3.5 5h11" />
                <path d="M6.5 5V3.5h5V5" />
                <path d="M5 5l.8 9.5h6.4L13 5" />
              </svg>
            </button>
          )
        ) : null}
      </div>
    </aside>
  );
});
