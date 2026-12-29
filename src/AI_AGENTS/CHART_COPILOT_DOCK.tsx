// src/AI_AGENTS/CHART_COPILOT_DOCK.tsx
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/CHART_COPILOT_DOCK.tsx — STEP 06 (FILE 11/16)
 * DESKTOP RIGHT-SIDE DOCK & MOBILE FLOATING BOTTOM-SHEET AI DRAWER
 * ============================================================================
 *
 * Single Responsibility:
 *   Keep chart AI assistance right next to the open chart WITHOUT lag:
 *     - Desktop: right-side collapsible docked Copilot panel.
 *     - Mobile:  collapsed by default to a lightweight floating "AI" button
 *                opening a focus-trapped bottom-sheet drawer only on demand.
 *   Note: `useAiCopilot({ active: open })` guarantees ZERO background API
 *   requests when collapsed!
 * ============================================================================
 */

import React, { useRef, useState } from "react";
import { useDialog, useIsMobile } from "../SHARED_LIB";
import { useAiCopilot } from "./AI_COPILOT_HOOK";
import { COPILOT_PANEL } from "./COPILOT_PANEL";

export interface ChartCopilotDockProps {
  readonly defaultDesktopOpen?: boolean;
  readonly className?: string;
}

export const CHART_COPILOT_DOCK: React.FC<ChartCopilotDockProps> = React.memo(
  ({ defaultDesktopOpen = true, className = "" }) => {
    const isMobile = useIsMobile();
    const [desktopOpen, setDesktopOpen] = useState(defaultDesktopOpen);
    const [mobileOpen, setMobileOpen] = useState(false);
    const drawerRef = useRef<HTMLDivElement | null>(null);

    const isOpen = isMobile ? mobileOpen : desktopOpen;
    const copilot = useAiCopilot({ active: isOpen });

    useDialog(isMobile && mobileOpen, () => setMobileOpen(false), {
      ref: drawerRef,
      lockScroll: true,
      closeOnEscape: true,
    });

    if (isMobile) {
      return (
        <>
          {!mobileOpen && (
            <button
              type="button"
              className={`sp-ai-fab ${className}`.trim()}
              onClick={() => setMobileOpen(true)}
              aria-label="Open AI Chart Copilot"
            >
              AI
            </button>
          )}
          {mobileOpen && (
            <div
              className="sp-ai-drawer-backdrop"
              role="presentation"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setMobileOpen(false);
              }}
            >
              <div
                ref={drawerRef}
                className="sp-ai-drawer"
                role="dialog"
                aria-modal="true"
                aria-label="AI Chart Copilot"
                tabIndex={-1}
              >
                <div className="sp-ai-drawer-handle" aria-hidden="true" />
                <COPILOT_PANEL
                  copilot={copilot}
                  title="AI Chart Copilot"
                  compact
                  onClose={() => setMobileOpen(false)}
                />
              </div>
            </div>
          )}
        </>
      );
    }

    if (!desktopOpen) {
      return (
        <button
          type="button"
          className={`sp-ai-dock-toggle ${className}`.trim()}
          onClick={() => setDesktopOpen(true)}
          aria-label="Open AI Copilot side panel"
        >
          AI Copilot
        </button>
      );
    }

    return (
      <aside
        className={`sp-ai-dock ${className}`.trim()}
        aria-label="AI Copilot side panel"
      >
        <COPILOT_PANEL
          copilot={copilot}
          title="AI Copilot"
          compact
          onClose={() => setDesktopOpen(false)}
        />
      </aside>
    );
  },
);

CHART_COPILOT_DOCK.displayName = "CHART_COPILOT_DOCK";
