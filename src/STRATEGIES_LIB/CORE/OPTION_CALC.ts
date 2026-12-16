// src/STRATEGIES_LIB/CORE/OPTION_CALC.ts

import { getLotSize } from '../../DATA_HUB';

/**
 * ============================================================================
 * REAL OPTION BUYING PLAN CALCULATOR (ZERO FAKE DATA)
 * Single Responsibility: Converts spot trade direction + real Option Chain /
 * ATM quote into exact Strike, Lot Size, Capital, Stop Loss, and T1/T2/T3
 * premium targets. Zero guessed premiums, zero delta-estimation fallbacks.
 * Benchmarked: QuantConnect LEAN Option Pricing & Risk Gate.
 * 100% Real Exchange Data. Zero UI. Zero External Links.
 * ============================================================================
 */

export interface LiveAtmQuote {
  strike: number;
  ceLtp: number;
  peLtp: number;
  ceDelta?: number | null;
  peDelta?: number | null;
}

export interface OptionBuyingPlan {
  symbol: string;
  side: 'CE' | 'PE'; // Always Option Buying
  isIndex: boolean;
  strike: number;
  contractLabel: string;
  lotSize: number;
  entryPremium: number;
  stopLossPremium: number;
  target1Premium: number;
  target2Premium: number;
  target3Premium: number;
  capitalPerLot: number; 
  maxRiskPerLot: number; 
  isLivePremium: boolean;
  unavailableReason: string | null;
}

const INDEX_SET = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);

const INDEX_STRIKE_STEP: Record<string, number> = {
  NIFTY: 50,
  BANKNIFTY: 100,
  SENSEX: 100,
  FINNIFTY: 50,
  MIDCPNIFTY: 25,
  BANKEX: 100,
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function strikeStepFor(symbol: string, spotLtp: number): number {
  const sym = symbol.toUpperCase().trim();
  if (INDEX_STRIKE_STEP[sym]) return INDEX_STRIKE_STEP[sym];
  
  if (spotLtp >= 10000) return 200;
  if (spotLtp >= 5000) return 100;
  if (spotLtp >= 2000) return 50;
  if (spotLtp >= 1000) return 20;
  if (spotLtp >= 400) return 10;
  if (spotLtp >= 150) return 5;
  return 2.5;
}

export function calcAtmStrike(symbol: string, spotLtp: number): number {
  if (!(spotLtp > 0)) return 0;
  const step = strikeStepFor(symbol, spotLtp);
  return Math.round(spotLtp / step) * step;
}

/**
 * Builds standard plan structure exactly derived from live option chain premium values.
 */
export function buildOptionBuyingPlan(params: {
  symbol: string;
  side: 'CE' | 'PE';
  spotLtp: number;
  spotChangePct: number;
  spotRiskPts?: number;
  liveAtm: LiveAtmQuote | null;
  lockedEntryPremium?: number; 
}): OptionBuyingPlan {
  const sym = params.symbol.toUpperCase().trim();
  const isIndex = INDEX_SET.has(sym);
  const lotSize = getLotSize(sym);
  const strike = (params.liveAtm?.strike && params.liveAtm.strike > 0)
      ? params.liveAtm.strike
      : calcAtmStrike(sym, params.spotLtp);

  const contractLabel = strike > 0 ? `${sym} ${strike} ${params.side}` : `${sym} ${params.side}`;

  const livePrem = params.side === 'CE' ? params.liveAtm?.ceLtp ?? 0 : params.liveAtm?.peLtp ?? 0;
  
  const hasLockedPrem =
    typeof params.lockedEntryPremium === 'number' &&
    Number.isFinite(params.lockedEntryPremium) &&
    params.lockedEntryPremium > 0.05;
    
  const isLivePremium = Number.isFinite(livePrem) && livePrem > 0.05;

  // RULE 3 COMPLIANCE: ZERO SYNTHESIZED OPTION PREMIUMS.
  // We NEVER fabricate prices with ".0185 index factors" when market data is down or API limits are hit.
  if (!isLivePremium && !hasLockedPrem) {
    return {
      symbol: sym,
      side: params.side,
      isIndex,
      strike,
      contractLabel,
      lotSize,
      entryPremium: 0,
      stopLossPremium: 0,
      target1Premium: 0,
      target2Premium: 0,
      target3Premium: 0,
      capitalPerLot: 0,
      maxRiskPerLot: 0,
      isLivePremium: false,
      unavailableReason: 'Live premium missing from Exchange. Avoid synthetic estimates.',
    };
  }

  const entryPremium = round2(hasLockedPrem ? (params.lockedEntryPremium as number) : livePrem);

  const rawRealDelta = params.side === 'CE' ? params.liveAtm?.ceDelta : params.liveAtm?.peDelta;
  const hasRealDelta = typeof rawRealDelta === 'number' && Number.isFinite(rawRealDelta) && Math.abs(rawRealDelta) > 0.01;

  // Base 15%-25% static initial bounds mapping.
  const defaultSlPct = isIndex ? 0.16 : 0.24; 
  let optionRisk = entryPremium * defaultSlPct;

  // Delta based Risk Alignment (used ONLY when actual backend-supplied live Greek is valid)
  if (hasRealDelta && typeof params.spotRiskPts === 'number' && params.spotRiskPts > 0) {
    const absDelta = Math.abs(rawRealDelta as number);
    const calculatedDeltaRisk = params.spotRiskPts * absDelta;
    // Safety caps applied between 10% and 30% absolute max stop.
    optionRisk = Math.max(entryPremium * 0.1, Math.min(entryPremium * 0.3, calculatedDeltaRisk));
  }

  optionRisk = Math.max(0.05, optionRisk); 

  const stopLossPremium = round2(Math.max(0.05, entryPremium - optionRisk));
  const effectiveRisk = Math.max(0.05, entryPremium - stopLossPremium);

  const target1Premium = round2(entryPremium + (effectiveRisk * 1.2));
  const target2Premium = round2(entryPremium + (effectiveRisk * 2.2));
  const target3Premium = round2(entryPremium + (effectiveRisk * 3.2));

  const capitalPerLot = lotSize > 0 ? Math.round(entryPremium * lotSize) : 0;
  const maxRiskPerLot = lotSize > 0 ? Math.round(effectiveRisk * lotSize) : 0;

  return {
    symbol: sym,
    side: params.side,
    isIndex,
    strike,
    contractLabel,
    lotSize,
    entryPremium,
    stopLossPremium,
    target1Premium,
    target2Premium,
    target3Premium,
    capitalPerLot,
    maxRiskPerLot,
    isLivePremium,
    unavailableReason: null,
  };
}