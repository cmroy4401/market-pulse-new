// src/STRATEGIES_LIB/CORE/RESEARCH_NOTE.ts

import { universeStore, type Quote } from '../../DATA_HUB';
import type { LabCandle } from './FEATURE_BUILDER';

/**
 * ============================================================================
 * COMPANY RESEARCH NOTE & 5-PILLAR SCORE ENGINE
 * ============================================================================
 * Pure math. Zero UI. Zero fake data.
 *
 * Single Responsibility: Builds 5-pillar technical/strength scorecard, sector
 * macro drivers, live same-sector peers, and dynamic SWOT report strictly from
 * real DATA_HUB quotes and historical candles across all 23 canonical sectors.
 * ============================================================================
 */

export interface SectorMacroDriver {
  factor: string;
  effect: 'positive' | 'negative' | 'mixed';
  why: string;
}

export type ResearchGrade = 'Strong' | 'Good' | 'Average' | 'Weak' | 'Poor';

export interface StockResearchNote {
  symbol: string;
  name: string;
  sectorName: string;
  lotSize: number;
  isIndex: boolean;
  whatItDoes: string;
  summaryLines: string[];
  score: number;
  grade: ResearchGrade;
  pillars: Array<{ label: string; score: number }>;
  stats: {
    ltp: number;
    changePct: number;
    dayHigh: number;
    dayLow: number;
    atrPct: number | null;
    relVsNiftyPct: number | null;
    distFromHighPct: number | null;
    aboveEma20: boolean | null;
    aboveEma50: boolean | null;
    volumePace: number | null;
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

const SECTOR_PROFILES: Readonly<
  Record<string, { what: string; drivers: SectorMacroDriver[] }>
> = Object.freeze({
  pvt_bank: {
    what: 'Takes deposits and lends across retail, corporate and credit cards; earns the Net Interest Margin (NIM) spread.',
    drivers: [
      { factor: 'Credit / Loan Growth', effect: 'positive', why: 'Stronger credit demand directly lifts interest income' },
      { factor: 'RBI Interest Rates', effect: 'mixed', why: 'Rate cuts boost loan volume but compress NIM short-term' },
      { factor: 'Asset Quality / Credit Cost', effect: 'negative', why: 'Higher unsecured NPAs increase provisioning and hurt profits' },
    ],
  },
  psu_bank: {
    what: 'Public sector banking powerhouse focused on infrastructure, corporate, rural and sovereign-backed lending.',
    drivers: [
      { factor: 'Treasury Bond Yields', effect: 'positive', why: 'Falling G-Sec yields generate mark-to-market treasury gains' },
      { factor: 'PSU Capex Cycle', effect: 'positive', why: 'Government infra spending expands wholesale loan books' },
      { factor: 'Net NPA Trajectory', effect: 'mixed', why: 'Recovery upgrades support ROE; slippages trigger sharp pullbacks' },
    ],
  },
  financial_services: {
    what: 'Non-banking financial lender, AMC, exchange, or insurance provider earning spreads, fees, or market turnover.',
    drivers: [
      { factor: 'Borrowing Costs', effect: 'mixed', why: 'Lower bond yields expand net interest margins and lending volume' },
      { factor: 'Market Participation', effect: 'positive', why: 'Higher retail SIP & trading turnover boosts AMC and exchange revenues' },
      { factor: 'RBI Liquidity Rules', effect: 'negative', why: 'Higher risk weights raise capital adequacy costs' },
    ],
  },
  it: {
    what: 'Builds and maintains enterprise software, cloud & AI systems primarily for US and European clients.',
    drivers: [
      { factor: 'US Tech Budgets', effect: 'positive', why: 'Higher US/EU IT spending drives large deal wins (TCV)' },
      { factor: 'Rupee vs USD', effect: 'positive', why: 'Revenues are earned in USD while delivery costs are mostly INR' },
      { factor: 'US Fed & Macro Slowdown', effect: 'negative', why: 'Delayed discretionary projects compress quarterly revenue growth' },
    ],
  },
  auto: {
    what: 'Manufactures passenger vehicles, commercial trucks, two-wheelers or critical auto components.',
    drivers: [
      { factor: 'Monthly Wholesale Volumes', effect: 'positive', why: 'Strong monthly dispatch data drives earnings upgrades' },
      { factor: 'Steel & Aluminium Prices', effect: 'negative', why: 'Rising metal input costs squeeze EBITDA margins' },
      { factor: 'Monsoon & Rural Income', effect: 'positive', why: 'Good monsoons lift tractor and entry-level two-wheeler demand' },
    ],
  },
  pharma: {
    what: 'Develops generic formulations, specialty drugs, APIs and diagnostic services for domestic and export markets.',
    drivers: [
      { factor: 'USFDA Plant Clearances', effect: 'positive', why: 'Clean inspections unlock high-margin US drug launches' },
      { factor: 'US Generic Price Erosion', effect: 'negative', why: 'Intense generic competition pressures export margins' },
      { factor: 'Domestic Chronic Mix', effect: 'positive', why: 'Steady Indian chronic therapy sales stabilize cash flows' },
    ],
  },
  healthcare: {
    what: 'Operates multi-specialty hospital chains and diagnostic networks across urban and tier-1 Indian centers.',
    drivers: [
      { factor: 'ARPOB & Occupancy', effect: 'positive', why: 'Higher surgical bed occupancy lifts average revenue per bed' },
      { factor: 'Health Insurance Penetration', effect: 'positive', why: 'Expanded insurance coverage increases elective procedure volumes' },
    ],
  },
  metal: {
    what: 'Produces ferrous (steel, iron ore) and non-ferrous (aluminium, copper, zinc) industrial commodities.',
    drivers: [
      { factor: 'China Demand & Stimulus', effect: 'positive', why: 'Chinese infra stimulus boosts global LME metal prices' },
      { factor: 'Coking Coal / Power Cost', effect: 'negative', why: 'Input energy spikes compress per-tonne EBITDA spreads' },
      { factor: 'Domestic Infra Spend', effect: 'positive', why: 'Strong Indian construction keeps domestic steel demand firm' },
    ],
  },
  oil_gas: {
    what: 'Operates across upstream crude exploration, refining (GRM), city gas distribution, and petrochemical chains.',
    drivers: [
      { factor: 'Brent Crude Price', effect: 'mixed', why: 'High crude helps upstream producers but hurts OMCs marketing margins' },
      { factor: 'Singapore GRM Spreads', effect: 'positive', why: 'Stronger diesel/ATF cracks boost refinery profitability' },
    ],
  },
  energy: {
    what: 'Generates, transmits, or distributes thermal, hydro, solar, and wind power across national grids.',
    drivers: [
      { factor: 'Peak Power Demand', effect: 'positive', why: 'High peak demand lifts merchant power rates and plant load factor' },
      { factor: 'Renewable Capex', effect: 'positive', why: 'Green energy capacity additions expand long-term PPA revenue' },
    ],
  },
  fmcg: {
    what: 'Sells everyday branded consumer staples, personal care, packaged foods and beverages across India.',
    drivers: [
      { factor: 'Rural Volume Recovery', effect: 'positive', why: 'Higher rural consumption lifts core staple volume growth' },
      { factor: 'Palm Oil & Agri Inflation', effect: 'negative', why: 'Raw material spikes compress gross margins' },
    ],
  },
  realty: {
    what: 'Develops premium residential projects, commercial office parks, malls, and integrated townships.',
    drivers: [
      { factor: 'Home Loan Interest Rates', effect: 'positive', why: 'Lower mortgage rates accelerate pre-sales bookings and cash flows' },
      { factor: 'Urban Housing Demand', effect: 'positive', why: 'Strong premium housing pre-sales drive revenue realization' },
    ],
  },
  consumer_durables: {
    what: 'Sells jewellery, appliances, electronic manufacturing services (EMS), quick service food, or fashion retail.',
    drivers: [
      { factor: 'Festive & Wedding Demand', effect: 'positive', why: 'Peak season sales boost revenues in jewellery, retail, and ACs' },
      { factor: 'Gold & Component Input Costs', effect: 'negative', why: 'Input cost inflation squeezes gross margins' },
    ],
  },
  consumption: {
    what: 'Operates luxury hotels, resorts, travel networks, and consumer lifestyle services.',
    drivers: [
      { factor: 'RevPAR & Occupancy', effect: 'positive', why: 'Strong room rates and corporate travel boost hospitality EBITDA' },
    ],
  },
  defence: {
    what: 'Manufactures defence electronics, naval warships, aircraft, and missiles under indigenous defence orders.',
    drivers: [
      { factor: 'Defence Procurement Budget', effect: 'positive', why: 'Indigenization mandates expand order book visibility' },
      { factor: 'Execution Timeline', effect: 'mixed', why: 'Faster delivery of backlogs converts order book into net profit' },
    ],
  },
  new_age_internet: {
    what: 'Operates digital platforms in food delivery, quick-commerce, online retail, and fintech.',
    drivers: [
      { factor: 'GOV & Take Rates', effect: 'positive', why: 'Gross order value growth accelerates path to net profitability' },
      { factor: 'Dark-Store / User Acq Cost', effect: 'negative', why: 'Intense hyper-local competition increases cash burn' },
    ],
  },
  transport_logistics: {
    what: 'Operates container ports, airport concessions, commercial airlines, and express cargo logistics.',
    drivers: [
      { factor: 'Trade & Passenger Cargo', effect: 'positive', why: 'Container throughput and air passenger traffic drive revenues' },
      { factor: 'Aviation Fuel / Diesel', effect: 'negative', why: 'Fuel cost spikes directly hit transport operating margins' },
    ],
  },
  pse: {
    what: 'Public sector engineering, railway infrastructure, and logistics enterprises executed for the state.',
    drivers: [
      { factor: 'Railway & Infra Capex', effect: 'positive', why: 'Government order allocation fuels revenue execution' },
    ],
  },
  manufacturing: {
    what: 'Engineers electrical equipment, industrial cables, capital goods, and heavy plant equipment.',
    drivers: [
      { factor: 'Industrial Capex Cycle', effect: 'positive', why: 'Private and public capex expansion drives order inflows' },
      { factor: 'Copper & Metal Inflation', effect: 'negative', why: 'Raw material price increases affect fixed-price contracts' },
    ],
  },
  commodities: {
    what: 'Manufactures specialty chemicals, agrochemicals, fertilizers, or industrial inputs.',
    drivers: [
      { factor: 'Agro / Crop Season', effect: 'positive', why: 'Normal monsoons spur domestic crop protection demand' },
      { factor: 'Global Dumping Pressure', effect: 'negative', why: 'Cheap overseas chemical dumping compresses margins' },
    ],
  },
  infra: {
    what: 'Produces cement, structural pipes, or executes civil construction and highway projects.',
    drivers: [
      { factor: 'Housing & Highway Infra', effect: 'positive', why: 'High construction activity boosts cement volumes' },
      { factor: 'Petcoke & Coal Costs', effect: 'negative', why: 'Energy cost spikes erode per-tonne EBITDA' },
    ],
  },
  services: {
    what: 'Operates cellular telecom networks, fiber infrastructure, towers, and digital connectivity.',
    drivers: [
      { factor: 'ARPU & Tariff Revisions', effect: 'positive', why: 'Average Revenue Per User increases flow straight to cash flow' },
    ],
  },
  finsrv_25_50: {
    what: 'Diversified financial services holding company with cross-sector equity investments.',
    drivers: [
      { factor: 'Holding Company Subs NAV', effect: 'positive', why: 'Growth in subsidiary valuations lifts holding net asset value' },
    ],
  },
});

function clampScore(v: number): number {
  return Number(Math.max(0, Math.min(10, v)).toFixed(1));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function calcEmaLast(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const alpha = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = alpha * values[i] + (1 - alpha) * ema;
  }
  return ema;
}

export function generateCompanyResearchNote(
  symbol: string,
  allQuotes: Record<string, Quote>,
  candles: LabCandle[]
): StockResearchNote {
  const sym = symbol.toUpperCase().trim();
  const inst = universeStore.getInstrument(sym);
  const q = allQuotes[sym];
  const niftyQ = allQuotes['NIFTY'];

  const isIndex = Boolean(inst?.isIndex);
  const name = inst?.name || sym;
  const sectorId = inst?.sectorId || 'manufacturing';
  const sectorName = isIndex ? 'INDEX' : inst?.sectorName || 'F&O STOCK';
  const lotSize = universeStore.getLotSize(sym);

  const hasCandles = Array.isArray(candles) && candles.length > 0;
  const ltp =
    q?.ltp && q.ltp > 0
      ? q.ltp
      : hasCandles
        ? candles[candles.length - 1].close
        : 0;
  const changePct = q?.changePct ?? 0;
  const relVsNiftyPct =
    niftyQ && Number.isFinite(niftyQ.changePct)
      ? round2(changePct - niftyQ.changePct)
      : null;
  const dayHigh = q?.high && q.high > 0 ? q.high : ltp;
  const dayLow = q?.low && q.low > 0 ? q.low : ltp;

  let atrPct: number | null = null;
  let aboveEma20: boolean | null = null;
  let aboveEma50: boolean | null = null;
  let distFromHighPct: number | null = null;
  let volumePace: number | null = null;

  if (hasCandles && candles.length >= 10 && ltp > 0) {
    const recent = candles.slice(-60);
    const closes = recent.map((c) => c.close);

    let maxH = -Infinity;
    for (let i = 0; i < recent.length; i++) {
      if (recent[i].high > maxH) maxH = recent[i].high;
    }
    if (maxH > 0 && Number.isFinite(maxH)) {
      distFromHighPct = round2(((ltp - maxH) / maxH) * 100);
    }

    let trSum = 0;
    for (let i = 1; i < recent.length; i++) {
      const tr = Math.max(
        recent[i].high - recent[i].low,
        Math.abs(recent[i].high - recent[i - 1].close),
        Math.abs(recent[i].low - recent[i - 1].close)
      );
      trSum += tr;
    }
    const avgTr = trSum / Math.max(1, recent.length - 1);
    atrPct = round2((avgTr / ltp) * 100);

    const ema20 = calcEmaLast(closes, Math.min(20, closes.length));
    const ema50 = closes.length >= 50 ? calcEmaLast(closes, 50) : null;
    aboveEma20 = ema20 !== null ? ltp >= ema20 : null;
    aboveEma50 = ema50 !== null ? ltp >= ema50 : null;

    // Volume pace strictly from real candle volumes
    const volTail = recent.slice(-21);
    if (volTail.length >= 5) {
      const lastVol = volTail[volTail.length - 1].volume || 0;
      let prevVolSum = 0;
      let prevCount = 0;
      for (let i = 0; i < volTail.length - 1; i++) {
        if ((volTail[i].volume || 0) > 0) {
          prevVolSum += volTail[i].volume;
          prevCount++;
        }
      }
      if (prevCount > 0 && lastVol > 0) {
        const avgPrevVol = prevVolSum / prevCount;
        volumePace = avgPrevVol > 0 ? round2(lastVol / avgPrevVol) : null;
      }
    }
  }

  // Same-sector peers directly from live allQuotes + universeStore
  const peerList: Array<{
    symbol: string;
    name: string;
    ltp: number;
    changePct: number;
  }> = [];
  if (!isIndex) {
    const quoteKeys = Object.keys(allQuotes);
    for (let i = 0; i < quoteKeys.length; i++) {
      const qSym = quoteKeys[i].toUpperCase();
      if (qSym === sym) continue;
      const pQuote = allQuotes[qSym];
      if (!pQuote || !(pQuote.ltp > 0)) continue;
      const pInst = universeStore.getInstrument(qSym);
      if (pInst && !pInst.isIndex && pInst.sectorId === sectorId) {
        peerList.push({
          symbol: qSym,
          name: pInst.name,
          ltp: pQuote.ltp,
          changePct: pQuote.changePct,
        });
      }
    }
    peerList.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  }
  const topPeers = peerList.slice(0, 6);

  // 5-Pillar Quantitative Score [0–10]
  const trendScore = clampScore(
    (aboveEma20 === true ? 4.5 : aboveEma20 === false ? 1.5 : 3.0) +
      (aboveEma50 === true ? 3.5 : aboveEma50 === false ? 1.0 : 2.0) +
      (changePct > 0 ? 2.0 : changePct < -1.0 ? 0.0 : 1.0)
  );
  const relStrengthScore = clampScore(
    relVsNiftyPct !== null ? 5.0 + relVsNiftyPct * 1.8 : 5.0 + changePct * 1.2
  );
  const structureScore = clampScore(
    distFromHighPct !== null
      ? 9.0 - Math.min(7.0, Math.abs(distFromHighPct) * 0.7)
      : 5.0
  );
  const volControlScore = clampScore(
    atrPct !== null ? (atrPct <= 1.2 ? 8.5 : atrPct <= 2.2 ? 6.5 : 4.0) : 5.0
  );
  const participationScore = clampScore(
    volumePace !== null ? 4.0 + Math.min(6.0, volumePace * 2.5) : 5.0
  );

  const pillars = [
    { label: 'Trend & MAs', score: trendScore },
    { label: 'Relative Strength', score: relStrengthScore },
    { label: 'Chart Structure', score: structureScore },
    { label: 'Volatility Control', score: volControlScore },
    { label: 'Volume Participation', score: participationScore },
  ];

  const totalScore = Math.round(
    (pillars.reduce((acc, p) => acc + p.score, 0) / pillars.length) * 10
  );

  const grade: ResearchGrade =
    totalScore >= 75
      ? 'Strong'
      : totalScore >= 62
        ? 'Good'
        : totalScore >= 48
          ? 'Average'
          : totalScore >= 35
            ? 'Weak'
            : 'Poor';

  // Dynamic SWOT strictly from real measured metrics
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const opportunities: string[] = [];
  const threats: string[] = [];

  if (lotSize > 0) strengths.push(`Liquid F&O contract (Lot size: ${lotSize})`);
  if (aboveEma20 === true) {
    strengths.push('Trading above 20-EMA short-term trend line');
  }
  if (aboveEma50 === true) {
    strengths.push('Trading above 50-EMA medium-term baseline');
  }
  if (relVsNiftyPct !== null && relVsNiftyPct >= 0.4) {
    strengths.push(`Outperforming NIFTY 50 by +${relVsNiftyPct.toFixed(2)}%`);
  }

  if (aboveEma20 === false) {
    weaknesses.push('Below 20-EMA — short-term momentum weak');
  }
  if (aboveEma50 === false) {
    weaknesses.push('Below 50-EMA — overhead supply pressure');
  }
  if (relVsNiftyPct !== null && relVsNiftyPct <= -0.4) {
    weaknesses.push(`Underperforming NIFTY 50 by ${relVsNiftyPct.toFixed(2)}%`);
  }

  if (distFromHighPct !== null && Math.abs(distFromHighPct) <= 0.6) {
    opportunities.push('Consolidating near session/swing high — breakout watch');
  }
  if (volumePace !== null && volumePace >= 1.5) {
    opportunities.push(
      `Strong volume participation (${volumePace}x vs recent bars)`
    );
  }

  if (atrPct !== null && atrPct >= 2.2) {
    threats.push(`Elevated volatility (${atrPct}% ATR) — wider SL risk`);
  }
  if (changePct <= -2.0) {
    threats.push(`Sharp intraday drawdown (${changePct.toFixed(2)}%)`);
  }

  const profile = SECTOR_PROFILES[sectorId];
  const whatItDoes =
    profile?.what ||
    (isIndex
      ? 'Benchmark equity index aggregating constituent weights across NSE.'
      : `${name} operates in the ${sectorName} segment as an active NSE F&O constituent.`);

  const summaryLines = [
    ltp > 0
      ? `${name} (${sectorName}) trading at ₹${ltp.toFixed(2)} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% today).`
      : `${name} (${sectorName}) · Live quote awaiting tick.`,
    `5-Pillar Quantitative Grade: ${grade} (${totalScore}/100).`,
  ];

  return {
    symbol: sym,
    name,
    sectorName,
    lotSize,
    isIndex,
    whatItDoes,
    summaryLines,
    score: totalScore,
    grade,
    pillars,
    stats: {
      ltp,
      changePct,
      dayHigh,
      dayLow,
      atrPct,
      relVsNiftyPct,
      distFromHighPct,
      aboveEma20,
      aboveEma50,
      volumePace,
    },
    drivers: profile?.drivers || [],
    peers: topPeers,
    swot: {
      strengths,
      weaknesses,
      opportunities,
      threats,
    },
  };
}