// src/ai-agents/riskManagerAgent.ts
import type { OptionBuyingPlan } from '../strategies/optionPremiumCalc';

export interface UserRiskProfile {
  capitalInr: number; // Default ₹1,00,000
  maxRiskPerTradePct: number; // Default 2.0% (₹2,000 max loss per trade)
  maxPositionCapPct: number; // Default 25.0% (₹25,000 max option capital deployed)
}

export interface RiskAgentReport {
  agent: 'RISK';
  recommendedLots: number;
  totalQty: number;
  capitalRequiredInr: number;
  capitalPct: number;
  maxLossInr: number;
  riskPctOfCapital: number;
  status: 'SAFE' | 'SIZE_DOWN' | 'OVER_LIMIT';
  ruleLabel: string;
  trailingAdvice: string;
  summary: string;
}

const RISK_STORAGE_KEY = 'sp_user_risk_profile_v1';

export const DEFAULT_RISK_PROFILE: UserRiskProfile = {
  capitalInr: 100000,
  maxRiskPerTradePct: 2.0,
  maxPositionCapPct: 25.0,
};

export function loadUserRiskProfile(): UserRiskProfile {
  if (typeof window === 'undefined') return { ...DEFAULT_RISK_PROFILE };
  try {
    const raw = localStorage.getItem(RISK_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_RISK_PROFILE };
    const p = JSON.parse(raw);
    return {
      capitalInr: Math.max(10000, Number(p.capitalInr) || DEFAULT_RISK_PROFILE.capitalInr),
      maxRiskPerTradePct: Math.max(
        0.5,
        Math.min(10, Number(p.maxRiskPerTradePct) || DEFAULT_RISK_PROFILE.maxRiskPerTradePct)
      ),
      maxPositionCapPct: Math.max(
        5,
        Math.min(100, Number(p.maxPositionCapPct) || DEFAULT_RISK_PROFILE.maxPositionCapPct)
      ),
    };
  } catch {
    return { ...DEFAULT_RISK_PROFILE };
  }
}

export function saveUserRiskProfile(profile: UserRiskProfile): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(RISK_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * AGENT 7 (RISK & BUDGET MANAGER):
 * Calculates exact Option Buying Lot Size respecting both the Max Risk Cap (₹ loss at SL)
 * and Max Position Capital Cap (₹ premium deployed) on the user's account.
 */
export function runRiskManagerAgent(
  optionPlan: OptionBuyingPlan,
  customProfile?: UserRiskProfile
): RiskAgentReport {
  const profile = customProfile || loadUserRiskProfile();
  const maxRiskBudget = (profile.capitalInr * profile.maxRiskPerTradePct) / 100;
  const maxPosBudget = (profile.capitalInr * profile.maxPositionCapPct) / 100;

  const riskPerLot = Math.max(1, optionPlan.maxRiskPerLot);
  const capPerLot = Math.max(1, optionPlan.capitalPerLot);

  const lotsByRisk = Math.floor(maxRiskBudget / riskPerLot);
  const lotsByCap = Math.floor(maxPosBudget / capPerLot);
  const rawLots = Math.min(lotsByRisk, lotsByCap);

  let recommendedLots = Math.max(1, rawLots);
  let status: RiskAgentReport['status'] = 'SAFE';

  if (rawLots <= 0) {
    // Even 1 lot exceeds risk or capital limit
    recommendedLots = 1;
    status = riskPerLot > maxRiskBudget * 1.5 || capPerLot > profile.capitalInr * 0.6
      ? 'OVER_LIMIT'
      : 'SIZE_DOWN';
  } else if (lotsByCap < lotsByRisk) {
    status = 'SIZE_DOWN';
  }

  const totalQty = recommendedLots * optionPlan.lotSize;
  const capitalRequiredInr = recommendedLots * capPerLot;
  const capitalPct = Number(((capitalRequiredInr / profile.capitalInr) * 100).toFixed(1));
  const maxLossInr = recommendedLots * riskPerLot;
  const riskPctOfCapital = Number(((maxLossInr / profile.capitalInr) * 100).toFixed(2));

  const ruleLabel = `${recommendedLots} Lot (${totalQty} qty) · Risk ₹${maxLossInr.toLocaleString(
    'en-IN'
  )} (${riskPctOfCapital}%)`;

  const trailingAdvice = `Trail SL to Entry ₹${optionPlan.entryPremium.toFixed(
    1
  )} (BE) once T1 ₹${optionPlan.target1Premium.toFixed(1)} hits`;

  const summary =
    status === 'SAFE'
      ? `Approved ${ruleLabel} · Capital ₹${capitalRequiredInr.toLocaleString('en-IN')} (${capitalPct}%)`
      : status === 'SIZE_DOWN'
        ? `Cut size to 1 Lot (${totalQty} qty) · Risk ${riskPctOfCapital}% vs ${profile.maxRiskPerTradePct}% cap`
        : `Warning: 1 Lot costs ₹${capitalRequiredInr.toLocaleString('en-IN')} (${riskPctOfCapital}% risk) — exceeds ₹${profile.capitalInr.toLocaleString(
            'en-IN'
          )} budget`;

  return {
    agent: 'RISK',
    recommendedLots,
    totalQty,
    capitalRequiredInr,
    capitalPct,
    maxLossInr,
    riskPctOfCapital,
    status,
    ruleLabel,
    trailingAdvice,
    summary,
  };
}