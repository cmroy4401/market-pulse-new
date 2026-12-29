// src/INTRADAY_BOOSTER/SETUP_CARD.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/SETUP_CARD.tsx — STEP 07 (FILE 10/20)
 * MEMOIZED 3-LANE SETUP CARD (OPTION CE/PE + CASH EQUITY)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render one ranked intraday setup card with crystal-clear distinction
 *   between Option Buying (`INDEX_OPT` / `STOCK_OPT`) and Intraday Cash
 *   Equity (`CASH_EQ`). Shows real spread/liquidity/lot metadata, Entry/SL/T1,
 *   R:R, trailing/cooldown status, honest missing-data notice, and action
 *   triggers (Inspect, Chart, Journal, optional AI Desk).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `StockLogoBadge`, `Button`, `fmtInr`, `fmtPct`, `fmtPrice`,
 *              `fmtR`, `formatExpiryLabel`, `ChartBarIcon`, `InfoCircleIcon`
 *              from `../SHARED_LIB`.
 *   - Exports: `SETUP_CARD`, `SetupCardProps`.
 *   - State:   Stateless memoized presentation component.
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `BOOSTER_CONFIG.ts`, `BOOSTER_TYPES.ts`,
 *                 `BOOSTER_CONTROLLER.ts` (`buildJournalDraftFromSetup`).
 *   - Downstream: `TOP_READY_STRIP.tsx`, `SETUP_COLUMN.tsx`.
 * ============================================================================
 */

import React from "react";
import {
  Button,
  ChartBarIcon,
  InfoCircleIcon,
  StockLogoBadge,
  fmtInr,
  fmtPct,
  fmtPrice,
  fmtR,
  formatExpiryLabel,
} from "../SHARED_LIB";
import {
  BOOSTER_LANE_LABELS,
  BOOSTER_STAGE_LABELS,
} from "./BOOSTER_CONFIG";
import type {
  BoosterJournalDraft,
  BoosterOpenChartPayload,
  BoosterSetupCard,
} from "./BOOSTER_TYPES";
import { buildJournalDraftFromSetup } from "./BOOSTER_CONTROLLER";

export interface SetupCardProps {
  readonly setup: BoosterSetupCard;
  readonly compact?: boolean;
  readonly onInspect: (setup: BoosterSetupCard) => void;
  readonly onOpenChart?: (payload: BoosterOpenChartPayload) => void;
  readonly onLogToJournal?: (draft: BoosterJournalDraft) => void;
  readonly onInspectAi?: (symbol: string, setup: BoosterSetupCard) => void;
}

function formatCooldown(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export const SETUP_CARD: React.FC<SetupCardProps> = React.memo(
  ({
    setup,
    compact = false,
    onInspect,
    onOpenChart,
    onLogToJournal,
    onInspectAi,
  }) => {
    const isBull = setup.direction === "LONG";
    const isOpt = setup.lane !== "CASH_EQ";
    const sideBadge = isOpt
      ? `BUY ${setup.optionPick?.optionSide ?? (isBull ? "CE" : "PE")}`
      : isBull
        ? "LONG"
        : "SHORT";
    const stageClass = `is-stage-${setup.stage.toLowerCase()}`;
    const hasLiveOptPlan = isOpt && setup.riskPlan.optionPlan !== null;

    const entryValue = hasLiveOptPlan
      ? setup.riskPlan.entry
      : setup.primarySignal.entry;
    const slValue = hasLiveOptPlan
      ? setup.riskPlan.sl
      : setup.primarySignal.protectedSl;
    const t1Value = hasLiveOptPlan
      ? (setup.riskPlan.targets[0] ?? null)
      : (setup.primarySignal.targets[0]?.price ?? null);

    const optLabel =
      isOpt && setup.optionPick?.strike !== null && setup.optionPick
        ? `${setup.optionPick.strike} ${setup.optionPick.optionSide}${
            setup.optionPick.expiry
              ? ` · ${formatExpiryLabel(setup.optionPick.expiry)}`
              : ""
          }`
        : null;

    return (
      <article
        className={`sp-booster-card ${isBull ? "is-bull" : "is-bear"} ${compact ? "is-compact" : ""}`}
        aria-label={`${setup.symbol} ${sideBadge} ${setup.primarySignal.name}`}
      >
        <div className="sp-booster-card-head">
          <div className="sp-booster-card-id">
            <StockLogoBadge symbol={setup.symbol} size="sm" decorative />
            <div className="sp-booster-card-titles">
              <div className="sp-booster-card-sym-row">
                <span className="sp-booster-card-sym">{setup.symbol}</span>
                <span
                  className={`sp-booster-pill ${isBull ? "is-up" : "is-down"}`}
                >
                  {sideBadge}
                </span>
                <span className="sp-booster-pill is-neutral">
                  {BOOSTER_LANE_LABELS[setup.lane]}
                </span>
              </div>
              <div className="sp-booster-card-meta sp-booster-num">
                <span>Spot {fmtPrice(setup.spotLtp, { currency: true })}</span>
                {setup.spotChangePct !== null && (
                  <span
                    className={
                      setup.spotChangePct >= 0
                        ? "sp-booster-pos"
                        : "sp-booster-neg"
                    }
                  >
                    {fmtPct(setup.spotChangePct, { sign: "exceptZero" })}
                  </span>
                )}
                <span>· {setup.regime}</span>
              </div>
            </div>
          </div>

          <span className={`sp-booster-stage ${stageClass}`}>
            {BOOSTER_STAGE_LABELS[setup.stage]}
          </span>
        </div>

        <div className="sp-booster-card-strat">
          <span className="sp-booster-strat-name">
            {setup.primarySignal.name}
          </span>
          <span className="sp-booster-strat-conf sp-booster-num">
            {setup.confidence}% conf · {fmtR(setup.riskPlan.rr)}
          </span>
        </div>

        {isOpt && setup.optionPick && (
          <div className="sp-booster-opt-meta sp-booster-num">
            <span className="sp-booster-opt-contract">
              {optLabel ?? `${setup.optionPick.strikeMode === "ITM_1" ? "1-ITM" : "ATM"} ${setup.optionPick.optionSide}`}
            </span>
            <span>
              Prem{" "}
              <strong>
                {setup.optionPick.ltp !== null
                  ? fmtPrice(setup.optionPick.ltp, { currency: true })
                  : "—"}
              </strong>
            </span>
            {setup.optionPick.lotSize !== null && (
              <span>Lot {setup.optionPick.lotSize}</span>
            )}
            {setup.optionPick.spreadPct !== null && (
              <span
                className={
                  setup.optionPick.spreadPct <= 2.5
                    ? "sp-booster-pos"
                    : "sp-booster-warn"
                }
              >
                Sprd {fmtPct(setup.optionPick.spreadPct, { sign: "never", decimals: 1 })}
              </span>
            )}
            <span className="sp-booster-liq">
              {setup.optionPick.liquidity.grade}
            </span>
          </div>
        )}

        <div className="sp-booster-levels sp-booster-num">
          <div className="sp-booster-level">
            <span className="sp-booster-level-lbl">
              {hasLiveOptPlan ? "Prem Entry" : "Spot Entry"}
            </span>
            <span className="sp-booster-level-val">
              {fmtPrice(entryValue, { currency: true })}
            </span>
          </div>
          <div className="sp-booster-level">
            <span className="sp-booster-level-lbl">SL</span>
            <span className="sp-booster-level-val sp-booster-neg">
              {fmtPrice(slValue, { currency: true })}
            </span>
          </div>
          <div className="sp-booster-level">
            <span className="sp-booster-level-lbl">Target 1</span>
            <span className="sp-booster-level-val sp-booster-pos">
              {t1Value !== null ? fmtPrice(t1Value, { currency: true }) : "—"}
            </span>
          </div>
          <div className="sp-booster-level">
            <span className="sp-booster-level-lbl">
              {isOpt ? "Lots / Risk" : "Qty / Risk"}
            </span>
            <span className="sp-booster-level-val">
              {setup.riskPlan.qty !== null
                ? isOpt && setup.riskPlan.lots !== null
                  ? `${setup.riskPlan.lots}L (${fmtInr(setup.riskPlan.maxRiskInr, { compact: true })})`
                  : `${setup.riskPlan.qty} (${fmtInr(setup.riskPlan.maxRiskInr, { compact: true })})`
                : "—"}
            </span>
          </div>
        </div>

        {setup.trail.isInCooldown && (
          <div className="sp-booster-notice is-warn">
            Cooldown active: {formatCooldown(setup.trail.cooldownRemainingMs)} ·
            Attempt {setup.trail.attemptsToday}/{setup.trail.maxAttemptsPerDay}
          </div>
        )}
        {setup.trail.isExhausted && (
          <div className="sp-booster-notice is-danger">
            Daily cap reached ({setup.trail.attemptsToday}/
            {setup.trail.maxAttemptsPerDay} attempts).
          </div>
        )}
        {!setup.trail.isInCooldown &&
          !setup.trail.isExhausted &&
          setup.riskPlan.unavailableReason && (
            <div className="sp-booster-notice">
              {setup.riskPlan.unavailableReason}
            </div>
          )}

        <div className="sp-booster-card-actions">
          <Button
            size="SM"
            intent="primary"
            onClick={() => onInspect(setup)}
            aria-label={`Inspect ${setup.symbol} setup`}
          >
            <InfoCircleIcon size={14} aria-hidden="true" />
            <span>Inspect</span>
          </Button>
          {onOpenChart && (
            <Button
              size="SM"
              intent="secondary"
              onClick={() =>
                onOpenChart({
                  symbol: setup.symbol,
                  timeframe: setup.timeframe,
                  signalId: setup.primarySignal.id,
                  direction: setup.direction,
                })
              }
              aria-label={`Open ${setup.symbol} chart`}
            >
              <ChartBarIcon size={14} aria-hidden="true" />
              <span>Chart</span>
            </Button>
          )}
          {onLogToJournal && (
            <Button
              size="SM"
              intent="tertiary"
              onClick={() => onLogToJournal(buildJournalDraftFromSetup(setup))}
              aria-label={`Log ${setup.symbol} to journal`}
            >
              Journal
            </Button>
          )}
          {onInspectAi && (
            <Button
              size="SM"
              intent="tertiary"
              onClick={() => onInspectAi(setup.symbol, setup)}
              aria-label={`Send ${setup.symbol} to AI Desk`}
            >
              AI
            </Button>
          )}
        </div>
      </article>
    );
  },
);

SETUP_CARD.displayName = "SETUP_CARD";
