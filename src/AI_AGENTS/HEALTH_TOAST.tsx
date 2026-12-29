// src/AI_AGENTS/HEALTH_TOAST.tsx
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/HEALTH_TOAST.tsx — STEP 06 (FILE 09/16)
 * NON-BLOCKING HEALTH ALERT POPUP WITH AUTO-HEAL, SNOOZE & COPY DIAGNOSIS
 * ============================================================================
 *
 * Single Responsibility:
 *   Surface live website glitches cleanly as a dismissible non-blocking popup
 *   toast without spamming the trader:
 *     - One-click safe Auto-Heal (`clearCaches + reconnect signal`)
 *     - One-click Copy Diagnosis prompt (since browsers can't edit source code)
 *     - Mute / Snooze toggle persisted to `localStorage`
 * ============================================================================
 */

import React, { useState } from "react";
import {
  AlertTriangleIcon,
  Button,
  CloseIcon,
  CopyIcon,
  RefreshIcon,
} from "../SHARED_LIB";
import {
  dismissHealthToast,
  runAutoHeal,
  setHealthSnoozed,
  useHealthSnapshot,
} from "./HEALTH_MONITOR";

export const HEALTH_TOAST: React.FC = React.memo(() => {
  const health = useHealthSnapshot();
  const [copied, setCopied] = useState(false);
  const toast = health.activeToast;

  if (!toast || health.snoozed) return null;

  const tone =
    toast.severity === "ERROR"
      ? "is-error"
      : toast.severity === "HEALED"
        ? "is-healed"
        : "is-warn";

  const onCopy = () => {
    try {
      void navigator.clipboard?.writeText(toast.fixPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable.
    }
  };

  return (
    <aside
      className={`sp-ai-toast ${tone}`}
      role="status"
      aria-live="polite"
      aria-label={toast.title}
    >
      <div className="sp-ai-toast-head">
        <span className="sp-ai-toast-title">
          <AlertTriangleIcon size={15} aria-hidden="true" />
          <span>{toast.title}</span>
        </span>
        <button
          type="button"
          className="sp-ai-icon-btn"
          onClick={dismissHealthToast}
          aria-label="Dismiss health alert"
        >
          <CloseIcon size={14} aria-hidden="true" />
        </button>
      </div>

      <p className="sp-ai-toast-msg">{toast.message}</p>

      <div className="sp-ai-toast-actions">
        {toast.canAutoHeal && (
          <Button
            size="XS"
            intent="primary"
            onClick={() => runAutoHeal(toast.code)}
          >
            <RefreshIcon size={12} aria-hidden="true" />
            <span>Auto-Heal</span>
          </Button>
        )}
        <Button size="XS" intent="secondary" onClick={onCopy}>
          <CopyIcon size={12} aria-hidden="true" />
          <span>{copied ? "Copied" : "Copy Fix Prompt"}</span>
        </Button>
        <Button
          size="XS"
          intent="tertiary"
          onClick={() => setHealthSnoozed(true)}
        >
          Mute
        </Button>
      </div>
    </aside>
  );
});

HEALTH_TOAST.displayName = "HEALTH_TOAST";
