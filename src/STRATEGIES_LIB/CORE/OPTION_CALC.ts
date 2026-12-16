// src/STRATEGIES_LIB/CORE/OPTION_CALC.ts

import { getLotSize } from '../../DATA_HUB';

export interface LiveAtmQuote {
  strike: number;
  ceLtp: number;
  peLtp: number;
}

export interface OptionBuyingPlan {
  symbol: string;
  side: 'CE' | 'PE';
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
}

const INDEX_STRIKE_STEP: Record<string, number> = {
  NIFTY: 50, BANKNIFTY: 100, SENSEX: 100, FINNIFTY: 50, MIDCPNIFTY: 25,
};

export function strikeStepFor(symbol: string, spotLtp: number): number {
  const sym = symbol.toUpperCase();
  if (INDEX_STRIKE_STEP[sym]) return INDEX_STRIKE_STEP[sym];
  if (spotLtp >= 10000) return 200;
  if (spotLtp >= 5000) return 100;
  if (spotLtp >= 2000) return 50;
  if (spotLtp >= 1000) return 20;
  if (spotLtp >= 400) return 10;
  return 5;
}

export function calcAtmStrike(symbol: string, spotLtp: number): number {
  const step = strikeStepFor(symbol, spotLtp);
  return Math.round(spotLtp / step) * step;
}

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
  const isIndex = !!INDEX_STRIKE_STEP[sym];
  const lotSize = getLotSize(sym);
  const strike = params.liveAtm?.strike || calcAtmStrike(sym, params.spotLtp);

  const livePrem = params.side === 'CE' ? params.liveAtm?.ceLtp ?? 0 : params.liveAtm?.peLtp ?? 0;
  const isLivePremium = livePrem > 0.5;

  let currentPremium = livePrem;
  if (!isLivePremium) {
    const baseFactor = isIndex ? 0.0065 : 0.0185;
    const dirMovePct = params.side === 'CE' ? Math.max(0, params.spotChangePct) : Math.max(0, -params.spotChangePct);
    const deltaBoost = 1 + Math.min(0.4, dirMovePct * 0.12);
    const intrinsic = params.side === 'CE' ? Math.max(0, params.spotLtp - strike) * 0.5 : Math.max(0, strike - params.spotLtp) * 0.5;
    currentPremium = Math.max(2.0, params.spotLtp * baseFactor * deltaBoost + intrinsic);
  }

  const entryPremium = Number((params.lockedEntryPremium && params.lockedEntryPremium > 0.5 ? params.lockedEntryPremium : currentPremium).toFixed(2));
  
  const ATM_DELTA = 0.52;
  const defaultSlPct = isIndex ? 0.16 : 0.22;
  let optionRisk = entryPremium * defaultSlPct;

  if (params.spotRiskPts && params.spotRiskPts > 0 && params.spotLtp > 0) {
    const deltaRisk = params.spotRiskPts * ATM_DELTA;
    optionRisk = Math.max(entryPremium * 0.1, Math.min(entryPremium * 0.28, deltaRisk));
  }
  optionRisk = Math.max(0.5, optionRisk);

  const stopLossPremium = Number(Math.max(0.5, entryPremium - optionRisk).toFixed(2));
  const capitalPerLot = Math.round(entryPremium * lotSize);
  const maxRiskPerLot = Math.round((entryPremium - stopLossPremium) * lotSize);

  return {
    symbol: sym, side: params.side, isIndex, strike, contractLabel: `${sym} ${strike} ${params.side}`,
    lotSize, entryPremium, stopLossPremium,
    target1Premium: Number((entryPremium + optionRisk * 1.2).toFixed(2)),
    target2Premium: Number((entryPremium + optionRisk * 2.2).toFixed(2)),
    target3Premium: Number((entryPremium + optionRisk * 3.2).toFixed(2)),
    capitalPerLot, maxRiskPerLot, isLivePremium,
  };
}