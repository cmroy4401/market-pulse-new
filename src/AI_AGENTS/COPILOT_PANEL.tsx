// src/AI_AGENTS/COPILOT_PANEL.tsx
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/COPILOT_PANEL.tsx — STEP 06 (FILE 10/16)
 * REUSABLE LIVE HINGLISH / ENGLISH AI COPILOT PANEL
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the live focused chart summary, provider badge (`Gemini 3.8 Flash`
 *   / `Groq` / `Offline Quant`), quick action prompt chips, AI verdict,
 *   matched `/api/news` headlines, and grounded follow-up chat input.
 *   Reused identically inside Desktop docked side panel, Mobile bottom-sheet
 *   drawer, and the full `AI_AGENTS_PAGE` command center.
 * ============================================================================
 */

import React, { useState } from "react";
import {
  Button,
  CloseIcon,
  ExternalLinkIcon,
  RefreshIcon,
  fmtPrice,
  sanitizeSafeHref,
} from "../SHARED_LIB";
import { QUICK_COPILOT_PROMPTS } from "./AI_CONFIG";
import type { UseAiCopilotResult } from "./AI_COPILOT_HOOK";

export interface CopilotPanelProps {
  readonly copilot: UseAiCopilotResult;
  readonly title?: string;
  readonly onClose?: () => void;
  readonly compact?: boolean;
}

export const COPILOT_PANEL: React.FC<CopilotPanelProps> = React.memo(
  ({ copilot, title = "AI Copilot", onClose, compact = false }) => {
    const [draft, setDraft] = useState("");
    const { chart, news } = copilot;

    const providerLabel =
      copilot.verdictProvider === "gemini"
        ? `Gemini · ${copilot.verdictModel}`
        : copilot.verdictProvider === "groq"
          ? `Groq · ${copilot.verdictModel}`
          : "Offline Quant";

    const submit = (e: React.FormEvent) => {
      e.preventDefault();
      if (!draft.trim()) return;
      copilot.sendQuestion(draft);
      setDraft("");
    };

    return (
      <div
        className={`sp-ai-copilot ${compact ? "is-compact" : ""}`}
        aria-label={title}
      >
        <div className="sp-ai-copilot-head">
          <div className="sp-ai-copilot-title-wrap">
            <span className="sp-ai-copilot-title">{title}</span>
            <span
              className={`sp-ai-provider-pill is-${copilot.verdictProvider}`}
            >
              {providerLabel}
            </span>
          </div>

          <div className="sp-ai-copilot-head-actions">
            <button
              type="button"
              className="sp-ai-lang-btn"
              onClick={() =>
                copilot.setLanguage(
                  copilot.language === "hinglish" ? "english" : "hinglish",
                )
              }
              title="Toggle Hinglish / English"
            >
              {copilot.language === "hinglish" ? "Hinglish" : "English"}
            </button>
            <button
              type="button"
              className="sp-ai-icon-btn"
              onClick={() => copilot.refreshAnalysis(true)}
              disabled={copilot.analyzing}
              aria-label="Refresh AI analysis"
            >
              <RefreshIcon size={14} aria-hidden="true" />
            </button>
            {onClose && (
              <button
                type="button"
                className="sp-ai-icon-btn"
                onClick={onClose}
                aria-label="Close AI Copilot"
              >
                <CloseIcon size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="sp-ai-copilot-focus sp-ai-num">
          {chart ? (
            <>
              <span className="sp-ai-focus-sym">{chart.symbol}</span>
              <span className="sp-ai-focus-meta">{chart.timeframe}</span>
              {chart.spotLtp !== null && (
                <span className="sp-ai-focus-meta">
                  {fmtPrice(chart.spotLtp, { currency: true })}
                </span>
              )}
              {chart.regime && (
                <span className="sp-ai-focus-meta">{chart.regime}</span>
              )}
              {chart.mtf && (
                <span className="sp-ai-focus-meta">
                  MTF {chart.mtf.bullCount}↑/{chart.mtf.bearCount}↓
                </span>
              )}
            </>
          ) : (
            <span className="sp-ai-focus-meta">
              Waiting for active chart focus…
            </span>
          )}
        </div>

        <div className="sp-ai-copilot-scroll">
          <div className="sp-ai-quick-row">
            {QUICK_COPILOT_PROMPTS.map((q) => (
              <button
                key={q.id}
                type="button"
                className="sp-ai-chip"
                onClick={() => copilot.sendQuestion(q.prompt[copilot.language])}
                disabled={copilot.sending}
              >
                {q.label}
              </button>
            ))}
          </div>

          <section className="sp-ai-box" aria-label="AI Verdict">
            <div className="sp-ai-box-head">
              <span>Live Verdict</span>
              <span className="sp-ai-muted">
                {copilot.analyzing
                  ? "Analyzing…"
                  : copilot.verdictCached
                    ? "Cached"
                    : "Ready"}
              </span>
            </div>
            <pre className="sp-ai-verdict-text">{copilot.verdictText}</pre>
          </section>

          {news.length > 0 && (
            <section className="sp-ai-box" aria-label="Matched news">
              <div className="sp-ai-box-head">
                <span>Matched News ({news.length})</span>
              </div>
              <div className="sp-ai-news-list">
                {news.slice(0, compact ? 3 : 5).map((item, idx) => {
                  const safeHref = sanitizeSafeHref(item.link);
                  return (
                    <div key={`${item.title}-${idx}`} className="sp-ai-news-item">
                      <div className="sp-ai-news-meta">
                        <span
                          className={`sp-ai-sent is-${item.sentiment.toLowerCase()}`}
                        >
                          {item.sentiment}
                        </span>
                        <span className="sp-ai-muted">{item.source}</span>
                      </div>
                      {safeHref ? (
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="sp-ai-news-link"
                        >
                          <span>{item.title}</span>
                          <ExternalLinkIcon size={11} aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="sp-ai-news-title">{item.title}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {copilot.messages.length > 0 && (
            <section className="sp-ai-box" aria-label="Copilot conversation">
              <div className="sp-ai-box-head">
                <span>Chat</span>
                <button
                  type="button"
                  className="sp-ai-link-btn"
                  onClick={copilot.clearChat}
                >
                  Clear
                </button>
              </div>
              <div className="sp-ai-chat-list">
                {copilot.messages.map((m) => (
                  <div key={m.id} className={`sp-ai-msg is-${m.role}`}>
                    <pre className="sp-ai-msg-text">{m.text}</pre>
                    {m.role === "assistant" && (
                      <span className="sp-ai-msg-meta">{m.model}</span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        <form className="sp-ai-chat-form" onSubmit={submit}>
          <input
            type="text"
            className="sp-ai-chat-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              copilot.language === "hinglish"
                ? "Chart ya news ke baare me poochho…"
                : "Ask about this chart or news…"
            }
            aria-label="Ask AI Copilot"
            maxLength={600}
          />
          <Button
            type="submit"
            size="SM"
            intent="primary"
            disabled={copilot.sending || !draft.trim()}
          >
            {copilot.sending ? "…" : "Ask"}
          </Button>
        </form>
      </div>
    );
  },
);

COPILOT_PANEL.displayName = "COPILOT_PANEL";
