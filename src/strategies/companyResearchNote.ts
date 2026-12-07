// src/strategies/companyResearchNote.ts
import { masterUniverse } from '../data/masterUniverse';
import type { Quote } from '../types/market.types';
import type { LabCandle } from './featureBuilder';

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
  score: number; // 0-100
  grade: 'Strong' | 'Good' | 'Average' | 'Weak' | 'Poor';
  pillars: Array<{ label: string; score: number }>; // out of 10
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

const SECTOR_PROFILES: Record<
  string,
  { what: string; drivers: SectorMacroDriver[] }
> = {
  pvt_bank: {
    what: 'Takes public deposits and lends across retail, corporate and credit cards; earns the Net Interest Margin (NIM) spread.',
    drivers: [
      { factor: 'Credit / Loan Growth', effect: 'positive', why: 'Stronger credit demand directly lifts interest income' },
      { factor: 'RBI Interest Rates', effect: 'mixed', why: 'Rate cuts boost loan volume but compress NIM short-term' },
      { factor: 'RBI Regulations', effect: 'negative', why: 'Tighter unsecured lending norms impact growth' },
    ],
  },
  psu_bank: {
    what: 'Government-owned bank lending across India (retail, MSME, infra & agri); benefits from low-cost CASA deposits.',
    drivers: [
      { factor: 'Credit Growth & Capex', effect: 'positive', why: 'Infra & PSU project lending drives balance sheet expansion' },
      { factor: 'Asset Quality / NPA Cycle', effect: 'positive', why: 'Lower credit cost directly boosts net profit' },
      { factor: 'Government & RBI Policy', effect: 'mixed', why: 'Policy directives and dividend payouts affect valuations' },
    ],
  },
  financial_services: {
    what: 'NBFC, Insurance, AMC or Capital Market intermediary earning from lending spreads, advisory fees, or market volumes.',
    drivers: [
      { factor: 'Retail & Market Flows', effect: 'positive', why: 'Higher SIP & trading participation boosts fee income' },
      { factor: 'Borrowing Rates', effect: 'positive', why: 'Lower interest rates reduce cost of funds for NBFCs' },
      { factor: 'SEBI / RBI Rules', effect: 'negative', why: 'F&O or lending rule tightening can slow volumes' },
    ],
  },
  it: {
    what: 'Builds, maintains and modernizes enterprise software, cloud & AI systems primarily for US and European clients.',
    drivers: [
      { factor: 'US Tech Budgets', effect: 'positive', why: 'Higher US/EU IT spending drives deal wins (TCV)' },
      { factor: 'Rupee vs USD', effect: 'positive', why: 'Revenues are earned in USD while costs are mostly in INR' },
      { factor: 'AI & Automation Shift', effect: 'mixed', why: 'Creates new AI deals but pressures legacy billing rates' },
    ],
  },
  auto: {
    what: 'Manufactures passenger vehicles, 2/3-wheelers, commercial trucks or critical auto components.',
    drivers: [
      { factor: 'Urban & Rural Demand', effect: 'positive', why: 'Festive, monsoon and income growth lift monthly dispatches' },
      { factor: 'Auto Loan Rates', effect: 'positive', why: 'Cheaper EMIs accelerate vehicle purchases' },
      { factor: 'Steel & Aluminium Costs', effect: 'negative', why: 'Higher metal prices squeeze operating margins' },
    ],
  },
  pharma: {
    what: 'Manufactures generic medicines, formulations and APIs sold across India, the US and global markets.',
    drivers: [
      { factor: 'Rupee vs USD', effect: 'positive', why: 'Large share of revenue comes from USD export markets' },
      { factor: 'US FDA Inspections', effect: 'negative', why: 'Plant observations or import alerts can halt shipments' },
      { factor: 'US Generic Pricing', effect: 'mixed', why: 'Lower price erosion lifts gross margins' },
    ],
  },
  healthcare: {
    what: 'Operates multi-specialty hospitals, diagnostics or biotech services with high ARPOB & occupancy focus.',
    drivers: [
      { factor: 'Private Healthcare Demand', effect: 'positive', why: 'Rising insurance penetration lifts hospital occupancy' },
      { factor: 'Regulatory Price Caps', effect: 'negative', why: 'Treatment or tariff caps can trim margins' },
    ],
  },
  metal: {
    what: 'Mines and manufactures steel, aluminium, zinc, copper or coal for infrastructure, auto and power sectors.',
    drivers: [
      { factor: 'Global Metal Prices (LME)', effect: 'positive', why: 'Higher realization per tonne flows straight to EBITDA' },
      { factor: 'Chinese Imports', effect: 'negative', why: 'Cheap Chinese steel/metal dumping hurts domestic margins' },
      { factor: 'India Infra Capex', effect: 'positive', why: 'Roads, railways and housing drive domestic volume' },
    ],
  },
  oil_gas: {
    what: 'Explores, refines, transports or markets crude oil, natural gas, petrol, diesel and petrochemicals.',
    drivers: [
      { factor: 'Crude Oil Swings', effect: 'mixed', why: 'Helps upstream producers but hurts refining/marketing margins' },
      { factor: 'Fuel Tax / Pricing Policy', effect: 'negative', why: 'Retail price freezes or windfall taxes cap upside' },
    ],
  },
  energy: {
    what: 'Generates, transmits or supplies thermal, hydro, solar and wind power across national grids.',
    drivers: [
      { factor: 'Peak Power Demand', effect: 'positive', why: 'Higher merchant rates & PLF boost quarterly earnings' },
      { factor: 'Renewable Capex', effect: 'positive', why: 'Solar/wind additions provide multi-year growth visibility' },
      { factor: 'Regulated Tariffs', effect: 'mixed', why: 'Assured ROE but capped upside on regulated assets' },
    ],
  },
  fmcg: {
    what: 'Manufactures everyday household, packaged food, personal care and beverage products sold across India.',
    drivers: [
      { factor: 'Monsoon & Rural Recovery', effect: 'positive', why: 'Strong rural demand drives high-margin volume growth' },
      { factor: 'Crude & Palm Oil Inputs', effect: 'negative', why: 'Packaging and edible oil inflation compresses gross margin' },
    ],
  },
  defence: {
    what: 'Builds aircraft, warships, missiles, radars and defence electronics primarily under Indian Armed Forces contracts.',
    drivers: [
      { factor: 'Defence Budget & Make in India', effect: 'positive', why: 'Large domestic order book gives multi-year revenue visibility' },
      { factor: 'Execution & Supply Chain', effect: 'mixed', why: 'Timely delivery of engines/components dictates quarterly revenue' },
    ],
  },
  realty: {
    what: 'Develops residential apartments, commercial offices, malls and townships in major Indian metros.',
    drivers: [
      { factor: 'Home Loan Interest Rates', effect: 'positive', why: 'Lower EMI rates trigger faster pre-sales bookings' },
      { factor: 'Urban Income & Luxury Cycle', effect: 'positive', why: 'Strong high-end demand improves cash collections' },
    ],
  },
  manufacturing: {
    what: 'Engineers heavy electrical equipment, industrial machinery, cables, EPC infra and electronics (EMS).',
    drivers: [
      { factor: 'Government & Private Capex', effect: 'positive', why: 'Grid, factory & railway expansion grows order inflows' },
      { factor: 'Copper & Steel Costs', effect: 'negative', why: 'Commodity spikes impact fixed-price contracts' },
    ],
  },
  infra: {
    what: 'Produces cement, pipes, building materials or executes large civil construction & highway projects.',
    drivers: [
      { factor: 'Infra & Housing Spend', effect: 'positive', why: 'Higher cement/pipe volume supports better pricing power' },
      { factor: 'Fuel & Freight Costs', effect: 'negative', why: 'Pet-coke and diesel costs weigh on EBITDA/tonne' },
    ],
  },
  consumer_durables: {
    what: 'Sells jewellery, fashion retail, ACs, appliances, paints or quick-service dining to Indian consumers.',
    drivers: [
      { factor: 'Discretionary & Festive Spend', effect: 'positive', why: 'Weddings, summer heat and festivals drive peak demand' },
      { factor: 'Raw Material & Gold Volatility', effect: 'negative', why: 'Sharp input swings can defer consumer purchases' },
    ],
  },
  new_age_internet: {
    what: 'Operates digital consumer platforms (food delivery, quick-commerce, fintech, online retail or classifieds).',
    drivers: [
      { factor: 'Urban Digital Spending', effect: 'positive', why: 'Higher order frequency and take-rates expand profitability' },
      { factor: 'Competition & Discounting', effect: 'negative', why: 'Heavy dark-store or cash-burn wars delay margin expansion' },
    ],
  },
  transport_logistics: {
    what: 'Operates ports, airports, airlines or express freight & container logistics networks.',
    drivers: [
      { factor: 'Trade & Air Travel Volume', effect: 'positive', why: 'Higher cargo tonnage & passenger load factors boost EBITDA' },
      { factor: 'Aviation / Diesel Fuel', effect: 'negative', why: 'Fuel is the largest operating cost for airlines & fleets' },
    ],
  },
  commodities: {
    what: 'Manufactures specialty chemicals, agrochemicals, fertilizers or industrial explosives.',
    drivers: [
      { factor: 'Global / China Chemical Pricing', effect: 'negative', why: 'Chinese oversupply pressures specialty realizations' },
      { factor: 'Monsoon & Agri Demand', effect: 'positive', why: 'Good rainfall boosts domestic agrochemical consumption' },
    ],
  },
  services: {
    what: 'Operates cellular telecom networks, broadband, towers and digital enterprise connectivity.',
    drivers: [
      { factor: 'ARPU & Tariff Hikes', effect: 'positive', why: 'Higher revenue per user flows straight to free cash flow' },
      { factor: 'Spectrum & Capex Burden', effect: 'negative', why: 'High 5G/spectrum payments weigh on debt ratios' },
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

  // Compute ATR%, EMA20/50 position & distance from window high from available candles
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
      trSum += Math.max(
        recent[i].high - recent[i].low,
        Math.abs(recent[i].high - recent[i - 1].close),
        Math.abs(recent[i].low - recent[i - 1].close)
      );
    }
    const avgTr = trSum / Math.max(1, recent.length - 1);
    atrPct = ltp > 0 ? Number(((avgTr / ltp) * 100).toFixed(2)) : 1.2;

    const avg20 =
      closes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, closes.length);
    const avg50 =
      closes.slice(-50).reduce((a, b) => a + b, 0) / Math.min(50, closes.length);
    aboveEma20 = ltp >= avg20;
    aboveEma50 = ltp >= avg50;

    const lastVol = recent.slice(-3).reduce((a, c) => a + (c.volume || 0), 0) / 3;
    const avgVol =
      recent.slice(0, -3).reduce((a, c) => a + (c.volume || 0), 0) /
      Math.max(1, recent.length - 3);
    if (avgVol > 0 && lastVol > 0) {
      volumePace = Number((lastVol / avgVol).toFixed(2));
    }
  }

  // Gather Sector Peers
  const sectorObj = masterUniverse
    .getSectorsData()
    .find((s) => s.id === sectorId);
  const peerList = (sectorObj?.stocks || [])
    .filter((s) => s.symbol.toUpperCase() !== sym)
    .map((s) => {
      const pq = allQuotes[s.symbol.toUpperCase()];
      return {
        symbol: s.symbol,
        name: s.name,
        ltp: pq?.ltp ?? 0,
        changePct: pq?.changePct ?? 0,
      };
    })
    .filter((p) => p.ltp > 0)
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, 6);

  const sectorAvgPct =
    peerList.length > 0
      ? peerList.reduce((a, p) => a + p.changePct, 0) / peerList.length
      : changePct;

  // Score Pillars (0-10 each)
  const trendScore = clampScore(
    (aboveEma20 ? 4.5 : 1.5) + (aboveEma50 ? 3.5 : 1.0) + (changePct > 0 ? 2 : 0)
  );
  const rsScore = clampScore(5 + relVsNiftyPct * 1.8);
  const sectorScore = clampScore(5 + sectorAvgPct * 2.0);
  const volScore = clampScore(4 + Math.min(6, (volumePace - 0.6) * 3.5));
  const structureScore = clampScore(
    8.5 - Math.min(6, Math.abs(distFromHighPct) * 0.6)
  );

  const pillars = [
    { label: 'Trend & MAs', score: trendScore },
    { label: 'Relative Strength', score: rsScore },
    { label: 'Sector Tailwind', score: sectorScore },
    { label: 'Volume / Flow', score: volScore },
    { label: 'Chart Structure', score: structureScore },
  ];

  const totalScore = Math.round(
    (pillars.reduce((acc, p) => acc + p.score, 0) / pillars.length) * 10
  );
  const grade: StockResearchNote['grade'] =
    totalScore >= 75
      ? 'Strong'
      : totalScore >= 62
        ? 'Good'
        : totalScore >= 48
          ? 'Average'
          : totalScore >= 35
            ? 'Weak'
            : 'Poor';

  const profile = SECTOR_PROFILES[sectorId] || {
    what: 'Active NSE F&O constituent tracked for intraday & swing option setups.',
    drivers: [
      { factor: 'Broader Market Flow', effect: 'mixed' as const, why: 'Follows Nifty 50 institutional FII/DII inflows' },
    ],
  };

  const summaryLines = isIndex
    ? [
        `${name} is a flagship benchmark index (Lot Size: ${lotSize}) traded heavily in weekly & monthly options.`,
        `Trading at ₹${ltp.toFixed(2)} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% today) with candle volatility of ${atrPct}% per bar.`,
      ]
    : [
        `${name} (${sectorName}): ${profile.what}`,
        `Active F&O contract with Lot Size ${lotSize}. Currently at ₹${ltp.toFixed(2)} (${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% today), ${
          relVsNiftyPct >= 0 ? `beating NIFTY by +${relVsNiftyPct}%` : `lagging NIFTY by ${relVsNiftyPct}%`
        }.`,
        `Its sector (${sectorName}) peers average ${sectorAvgPct >= 0 ? '+' : ''}${sectorAvgPct.toFixed(2)}% today, while ${sym} trades ${
          aboveEma20 && aboveEma50
            ? 'above both 20 & 50 moving averages (bullish structure)'
            : !aboveEma20 && !aboveEma50
              ? 'below both 20 & 50 moving averages (bearish structure)'
              : 'in a mixed moving-average zone'
        }.`,
      ];

  // Auto SWOT Analysis
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const opportunities: string[] = [];
  const threats: string[] = [];

  if (relVsNiftyPct >= 0.4) strengths.push(`Outperforming NIFTY 50 by +${relVsNiftyPct}% today (high relative strength).`);
  if (aboveEma20 && aboveEma50) strengths.push('Trading cleanly above both 20-bar and 50-bar moving averages.');
  if (volumePace >= 1.3) strengths.push(`Strong institutional activity (${volumePace}x recent average volume).`);
  if (sectorAvgPct >= 0.5) opportunities.push(`${sectorName} sector is in momentum (+${sectorAvgPct.toFixed(2)}% peer average).`);
  if (Math.abs(distFromHighPct) <= 1.2 && changePct > 0) opportunities.push('Trading near recent swing high — prime zone for CE breakout continuation.');

  if (relVsNiftyPct <= -0.4) weaknesses.push(`Underperforming NIFTY 50 by ${relVsNiftyPct}% today (weak relative strength).`);
  if (!aboveEma20 && !aboveEma50) weaknesses.push('Trading below key 20 & 50 moving averages (bears in control — favors PE).');
  if (volumePace < 0.75) weaknesses.push(`Low volume participation (${volumePace}x) — risk of choppy whipsaws.`);
  if (sectorAvgPct <= -0.5) threats.push(`${sectorName} sector is under selling pressure (${sectorAvgPct.toFixed(2)}% peer average).`);
  if (atrPct >= 0.9) threats.push(`High intraday volatility (${atrPct}% per bar) — keep strict stop-loss on options.`);

  if (!strengths.length) strengths.push('Liquid F&O contract suitable for clean ATM option execution.');
  if (!weaknesses.length) weaknesses.push('No major technical weakness spotted in current session.');
  if (!opportunities.length) opportunities.push('Watch for fresh breakout / pullback trigger from auto-picked strategy.');
  if (!threats.length) threats.push('Respect stop-loss if Nifty reverses intraday trend.');

  return {
    symbol: sym,
    name,
    sectorName,
    lotSize,
    isIndex,
    whatItDoes: profile.what,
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
    drivers: profile.drivers,
    peers: peerList,
    swot: { strengths, weaknesses, opportunities, threats },
  };
}