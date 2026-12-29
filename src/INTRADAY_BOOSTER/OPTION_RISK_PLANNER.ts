// src/INTRADAY_BOOSTER/OPTION_RISK_PLANNER.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/OPTION_RISK_PLANNER.ts — STEP 07 (FILE 05/20)
 * DELTA-VERIFIED OPTION & CASH EQUITY RISK PLANNER
 * ============================================================================
 *
 * Single Responsibility:
 *   Translate a validated `BoxEligibleSignal` into an executable risk plan:
 *     - `CASH_EQ`: uses exact spot Entry / SL / T1..T3 levels, sizes shares
 *       strictly against `capitalInr` & `riskPerTradePct`.
 *     - `INDEX_OPT` / `STOCK_OPT`: translates spot risk/targets into option
 *       premium levels ONLY when real observed `option.ltp`, `lotSize`,
 *       `strike`, `strikeStep`, `dteDays`, and `ivPct` exist (via
 *       `STRATEGIES_LIB` `calcBlackScholesOption` + `buildOptionPositionPlan`).
 *       Zero fake delta (`0.5`) or fake IV fabrication!
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `buildOptionPositionPlan`, `calcBlackScholesOption`,
 *              `hasValidStructuralRR` from `../STRATEGIES_LIB`.
 *   - Exports: `buildCashEquityRiskPlan`, `buildOptionRiskPlan`.
 *   - State:   Stateless pure functions.
 *
 * Connected Modules:
 *   - Upstream:   `../STRATEGIES_LIB`, `BOOSTER_CONFIG.ts`,
 *                 `BOOSTER_TYPES.ts`, `OPTION_CONTRACT_PICKER.ts`.
 *   - Downstream: `SETUP_ENGINE.ts`, `SETUP_CARD.tsx`, `INSPECTOR_MODAL.tsx`.
 * ============================================================================
 */

import {
  buildOptionPositionPlan,
  calcBlackScholesOption,
  hasValidStructuralRR,
  type BoxEligibleSignal,
} from "../STRATEGIES_LIB";
import { BOOSTER_CONFIG } from "./BOOSTER_CONFIG";
import type { BoosterRiskPlan, OptionContractPick } from "./BOOSTER_TYPES";

function round2(value: number): number {
  const r = Math.round(value * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Pure spot Intraday Cash Equity risk & share-sizing plan (`LONG` or `SHORT`).
 */
export function buildCashEquityRiskPlan(
  signal: BoxEligibleSignal,
  capitalInr: number = BOOSTER_CONFIG.defaultCapitalInr,
  riskPerTradePct: number = BOOSTER_CONFIG.defaultRiskPerTradePct,
): BoosterRiskPlan {
  const entry = round2(signal.entry);
  const sl = round2(signal.protectedSl);
  const targets = signal.targets.map((t) => round2(t.price));
  const riskPerUnit = Math.abs(entry - sl);
  const firstTarget = targets[0] ?? NaN;
  const rr =
    riskPerUnit > 0 && Number.isFinite(firstTarget)
      ? Math.round((Math.abs(firstTarget - entry) / riskPerUnit) * 100) / 100
      : 0;
  const rrGatePassed =
    Number.isFinite(firstTarget) &&
    hasValidStructuralRR(
      signal.direction,
      entry,
      sl,
      firstTarget,
      BOOSTER_CONFIG.minStructuralRR,
    );

  const validCap = Number.isFinite(capitalInr) && capitalInr > 0 ? capitalInr : 0;
  const validRiskPct =
    Number.isFinite(riskPerTradePct) && riskPerTradePct > 0
      ? riskPerTradePct
      : 0;
  const maxRiskBudget = validCap * (validRiskPct / 100);

  let qty: number | null = null;
  let capitalRequiredInr: number | null = null;
  let maxRiskInr: number | null = null;
  if (validCap > 0 && riskPerUnit > 0 && entry > 0) {
    const riskQty = maxRiskBudget > 0 ? Math.floor(maxRiskBudget / riskPerUnit) : 0;
    const capQty = Math.floor(validCap / entry);
    const sized = Math.min(riskQty, capQty);
    if (sized > 0) {
      qty = sized;
      capitalRequiredInr = round2(sized * entry);
      maxRiskInr = round2(sized * riskPerUnit);
    }
  }

  return {
    mode: "CASH_EQUITY",
    entry,
    sl,
    targets,
    rr,
    rrGatePassed,
    riskPerUnit: round2(riskPerUnit),
    qty,
    lots: null,
    capitalRequiredInr,
    maxRiskInr,
    optionPlan: null,
    unavailableReason:
      qty === null && validCap > 0
        ? "1 share exceeds configured risk/capital limit."
        : null,
  };
}

/**
 * Builds an option-premium plan strictly from real chain LTP, lot size,
 * expiry DTE, and live observed IV via Black-Scholes delta translation.
 * Falls back honestly with `optionPlan: null` when any real input is absent.
 */
export function buildOptionRiskPlan(params: {
  readonly signal: BoxEligibleSignal;
  readonly spotLtp: number;
  readonly optionPick: OptionContractPick;
  readonly strikeStep: number | null;
  readonly capitalInr?: number;
  readonly riskPerTradePct?: number;
}): BoosterRiskPlan {
  const { signal, optionPick, spotLtp, strikeStep } = params;
  const capitalInr = params.capitalInr ?? BOOSTER_CONFIG.defaultCapitalInr;
  const riskPerTradePct =
    params.riskPerTradePct ?? BOOSTER_CONFIG.defaultRiskPerTradePct;

  const spotRisk = Math.abs(signal.entry - signal.protectedSl);
  const spotTargets = signal.targets.map((t) => round2(t.price));
  const firstSpotTarget = spotTargets[0] ?? NaN;
  const spotRR =
    spotRisk > 0 && Number.isFinite(firstSpotTarget)
      ? Math.round((Math.abs(firstSpotTarget - signal.entry) / spotRisk) * 100) /
        100
      : 0;
  const spotRrGate =
    Number.isFinite(firstSpotTarget) &&
    hasValidStructuralRR(
      signal.direction,
      signal.entry,
      signal.protectedSl,
      firstSpotTarget,
      BOOSTER_CONFIG.minStructuralRR,
    );

  // Guard: require real observed option LTP, strike, lot size, DTE, IV, step.
  const missing: string[] = [];
  if (optionPick.ltp === null || optionPick.ltp <= 0) missing.push("live LTP");
  if (optionPick.strike === null || optionPick.strike <= 0) missing.push("strike");
  if (optionPick.lotSize === null || optionPick.lotSize <= 0)
    missing.push("lot size");
  if (optionPick.dteDays === null || optionPick.dteDays <= 0) missing.push("DTE");
  if (optionPick.ivPct === null || optionPick.ivPct <= 0) missing.push("live IV");
  if (strikeStep === null || strikeStep <= 0) missing.push("strike step");

  if (missing.length > 0) {
    return {
      mode: "OPTION",
      entry: optionPick.ltp ?? round2(signal.entry),
      sl: round2(signal.protectedSl),
      targets: spotTargets,
      rr: spotRR,
      rrGatePassed: spotRrGate,
      riskPerUnit: round2(spotRisk),
      qty: null,
      lots: null,
      capitalRequiredInr: null,
      maxRiskInr: null,
      optionPlan: null,
      unavailableReason: `Option premium SL/T1 unavailable (missing ${missing.join(", ")}). Showing spot structure.`,
    };
  }

  const ltp = optionPick.ltp as number;
  const strike = optionPick.strike as number;
  const lotSize = optionPick.lotSize as number;
  const dteDays = optionPick.dteDays as number;
  const ivDecimal = (optionPick.ivPct as number) / 100;
  const step = strikeStep as number;
  const right = signal.direction === "LONG" ? "CALL" : "PUT";

  const bs = calcBlackScholesOption({
    right,
    spot: spotLtp,
    strike,
    dteDays,
    volatility: ivDecimal,
  });
  const absDelta = bs ? Math.abs(bs.delta) : 0;
  if (!Number.isFinite(absDelta) || absDelta <= 0.05) {
    return {
      mode: "OPTION",
      entry: round2(ltp),
      sl: round2(signal.protectedSl),
      targets: spotTargets,
      rr: spotRR,
      rrGatePassed: spotRrGate,
      riskPerUnit: round2(spotRisk),
      qty: null,
      lots: null,
      capitalRequiredInr: null,
      maxRiskInr: null,
      optionPlan: null,
      unavailableReason:
        "Live Black-Scholes delta too small/unavailable for premium translation.",
    };
  }

  const gamma = bs && Number.isFinite(bs.gamma) ? Math.max(0, bs.gamma) : 0;
  const translateMove = (spotMovePts: number): number =>
    round2(Math.max(0.05, ltp + absDelta * spotMovePts + 0.5 * gamma * spotMovePts * spotMovePts * (spotMovePts >= 0 ? 1 : -1)));

  const slPrem = Math.min(round2(ltp - 0.05), translateMove(-spotRisk));
  const safeSlPrem = Math.max(0.05, slPrem);
  const premTargets = signal.targets
    .map((t) => {
      const favMove =
        signal.direction === "LONG"
          ? t.price - signal.entry
          : signal.entry - t.price;
      return translateMove(Math.max(0, favMove));
    })
    .filter((p) => p > ltp);

  const optionPlan = buildOptionPositionPlan({
    direction: signal.direction,
    spot: spotLtp,
    strike,
    strikeStep: step,
    lotSize,
    optionLtp: ltp,
    optionSlLtp: safeSlPrem,
    optionTargetsLtp: premTargets,
    capitalInr,
    riskPerTradePct,
    dteDays,
    impliedVol: ivDecimal,
  });

  const premRisk = Math.max(0, round2(ltp - safeSlPrem));
  const firstPremTarget = premTargets[0] ?? NaN;
  const premRR =
    premRisk > 0 && Number.isFinite(firstPremTarget)
      ? Math.round(((firstPremTarget - ltp) / premRisk) * 100) / 100
      : spotRR;

  return {
    mode: "OPTION",
    entry: round2(ltp),
    sl: round2(safeSlPrem),
    targets: premTargets,
    rr: premRR,
    rrGatePassed: premRR >= BOOSTER_CONFIG.minStructuralRR,
    riskPerUnit: premRisk,
    qty: optionPlan?.totalQty ?? null,
    lots: optionPlan?.lots ?? null,
    capitalRequiredInr:
      optionPlan !== null ? round2(optionPlan.capitalRequiredInr) : null,
    maxRiskInr:
      optionPlan !== null ? round2(optionPlan.maxRiskInr) : null,
    optionPlan,
    unavailableReason:
      optionPlan === null
        ? `1 lot (${lotSize} qty @ ₹${round2(ltp)}) exceeds capital/risk budget.`
        : null,
  };
}
