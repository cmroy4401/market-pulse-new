// src/INTRADAY_BOOSTER/INSPECTOR_MODAL.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/INSPECTOR_MODAL.tsx — STEP 07 (FILE 15/20)
 * 4-TAB STRATEGY, OVERLAY, OPTION CHAIN & RESEARCH INSPECTOR MODAL
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide a deep, honest inspection modal for any selected setup card:
 *     - `VERDICT`:    Active Entry / SL / T1..T3, R:R, real option leg
 *                     (spread, liquidity, IV, lot, Greeks), and trail/cooldown
 *                     controls (`Mark Attempt Closed`, `Reset Trail`).
 *     - `STRUCTURE`:  3 permanent box-free `STRATEGIES_LIB` overlays
 *                     (`DEALER_GEX_DRIFT`, `VOLUME_PROFILE_ENGINE`,
 *                     `MARKET_PROFILE_TPO`) + real Option Chain OI Walls,
 *                     Max Pain, PCR, and Net GEX when available.
 *     - `STRATEGIES`: Primary ranked signal vs runner-up intraday strategies.
 *     - `RESEARCH`:   Deterministic `ResearchNote` sections & data warnings.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `Button`, `CapsuleSegmented`, `CloseIcon`, `ChartBarIcon`,
 *              `StockLogoBadge`, `useDialog`, `fmtGexCr`, `fmtGreek`,
 *              `fmtInr`, `fmtIv`, `fmtOiLakh`, `fmtPct`, `fmtPrice`, `fmtR`,
 *              `formatExpiryLabel` from `../SHARED_LIB`.
 *   - Exports: `INSPECTOR_MODAL`, `InspectorModalProps`.
 *   - State:   Local active tab (`InspectorTab`) + focus-trapped dialog ref.
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `BOOSTER_CONFIG.ts`, `BOOSTER_TYPES.ts`,
 *                 `BOOSTER_CONTROLLER.ts` (`buildJournalDraftFromSetup`).
 *   - Downstream: `INTRADAY_BOOSTER.tsx`.
 * ============================================================================
 */

import React, { useEffect, useRef, useState } from "react";
import {
  Button,
  CapsuleSegmented,
  ChartBarIcon,
  CloseIcon,
  StockLogoBadge,
  fmtGexCr,
  fmtGreek,
  fmtInr,
  fmtIv,
  fmtOiLakh,
  fmtPct,
  fmtPrice,
  fmtR,
  formatExpiryLabel,
  useDialog,
  type CapsuleSegmentedOption,
} from "../SHARED_LIB";
import type { TradeSide } from "../STRATEGIES_LIB";
import {
  BOOSTER_LANE_LABELS,
  BOOSTER_STAGE_LABELS,
} from "./BOOSTER_CONFIG";
import type {
  BoosterJournalDraft,
  BoosterLane,
  BoosterOpenChartPayload,
  BoosterSetupCard,
  InspectorTab,
} from "./BOOSTER_TYPES";
import { buildJournalDraftFromSetup } from "./BOOSTER_CONTROLLER";

export interface InspectorModalProps {
  readonly setup: BoosterSetupCard | null;
  readonly onClose: () => void;
  readonly onOpenChart?: (payload: BoosterOpenChartPayload) => void;
  readonly onLogToJournal?: (draft: BoosterJournalDraft) => void;
  readonly onInspectAi?: (symbol: string, setup: BoosterSetupCard) => void;
  readonly onMarkAttemptClosed: (setup: BoosterSetupCard) => void;
  readonly onResetTrail: (
    symbol: string,
    side: TradeSide,
    lane: BoosterLane,
  ) => void;
}

const TAB_OPTIONS: readonly CapsuleSegmentedOption<InspectorTab>[] = [
  { value: "VERDICT", label: "Verdict", labelText: "Verdict" },
  { value: "STRUCTURE", label: "Structure", labelText: "Structure" },
  { value: "STRATEGIES", label: "Strategies", labelText: "Strategies" },
  { value: "RESEARCH", label: "Research", labelText: "Research" },
];

export const INSPECTOR_MODAL: React.FC<InspectorModalProps> = ({
  setup,
  onClose,
  onOpenChart,
  onLogToJournal,
  onInspectAi,
  onMarkAttemptClosed,
  onResetTrail,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>("VERDICT");
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (setup) {
      setActiveTab("VERDICT");
    }
  }, [setup?.id]);

  useDialog(Boolean(setup), onClose, {
    ref: dialogRef,
    lockScroll: true,
    closeOnEscape: true,
  });

  if (!setup) return null;

  const isBull = setup.direction === "LONG";
  const isOpt = setup.lane !== "CASH_EQ";
  const sideLabel = isOpt
    ? `BUY ${setup.optionPick?.optionSide ?? (isBull ? "CE" : "PE")}`
    : isBull
      ? "LONG"
      : "SHORT";
  const greeks = setup.riskPlan.optionPlan?.greeks ?? null;
  const analytics = setup.analytics;

  return (
    <div
      className="sp-booster-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="sp-booster-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sp-booster-inspector-title"
        tabIndex={-1}
      >
        <div className="sp-booster-modal-head">
          <div className="sp-booster-card-id">
            <StockLogoBadge symbol={setup.symbol} size="md" decorative />
            <div>
              <h2
                id="sp-booster-inspector-title"
                className="sp-booster-modal-title"
              >
                {setup.symbol}{" "}
                <span
                  className={`sp-booster-pill ${isBull ? "is-up" : "is-down"}`}
                >
                  {sideLabel}
                </span>{" "}
                <span className="sp-booster-pill is-neutral">
                  {BOOSTER_LANE_LABELS[setup.lane]}
                </span>
              </h2>
              <div className="sp-booster-card-meta sp-booster-num">
                <span>{setup.name}</span>
                <span>· Spot {fmtPrice(setup.spotLtp, { currency: true })}</span>
                <span>· {setup.regime}</span>
                <span>· {BOOSTER_STAGE_LABELS[setup.stage]}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="sp-booster-icon-btn"
            onClick={onClose}
            aria-label="Close inspector"
          >
            <CloseIcon size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="sp-booster-modal-tabs">
          <CapsuleSegmented
            options={TAB_OPTIONS}
            value={activeTab}
            onChange={setActiveTab}
            ariaLabel="Inspector sections"
            size="S"
          />
        </div>

        <div className="sp-booster-modal-body">
          {activeTab === "VERDICT" && (
            <div className="sp-booster-stack">
              <div className="sp-booster-panel">
                <div className="sp-booster-panel-title">
                  {setup.primarySignal.name} ({setup.timeframe})
                </div>
                <div className="sp-booster-kv-grid sp-booster-num">
                  <div>
                    <span className="sp-booster-kv-lbl">
                      {setup.riskPlan.optionPlan ? "Option Entry" : "Spot Entry"}
                    </span>
                    <span className="sp-booster-kv-val">
                      {fmtPrice(
                        setup.riskPlan.optionPlan
                          ? setup.riskPlan.entry
                          : setup.primarySignal.entry,
                        { currency: true },
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="sp-booster-kv-lbl">Protected SL</span>
                    <span className="sp-booster-kv-val sp-booster-neg">
                      {fmtPrice(
                        setup.riskPlan.optionPlan
                          ? setup.riskPlan.sl
                          : setup.primarySignal.protectedSl,
                        { currency: true },
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="sp-booster-kv-lbl">Target 1</span>
                    <span className="sp-booster-kv-val sp-booster-pos">
                      {fmtPrice(
                        setup.riskPlan.optionPlan
                          ? (setup.riskPlan.targets[0] ?? null)
                          : (setup.primarySignal.targets[0]?.price ?? null),
                        { currency: true },
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="sp-booster-kv-lbl">Reward : Risk</span>
                    <span className="sp-booster-kv-val">
                      {fmtR(setup.riskPlan.rr)}
                    </span>
                  </div>
                  <div>
                    <span className="sp-booster-kv-lbl">Confidence</span>
                    <span className="sp-booster-kv-val">
                      {setup.confidence}%
                    </span>
                  </div>
                  <div>
                    <span className="sp-booster-kv-lbl">Sizing / Risk</span>
                    <span className="sp-booster-kv-val">
                      {setup.riskPlan.qty !== null
                        ? `${setup.riskPlan.qty} qty (${fmtInr(setup.riskPlan.maxRiskInr)})`
                        : "—"}
                    </span>
                  </div>
                </div>

                {setup.primarySignal.reasons.length > 0 && (
                  <ul className="sp-booster-list">
                    {setup.primarySignal.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                )}

                {setup.riskPlan.unavailableReason && (
                  <div className="sp-booster-notice is-warn">
                    {setup.riskPlan.unavailableReason}
                  </div>
                )}
              </div>

              {isOpt && setup.optionPick && (
                <div className="sp-booster-panel">
                  <div className="sp-booster-panel-title">
                    Option Leg ({setup.optionPick.source})
                  </div>
                  <div className="sp-booster-kv-grid sp-booster-num">
                    <div>
                      <span className="sp-booster-kv-lbl">Contract</span>
                      <span className="sp-booster-kv-val">
                        {setup.optionPick.strike !== null
                          ? `${setup.optionPick.strike} ${setup.optionPick.optionSide}`
                          : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">Expiry</span>
                      <span className="sp-booster-kv-val">
                        {setup.optionPick.expiry
                          ? formatExpiryLabel(setup.optionPick.expiry)
                          : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">LTP</span>
                      <span className="sp-booster-kv-val">
                        {setup.optionPick.ltp !== null
                          ? fmtPrice(setup.optionPick.ltp, { currency: true })
                          : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">Bid / Ask</span>
                      <span className="sp-booster-kv-val">
                        {setup.optionPick.bid !== null &&
                        setup.optionPick.ask !== null
                          ? `${fmtPrice(setup.optionPick.bid)} / ${fmtPrice(setup.optionPick.ask)}`
                          : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">Spread / Grade</span>
                      <span className="sp-booster-kv-val">
                        {setup.optionPick.spreadPct !== null
                          ? `${fmtPct(setup.optionPick.spreadPct, { sign: "never", decimals: 1 })} · `
                          : ""}
                        {setup.optionPick.liquidity.grade}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">IV / OI</span>
                      <span className="sp-booster-kv-val">
                        {setup.optionPick.ivPct !== null
                          ? fmtIv(setup.optionPick.ivPct)
                          : "—"}{" "}
                        /{" "}
                        {setup.optionPick.oi !== null
                          ? fmtOiLakh(setup.optionPick.oi)
                          : "—"}
                      </span>
                    </div>
                    {greeks && (
                      <>
                        <div>
                          <span className="sp-booster-kv-lbl">Delta / Gamma</span>
                          <span className="sp-booster-kv-val">
                            {fmtGreek(greeks.delta, "delta")} / {fmtGreek(greeks.gamma, "gamma")}
                          </span>
                        </div>
                        <div>
                          <span className="sp-booster-kv-lbl">Theta / Vega</span>
                          <span className="sp-booster-kv-val">
                            {fmtGreek(greeks.thetaPerDay, "theta")} / {fmtGreek(greeks.vegaPerVolPoint, "vega")}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              <div className="sp-booster-panel">
                <div className="sp-booster-panel-title">
                  Discipline & Trailing State
                </div>
                <div className="sp-booster-kv-grid sp-booster-num">
                  <div>
                    <span className="sp-booster-kv-lbl">Attempts Today</span>
                    <span className="sp-booster-kv-val">
                      {setup.trail.attemptsToday} / {setup.trail.maxAttemptsPerDay}
                    </span>
                  </div>
                  <div>
                    <span className="sp-booster-kv-lbl">Peak Observed</span>
                    <span className="sp-booster-kv-val">
                      {setup.trail.peakPrice !== null
                        ? fmtPrice(setup.trail.peakPrice, { currency: true })
                        : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="sp-booster-kv-lbl">Trail Stop</span>
                    <span className="sp-booster-kv-val">
                      {setup.trail.trailStop !== null
                        ? fmtPrice(setup.trail.trailStop, { currency: true })
                        : "—"}
                    </span>
                  </div>
                </div>
                <div className="sp-booster-inline-actions">
                  <Button
                    size="SM"
                    intent="secondary"
                    onClick={() => onMarkAttemptClosed(setup)}
                  >
                    Mark Attempt Closed (10m Cooldown)
                  </Button>
                  {setup.trail.state && (
                    <Button
                      size="SM"
                      intent="tertiary"
                      onClick={() =>
                        onResetTrail(setup.symbol, setup.direction, setup.lane)
                      }
                    >
                      Reset Trail
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "STRUCTURE" && (
            <div className="sp-booster-stack">
              {analytics && (
                <div className="sp-booster-panel">
                  <div className="sp-booster-panel-title">
                    Live Option Chain Structure
                  </div>
                  <div className="sp-booster-kv-grid sp-booster-num">
                    <div>
                      <span className="sp-booster-kv-lbl">Call Wall</span>
                      <span className="sp-booster-kv-val sp-booster-neg">
                        {analytics.oiWalls.callWall ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">Put Wall</span>
                      <span className="sp-booster-kv-val sp-booster-pos">
                        {analytics.oiWalls.putWall ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">Max Pain</span>
                      <span className="sp-booster-kv-val">
                        {analytics.oiWalls.maxPain ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">PCR (OI)</span>
                      <span className="sp-booster-kv-val">
                        {analytics.pcr.oi !== null
                          ? analytics.pcr.oi.toFixed(2)
                          : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">Net GEX</span>
                      <span className="sp-booster-kv-val">
                        {analytics.gex.netGex !== null
                          ? fmtGexCr(analytics.gex.netGex)
                          : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="sp-booster-kv-lbl">Gamma Flip</span>
                      <span className="sp-booster-kv-val">
                        {analytics.gex.flipStrike ?? "—"}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {setup.overlays.length === 0 ? (
                <div className="sp-booster-empty is-compact">
                  No structural overlays emitted for this candle window.
                </div>
              ) : (
                setup.overlays.map((ov) => (
                  <div key={ov.id} className="sp-booster-panel">
                    <div className="sp-booster-panel-title">
                      {ov.name}{" "}
                      <span className="sp-booster-pill is-neutral">
                        {ov.overlayType}
                      </span>
                    </div>
                    <div className="sp-booster-kv-grid sp-booster-num">
                      {Object.entries(ov.data)
                        .slice(0, 8)
                        .map(([k, v]) => (
                          <div key={k}>
                            <span className="sp-booster-kv-lbl">{k}</span>
                            <span className="sp-booster-kv-val">
                              {typeof v === "number"
                                ? Number.isFinite(v)
                                  ? v.toFixed(2)
                                  : "—"
                                : v === null || v === undefined
                                  ? "—"
                                  : String(v)}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === "STRATEGIES" && (
            <div className="sp-booster-stack">
              <div className="sp-booster-panel">
                <div className="sp-booster-panel-title">
                  #1 Ranked Primary Signal
                </div>
                <div className="sp-booster-strat-row is-primary">
                  <div>
                    <strong>{setup.primarySignal.name}</strong>
                    <div className="sp-booster-card-meta">
                      {setup.primarySignal.id} ·{" "}
                      {setup.primarySignal.direction}
                    </div>
                  </div>
                  <span className="sp-booster-num">
                    {setup.confidence}% · {fmtR(setup.primarySignal.rr)}
                  </span>
                </div>
              </div>

              <div className="sp-booster-panel">
                <div className="sp-booster-panel-title">
                  Runner-Up Candidates ({setup.runnersUp.length})
                </div>
                {setup.runnersUp.length === 0 ? (
                  <div className="sp-booster-card-meta">
                    No competing intraday strategy passed gates on this bar.
                  </div>
                ) : (
                  <div className="sp-booster-stack is-tight">
                    {setup.runnersUp.map((cand) => (
                      <div key={cand.descriptorId} className="sp-booster-strat-row">
                        <div>
                          <strong>{cand.descriptorName}</strong>
                          <div className="sp-booster-card-meta">
                            {cand.signal.direction} · fit{" "}
                            {Math.round(cand.regimeFit * 100)}% · conf{" "}
                            {Math.round(cand.signal.confidence)}%
                          </div>
                        </div>
                        <span className="sp-booster-num">
                          score {cand.score.toFixed(1)} ·{" "}
                          {fmtR(cand.signal.rr)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "RESEARCH" && (
            <div className="sp-booster-stack">
              {setup.researchNote.warnings.length > 0 && (
                <div className="sp-booster-panel">
                  <div className="sp-booster-panel-title">Data Warnings</div>
                  <ul className="sp-booster-list">
                    {setup.researchNote.warnings.map((w) => (
                      <li key={w.code} className="sp-booster-warn">
                        {w.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {setup.researchNote.sections.map((sec) => (
                <div key={sec.title} className="sp-booster-panel">
                  <div className="sp-booster-panel-title">{sec.title}</div>
                  <ul className="sp-booster-list">
                    {sec.lines.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="sp-booster-modal-foot">
          {onOpenChart && (
            <Button
              size="SM"
              intent="primary"
              onClick={() => {
                onOpenChart({
                  symbol: setup.symbol,
                  timeframe: setup.timeframe,
                  signalId: setup.primarySignal.id,
                  direction: setup.direction,
                });
                onClose();
              }}
            >
              <ChartBarIcon size={14} aria-hidden="true" />
              <span>Open Chart</span>
            </Button>
          )}
          {onLogToJournal && (
            <Button
              size="SM"
              intent="secondary"
              onClick={() => {
                onLogToJournal(buildJournalDraftFromSetup(setup));
                onClose();
              }}
            >
              Log to Journal
            </Button>
          )}
          {onInspectAi && (
            <Button
              size="SM"
              intent="tertiary"
              onClick={() => {
                onInspectAi(setup.symbol, setup);
                onClose();
              }}
            >
              Ask AI Desk
            </Button>
          )}
          <Button size="SM" intent="tertiary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
};
