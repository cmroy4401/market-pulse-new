// src/AI_AGENTS/AI_AGENTS_PAGE.tsx
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/AI_AGENTS_PAGE.tsx — STEP 06 (FILE 14/16)
 * ROOT AI AGENTS COMMAND CENTER TAB
 * ============================================================================
 *
 * Single Responsibility:
 *   Present the unified hybrid AI Desk:
 *     - Provider & Health Status Bar (`Gemini 3.8 Flash` / `Groq` / Offline)
 *     - 5 live deterministic agent cards (Quant Judge, SMC & MTF Reader,
 *       Options & OI Walls, News Matcher, Health Doctor)
 *     - Embedded live Hinglish/English Copilot Chat synced to active chart
 *     - Live Website Health Alert log with copyable diagnosis prompts
 * ============================================================================
 */

import React, { useMemo } from "react";
import { useMarketBreadth } from "../DATA_HUB";
import {
  Button,
  CopyIcon,
  PageBar,
  formatISTClock,
} from "../SHARED_LIB";
import { AGENT_CARD } from "./AGENT_CARD";
import { useAiCopilot } from "./AI_COPILOT_HOOK";
import { AI_STATUS_BAR } from "./AI_STATUS_BAR";
import { COPILOT_PANEL } from "./COPILOT_PANEL";
import { buildDeterministicReports } from "./DETERMINISTIC_DESK";
import {
  runAutoHeal,
  setHealthSnoozed,
  useHealthSnapshot,
} from "./HEALTH_MONITOR";

export interface AiAgentsPageProps {
  readonly className?: string;
}

export const AI_AGENTS_PAGE: React.FC<AiAgentsPageProps> = ({
  className = "",
}) => {
  const copilot = useAiCopilot({ active: true });
  const health = useHealthSnapshot();
  const breadth = useMarketBreadth();

  const reports = useMemo(
    () =>
      buildDeterministicReports({
        chart: copilot.chart,
        news: copilot.news,
        health,
        breadth,
      }),
    [breadth, copilot.chart, copilot.news, health],
  );

  const subtitle = copilot.chart
    ? `Focused: ${copilot.chart.symbol} (${copilot.chart.timeframe})`
    : "Hybrid Quant + Gemini 3.8 Flash";

  return (
    <main
      className={`sp-ai-page ${className}`.trim()}
      aria-label="AI Agents command center"
    >
      <PageBar
        current="AI Agents"
        infoKey="AI Agents"
        subtitle={subtitle}
      />

      <div className="sp-ai-body">
        <AI_STATUS_BAR
          status={copilot.status}
          language={copilot.language}
          health={health}
          onChangeLanguage={copilot.setLanguage}
          onToggleSnooze={() => setHealthSnoozed(!health.snoozed)}
          onRunAutoHeal={() => runAutoHeal("AI_TAB_MANUAL")}
        />

        <div className="sp-ai-grid">
          <div className="sp-ai-left">
            <section className="sp-ai-section" aria-label="Live quant agents">
              <div className="sp-ai-cards-grid">
                {reports.map((report) => (
                  <AGENT_CARD key={report.id} report={report} />
                ))}
              </div>
            </section>

            <section className="sp-ai-box" aria-label="Health monitor log">
              <div className="sp-ai-box-head">
                <span>Health &amp; Auto-Heal Log ({health.alerts.length})</span>
                <span className="sp-ai-muted sp-ai-num">
                  {health.lastCheckedAt
                    ? formatISTClock(health.lastCheckedAt, {
                        includeSeconds: false,
                      })
                    : "—"}
                </span>
              </div>

              {health.alerts.length === 0 ? (
                <p className="sp-ai-empty">
                  All clear — no runtime errors or feed issues logged.
                </p>
              ) : (
                <div className="sp-ai-log-list">
                  {health.alerts.map((a) => (
                    <div
                      key={a.id}
                      className={`sp-ai-log-item is-${a.severity.toLowerCase()}`}
                    >
                      <div className="sp-ai-log-main">
                        <div className="sp-ai-log-head">
                          <strong>{a.title}</strong>
                          <span className="sp-ai-muted sp-ai-num">
                            {formatISTClock(a.timestampMs, {
                              includeSeconds: true,
                            })}
                          </span>
                        </div>
                        <p className="sp-ai-log-msg">{a.message}</p>
                      </div>
                      <Button
                        size="XS"
                        intent="tertiary"
                        onClick={() => {
                          void navigator.clipboard?.writeText(a.fixPrompt);
                        }}
                        aria-label={`Copy diagnosis for ${a.title}`}
                      >
                        <CopyIcon size={12} aria-hidden="true" />
                        <span>Copy</span>
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="sp-ai-right">
            <COPILOT_PANEL copilot={copilot} title="Live AI Copilot" />
          </div>
        </div>
      </div>
    </main>
  );
};

export default AI_AGENTS_PAGE;
