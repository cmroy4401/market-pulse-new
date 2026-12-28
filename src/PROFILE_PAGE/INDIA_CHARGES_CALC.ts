// src/PROFILE_PAGE/INDIA_CHARGES_CALC.ts
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/INDIA_CHARGES_CALC.ts — STEP 05 (FILE 02/13)
 * INDIA NSE/BSE STATUTORY CHARGES CALCULATOR & R:R POSITION SIZER (PURE MATH)
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide deterministic, configurable Indian retail trading charge math and
 *   risk-based position sizing with zero React, DOM, or Futures logic:
 *     - Centralizes dated NSE/BSE statutory rate constants (Brokerage, STT,
 *       Exchange Txn, SEBI Turnover Fee, Stamp Duty, 18% GST) for
 *       `EQUITY_INTRADAY`, `EQUITY_DELIVERY`, `OPTION_CE`, and `OPTION_PE`.
 *     - Computes full `TradeChargesBreakdown`, `grossPnl`, `netPnl`, and
 *       `breakevenPoints` for both `LONG` and `SHORT` trades (including
 *       single-leg open trades and ₹0 expired option exits).
 *     - Computes `calculatePositionSize()` with risk amount, per-unit risk,
 *       optional lot-size snapping, `rMultipleTarget`, `breakevenWinRatePct`,
 *       and round-trip `estimatedCharges`.
 *     - Computes safe `computeTradeRMultiple()` with finite-number guards
 *       (zero `NaN` / `Infinity` leaks when `stopLoss === entryPrice`).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `createZeroChargesBreakdown`, `InstrumentType`,
 *              `TradeChargesBreakdown`, `TradeSide` from `./JOURNAL_TYPES`.
 *   - Exports: `INDIA_CHARGE_RATES_EFFECTIVE_DATE`,
 *              `InstrumentChargeRateRule`, `IndiaChargeRateConfig`,
 *              `DEFAULT_INDIA_CHARGE_RATES`, `TradeChargesInput`,
 *              `TradeChargesResult`, `PositionSizeInput`,
 *              `PositionSizeResult`, `TradeRMultipleInput`,
 *              `calculateTradeCharges`, `calculatePositionSize`,
 *              `computeTradeRMultiple`.
 *   - State:   Pure functions & frozen rate tables; zero mutable state.
 *
 * Connected Modules:
 *   - Upstream:   `JOURNAL_TYPES.ts` (01/13).
 *   - Downstream: `JOURNAL_DB.ts` (03/13), `TRADE_FORM_MODAL.tsx` (08/13),
 *                 `PROFILE_PAGE.tsx` (11/13), and `index.ts` (13/13).
 * ============================================================================
 */

import {
  createZeroChargesBreakdown,
  type InstrumentType,
  type TradeChargesBreakdown,
  type TradeSide,
} from "./JOURNAL_TYPES";

/**
 * Effective date of the default NSE statutory schedule (Finance Act 2024 STT
 * revision + SEBI Oct 2024 true-to-label flat exchange transaction charges).
 */
export const INDIA_CHARGE_RATES_EFFECTIVE_DATE = "2024-10-01" as const;

export interface InstrumentChargeRateRule {
  /** Brokerage mode: flat per order leg, or pct of leg turnover capped at flat fee. */
  readonly brokerageMode: "FLAT_PER_ORDER" | "PCT_CAPPED_AT_FLAT";
  /** Percentage cap applied when `brokerageMode === "PCT_CAPPED_AT_FLAT"`. */
  readonly brokeragePctCap: number;
  /** STT rate applied on buy turnover (decimal, e.g. 0.001 = 0.1%). */
  readonly sttBuyRate: number;
  /** STT rate applied on sell turnover (decimal, e.g. 0.00025 = 0.025%). */
  readonly sttSellRate: number;
  /** Exchange transaction charge on total turnover (buy + sell). */
  readonly exchangeTxnRate: number;
  /** SEBI turnover fee on total turnover (₹10 per crore = 0.000001). */
  readonly sebiTurnoverRate: number;
  /** Stamp duty rate on buy turnover only. */
  readonly stampDutyBuyRate: number;
}

export interface IndiaChargeRateConfig {
  readonly effectiveDate: string;
  readonly gstRate: number;
  readonly defaultBrokeragePerOrderInr: number;
  readonly rules: Readonly<Record<InstrumentType, InstrumentChargeRateRule>>;
}

export interface TradeChargesInput {
  readonly instrumentType: InstrumentType;
  readonly side: TradeSide;
  readonly entryPrice: number;
  readonly exitPrice?: number;
  readonly qty: number;
  readonly brokeragePerOrderInr?: number;
  readonly rates?: Partial<IndiaChargeRateConfig>;
}

export interface TradeChargesResult extends TradeChargesBreakdown {
  readonly buyTurnover: number;
  readonly sellTurnover: number;
  readonly totalTurnover: number;
  readonly grossPnl: number;
  readonly netPnl: number;
  readonly breakevenPoints: number;
}

export interface PositionSizeInput {
  readonly capitalInr: number;
  readonly riskPct: number;
  readonly entryPrice: number;
  readonly stopLoss: number;
  readonly target?: number;
  readonly instrumentType: InstrumentType;
  readonly side?: TradeSide;
  readonly brokeragePerOrderInr?: number;
  readonly lotSize?: number;
  readonly rates?: Partial<IndiaChargeRateConfig>;
}

export interface PositionSizeResult {
  readonly riskAmountInr: number;
  readonly perShareRisk: number;
  readonly recommendedQty: number;
  readonly rMultipleTarget: number | null;
  readonly breakevenWinRatePct: number | null;
  readonly estimatedCharges: TradeChargesBreakdown;
  readonly capitalRequiredInr: number;
  readonly grossRewardInr: number | null;
  readonly netRewardInr: number | null;
  readonly inferredSide: TradeSide;
  readonly isValid: boolean;
  readonly validationError: string | null;
}

export interface TradeRMultipleInput {
  readonly side: TradeSide;
  readonly entryPrice: number;
  readonly exitPrice?: number;
  readonly stopLoss?: number;
  readonly qty: number;
  readonly netPnl?: number;
}

const OPTION_RULE: InstrumentChargeRateRule = Object.freeze({
  brokerageMode: "FLAT_PER_ORDER",
  brokeragePctCap: 0,
  sttBuyRate: 0,
  sttSellRate: 0.001, // 0.1% on sell premium (effective 2024-10-01)
  exchangeTxnRate: 0.0003503, // NSE Options true-to-label 0.03503%
  sebiTurnoverRate: 0.000001, // ₹10 / crore
  stampDutyBuyRate: 0.00003, // 0.003% on buy side
});

export const DEFAULT_INDIA_CHARGE_RATES: IndiaChargeRateConfig = Object.freeze({
  effectiveDate: INDIA_CHARGE_RATES_EFFECTIVE_DATE,
  gstRate: 0.18,
  defaultBrokeragePerOrderInr: 20,
  rules: Object.freeze({
    EQUITY_INTRADAY: Object.freeze({
      brokerageMode: "PCT_CAPPED_AT_FLAT",
      brokeragePctCap: 0.0003, // 0.03% or flat ₹20/order, whichever is lower
      sttBuyRate: 0,
      sttSellRate: 0.00025, // 0.025% on sell side
      exchangeTxnRate: 0.0000297, // NSE CM true-to-label 0.00297%
      sebiTurnoverRate: 0.000001, // ₹10 / crore
      stampDutyBuyRate: 0.00003, // 0.003% on buy side
    }),
    EQUITY_DELIVERY: Object.freeze({
      brokerageMode: "PCT_CAPPED_AT_FLAT",
      brokeragePctCap: 0.025, // Up to 2.5% capped at configured flat brokerage (0 if ₹0 delivery)
      sttBuyRate: 0.001, // 0.1% on buy side
      sttSellRate: 0.001, // 0.1% on sell side
      exchangeTxnRate: 0.0000297, // NSE CM true-to-label 0.00297%
      sebiTurnoverRate: 0.000001, // ₹10 / crore
      stampDutyBuyRate: 0.00015, // 0.015% on buy side
    }),
    OPTION_CE: OPTION_RULE,
    OPTION_PE: OPTION_RULE,
  }),
});

function isFinitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function resolveRateConfig(
  override?: Partial<IndiaChargeRateConfig>,
): IndiaChargeRateConfig {
  if (!override) return DEFAULT_INDIA_CHARGE_RATES;
  return {
    effectiveDate:
      override.effectiveDate ?? DEFAULT_INDIA_CHARGE_RATES.effectiveDate,
    gstRate: isFiniteNonNegative(override.gstRate)
      ? override.gstRate
      : DEFAULT_INDIA_CHARGE_RATES.gstRate,
    defaultBrokeragePerOrderInr: isFiniteNonNegative(
      override.defaultBrokeragePerOrderInr,
    )
      ? override.defaultBrokeragePerOrderInr
      : DEFAULT_INDIA_CHARGE_RATES.defaultBrokeragePerOrderInr,
    rules: override.rules
      ? {
          EQUITY_INTRADAY:
            override.rules.EQUITY_INTRADAY ??
            DEFAULT_INDIA_CHARGE_RATES.rules.EQUITY_INTRADAY,
          EQUITY_DELIVERY:
            override.rules.EQUITY_DELIVERY ??
            DEFAULT_INDIA_CHARGE_RATES.rules.EQUITY_DELIVERY,
          OPTION_CE:
            override.rules.OPTION_CE ??
            DEFAULT_INDIA_CHARGE_RATES.rules.OPTION_CE,
          OPTION_PE:
            override.rules.OPTION_PE ??
            DEFAULT_INDIA_CHARGE_RATES.rules.OPTION_PE,
        }
      : DEFAULT_INDIA_CHARGE_RATES.rules,
  };
}

function computeLegBrokerage(
  legTurnover: number,
  flatPerOrder: number,
  rule: InstrumentChargeRateRule,
  isExecutedLeg: boolean,
): number {
  if (!isExecutedLeg || flatPerOrder <= 0) return 0;
  if (rule.brokerageMode === "FLAT_PER_ORDER") {
    return flatPerOrder;
  }
  if (legTurnover <= 0) return 0;
  return Math.min(flatPerOrder, legTurnover * rule.brokeragePctCap);
}

/**
 * Calculates full NSE/BSE brokerage & statutory charges, gross P&L, net P&L,
 * and per-unit breakeven points for Spot Equity and Options trades.
 *
 * Note: An explicit `exitPrice === 0` is treated as a valid closed exit (e.g.,
 * an OTM option expiring worthless), whereas `exitPrice === undefined` models
 * an open single-leg trade.
 */
export function calculateTradeCharges(
  input: TradeChargesInput,
): TradeChargesResult {
  const { instrumentType, side, entryPrice, exitPrice, qty } = input;
  const zero = createZeroChargesBreakdown();

  if (!isFinitePositive(qty) || !isFiniteNonNegative(entryPrice)) {
    return {
      ...zero,
      buyTurnover: 0,
      sellTurnover: 0,
      totalTurnover: 0,
      grossPnl: 0,
      netPnl: 0,
      breakevenPoints: 0,
    };
  }

  const config = resolveRateConfig(input.rates);
  const rule = config.rules[instrumentType];
  const flatBrokerage = isFiniteNonNegative(input.brokeragePerOrderInr)
    ? input.brokeragePerOrderInr
    : config.defaultBrokeragePerOrderInr;

  const hasExit = isFiniteNonNegative(exitPrice);
  const entryTurnover = entryPrice * qty;
  const exitTurnover = hasExit ? exitPrice * qty : 0;

  const buyTurnover = side === "LONG" ? entryTurnover : exitTurnover;
  const sellTurnover = side === "LONG" ? exitTurnover : entryTurnover;
  const totalTurnover = buyTurnover + sellTurnover;

  const buyExecuted = side === "LONG" ? true : hasExit;
  const sellExecuted = side === "SHORT" ? true : hasExit;

  // Expired worthless option exit (₹0) does not incur an exit order brokerage.
  const buyBrokerage = computeLegBrokerage(
    buyTurnover,
    flatBrokerage,
    rule,
    buyExecuted && (side === "LONG" || (hasExit && exitPrice > 0)),
  );
  const sellBrokerage = computeLegBrokerage(
    sellTurnover,
    flatBrokerage,
    rule,
    sellExecuted && (side === "SHORT" || (hasExit && exitPrice > 0)),
  );

  const rawBrokerage = buyBrokerage + sellBrokerage;
  const rawStt =
    buyTurnover * rule.sttBuyRate + sellTurnover * rule.sttSellRate;
  const rawExchangeTxn = totalTurnover * rule.exchangeTxnRate;
  const rawSebiFee = totalTurnover * rule.sebiTurnoverRate;
  const rawStampDuty = buyTurnover * rule.stampDutyBuyRate;
  const rawGst =
    (rawBrokerage + rawExchangeTxn + rawSebiFee) * config.gstRate;

  const brokerage = roundTo(rawBrokerage, 2);
  const stt = roundTo(rawStt, 2);
  const exchangeTxn = roundTo(rawExchangeTxn, 2);
  const sebiFee = roundTo(rawSebiFee, 2);
  const stampDuty = roundTo(rawStampDuty, 2);
  const gst = roundTo(rawGst, 2);
  const totalCharges = roundTo(
    brokerage + stt + exchangeTxn + sebiFee + stampDuty + gst,
    2,
  );

  const rawGrossPnl = hasExit
    ? side === "LONG"
      ? (exitPrice - entryPrice) * qty
      : (entryPrice - exitPrice) * qty
    : 0;
  const grossPnl = roundTo(rawGrossPnl, 2);
  const netPnl = roundTo(grossPnl - totalCharges, 2);
  const breakevenPoints = qty > 0 ? roundTo(totalCharges / qty, 4) : 0;

  return {
    brokerage,
    stt,
    exchangeTxn,
    sebiFee,
    stampDuty,
    gst,
    totalCharges,
    buyTurnover: roundTo(buyTurnover, 2),
    sellTurnover: roundTo(sellTurnover, 2),
    totalTurnover: roundTo(totalTurnover, 2),
    grossPnl,
    netPnl,
    breakevenPoints,
  };
}

/**
 * Computes institutional R-multiple from entry, stop-loss, quantity, and realized
 * net P&L (falling back to price-based R if `netPnl` is omitted). Returns
 * `null` whenever risk is undefined, zero, or inverted (zero `Infinity`/`NaN`).
 */
export function computeTradeRMultiple(
  input: TradeRMultipleInput,
): number | null {
  const { side, entryPrice, exitPrice, stopLoss, qty, netPnl } = input;
  if (
    !isFinitePositive(entryPrice) ||
    !isFinitePositive(qty) ||
    !isFiniteNonNegative(stopLoss)
  ) {
    return null;
  }

  const perUnitRisk =
    side === "LONG" ? entryPrice - stopLoss : stopLoss - entryPrice;
  if (!Number.isFinite(perUnitRisk) || perUnitRisk <= 0) {
    return null;
  }

  const initialRiskInr = perUnitRisk * qty;
  if (!Number.isFinite(initialRiskInr) || initialRiskInr <= 0) {
    return null;
  }

  if (typeof netPnl === "number" && Number.isFinite(netPnl)) {
    return roundTo(netPnl / initialRiskInr, 2);
  }

  if (isFiniteNonNegative(exitPrice)) {
    const priceDiff =
      side === "LONG" ? exitPrice - entryPrice : entryPrice - exitPrice;
    return roundTo(priceDiff / perUnitRisk, 2);
  }

  return null;
}

/**
 * Risk-based position sizer with structural R:R target, breakeven win rate,
 * optional lot-size snapping, and estimated Indian statutory charges.
 */
export function calculatePositionSize(
  input: PositionSizeInput,
): PositionSizeResult {
  const {
    capitalInr,
    riskPct,
    entryPrice,
    stopLoss,
    target,
    instrumentType,
    brokeragePerOrderInr,
    lotSize,
    rates,
  } = input;

  const inferredSide: TradeSide =
    input.side ?? (stopLoss <= entryPrice ? "LONG" : "SHORT");

  const makeInvalid = (validationError: string): PositionSizeResult => ({
    riskAmountInr: 0,
    perShareRisk: 0,
    recommendedQty: 0,
    rMultipleTarget: null,
    breakevenWinRatePct: null,
    estimatedCharges: createZeroChargesBreakdown(),
    capitalRequiredInr: 0,
    grossRewardInr: null,
    netRewardInr: null,
    inferredSide,
    isValid: false,
    validationError,
  });

  if (!isFinitePositive(capitalInr)) {
    return makeInvalid("Capital must be greater than zero.");
  }
  if (!isFinitePositive(riskPct) || riskPct > 100) {
    return makeInvalid("Risk percentage must be between 0 and 100.");
  }
  if (!isFinitePositive(entryPrice)) {
    return makeInvalid("Entry price must be greater than zero.");
  }
  if (!isFiniteNonNegative(stopLoss)) {
    return makeInvalid("Stop loss must be a valid non-negative price.");
  }
  if (stopLoss === entryPrice) {
    return makeInvalid("Stop loss cannot equal entry price.");
  }

  const rawPerShareRisk =
    inferredSide === "LONG" ? entryPrice - stopLoss : stopLoss - entryPrice;
  if (!Number.isFinite(rawPerShareRisk) || rawPerShareRisk <= 0) {
    return makeInvalid(
      inferredSide === "LONG"
        ? "For a LONG setup, stop loss must be below entry price."
        : "For a SHORT setup, stop loss must be above entry price.",
    );
  }

  const riskAmountInr = roundTo((capitalInr * riskPct) / 100, 2);
  const perShareRisk = roundTo(rawPerShareRisk, 4);

  if (
    lotSize !== undefined &&
    (!isFinitePositive(lotSize) || !Number.isInteger(lotSize))
  ) {
    return makeInvalid("Lot size must be a positive whole number.");
  }
  const safeLotSize = lotSize ?? 1;
  const rawQty = Math.floor(riskAmountInr / rawPerShareRisk);
  const recommendedQty =
    safeLotSize > 1
      ? Math.floor(rawQty / safeLotSize) * safeLotSize
      : Math.max(0, rawQty);

  const hasValidTarget = isFiniteNonNegative(target);
  let rMultipleTarget: number | null = null;
  let breakevenWinRatePct: number | null = null;

  if (hasValidTarget) {
    const perShareReward =
      inferredSide === "LONG" ? target - entryPrice : entryPrice - target;
    if (Number.isFinite(perShareReward) && perShareReward > 0) {
      const rawR = perShareReward / rawPerShareRisk;
      rMultipleTarget = roundTo(rawR, 2);
      breakevenWinRatePct = roundTo(100 / (1 + rawR), 2);
    }
  }

  const estimatedExitPrice = hasValidTarget ? target : entryPrice;
  const chargeCalc =
    recommendedQty > 0
      ? calculateTradeCharges({
          instrumentType,
          side: inferredSide,
          entryPrice,
          exitPrice: estimatedExitPrice,
          qty: recommendedQty,
          brokeragePerOrderInr,
          rates,
        })
      : null;

  const estimatedCharges: TradeChargesBreakdown = chargeCalc
    ? {
        brokerage: chargeCalc.brokerage,
        stt: chargeCalc.stt,
        exchangeTxn: chargeCalc.exchangeTxn,
        sebiFee: chargeCalc.sebiFee,
        stampDuty: chargeCalc.stampDuty,
        gst: chargeCalc.gst,
        totalCharges: chargeCalc.totalCharges,
      }
    : createZeroChargesBreakdown();

  const capitalRequiredInr = roundTo(recommendedQty * entryPrice, 2);
  const grossRewardInr =
    hasValidTarget && recommendedQty > 0 && chargeCalc
      ? chargeCalc.grossPnl
      : null;
  const netRewardInr =
    hasValidTarget && recommendedQty > 0 && chargeCalc
      ? chargeCalc.netPnl
      : null;

  return {
    riskAmountInr,
    perShareRisk,
    recommendedQty,
    rMultipleTarget,
    breakevenWinRatePct,
    estimatedCharges,
    capitalRequiredInr,
    grossRewardInr,
    netRewardInr,
    inferredSide,
    isValid: true,
    validationError: null,
  };
}
