// src/STRATEGIES_LIB/CORE/RESEARCH_NOTE.ts

import { masterUniverse } from '../../DATA_HUB';
import type { Quote } from '../../DATA_HUB';
import type { LabCandle } from './FEATURE_BUILDER';

export interface SectorMacroDriver {
  factor: string;
  effect: 'positive' | 'negative' | 'mixed';
  why: string;
}

export interface StockResearchNote {
  symbol: string;
  name: string;
  sectorName: string;
  lotSize: number;
  isIndex: boolean;
  whatItDoes: string;
  summaryLines: string[];
  score: number;
  grade: 'Strong' | 'Good' | 'Average' | 'Weak' | 'Poor';
  pillars: Array<{ label: string; score: number }>;
  stats: {
    ltp: number;
    changePct: number;
    dayHigh: number;
    dayLow: number;
    atrPct: number;
    relVsNiftyPct: number;
    distFromHighPct: number;
    aboveEma20: boolean;
    aboveEma50: boolean;
    volumePace: number;
  };
  drivers: SectorMacroDriver[];
  peers: Array<{ symbol: string; name: string; ltp: number; changePct: number }>;
  swot: {
    strengths: string[];
    weaknesses: string[];
    opportunities: string[];
    threats: string[];
  };
}

const SECTOR_PROFILES: Record<string, { what: string; drivers: SectorMacroDriver[] }> = {
  pvt_bank: {
    what: 'Takes deposits and lends across retail, corporate and credit cards; earns the Net Interest Margin (NIM) spread.',
    drivers: [
      { factor: 'Credit / Loan Growth', effect: 'positive', why: 'Stronger credit demand directly lifts interest income' },
      { factor: 'RBI Interest Rates', effect: 'mixed', why: 'Rate cuts boost loan volume but compress NIM short-term' },
      { factor: 'RBI Regulations', effect: 'negative', why: 'Tighter unsecured lending norms impact growth' },
    ],
  },
  it: {
    what: 'Builds and maintains enterprise software, cloud & AI systems primarily for US and European clients.',
    drivers: [
      { factor: 'US Tech Budgets', effect: 'positive', why: 'Higher US/EU IT spending drives deal wins (TCV)' },
      { factor: 'Rupee vs USD', effect: 'positive', why: 'Revenues are earned in USD while costs are mostly in INR' },
    ],
  },
};

function clampScore(v: number): number {
  return Number(Math.max(0, Math.min(10, v)).toFixed(1));
}

export function generateCompanyResearchNote(
  symbol: string,
  allQuotes: Record<string, Quote>,
  candles: LabCandle[]
): StockResearchNote {
  const sym = symbol.toUpperCase().trim();
  const inst = masterUniverse.getInstrument(sym);
  const q = allQuotes[sym];
  const niftyQ = allQuotes['NIFTY'];

  const isIndex = Boolean(inst?.isIndex);
  const name = inst?.name || sym;
  const sectorId = inst?.sectorId || 'manufacturing';
  const sectorName = isIndex ? 'INDEX' : inst?.sectorName || 'F&O STOCK';
  const lotSize = masterUniverse.getLotSize(sym);

  const ltp = q?.ltp || candles[candles.length - 1]?.close || 0;
  const changePct = q?.changePct ?? 0;
  const niftyPct = niftyQ?.changePct ?? 0;
  const relVsNiftyPct = Number((changePct - niftyPct).toFixed(2));
  const dayHigh = q?.high || ltp;
  const dayLow = q?.low || ltp;

  let atrPct = 1.2;
  let aboveEma20 = changePct >= 0;
  let aboveEma50 = changePct >= 0;
  let distFromHighPct = 0;
  let volumePace = 1.0;

  if (candles.length >= 10) {
    const recent = candles.slice(-60);
    const closes = recent.map((c) => c.close);
    const maxH = Math.max(...recent.map((c) => c.high));
    distFromHighPct = maxH > 0 ? Number((((ltp - maxH) / maxH) * 100).toFixed(2)) : 0;

    let trSum = 0;
    for (let i = 1; i < recent.length; i++) {
      trSum += Math.max(recent[i].high - recent[i].low, Math.abs(recent[i].high - recent[i - 1].close));
    }
    const avgTr = trSum / Math.max(1, recent.length - 1);
    atrPct = ltp > 0 ? Number(((avgTr / ltp) * 100).toFixed(2)) : 1.2;

    const avg20 = closes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, closes.length);
    const avg50 = closes.slice(-50).reduce((a, b) => a + b, 0) / Math.min(50, closes.length);
    aboveEma20 = ltp >= avg20;
    aboveEma50 = ltp >= avg50;
  }

  const sectorObj = masterUniverse.getSectorsData().find((s) => s.id === sectorId);
  const peerList = (sectorObj?.stocks || [])
    .filter((s) => s.symbol.toUpperCase() !== sym)
    .map((s) => ({
      symbol: s.symbol,
      name: s.name,
      ltp: allQuotes[s.symbol.toUpperCase()]?.ltp ?? 0,
      changePct: allQuotes[s.symbol.toUpperCase()]?.changePct ?? 0,
    }))
    .filter((p) => p.ltp > 0)
    .slice(0, 6);

  const pillars = [
    { label: 'Trend & MAs', score: clampScore((aboveEma20 ? 4.5 : 1.5) + (aboveEma50 ? 3.5 : 1.0)) },
    { label: 'Relative Strength', score: clampScore(5 + relVsNiftyPct * 1.8) },
    { label: 'Chart Structure', score: clampScore(8.5 - Math.min(6, Math.abs(distFromHighPct) * 0.6)) },
  ];

  const totalScore = Math.round((pillars.reduce((acc, p) => acc + p.score, 0) / pillars.length) * 10);
  const grade = totalScore >= 75 ? 'Strong' : totalScore >= 62 ? 'Good' : 'Average';

  return {
    symbol: sym, name, sectorName, lotSize, isIndex, whatItDoes: SECTOR_PROFILES[sectorId]?.what || 'F&O constituent',
    summaryLines: [`${name} (${sectorName}) trading at ₹${ltp.toFixed(2)} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% today).`],
    score: totalScore, grade, pillars,
    stats: { ltp, changePct, dayHigh, dayLow, atrPct, relVsNiftyPct, distFromHighPct, aboveEma20, aboveEma50, volumePace },
    drivers: SECTOR_PROFILES[sectorId]?.drivers || [], peers: peerList,
    swot: { strengths: ['Liquid F&O contract.'], weaknesses: [], opportunities: [], threats: [] }
  };
}