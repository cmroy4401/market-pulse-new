// src/SHARED_LIB/FORMAT/MARKET_VOCABULARY.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/FORMAT/MARKET_VOCABULARY.ts — STEP 02 (FILE 07/37)
 * CANONICAL MARKET VOCABULARY, TOOLTIP BUILDERS & SEBI-SAFE COPY GUARD
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the single source of truth for all NSE/BSE market terminology,
 *   semantic badge tones, institutional tooltips, regime descriptions, and
 *   SEBI-safe observational copy enforcement across Stock Pulse:
 *     - Theme-agnostic semantic tones (`positive`, `negative`, `warning`,
 *       `neutral`, `info`, `muted`) decoupled from CSS hex values.
 *     - Exhaustive 1:1 registries for Call/Put sides, moneyness tiers, all 6
 *       `BuildUpCode` states, 5 `BuildUpStrength` tiers, 10 `OptionDeskAction`
 *       codes, 9 `StrikePairRegime` setups, 4 GEX regimes, and all 12
 *       `MarketSessionPhase` states.
 *     - Institutional microstructure glossary (`MARKET_METRIC_VOCABULARY`:
 *       OI, COI, PCR, Max Pain, IV, IV Skew, IV Rank, GEX, Zero Gamma, Call/Put
 *       Walls, Pin Risk, Greeks, VWAP, ORB, POC/VAH/VAL, TPO, IB, FVG, RVOL,
 *       ATR, Breadth) with ranked search for tooltips & `PAGE_INFO_CONTENT.ts`.
 *     - Context-aware live tooltip builders (`buildBuildupTooltip`,
 *       `buildOptionLegTooltip`) and pure regime descriptors (`describePcrRegime`,
 *       `describeIvSkewRegime`, `describeGexRegime`).
 *     - Runtime SEBI-safe advisory copy guard (`auditAdvisoryCopy`,
 *       `sanitizeAdvisoryCopy`, `isObservationalCopySafe`) catching imperative
 *       or promissory trading calls and rewriting them into neutral analytics
 *       phrasing without altering symbols or numeric levels.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `../SESSION`, `./NUMBER_FORMATTERS`, `./BUILDUP_LOGIC`.
 *   - Exports: `VocabularyTone`, `OptionMoneynessKey`, `GexRegimeKey`,
 *              `MetricCategory`, `MetricGlossaryKey`, `VocabularyEntry`,
 *              `OptionSideEntry`, `BuildUpVocabularyEntry`,
 *              `MetricGlossaryEntry`, `RegimeDescriptor`, `AdvisoryViolation`,
 *              `AdvisoryAuditResult`, `OPTION_SIDE_VOCABULARY`,
 *              `OPTION_MONEYNESS_VOCABULARY`, `BUILDUP_VOCABULARY`,
 *              `BUILDUP_STRENGTH_VOCABULARY`, `OPTION_DESK_ACTION_VOCABULARY`,
 *              `STRIKE_PAIR_REGIME_VOCABULARY`, `GEX_REGIME_VOCABULARY`,
 *              `SESSION_PHASE_VOCABULARY`, `MARKET_METRIC_VOCABULARY`,
 *              `ANALYTICS_DISCLAIMER_SHORT`, `ANALYTICS_DISCLAIMER_FULL`,
 *              `getOptionSideLabel`, `getOptionMoneynessInfo`,
 *              `getBuildUpVocabulary`, `getOptionDeskActionInfo`,
 *              `getStrikePairRegimeInfo`, `getSessionPhaseVocabulary`,
 *              `getMetricGlossaryEntry`, `listMetricsByCategory`,
 *              `searchMetricGlossary`, `describePcrRegime`,
 *              `describeIvSkewRegime`, `describeGexRegime`,
 *              `buildBuildupTooltip`, `buildOptionLegTooltip`,
 *              `auditAdvisoryCopy`, `sanitizeAdvisoryCopy`,
 *              `isObservationalCopySafe`.
 *   - State:   Zero mutable module state (100% frozen registries & pure fns).
 *
 * Connected Modules:
 *   - Imports: `../SESSION`, `./NUMBER_FORMATTERS`, `./BUILDUP_LOGIC`
 *   - Used by: `FORMAT/index.ts`, `CHROME_UI/PAGE_INFO_CONTENT.ts`,
 *              `HEADER_SHELL/`, `AI_AGENTS/`, `INTRADAY_BOOSTER/`,
 *              `STOCKS_TAB/`, and `CHART_PAGE/` via `@/SHARED_LIB`.
 * ============================================================================
 */

import type { MarketSessionPhase } from '../SESSION';
import {
  fmtGexCr,
  fmtLevel,
  fmtNum,
  fmtPct,
  isFiniteNumber,
} from './NUMBER_FORMATTERS';
import type { NumericInput } from './NUMBER_FORMATTERS';
import type {
  BuildUpClassification,
  BuildUpCode,
  BuildUpStrength,
  OptionBuildUpInterpretation,
  OptionContractSide,
  OptionDeskAction,
  StrikePairRegime,
} from './BUILDUP_LOGIC';

export type VocabularyTone =
  | 'positive'
  | 'negative'
  | 'warning'
  | 'neutral'
  | 'info'
  | 'muted';

export type OptionMoneynessKey =
  | 'DEEP_ITM'
  | 'ITM'
  | 'ATM'
  | 'OTM'
  | 'DEEP_OTM';

export type GexRegimeKey =
  | 'positive-gamma'
  | 'negative-gamma'
  | 'gamma-flip'
  | 'neutral';

export type MetricCategory =
  | 'options-flow'
  | 'volatility'
  | 'dealer-gex'
  | 'greeks'
  | 'price-action'
  | 'market-profile'
  | 'breadth';

export type MetricGlossaryKey =
  | 'OI'
  | 'COI'
  | 'PCR'
  | 'MAX_PAIN'
  | 'IV'
  | 'IV_SKEW'
  | 'IV_RANK'
  | 'GEX'
  | 'ZERO_GAMMA'
  | 'CALL_WALL'
  | 'PUT_WALL'
  | 'PIN_RISK'
  | 'DELTA'
  | 'GAMMA'
  | 'THETA'
  | 'VEGA'
  | 'VWAP'
  | 'ORB'
  | 'POC'
  | 'VAH'
  | 'VAL'
  | 'TPO'
  | 'IB'
  | 'FVG'
  | 'RVOL'
  | 'ATR'
  | 'BREADTH';

export interface VocabularyEntry {
  readonly label: string;
  readonly shortLabel: string;
  readonly tone: VocabularyTone;
  readonly summary: string;
  readonly tooltip: string;
}

export interface OptionSideEntry extends VocabularyEntry {
  readonly code: OptionContractSide;
  readonly fullName: string;
  readonly buyerBias: 'bullish' | 'bearish';
  readonly writerBias: 'bullish' | 'bearish';
}

export interface BuildUpVocabularyEntry extends VocabularyEntry {
  readonly code: BuildUpCode;
  readonly compactCode: 'LB' | 'SB' | 'SC' | 'LU' | 'NT' | 'NA';
  readonly formula: string;
}

export interface MetricGlossaryEntry {
  readonly key: MetricGlossaryKey;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly category: MetricCategory;
  readonly oneLiner: string;
  readonly interpretation: string;
  readonly unitHint: string;
}

export interface RegimeDescriptor {
  readonly code: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly tone: VocabularyTone;
  readonly summary: string;
  readonly tooltip: string;
}

export interface AdvisoryViolation {
  readonly ruleId: string;
  readonly matchedText: string;
  readonly suggestion: string;
  readonly index: number;
}

export interface AdvisoryAuditResult {
  readonly safe: boolean;
  readonly violations: readonly AdvisoryViolation[];
  readonly sanitizedText: string;
}

/** Standard short analytical disclaimer for headers, strategy cards & AI boxes. */
export const ANALYTICS_DISCLAIMER_SHORT =
  'Observational market analytics only — not investment advice or a trade recommendation.';

/** Full analytical disclaimer for dialogs, reports & AI agent panels. */
export const ANALYTICS_DISCLAIMER_FULL =
  'Stock Pulse displays real-time and historical NSE/BSE spot and option-chain analytics strictly for educational and informational analysis. Nothing presented constitutes SEBI-registered investment advice, a solicitation, or a guaranteed trading outcome.';

/** Canonical Call (CE) and Put (PE) option-side labels and buyer/writer semantics. */
export const OPTION_SIDE_VOCABULARY: Readonly<
  Record<OptionContractSide, OptionSideEntry>
> = Object.freeze({
  CE: Object.freeze({
    code: 'CE',
    fullName: 'Call Option',
    label: 'Call (CE)',
    shortLabel: 'CE',
    tone: 'positive',
    buyerBias: 'bullish',
    writerBias: 'bearish',
    summary: 'Right to buy at strike; heavy Call OI typically acts as overhead resistance.',
    tooltip:
      'Call (CE) contracts gain value on upside moves. On NSE/BSE, rising Call OI with falling premium typically reflects institutional Call writing (resistance).',
  }),
  PE: Object.freeze({
    code: 'PE',
    fullName: 'Put Option',
    label: 'Put (PE)',
    shortLabel: 'PE',
    tone: 'negative',
    buyerBias: 'bearish',
    writerBias: 'bullish',
    summary: 'Right to sell at strike; heavy Put OI typically acts as underlying support.',
    tooltip:
      'Put (PE) contracts gain value on downside moves. On NSE/BSE, rising Put OI with falling premium typically reflects institutional Put writing (support).',
  }),
});

/** Canonical option moneyness tier metadata. */
export const OPTION_MONEYNESS_VOCABULARY: Readonly<
  Record<OptionMoneynessKey, VocabularyEntry>
> = Object.freeze({
  DEEP_ITM: Object.freeze({
    label: 'Deep In-The-Money',
    shortLabel: 'D-ITM',
    tone: 'info',
    summary: 'High intrinsic value, high delta, lower time-decay sensitivity.',
    tooltip:
      'Deep ITM strikes track spot nearly 1:1 (delta near 0.80–1.00) with minimal extrinsic value, though bid-ask spreads can widen.',
  }),
  ITM: Object.freeze({
    label: 'In-The-Money',
    shortLabel: 'ITM',
    tone: 'positive',
    summary: 'Contains both intrinsic value and time value with elevated delta.',
    tooltip:
      'ITM strikes carry real intrinsic value and higher delta (typically 0.55–0.80), offering balanced directional tracking and liquidity.',
  }),
  ATM: Object.freeze({
    label: 'At-The-Money',
    shortLabel: 'ATM',
    tone: 'warning',
    summary: 'Strike closest to spot with peak gamma, vega, and liquidity.',
    tooltip:
      'ATM strike sits nearest to live spot price (delta ~0.50), concentrating maximum time value, gamma sensitivity, and institutional volume.',
  }),
  OTM: Object.freeze({
    label: 'Out-Of-The-Money',
    shortLabel: 'OTM',
    tone: 'neutral',
    summary: 'Pure extrinsic value; sensitive to theta decay and IV expansion.',
    tooltip:
      'OTM strikes hold zero intrinsic value and require directional spot movement or volatility expansion before expiry to retain value.',
  }),
  DEEP_OTM: Object.freeze({
    label: 'Deep Out-Of-The-Money',
    shortLabel: 'D-OTM',
    tone: 'muted',
    summary: 'Low-delta tail strike heavily dominated by theta decay.',
    tooltip:
      'Deep OTM strikes have very low delta (below 0.15) and mostly serve as tail hedges or margin wings; probability of expiring ITM is low.',
  }),
});

/** Exhaustive 6-state price-vs-OI buildup wording aligned with `BUILDUP_LOGIC.ts`. */
export const BUILDUP_VOCABULARY: Readonly<
  Record<BuildUpCode, BuildUpVocabularyEntry>
> = Object.freeze({
  LONG_BUILDUP: Object.freeze({
    code: 'LONG_BUILDUP',
    compactCode: 'LB',
    label: 'Long Buildup',
    shortLabel: 'Long BU',
    tone: 'positive',
    formula: 'Price ↑ + OI ↑',
    summary: 'Fresh long positions entering alongside rising price.',
    tooltip:
      'Price ↑ + OI ↑: New contracts are being added as price advances, signaling active bullish participation in this instrument.',
  }),
  SHORT_BUILDUP: Object.freeze({
    code: 'SHORT_BUILDUP',
    compactCode: 'SB',
    label: 'Short Buildup',
    shortLabel: 'Short BU',
    tone: 'negative',
    formula: 'Price ↓ + OI ↑',
    summary: 'Fresh short positions/writing entering alongside falling price.',
    tooltip:
      'Price ↓ + OI ↑: Open interest expands while price declines, signaling aggressive short initiation or option writing.',
  }),
  SHORT_COVERING: Object.freeze({
    code: 'SHORT_COVERING',
    compactCode: 'SC',
    label: 'Short Covering',
    shortLabel: 'Short Cov',
    tone: 'info',
    formula: 'Price ↑ + OI ↓',
    summary: 'Existing shorts exiting into upward price movement.',
    tooltip:
      'Price ↑ + OI ↓: Price rallies while open interest contracts, indicating trapped short sellers closing positions.',
  }),
  LONG_UNWINDING: Object.freeze({
    code: 'LONG_UNWINDING',
    compactCode: 'LU',
    label: 'Long Unwinding',
    shortLabel: 'Long Unw',
    tone: 'warning',
    formula: 'Price ↓ + OI ↓',
    summary: 'Existing longs booking profits or exiting into weakness.',
    tooltip:
      'Price ↓ + OI ↓: Both price and open interest drop, signaling long-position liquidation rather than fresh shorting.',
  }),
  NEUTRAL: Object.freeze({
    code: 'NEUTRAL',
    compactCode: 'NT',
    label: 'Neutral / Range',
    shortLabel: 'Neutral',
    tone: 'neutral',
    formula: 'Within Noise Floor',
    summary: 'Price or OI change remains inside the active timeframe noise floor.',
    tooltip:
      'Either price change or OI change has not cleared the calibrated timeframe threshold — no directional buildup confirmed.',
  }),
  UNAVAILABLE: Object.freeze({
    code: 'UNAVAILABLE',
    compactCode: 'NA',
    label: 'Unavailable',
    shortLabel: 'N/A',
    tone: 'muted',
    formula: 'Missing Price or OI',
    summary: 'Live price or open interest baseline is unavailable.',
    tooltip:
      'Insufficient valid spot/contract price or previous OI baseline to classify buildup reliably.',
  }),
});

/** Conviction strength badges corresponding to `BuildUpStrength`. */
export const BUILDUP_STRENGTH_VOCABULARY: Readonly<
  Record<BuildUpStrength, VocabularyEntry>
> = Object.freeze({
  none: Object.freeze({
    label: 'No Signal',
    shortLabel: 'None',
    tone: 'muted',
    summary: 'Below noise floor or missing data.',
    tooltip: 'No active buildup conviction recorded.',
  }),
  weak: Object.freeze({
    label: 'Mild Conviction',
    shortLabel: 'Mild',
    tone: 'neutral',
    summary: 'Just cleared timeframe noise floor.',
    tooltip: 'Early buildup slightly above the timeframe threshold; watch for follow-through.',
  }),
  moderate: Object.freeze({
    label: 'Moderate Conviction',
    shortLabel: 'Moderate',
    tone: 'info',
    summary: 'Clear multi-multiple expansion across price and OI.',
    tooltip: 'Confirmed directional positioning comfortably above the active noise floor.',
  }),
  strong: Object.freeze({
    label: 'Strong Conviction',
    shortLabel: 'Strong',
    tone: 'positive',
    summary: 'Heavy institutional positioning across both price and OI.',
    tooltip: 'High-intensity flow with strong OI retention relative to timeframe baselines.',
  }),
  extreme: Object.freeze({
    label: 'Extreme Flow',
    shortLabel: 'Extreme',
    tone: 'warning',
    summary: 'Outlier expansion — elevated momentum or climax risk.',
    tooltip: 'Exceptional price and OI surge; indicates institutional urgency or potential short-term exhaustion.',
  }),
});

/** Seller-dominant NSE/BSE option desk action labels (`OptionDeskAction`). */
export const OPTION_DESK_ACTION_VOCABULARY: Readonly<
  Record<OptionDeskAction, VocabularyEntry>
> = Object.freeze({
  CALL_BUYING: Object.freeze({
    label: 'Call Buying',
    shortLabel: 'CE Buy',
    tone: 'positive',
    summary: 'Call Long Buildup — bullish underlying demand.',
    tooltip:
      'Call premium ↑ + Call OI ↑: Active Call accumulation signaling upside directional expectation on the underlying.',
  }),
  CALL_WRITING: Object.freeze({
    label: 'Call Writing',
    shortLabel: 'CE Write',
    tone: 'negative',
    summary: 'Call Short Buildup — overhead resistance building.',
    tooltip:
      'Call premium ↓ + Call OI ↑: Option writers selling Calls at this strike, reinforcing an upside resistance ceiling.',
  }),
  CALL_SHORT_COVERING: Object.freeze({
    label: 'Call Short Covering',
    shortLabel: 'CE Cover',
    tone: 'positive',
    summary: 'Call writers exiting into strength — bullish squeeze fuel.',
    tooltip:
      'Call premium ↑ + Call OI ↓: Call writers are covering short positions as spot pushes upward, weakening resistance.',
  }),
  CALL_LONG_UNWINDING: Object.freeze({
    label: 'Call Long Unwinding',
    shortLabel: 'CE Unwind',
    tone: 'warning',
    summary: 'Call buyers exiting — fading upside momentum.',
    tooltip:
      'Call premium ↓ + Call OI ↓: Existing Call holders closing positions as upside momentum stalls.',
  }),
  PUT_BUYING: Object.freeze({
    label: 'Put Buying',
    shortLabel: 'PE Buy',
    tone: 'negative',
    summary: 'Put Long Buildup — bearish hedging or downside demand.',
    tooltip:
      'Put premium ↑ + Put OI ↑: Active Put accumulation signaling downside protection or bearish directional demand.',
  }),
  PUT_WRITING: Object.freeze({
    label: 'Put Writing',
    shortLabel: 'PE Write',
    tone: 'positive',
    summary: 'Put Short Buildup — underlying support floor building.',
    tooltip:
      'Put premium ↓ + Put OI ↑: Option writers selling Puts at this strike, reinforcing a downside support zone.',
  }),
  PUT_SHORT_COVERING: Object.freeze({
    label: 'Put Short Covering',
    shortLabel: 'PE Cover',
    tone: 'negative',
    summary: 'Put writers exiting into weakness — downside acceleration risk.',
    tooltip:
      'Put premium ↑ + Put OI ↓: Trapped Put writers covering shorts as spot breaks lower, weakening support.',
  }),
  PUT_LONG_UNWINDING: Object.freeze({
    label: 'Put Long Unwinding',
    shortLabel: 'PE Unwind',
    tone: 'info',
    summary: 'Put buyers exiting — easing downside pressure.',
    tooltip:
      'Put premium ↓ + Put OI ↓: Existing Put holders unwinding hedges/longs as downside fear subsides.',
  }),
  NEUTRAL: Object.freeze({
    label: 'Balanced Option Flow',
    shortLabel: 'Balanced',
    tone: 'neutral',
    summary: 'Neither Call nor Put flow exceeds the option noise floor.',
    tooltip: 'Option premium and OI changes remain inside the noise band.',
  }),
  UNAVAILABLE: Object.freeze({
    label: 'Flow Unavailable',
    shortLabel: 'N/A',
    tone: 'muted',
    summary: 'Option leg price or OI baseline missing.',
    tooltip: 'Live option premium or previous OI is unavailable for this contract.',
  }),
});

/** Dual-leg CE+PE strike-pair regime wording (`StrikePairRegime`). */
export const STRIKE_PAIR_REGIME_VOCABULARY: Readonly<
  Record<StrikePairRegime, VocabularyEntry>
> = Object.freeze({
  STRADDLE_WRITING_PIN: Object.freeze({
    label: 'Straddle Writing / Pin',
    shortLabel: 'Straddle Pin',
    tone: 'warning',
    summary: 'Simultaneous Call & Put writing pinning spot near this strike.',
    tooltip:
      'Both CE and PE show Short Buildup (premiums falling, OI rising): writers expect spot to stay range-bound near this strike.',
  }),
  BULLISH_SQUEEZE_CONFIRMATION: Object.freeze({
    label: 'Bullish Squeeze Flow',
    shortLabel: 'Bull Squeeze',
    tone: 'positive',
    summary: 'Put writing building support while Call writers cover shorts.',
    tooltip:
      'PE Short Buildup + CE Short Covering: strong institutional upside alignment as resistance unwinds and support steps up.',
  }),
  BEARISH_BREAKDOWN_CONFIRMATION: Object.freeze({
    label: 'Bearish Breakdown Flow',
    shortLabel: 'Bear Break',
    tone: 'negative',
    summary: 'Call writing capping upside while Put writers cover shorts.',
    tooltip:
      'CE Short Buildup + PE Short Covering: strong downside alignment as support breaks and overhead supply expands.',
  }),
  BREAKOUT_EXPANSION: Object.freeze({
    label: 'Volatility / Breakout Expansion',
    shortLabel: 'Vol Expansion',
    tone: 'info',
    summary: 'Simultaneous Call & Put buying signaling expected range expansion.',
    tooltip:
      'Both CE and PE show Long Buildup (premiums rising, OI rising): participants positioning for a sharp move or event volatility.',
  }),
  BULLISH_FLOW: Object.freeze({
    label: 'Bullish Option Flow',
    shortLabel: 'Bull Flow',
    tone: 'positive',
    summary: 'Net strike positioning favors upside stability or advance.',
    tooltip: 'Active CE/PE leg positioning leans bullish for the underlying.',
  }),
  BEARISH_FLOW: Object.freeze({
    label: 'Bearish Option Flow',
    shortLabel: 'Bear Flow',
    tone: 'negative',
    summary: 'Net strike positioning favors downside pressure or capping.',
    tooltip: 'Active CE/PE leg positioning leans bearish for the underlying.',
  }),
  MIXED_CONFLICT: Object.freeze({
    label: 'Two-Way Tug-of-War',
    shortLabel: 'Conflict',
    tone: 'warning',
    summary: 'Opposing Call and Put signals competing at this strike.',
    tooltip: 'CE and PE legs imply conflicting underlying directions; wait for resolution.',
  }),
  QUIET: Object.freeze({
    label: 'Quiet Strike',
    shortLabel: 'Quiet',
    tone: 'neutral',
    summary: 'Minimal net directional buildup on either leg.',
    tooltip: 'Both CE and PE activity sit within normal noise bounds.',
  }),
  UNAVAILABLE: Object.freeze({
    label: 'Pair Unavailable',
    shortLabel: 'N/A',
    tone: 'muted',
    summary: 'Incomplete CE/PE leg data at this strike.',
    tooltip: 'Neither Call nor Put leg has a valid price and OI baseline.',
  }),
});
/** Dealer Gamma Exposure (GEX) regime vocabulary. */
export const GEX_REGIME_VOCABULARY: Readonly<
  Record<GexRegimeKey, VocabularyEntry>
> = Object.freeze({
  'positive-gamma': Object.freeze({
    label: 'Positive Gamma (Stabilizing)',
    shortLabel: '+GEX',
    tone: 'positive',
    summary: 'Dealers hedge against moves — rallies fade, dips get cushioned.',
    tooltip:
      'Net Positive GEX: Market makers buy dips and sell rips to remain delta-neutral, compressing realized intraday volatility and favoring mean reversion.',
  }),
  'negative-gamma': Object.freeze({
    label: 'Negative Gamma (Volatile)',
    shortLabel: '-GEX',
    tone: 'negative',
    summary: 'Dealers hedge with moves — breakouts and drops accelerate.',
    tooltip:
      'Net Negative GEX: Market makers sell into weakness and chase rallies to stay hedged, amplifying intraday swings and trend momentum.',
  }),
  'gamma-flip': Object.freeze({
    label: 'Near Zero-Gamma Flip',
    shortLabel: 'GEX Flip',
    tone: 'warning',
    summary: 'Spot sits on the regime pivot where dealer hedging flips behavior.',
    tooltip:
      'Spot is trading right around the Zero-Gamma pivot — crossing above tends to dampen volatility, while breaking below can trigger fast directional expansion.',
  }),
  neutral: Object.freeze({
    label: 'Neutral Gamma',
    shortLabel: 'Neutral GEX',
    tone: 'neutral',
    summary: 'Balanced dealer gamma exposure with low hedging distortion.',
    tooltip: 'Net dealer gamma is near zero with no dominant hedging bias.',
  }),
});

/** Exhaustive UI wording for all 12 `MarketSessionPhase` states from `MARKET_SESSION.ts`. */
export const SESSION_PHASE_VOCABULARY: Readonly<
  Record<MarketSessionPhase, VocabularyEntry>
> = Object.freeze({
  weekend: Object.freeze({
    label: 'Weekend — Market Closed',
    shortLabel: 'WEEKEND',
    tone: 'muted',
    summary: 'NSE/BSE closed for the weekend.',
    tooltip: 'Showing last completed session snapshot until the next trading day.',
  }),
  holiday: Object.freeze({
    label: 'Exchange Holiday',
    shortLabel: 'HOLIDAY',
    tone: 'muted',
    summary: 'NSE/BSE closed for a scheduled exchange holiday.',
    tooltip: 'No regular equity or F&O trading today; data reflects the previous close.',
  }),
  'pre-market': Object.freeze({
    label: 'Pre-Market',
    shortLabel: 'PRE-MKT',
    tone: 'muted',
    summary: 'Awaiting 09:00 IST Pre-Open Call Auction.',
    tooltip: 'Exchange pre-open session begins at 09:00 IST.',
  }),
  'pre-open-order-entry': Object.freeze({
    label: 'Pre-Open CAS Phase 1',
    shortLabel: 'PRE-OPEN',
    tone: 'warning',
    summary: 'Order entry & modification window (09:00–09:08 IST).',
    tooltip:
      'NSE Pre-Open Call Auction Phase 1: indicative equilibrium price discovery with random close between 09:07 and 09:08 IST.',
  }),
  'pre-open-matching': Object.freeze({
    label: 'Pre-Open CAS Phase 2',
    shortLabel: 'MATCHING',
    tone: 'warning',
    summary: 'Equilibrium price discovery & order matching (09:08–09:12 IST).',
    tooltip: 'NSE Pre-Open Call Auction Phase 2: orders locked while opening equilibrium price finalizes.',
  }),
  'pre-open-buffer': Object.freeze({
    label: 'Opening Buffer',
    shortLabel: 'OPEN SOON',
    tone: 'info',
    summary: 'Transitioning to continuous market at 09:15 IST.',
    tooltip: 'Opening price locked; continuous trading starts at 09:15 IST.',
  }),
  continuous: Object.freeze({
    label: 'Market Live',
    shortLabel: 'LIVE',
    tone: 'positive',
    summary: 'Continuous NSE/BSE live trading (09:15–15:30 IST).',
    tooltip: 'Real-time spot quotes, option chain Greeks, and intraday candles are streaming live.',
  }),
  'closing-vwap': Object.freeze({
    label: 'Closing VWAP Window',
    shortLabel: 'CLOSING',
    tone: 'info',
    summary: 'Official closing price computation (15:30–15:40 IST).',
    tooltip: 'Continuous trading has ended; exchange is finalizing the 30-minute VWAP closing price.',
  }),
  'post-close': Object.freeze({
    label: 'Post-Close Session',
    shortLabel: 'POST-CLOSE',
    tone: 'neutral',
    summary: 'Fixed-price closing order window (15:40–16:00 IST).',
    tooltip: 'Post-close window active at official closing price until 16:00 IST.',
  }),
  'after-hours': Object.freeze({
    label: 'After Hours',
    shortLabel: 'CLOSED',
    tone: 'muted',
    summary: 'Trading session concluded for the day.',
    tooltip: 'Displaying settled end-of-day spot and option-chain analytics.',
  }),
  'muhurat-live': Object.freeze({
    label: 'Muhurat Trading Live',
    shortLabel: 'MUHURAT LIVE',
    tone: 'positive',
    summary: 'Special Diwali Muhurat live session in progress.',
    tooltip: 'NSE/BSE special Muhurat trading window is currently open.',
  }),
  'muhurat-tba': Object.freeze({
    label: 'Muhurat Session (Timings TBA)',
    shortLabel: 'MUHURAT TBA',
    tone: 'warning',
    summary: 'Diwali Muhurat trading day — awaiting official exchange window.',
    tooltip: 'Special Muhurat session is scheduled today; exact open/close minutes await exchange circular sync.',
  }),
});

/**
 * Institutional NSE/BSE microstructure glossary shared by hover tooltips,
 * option-chain headers, AI agent explainers, and `PAGE_INFO_CONTENT.ts`.
 */
export const MARKET_METRIC_VOCABULARY: Readonly<
  Record<MetricGlossaryKey, MetricGlossaryEntry>
> = Object.freeze({
  OI: Object.freeze({
    key: 'OI',
    shortLabel: 'OI',
    fullLabel: 'Open Interest',
    category: 'options-flow',
    oneLiner: 'Total active unsettled option contracts open at a strike or expiry.',
    interpretation:
      'High Call OI clusters mark institutional supply/resistance; high Put OI clusters mark support floors.',
    unitHint: 'Lakhs (L) / Contracts',
  }),
  COI: Object.freeze({
    key: 'COI',
    shortLabel: 'Chg OI',
    fullLabel: 'Change in Open Interest',
    category: 'options-flow',
    oneLiner: 'Net contracts added or unwound during the active session.',
    interpretation:
      'Tracks fresh intraday positioning: rising Call Chg OI caps rallies, while rising Put Chg OI reinforces dips.',
    unitHint: 'Signed Lakhs (+/-L)',
  }),
  PCR: Object.freeze({
    key: 'PCR',
    shortLabel: 'PCR',
    fullLabel: 'Put-Call Ratio (OI)',
    category: 'options-flow',
    oneLiner: 'Ratio of total Put Open Interest divided by total Call Open Interest.',
    interpretation:
      'Above 1.15 indicates strong Put-writing support; below 0.75 shows heavy Call-writing overhead; extremes (>1.50 or <0.55) flag stretched sentiment.',
    unitHint: 'Ratio (e.g. 1.08)',
  }),
  MAX_PAIN: Object.freeze({
    key: 'MAX_PAIN',
    shortLabel: 'Max Pain',
    fullLabel: 'Option Max Pain Strike',
    category: 'options-flow',
    oneLiner: 'Strike where combined expiry payout for option writers is minimized.',
    interpretation:
      'Acts as a gravitational reference zone near expiry, especially when aligned with positive dealer gamma.',
    unitHint: 'Strike Price (₹)',
  }),
  IV: Object.freeze({
    key: 'IV',
    shortLabel: 'IV',
    fullLabel: 'Implied Volatility',
    category: 'volatility',
    oneLiner: 'Annualized expected movement priced into an option premium.',
    interpretation:
      'Rising IV expands option premiums ahead of events; sharp post-event IV crush erodes option buyer value even if spot stays flat.',
    unitHint: 'Annualized %',
  }),
  IV_SKEW: Object.freeze({
    key: 'IV_SKEW',
    shortLabel: 'IV Skew',
    fullLabel: 'Put–Call Implied Volatility Skew',
    category: 'volatility',
    oneLiner: 'Difference between OTM Put IV and equidistant OTM Call IV.',
    interpretation:
      'Elevated positive Put skew reflects institutional crash-hedging demand; flat or inverted skew signals upside chase.',
    unitHint: 'Volatility Points (%pt)',
  }),
  IV_RANK: Object.freeze({
    key: 'IV_RANK',
    shortLabel: 'IVR',
    fullLabel: 'Implied Volatility Rank',
    category: 'volatility',
    oneLiner: 'Where current IV stands between its 52-week low (0) and high (100).',
    interpretation:
      'High IVR (>60) signals rich option pricing favoring credit structures; low IVR (<25) signals cheap volatility.',
    unitHint: '0–100 Scale',
  }),
  GEX: Object.freeze({
    key: 'GEX',
    shortLabel: 'Net GEX',
    fullLabel: 'Net Dealer Gamma Exposure',
    category: 'dealer-gex',
    oneLiner: 'Estimated INR hedging flow dealers execute per 1% spot move.',
    interpretation:
      'Positive GEX dampens intraday volatility; negative GEX accelerates breakouts and breakdowns.',
    unitHint: 'INR Crores (₹ Cr)',
  }),
  ZERO_GAMMA: Object.freeze({
    key: 'ZERO_GAMMA',
    shortLabel: 'Zero Gamma',
    fullLabel: 'Zero-Gamma Flip Level',
    category: 'dealer-gex',
    oneLiner: 'Spot price where net dealer gamma flips between positive and negative.',
    interpretation:
      'Above Zero Gamma favors range stability; below Zero Gamma increases probability of wide directional expansion.',
    unitHint: 'Spot Level (₹)',
  }),
  CALL_WALL: Object.freeze({
    key: 'CALL_WALL',
    shortLabel: 'Call Wall',
    fullLabel: 'Dominant Call OI / Gamma Wall',
    category: 'dealer-gex',
    oneLiner: 'Strike holding the heaviest Call gamma and open interest concentration.',
    interpretation:
      'Primary upside magnet and supply ceiling; decisive break above can trigger Call-writer short covering.',
    unitHint: 'Strike Price (₹)',
  }),
  PUT_WALL: Object.freeze({
    key: 'PUT_WALL',
    shortLabel: 'Put Wall',
    fullLabel: 'Dominant Put OI / Gamma Wall',
    category: 'dealer-gex',
    oneLiner: 'Strike holding the heaviest Put gamma and open interest concentration.',
    interpretation:
      'Primary downside support floor; decisive break below can force Put-writer unwinding and faster selling.',
    unitHint: 'Strike Price (₹)',
  }),
  PIN_RISK: Object.freeze({
    key: 'PIN_RISK',
    shortLabel: 'Pin Risk',
    fullLabel: 'Expiry Strike Pinning Concentration',
    category: 'dealer-gex',
    oneLiner: 'Likelihood of spot gravitating toward a dense ATM OI strike into expiry.',
    interpretation:
      'High pin risk on 0–1 DTE compresses breakouts near the dominant strike as straddle writers defend both wings.',
    unitHint: '0–100 Score',
  }),
  DELTA: Object.freeze({
    key: 'DELTA',
    shortLabel: 'Delta (Δ)',
    fullLabel: 'Option Delta',
    category: 'greeks',
    oneLiner: 'Expected option price change for a ₹1 move in underlying spot.',
    interpretation:
      'Positive for Calls (0 to +1), negative for Puts (-1 to 0); also serves as a rough market-implied ITM probability proxy.',
    unitHint: 'Decimal (-1.000 to +1.000)',
  }),
  GAMMA: Object.freeze({
    key: 'GAMMA',
    shortLabel: 'Gamma (Γ)',
    fullLabel: 'Option Gamma',
    category: 'greeks',
    oneLiner: 'Rate at which Delta accelerates per ₹1 move in spot.',
    interpretation:
      'Peaks at ATM strikes and spikes sharply on expiry day (0-DTE), driving rapid option P&L convexity.',
    unitHint: '4-Decimal Rate',
  }),
  THETA: Object.freeze({
    key: 'THETA',
    shortLabel: 'Theta (Θ)',
    fullLabel: 'Option Theta (Time Decay)',
    category: 'greeks',
    oneLiner: 'Estimated daily extrinsic premium erosion per calendar/trading day.',
    interpretation:
      'Works against option buyers and benefits writers; accelerates nonlinearly inside the final 3 trading days.',
    unitHint: '₹ / Day',
  }),
  VEGA: Object.freeze({
    key: 'VEGA',
    shortLabel: 'Vega (ν)',
    fullLabel: 'Option Vega',
    category: 'greeks',
    oneLiner: 'Expected option price change per 1 percentage-point shift in IV.',
    interpretation:
      'Highest on longer-dated ATM contracts; critical during RBI policy, earnings, and Union Budget sessions.',
    unitHint: '₹ / 1% IV',
  }),
  VWAP: Object.freeze({
    key: 'VWAP',
    shortLabel: 'VWAP',
    fullLabel: 'Volume-Weighted Average Price',
    category: 'price-action',
    oneLiner: 'Intraday average price weighted by traded volume from 09:15 IST.',
    interpretation:
      'Institutional execution benchmark: sustained acceptance above VWAP signals buyer control; below VWAP signals seller control.',
    unitHint: 'Price (₹)',
  }),
  ORB: Object.freeze({
    key: 'ORB',
    shortLabel: 'ORB',
    fullLabel: 'Opening Range Breakout',
    category: 'price-action',
    oneLiner: 'High and low established during the opening IST window (5m/15m/30m).',
    interpretation:
      'Clean range expansion outside ORB with volume confirms early institutional initiative.',
    unitHint: 'High / Low Band (₹)',
  }),
  POC: Object.freeze({
    key: 'POC',
    shortLabel: 'POC',
    fullLabel: 'Point of Control',
    category: 'market-profile',
    oneLiner: 'Price level with the highest traded volume or TPO time acceptance.',
    interpretation:
      'Represents fair value; migrating POC confirms trend conviction, while static POC favors rotational balance.',
    unitHint: 'Price Level (₹)',
  }),
  VAH: Object.freeze({
    key: 'VAH',
    shortLabel: 'VAH',
    fullLabel: 'Value Area High',
    category: 'market-profile',
    oneLiner: 'Upper boundary enclosing ~70% of session volume or TPO distribution.',
    interpretation:
      'Acceptance above VAH signals upside imbalance; rejection back inside often rotates toward POC/VAL.',
    unitHint: 'Price Level (₹)',
  }),
  VAL: Object.freeze({
    key: 'VAL',
    shortLabel: 'VAL',
    fullLabel: 'Value Area Low',
    category: 'market-profile',
    oneLiner: 'Lower boundary enclosing ~70% of session volume or TPO distribution.',
    interpretation:
      'Acceptance below VAL signals downside imbalance; reclaim back above often rotates toward POC/VAH.',
    unitHint: 'Price Level (₹)',
  }),
  TPO: Object.freeze({
    key: 'TPO',
    shortLabel: 'TPO',
    fullLabel: 'Time Price Opportunity (Market Profile)',
    category: 'market-profile',
    oneLiner: '30-minute time-block distribution showing where price spent time.',
    interpretation:
      'Exposes structural features like single prints, poor highs/lows, and multi-distribution trend days.',
    unitHint: '30m Blocks',
  }),
  IB: Object.freeze({
    key: 'IB',
    shortLabel: 'IB',
    fullLabel: 'Initial Balance',
    category: 'market-profile',
    oneLiner: 'Price range carved during the first hour of NSE trading (09:15–10:15 IST).',
    interpretation:
      'Narrow IB raises odds of range extension; wide IB often contains the session inside rotational bounds.',
    unitHint: 'High / Low Band (₹)',
  }),
  FVG: Object.freeze({
    key: 'FVG',
    shortLabel: 'FVG',
    fullLabel: 'Fair Value Gap',
    category: 'price-action',
    oneLiner: 'Three-candle price imbalance leaving an unfilled liquidity gap.',
    interpretation:
      'Price frequently revisits unfilled FVGs as support/resistance zones before continuing the impulse move.',
    unitHint: 'Price Zone (₹)',
  }),
  RVOL: Object.freeze({
    key: 'RVOL',
    shortLabel: 'RVOL',
    fullLabel: 'Relative Volume',
    category: 'price-action',
    oneLiner: 'Current volume divided by historical average volume for the same time.',
    interpretation:
      'RVOL above 1.5x–2.0x validates institutional participation behind breakouts and sector moves.',
    unitHint: 'Multiple (e.g. 1.8x)',
  }),
  ATR: Object.freeze({
    key: 'ATR',
    shortLabel: 'ATR',
    fullLabel: 'Average True Range',
    category: 'volatility',
    oneLiner: 'Rolling average bar-to-bar range including overnight gaps.',
    interpretation:
      'Calibrates realistic stop distances, volatility-adjusted noise floors, and expected intraday range.',
    unitHint: 'Points (₹) or %',
  }),
  BREADTH: Object.freeze({
    key: 'BREADTH',
    shortLabel: 'Breadth',
    fullLabel: 'Market Advance–Decline Breadth',
    category: 'breadth',
    oneLiner: 'Proportion of F&O stocks and sectors advancing versus declining.',
    interpretation:
      'Broad participation confirms index trends; narrow leadership with weak breadth warns of fragile index rallies.',
    unitHint: 'Adv / Dec Ratio',
  }),
});
const ALL_METRIC_ENTRIES: readonly MetricGlossaryEntry[] = Object.freeze(
  Object.values(MARKET_METRIC_VOCABULARY)
);

/** Returns formatted Call/Put label (`'Call (CE)'` or compact `'CE'`). */
export function getOptionSideLabel(
  side: OptionContractSide,
  compact = false
): string {
  const entry = OPTION_SIDE_VOCABULARY[side];
  return compact ? entry.shortLabel : entry.label;
}

/** Returns moneyness badge metadata for `DEEP_ITM`..`DEEP_OTM`. */
export function getOptionMoneynessInfo(
  key: OptionMoneynessKey
): VocabularyEntry {
  return OPTION_MONEYNESS_VOCABULARY[key];
}

/** Returns canonical buildup label, formula, tone, and tooltip for any `BuildUpCode`. */
export function getBuildUpVocabulary(code: BuildUpCode): BuildUpVocabularyEntry {
  return BUILDUP_VOCABULARY[code];
}

/** Returns NSE seller-dominant option desk action metadata. */
export function getOptionDeskActionInfo(
  action: OptionDeskAction
): VocabularyEntry {
  return OPTION_DESK_ACTION_VOCABULARY[action];
}

/** Returns dual-leg CE+PE strike-pair regime wording and tone. */
export function getStrikePairRegimeInfo(
  regime: StrikePairRegime
): VocabularyEntry {
  return STRIKE_PAIR_REGIME_VOCABULARY[regime];
}

/** Returns header/badge vocabulary for any `MarketSessionPhase`. */
export function getSessionPhaseVocabulary(
  phase: MarketSessionPhase
): VocabularyEntry {
  return SESSION_PHASE_VOCABULARY[phase];
}

/** Looks up a single metric glossary entry by exact key (`'GEX'`, `'PCR'`, `'VWAP'`, etc.). */
export function getMetricGlossaryEntry(
  key: MetricGlossaryKey
): MetricGlossaryEntry {
  return MARKET_METRIC_VOCABULARY[key];
}

/** Lists all glossary entries belonging to a specific analytical category. */
export function listMetricsByCategory(
  category: MetricCategory
): readonly MetricGlossaryEntry[] {
  return Object.freeze(
    ALL_METRIC_ENTRIES.filter((entry) => entry.category === category)
  );
}

/**
 * Performs lightweight ranked search across the institutional glossary for
 * tooltips and the `PAGE_INFO_DIALOG` search box.
 */
export function searchMetricGlossary(
  query: string | null | undefined
): readonly MetricGlossaryEntry[] {
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!q) {
    return ALL_METRIC_ENTRIES;
  }

  const scored: { readonly entry: MetricGlossaryEntry; readonly rank: number }[] =
    [];

  for (const entry of ALL_METRIC_ENTRIES) {
    const keyLower = entry.key.toLowerCase();
    const shortLower = entry.shortLabel.toLowerCase();
    const fullLower = entry.fullLabel.toLowerCase();
    const bodyLower = `${entry.oneLiner} ${entry.interpretation}`.toLowerCase();

    let rank = 0;
    if (keyLower === q || shortLower === q) {
      rank = 100;
    } else if (keyLower.startsWith(q) || shortLower.startsWith(q)) {
      rank = 80;
    } else if (fullLower.includes(q)) {
      rank = 60;
    } else if (bodyLower.includes(q)) {
      rank = 30;
    }

    if (rank > 0) {
      scored.push({ entry, rank });
    }
  }

  scored.sort(
    (a, b) => b.rank - a.rank || a.entry.shortLabel.localeCompare(b.entry.shortLabel)
  );
  return Object.freeze(scored.map((item) => item.entry));
}

/**
 * Converts a live Put-Call Ratio (`OI PCR`) into a neutral, observational
 * desk regime descriptor. Never fabricates values when `pcr` is missing.
 */
export function describePcrRegime(pcr: NumericInput): RegimeDescriptor {
  if (!isFiniteNumber(pcr) || pcr < 0) {
    return Object.freeze({
      code: 'unavailable',
      label: 'PCR Unavailable',
      shortLabel: 'N/A',
      tone: 'muted',
      summary: 'Valid Call and Put OI totals are required to compute PCR.',
      tooltip: 'Option-chain Put-Call Ratio is currently unavailable.',
    });
  }

  const pcrText = fmtNum(pcr, 2);

  if (pcr >= 1.45) {
    return Object.freeze({
      code: 'overbought-put-heavy',
      label: 'Elevated Put Support (Stretched)',
      shortLabel: 'Stretched Bull',
      tone: 'warning',
      summary: `PCR ${pcrText} shows very heavy Put OI; support is strong but sentiment is stretched.`,
      tooltip: `OI PCR at ${pcrText} indicates dominant Put writing. Strong floor exists, though crowded positioning raises mean-reversion risk.`,
    });
  }
  if (pcr >= 1.15) {
    return Object.freeze({
      code: 'bullish-support',
      label: 'Put-Writing Support',
      shortLabel: 'Bullish PCR',
      tone: 'positive',
      summary: `PCR ${pcrText} reflects healthy Put OI support relative to Calls.`,
      tooltip: `OI PCR at ${pcrText} shows Put open interest outpacing Calls, consistent with supportive downside positioning.`,
    });
  }
  if (pcr >= 0.85) {
    return Object.freeze({
      code: 'balanced',
      label: 'Balanced Option Positioning',
      shortLabel: 'Balanced',
      tone: 'neutral',
      summary: `PCR ${pcrText} indicates balanced Call and Put OI distribution.`,
      tooltip: `OI PCR at ${pcrText} sits in the neutral equilibrium band without extreme directional skew.`,
    });
  }
  if (pcr >= 0.6) {
    return Object.freeze({
      code: 'bearish-supply',
      label: 'Call-Writing Overhead',
      shortLabel: 'Bearish PCR',
      tone: 'negative',
      summary: `PCR ${pcrText} reflects heavier Call OI supply capping upside.`,
      tooltip: `OI PCR at ${pcrText} shows Call open interest outweighing Puts, consistent with overhead supply pressure.`,
    });
  }

  return Object.freeze({
    code: 'oversold-call-heavy',
    label: 'Extreme Call Heavy (Oversold)',
    shortLabel: 'Stretched Bear',
    tone: 'warning',
    summary: `PCR ${pcrText} shows crowded Call writing; overhead supply is heavy with bounce risk.`,
    tooltip: `OI PCR at ${pcrText} indicates extreme Call dominance; crowded shorts can trigger sharp covering rallies if resistance breaks.`,
  });
}

/**
 * Describes Put-minus-Call Implied Volatility Skew (in volatility percentage
 * points, e.g. `+2.8` means OTM Puts trade 2.8 vol pts richer than Calls).
 */
export function describeIvSkewRegime(skewVolPts: NumericInput): RegimeDescriptor {
  if (!isFiniteNumber(skewVolPts)) {
    return Object.freeze({
      code: 'unavailable',
      label: 'IV Skew Unavailable',
      shortLabel: 'N/A',
      tone: 'muted',
      summary: 'Valid OTM Call and Put IV values are required.',
      tooltip: 'Implied volatility skew cannot be evaluated without valid equidistant OTM IVs.',
    });
  }

  const skewText = `${skewVolPts >= 0 ? '+' : ''}${skewVolPts.toFixed(2)} %pt`;

  if (skewVolPts >= 3.0) {
    return Object.freeze({
      code: 'steep-put-skew',
      label: 'Steep Downside Hedge Skew',
      shortLabel: 'Steep Put Skew',
      tone: 'negative',
      summary: `Put IV exceeds Call IV by ${skewText}, indicating elevated downside protection demand.`,
      tooltip: `High positive Put–Call skew (${skewText}) signals institutional demand for OTM Put hedges.`,
    });
  }
  if (skewVolPts >= 1.0) {
    return Object.freeze({
      code: 'normal-put-skew',
      label: 'Normal Equity Put Skew',
      shortLabel: 'Normal Skew',
      tone: 'neutral',
      summary: `Put IV sits ${skewText} above Call IV — typical index hedging structure.`,
      tooltip: `Moderate Put premium (${skewText}) reflects normal equity downside protection pricing.`,
    });
  }
  if (skewVolPts >= -1.0) {
    return Object.freeze({
      code: 'flat-skew',
      label: 'Flat / Symmetric Skew',
      shortLabel: 'Flat Skew',
      tone: 'info',
      summary: `Put and Call IV are nearly symmetric (${skewText}).`,
      tooltip: `Symmetric volatility smile (${skewText}) suggests balanced two-sided expectations.`,
    });
  }

  return Object.freeze({
    code: 'inverted-call-skew',
    label: 'Inverted Call Skew (Upside Chase)',
    shortLabel: 'Call Skew',
    tone: 'warning',
    summary: `Call IV exceeds Put IV (${skewText}), signaling upside tail demand or squeeze hedging.`,
    tooltip: `Negative Put–Call skew (${skewText}) means OTM Calls are priced richer than Puts — often seen during rapid upside chases.`,
  });
}

/**
 * Describes live Net Dealer Gamma Exposure (`netGexCr` in INR Crores) with
 * optional proximity check against the `zeroGammaLevel` flip pivot.
 */
export function describeGexRegime(
  netGexCr: NumericInput,
  spotPrice?: NumericInput,
  zeroGammaLevel?: NumericInput
): RegimeDescriptor {
  if (!isFiniteNumber(netGexCr)) {
    return Object.freeze({
      code: 'unavailable',
      label: 'GEX Unavailable',
      shortLabel: 'N/A',
      tone: 'muted',
      summary: 'Option-chain gamma and OI data are required to evaluate dealer GEX.',
      tooltip: 'Dealer Gamma Exposure is currently unavailable.',
    });
  }

  const gexText = fmtGexCr(netGexCr, { inputUnit: 'crore' });

  // Detect proximity within 0.25% of Zero-Gamma pivot when both spot & flip exist.
  if (
    isFiniteNumber(spotPrice) &&
    spotPrice > 0 &&
    isFiniteNumber(zeroGammaLevel) &&
    zeroGammaLevel > 0
  ) {
    const distPct = Math.abs(spotPrice - zeroGammaLevel) / spotPrice;
    if (distPct <= 0.0025) {
      const base = GEX_REGIME_VOCABULARY['gamma-flip'];
      return Object.freeze({
        code: 'gamma-flip',
        label: base.label,
        shortLabel: base.shortLabel,
        tone: base.tone,
        summary: `Net GEX ${gexText}; spot sits within 0.25% of Zero-Gamma (${fmtLevel(zeroGammaLevel)}).`,
        tooltip: base.tooltip,
      });
    }
  }

  const key: GexRegimeKey =
    netGexCr >= 15
      ? 'positive-gamma'
      : netGexCr <= -15
        ? 'negative-gamma'
        : 'neutral';
  const base = GEX_REGIME_VOCABULARY[key];

  return Object.freeze({
    code: key,
    label: base.label,
    shortLabel: base.shortLabel,
    tone: base.tone,
    summary: `Net GEX ${gexText} — ${base.summary}`,
    tooltip: base.tooltip,
  });
}

/**
 * Builds a rich, context-aware hover tooltip for any `BuildUpClassification`
 * including live price %, OI %, noise-floor diagnostics, hysteresis status,
 * OI-to-volume stickiness, and conviction score.
 */
export function buildBuildupTooltip(
  classification: BuildUpClassification
): string {
  const vocab = BUILDUP_VOCABULARY[classification.code];

  if (classification.code === 'UNAVAILABLE') {
    return `${vocab.label}: ${vocab.tooltip}`;
  }

  const priceStr = fmtPct(classification.priceChangePct);
  const oiStr = fmtPct(classification.oiChangePct);
  const tf = classification.floor.timeframe;

  if (classification.code === 'NEUTRAL') {
    const blockedBy: string[] = [];
    if (!classification.passedPriceFloor) {
      blockedBy.push(`|Price| below ${fmtNum(classification.floor.pricePct, 2)}% floor`);
    }
    if (!classification.passedOiFloor) {
      blockedBy.push(`|OI| below ${fmtNum(classification.floor.oiPct, 2)}% floor`);
    }
    const reason =
      blockedBy.length > 0 ? ` (${blockedBy.join('; ')})` : '';
    return `${vocab.label} [${tf}]: Price ${priceStr}, OI ${oiStr}${reason}.`;
  }

  const strengthLabel =
    BUILDUP_STRENGTH_VOCABULARY[classification.strength].shortLabel;
  const parts: string[] = [
    `${vocab.label} (${vocab.formula}) [${tf}]`,
    `Price ${priceStr}, OI ${oiStr}`,
    `Conviction ${classification.score}/100 (${strengthLabel})`,
  ];

  if (classification.hysteresisApplied) {
    parts.push('Held via hysteresis band');
  }
  if (classification.oiToVolumeRatio !== null) {
    parts.push(
      `OI/Vol ${fmtPct(classification.oiToVolumeRatio, {
        inputUnit: 'ratio',
        sign: 'never',
        decimals: 1,
      })}`
    );
  }

  return `${parts.join(' · ')}. ${vocab.summary}`;
}

/**
 * Builds a context-aware hover tooltip for an option leg (`CE`/`PE`) combining
 * NSE seller-dominant desk action, underlying bias, and live leg telemetry.
 */
export function buildOptionLegTooltip(
  interpretation: OptionBuildUpInterpretation
): string {
  const sideLabel = OPTION_SIDE_VOCABULARY[interpretation.side].label;
  const actionInfo = OPTION_DESK_ACTION_VOCABULARY[interpretation.deskAction];
  const baseTooltip = buildBuildupTooltip(interpretation.classification);

  if (interpretation.classification.code === 'UNAVAILABLE') {
    return `${sideLabel} — ${actionInfo.tooltip}`;
  }

  const biasText =
    interpretation.underlyingBias === 'bullish'
      ? 'Underlying bias: Bullish'
      : interpretation.underlyingBias === 'bearish'
        ? 'Underlying bias: Bearish'
        : 'Underlying bias: Neutral';

  return `${sideLabel} · ${actionInfo.label} (${biasText}). ${baseTooltip}`;
}

interface AdvisoryGuardRule {
  readonly id: string;
  readonly pattern: RegExp;
  readonly replacement: string;
}

const ADVISORY_GUARD_RULES: readonly AdvisoryGuardRule[] = Object.freeze([
  Object.freeze({
    id: 'imperative-strong-buy',
    pattern: /\bstrong\s+buy\b/gi,
    replacement: 'high-conviction bullish setup',
  }),
  Object.freeze({
    id: 'imperative-strong-sell',
    pattern: /\bstrong\s+sell\b/gi,
    replacement: 'high-conviction bearish setup',
  }),
  Object.freeze({
    id: 'imperative-buy-now',
    pattern: /\b(?:buy\s+now|buy\s+immediately|go\s+long\s+now|take\s+(?:a\s+)?long\s+trade|enter\s+long\s+now)\b/gi,
    replacement: 'bullish momentum observation',
  }),
  Object.freeze({
    id: 'imperative-sell-now',
    pattern: /\b(?:sell\s+now|sell\s+immediately|short\s+now|go\s+short\s+now|take\s+(?:a\s+)?short\s+trade|enter\s+short\s+now)\b/gi,
    replacement: 'bearish momentum observation',
  }),
  Object.freeze({
    id: 'imperative-book-profit',
    pattern: /\b(?:book\s+profit\s+now|exit\s+immediately|square\s+off\s+now)\b/gi,
    replacement: 'approaching reference resistance/exhaustion zone',
  }),
  Object.freeze({
    id: 'promissory-guarantee',
    pattern: /\b(?:guaranteed|sure[\s-]*shot|risk[\s-]*free|100%\s*(?:accuracy|accurate|confirmed|profit|sure)|jackpot|can't\s+lose|cannot\s+lose)\b/gi,
    replacement: 'high-alignment historical observation',
  }),
  Object.freeze({
    id: 'promissory-will-hit',
    pattern: /\b(?:will\s+(?:definitely|surely|certainly)\s+hit|target\s+will\s+hit)\b/gi,
    replacement: 'projected reference zone',
  }),
  Object.freeze({
    id: 'direct-recommendation',
    pattern: /\b(?:we\s+recommend\s+(?:buying|selling)|recommended\s+trade|must\s+(?:buy|sell))\b/gi,
    replacement: 'notable analytical setup',
  }),
]);

function matchLeadingCase(original: string, replacement: string): string {
  if (!original || !replacement) {
    return replacement;
  }
  if (original === original.toUpperCase() && /[A-Z]/.test(original)) {
    return replacement.toUpperCase();
  }
  const first = original[0];
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/**
 * Audits UI/AI/strategy copy for imperative trade commands or promissory
 * guarantees and returns both structured violations and a SEBI-safe sanitized
 * observational rewrite.
 */
export function auditAdvisoryCopy(
  text: string | null | undefined
): AdvisoryAuditResult {
  if (typeof text !== 'string' || text.length === 0) {
    return Object.freeze({
      safe: true,
      violations: Object.freeze([]),
      sanitizedText: '',
    });
  }

  const violations: AdvisoryViolation[] = [];
  let sanitized = text;

  for (const rule of ADVISORY_GUARD_RULES) {
    const scanRe = new RegExp(rule.pattern.source, rule.pattern.flags);
    let match = scanRe.exec(text);
    while (match !== null) {
      violations.push(
        Object.freeze({
          ruleId: rule.id,
          matchedText: match[0],
          suggestion: matchLeadingCase(match[0], rule.replacement),
          index: match.index,
        })
      );
      if (match[0].length === 0) {
        break;
      }
      match = scanRe.exec(text);
    }

    const replaceRe = new RegExp(rule.pattern.source, rule.pattern.flags);
    sanitized = sanitized.replace(replaceRe, (matched) =>
      matchLeadingCase(matched, rule.replacement)
    );
  }

  violations.sort((a, b) => a.index - b.index);

  return Object.freeze({
    safe: violations.length === 0,
    violations: Object.freeze(violations),
    sanitizedText: sanitized,
  });
}

/**
 * Rewrites imperative or promissory trading phrases into SEBI-safe
 * observational market analytics wording while preserving symbols & numbers.
 */
export function sanitizeAdvisoryCopy(text: string | null | undefined): string {
  return auditAdvisoryCopy(text).sanitizedText;
}

/** Returns `true` when `text` contains no imperative or promissory advisory phrasing. */
export function isObservationalCopySafe(
  text: string | null | undefined
): boolean {
  return auditAdvisoryCopy(text).safe;
}
