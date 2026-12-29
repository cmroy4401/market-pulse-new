// src/AI_AGENTS/AI_STATUS_BAR.tsx
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/AI_STATUS_BAR.tsx — STEP 06 (FILE 13/16)
 * PROVIDER, LANGUAGE, HEALTH SCORE & AUTO-HEAL STATUS BAR
 * ============================================================================
 */

import React from "react";
import { Button, RefreshIcon } from "../SHARED_LIB";
import type { AiLanguage, AiProviderStatus, HealthSnapshot } from "./AI_TYPES";

export interface AiStatusBarProps {
  readonly status: AiProviderStatus | null;
  readonly language: AiLanguage;
  readonly health: HealthSnapshot;
  readonly onChangeLanguage: (lang: AiLanguage) => void;
  readonly onToggleSnooze: () => void;
  readonly onRunAutoHeal: () => void;
}

export const AI_STATUS_BAR: React.FC<AiStatusBarProps> = React.memo(
  ({
    status,
    language,
    health,
    onChangeLanguage,
    onToggleSnooze,
    onRunAutoHeal,
  }) => {
    const provider = status?.activeProvider ?? "offline";
    const providerText =
      provider === "gemini"
        ? `Gemini (${status?.primaryModel ?? "gemini-3.8-flash"})`
        : provider === "groq"
          ? `Groq (${status?.groqModel ?? "llama-3.3-70b-versatile"})`
          : "Offline Quant Mode (Add GEMINI_API_KEY on server)";

    const healthTone =
      health.status === "HEALTHY"
        ? "is-up"
        : health.status === "HEALING"
          ? "is-warn"
          : "is-down";

    return (
      <div
        className="sp-ai-status-bar"
        role="region"
        aria-label="AI provider and health status"
      >
        <div className="sp-ai-status-left">
          <span className={`sp-ai-provider-pill is-${provider}`}>
            {providerText}
          </span>
          <span className={`sp-ai-health-pill ${healthTone} sp-ai-num`}>
            Health {health.score}/100 · {health.status}
          </span>
        </div>

        <div className="sp-ai-status-right">
          <button
            type="button"
            className="sp-ai-lang-btn"
            onClick={() =>
              onChangeLanguage(language === "hinglish" ? "english" : "hinglish")
            }
          >
            {language === "hinglish" ? "Lang: Hinglish" : "Lang: English"}
          </button>

          <Button size="SM" intent="tertiary" onClick={onToggleSnooze}>
            {health.snoozed ? "Unmute Popups" : "Snooze Popups"}
          </Button>

          <Button size="SM" intent="secondary" onClick={onRunAutoHeal}>
            <RefreshIcon size={13} aria-hidden="true" />
            <span>Auto-Heal</span>
          </Button>
        </div>
      </div>
    );
  },
);

AI_STATUS_BAR.displayName = "AI_STATUS_BAR";
