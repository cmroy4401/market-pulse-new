// src/AI_AGENTS/AGENT_CARD.tsx
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/AGENT_CARD.tsx — STEP 06 (FILE 12/16)
 * MEMOIZED AGENT STATUS & REPORT CARD
 * ============================================================================
 */

import React from "react";
import type { AgentCardReport } from "./AI_TYPES";

export interface AgentCardProps {
  readonly report: AgentCardReport;
}

export const AGENT_CARD: React.FC<AgentCardProps> = React.memo(({ report }) => {
  return (
    <article
      className={`sp-ai-card is-${report.tone}`}
      aria-label={`${report.name} report`}
    >
      <div className="sp-ai-card-head">
        <div>
          <h3 className="sp-ai-card-name">{report.name}</h3>
          <span className="sp-ai-card-role">{report.role}</span>
        </div>
        {report.confidence !== null && (
          <span className="sp-ai-card-conf sp-ai-num">
            {report.confidence}%
          </span>
        )}
      </div>

      <div className="sp-ai-card-headline">{report.headline}</div>
      <p className="sp-ai-card-summary">{report.summary}</p>

      {report.bullets.length > 0 && (
        <ul className="sp-ai-card-list">
          {report.bullets.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>
      )}
    </article>
  );
});

AGENT_CARD.displayName = "AGENT_CARD";
