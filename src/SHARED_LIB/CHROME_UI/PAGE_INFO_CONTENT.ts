// src/SHARED_LIB/CHROME_UI/PAGE_INFO_CONTENT.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/CHROME_UI/PAGE_INFO_CONTENT.ts — STEP 02 (FILE 34/37)
 * INSTITUTIONAL WORKSPACE HELP GLOSSARY & EXPLANATION REGISTRY
 * ============================================================================
 *
 * Single Responsibility:
 *   Provides the deep-frozen, 100% offline, Spot-anchored glossary dictionary
 *   and workspace explanation registry for the `ⓘ` help dialog:
 *     - Recursively frozen `GLOSSARY_TERMS` (with trader shorthand `aliases`
 *       and `category` tags) and `PAGE_EXPLANATIONS` covering all 12 active
 *       workspaces (including `Profile`).
 *     - O(1) normalized slug/alias lookup (`getPageExplanation`) supporting
 *       display titles, route slugs (`'intraday-booster'`, `'order-flow'`,
 *       `'market-flow'`, `'ai-agents'`, `'profile'`, etc.), and common aliases.
 *     - Weighted multi-token AND glossary search (`searchGlossaryTerms`)
 *       ranking exact > prefix > alias > term substring > meaning substring.
 *     - Zero-XSS highlight-span tokenizer (`tokenizeHighlightSpans`) with
 *       regex-metacharacter escaping and overlapping-interval coalescing for
 *       safe React `<mark className="ui-page-info-dialog__mark">` rendering.
 *     - Case-insensitive `mergePageTerms()`, `resolveExplanationMeta()`,
 *       `listPageExplanationKeys()`, and `getAllGlossaryTerms()`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  None (zero React, zero DOM, zero external dependencies).
 *   - Exports: Types (`PageTone`, `GlossaryCategory`, `GlossaryRecord`,
 *              `GlossaryTermId`, `PageTerm`, `PageLegendChip`, `PageAction`,
 *              `PageExplanation`, `PageExplanationKey`, `HighlightSpan`,
 *              `PageExplanationMeta`), constants (`GLOSSARY_TERMS`,
 *              `PAGE_EXPLANATIONS`), and pure helpers (`normalizeLookupKey`,
 *              `pageTerm`, `searchGlossaryTerms`, `tokenizeHighlightSpans`,
 *              `mergePageTerms`, `resolveExplanationMeta`,
 *              `getPageExplanation`, `listPageExplanationKeys`,
 *              `getAllGlossaryTerms`).
 *   - State:   Deep-frozen static dictionaries and an immutable O(1) lookup
 *              index built once at module load; zero runtime mutation.
 *
 * Connected Modules:
 *   - Imports: None (leaf data & pure-logic module).
 *   - Used by: `CHROME_UI/PAGE_INFO_DIALOG.tsx` (File 35/37),
 *              `CHROME_UI/index.ts` (File 36/37), and `SHARED_LIB/index.ts`.
 * ============================================================================
 */

export type PageTone = 'call' | 'put' | 'up' | 'down' | 'warn' | 'accent';

export type GlossaryCategory =
  | 'options'
  | 'orderflow'
  | 'profile'
  | 'risk'
  | 'volatility'
  | 'strategy';

export interface GlossaryRecord {
  readonly term: string;
  readonly meaning: string;
  readonly category: GlossaryCategory;
  readonly aliases?: readonly string[];
}

export interface PageTerm {
  readonly id?: string;
  readonly term: string;
  readonly meaning: string;
  readonly tone?: PageTone;
  readonly category?: GlossaryCategory;
  readonly aliases?: readonly string[];
}

export interface PageLegendChip {
  readonly label: string;
  readonly tone: PageTone;
  readonly hint?: string;
}

export interface PageAction {
  readonly label: string;
  readonly text: string;
}

export interface PageExplanation {
  readonly title: string;
  readonly summary: string;
  readonly legend?: readonly PageLegendChip[];
  readonly measures: string;
  readonly steps: readonly string[];
  readonly caution: string;
  readonly example?: string;
  readonly actions?: readonly PageAction[];
  readonly terms?: readonly PageTerm[];
  readonly tips?: readonly string[];
}

export interface HighlightSpan {
  readonly text: string;
  readonly match: boolean;
}

export interface PageExplanationMeta {
  readonly hasControls: boolean;
  readonly hasTerms: boolean;
  readonly hasLegend: boolean;
  readonly termCount: number;
  readonly stepCount: number;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  const propNames = Object.getOwnPropertyNames(value);
  for (const prop of propNames) {
    const child = Reflect.get(value as object, prop) as unknown;
    if (child !== null && typeof child === 'object' && !Object.isFrozen(child)) {
      deepFreeze(child);
    }
  }
  return value;
}

/**
 * Normalizes any workspace title, route slug, or alias into a compact
 * alphanumeric lowercase lookup key (e.g. `'Intraday Booster'` -> `'intradaybooster'`).
 */
export function normalizeLookupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/* ── Canonical Glossary Dictionary ────────────────────────────────────────── */

const RAW_GLOSSARY_TERMS = {
  'open-interest': {
    term: 'Open Interest',
    meaning:
      'Total outstanding option contracts that have not been closed or settled.',
    category: 'options',
    aliases: ['OI'],
  },
  'oi-change': {
    term: 'Open Interest change',
    meaning: 'Net contracts added or closed over the selected window.',
    category: 'options',
    aliases: ['OI chg', 'change in OI', 'COI'],
  },
  'oi-change-pct': {
    term: 'Open Interest % change',
    meaning:
      'Change in Open Interest expressed as a percentage of the starting Open Interest.',
    category: 'options',
    aliases: ['OI %', 'OI change %'],
  },
  volume: {
    term: 'Volume',
    meaning: 'Total number of contracts traded during the session.',
    category: 'orderflow',
    aliases: ['Vol'],
  },
  'long-buildup': {
    term: 'Long build-up',
    meaning:
      'Price rose and Open Interest rose — fresh long positions opened.',
    category: 'orderflow',
    aliases: ['LB', 'long buildup'],
  },
  'short-buildup': {
    term: 'Short build-up',
    meaning:
      'Price fell and Open Interest rose — fresh short positions opened.',
    category: 'orderflow',
    aliases: ['SB', 'short buildup'],
  },
  'short-covering': {
    term: 'Short covering',
    meaning:
      'Price rose and Open Interest fell — existing short positions closed.',
    category: 'orderflow',
    aliases: ['SC'],
  },
  'long-unwinding': {
    term: 'Long unwinding',
    meaning:
      'Price fell and Open Interest fell — existing long positions closed.',
    category: 'orderflow',
    aliases: ['LU'],
  },
  'build-up': {
    term: 'Build-up',
    meaning: 'Combined reading of price direction and Open Interest change.',
    category: 'orderflow',
    aliases: ['buildup'],
  },
  'call-wall': {
    term: 'Call wall',
    meaning:
      'Strike above or at spot carrying the largest Call Open Interest or Call Gamma exposure.',
    category: 'options',
    aliases: ['CE wall', 'resistance wall'],
  },
  'put-wall': {
    term: 'Put wall',
    meaning:
      'Strike below or at spot carrying the largest Put Open Interest or Put Gamma exposure.',
    category: 'options',
    aliases: ['PE wall', 'support wall'],
  },
  'max-pain': {
    term: 'Max pain',
    meaning:
      'Strike where combined option buyers face the largest expiry loss.',
    category: 'options',
    aliases: ['maxpain', 'expiry magnet'],
  },
  pcr: {
    term: 'PCR',
    meaning:
      'Put-Call Ratio: total Put Open Interest divided by total Call Open Interest.',
    category: 'options',
    aliases: ['put call ratio'],
  },
  'pcr-verdict': {
    term: 'PCR reading',
    meaning:
      'Whether Put Open Interest sits above, below, or near Call Open Interest relative to 1.00.',
    category: 'options',
  },
  'pcr-crossing': {
    term: '1.00 crossing',
    meaning:
      'A point in the session where PCR crossed the 1.00 balance line.',
    category: 'options',
  },
  greeks: {
    term: 'Greeks',
    meaning:
      'Option price sensitivities to spot, time, volatility, and interest rates.',
    category: 'options',
    aliases: ['delta', 'gamma', 'theta', 'vega'],
  },
  'expected-move': {
    term: 'Expected move',
    meaning: 'Range priced by the at-the-money straddle premium.',
    category: 'volatility',
    aliases: ['implied move'],
  },
  'oi-support-resistance': {
    term: 'OI Support & Resistance',
    meaning:
      'Heaviest Put Open Interest below spot and heaviest Call Open Interest above spot.',
    category: 'options',
    aliases: ['OI S/R'],
  },
  'vol-support-resistance': {
    term: 'Volume Support & Resistance',
    meaning:
      'Strikes with the heaviest traded volume on the Put and Call sides.',
    category: 'orderflow',
  },
  'gamma-flip': {
    term: 'Gamma flip',
    meaning:
      'Spot price level where estimated net dealer gamma crosses zero between calm (+GEX) and volatile (-GEX) regimes.',
    category: 'options',
    aliases: ['G-Flip', 'zero gamma', 'gflip'],
  },
  'gamma-wall': {
    term: 'Gamma wall',
    meaning:
      'Strike with the largest estimated Call or Put gamma exposure.',
    category: 'options',
    aliases: ['GEX wall'],
  },
  gex: {
    term: 'Gamma Exposure (GEX)',
    meaning:
      'Estimated dealer hedging sensitivity to spot price movement across strikes.',
    category: 'options',
    aliases: ['GEX', 'dealer gamma'],
  },
  'net-drift': {
    term: 'Net Drift',
    meaning:
      'Cumulative intraday Call vs Put option premium money flow weighted by aggressive buyers and sellers.',
    category: 'orderflow',
    aliases: ['drift', 'option flow'],
  },
  vpvr: {
    term: 'Volume Profile (VPVR)',
    meaning:
      'Price-binned volume distribution showing Point of Control (POC), 70% Value Area (VAH/VAL), and thin LVN zones.',
    category: 'profile',
    aliases: ['VPVR', 'POC', 'VAH', 'VAL', 'value area'],
  },
  lvn: {
    term: 'Low Volume Node (LVN)',
    meaning:
      'Thin-liquidity price band inside the volume profile where spot often travels quickly with low resistance.',
    category: 'profile',
    aliases: ['LVN'],
  },
  tpo: {
    term: 'Market Profile (TPO)',
    meaning:
      '30-minute time-price bracket distribution classifying P-Shape, b-Shape, D-Shape, and Thin trend sessions.',
    category: 'profile',
    aliases: ['TPO', 'market profile'],
  },
  'ladder-cross': {
    term: 'Ladder cross',
    meaning: 'Strike where net strike-by-strike GEX switches sign.',
    category: 'options',
  },
  'gamma-concentration': {
    term: 'Gamma concentration',
    meaning:
      'Combined Call and Put gamma magnitude at each strike regardless of sign.',
    category: 'options',
  },
  atm: {
    term: 'ATM',
    meaning: 'At-the-money strike nearest to the underlying spot price.',
    category: 'options',
    aliases: ['at the money', '1-ITM'],
  },
  'days-to-expiry': {
    term: 'Days to expiry',
    meaning: 'Calendar days remaining until contract expiration.',
    category: 'options',
    aliases: ['DTE'],
  },
  'volume-surge': {
    term: 'Volume surge',
    meaning:
      'Contract trading pace relative to its usual or previous session volume.',
    category: 'orderflow',
    aliases: ['RVOL'],
  },
  'volume-above-oi': {
    term: 'Volume above Open Interest',
    meaning:
      'Contracts whose traded volume exceeds their starting Open Interest.',
    category: 'options',
    aliases: ['Vol > OI'],
  },
  'most-active': {
    term: 'Most active',
    meaning: 'Contracts with the largest traded value in rupees.',
    category: 'orderflow',
  },
  'implied-volatility': {
    term: 'Implied Volatility (IV)',
    meaning: 'Annualised volatility implied by current option prices.',
    category: 'volatility',
    aliases: ['IV'],
  },
  'atm-iv': {
    term: 'ATM IV',
    meaning:
      'Implied volatility of the at-the-money option pair anchored to live Spot.',
    category: 'volatility',
  },
  'priced-move': {
    term: 'Priced move',
    meaning:
      'Move in points implied by ATM IV over the remaining time or one trading day.',
    category: 'volatility',
  },
  'actual-days': {
    term: 'Actual days',
    meaning: 'Recent daily moves actually realised by the underlying.',
    category: 'volatility',
    aliases: ['RV', 'realized volatility'],
  },
  'iv-percentile': {
    term: 'IV Percentile',
    meaning:
      "Share of sessions over the past year whose IV closed below today's reading.",
    category: 'volatility',
    aliases: ['IVP'],
  },
  'iv-rank': {
    term: 'IV Rank',
    meaning:
      'Where current IV sits between its 1-year low (0) and 1-year high (100).',
    category: 'volatility',
    aliases: ['IVR'],
  },
  smile: {
    term: 'Volatility smile',
    meaning:
      'How implied volatility varies across strikes for the same expiry.',
    category: 'volatility',
    aliases: ['IV skew', 'skew'],
  },
  delta: {
    term: 'Delta',
    meaning:
      'Approximate change in option premium for a 1-point move in the underlying spot.',
    category: 'options',
  },
  'bid-ask-spread': {
    term: 'Bid-ask spread',
    meaning:
      'Gap between best bid and best ask as a percentage of midpoint.',
    category: 'risk',
    aliases: ['spread', 'liquidity'],
  },
  'straddle-premium': {
    term: 'Straddle premium',
    meaning: 'Combined price of one Call and one Put at the same strike.',
    category: 'volatility',
    aliases: ['straddle'],
  },
  'flow-side': {
    term: 'Side',
    meaning:
      'Bullish or bearish when the spot move clears the window floor; flat inside it.',
    category: 'orderflow',
  },
  'flow-strength': {
    term: 'Strength',
    meaning:
      'Standing within its side from spot move size, option Open Interest conviction, and checks held.',
    category: 'orderflow',
  },
  'flow-checks': {
    term: 'Conviction checks',
    meaning:
      'Five checks comparing option positioning, spot agreement, shorter windows, option writers, and sector lean.',
    category: 'orderflow',
  },
  'flow-zone': {
    term: 'Zone',
    meaning:
      '15-minute stretch that recorded the heaviest spot volume while price moved with the side.',
    category: 'orderflow',
  },
  'flow-levels': {
    term: 'Levels',
    meaning:
      'Heaviest Put Open Interest below spot (Support) and heaviest Call Open Interest above spot (Resistance).',
    category: 'orderflow',
  },
  'walk-forward': {
    term: 'Walk-forward check',
    meaning:
      'Splits recent history into sequential windows to verify strategy expectancy after Indian brokerage and taxes.',
    category: 'strategy',
    aliases: ['WFA', 'backtest'],
  },
  'protected-sl': {
    term: 'Protected Initial SL',
    meaning:
      'Fixed structural stop anchored at the protected swing or order block plus ATR buffer; trailing stop runs separately.',
    category: 'risk',
    aliases: ['SL', 'stop loss'],
  },
  'reward-risk': {
    term: 'Reward / Risk',
    meaning:
      'Ratio of target distance to fixed initial stop-loss distance (minimum structural filter 1.5R).',
    category: 'risk',
    aliases: ['RR', 'R:R', 'R-multiple'],
  },
  'risk-budget': {
    term: 'Risk budget',
    meaning: 'Maximum rupees of loss permitted per option trade.',
    category: 'risk',
  },
  'lots-and-quantity': {
    term: 'Lots & quantity',
    meaning: 'Number of lots multiplied by the exchange contract lot size.',
    category: 'risk',
    aliases: ['lot size', 'qty'],
  },
} as const satisfies Record<string, GlossaryRecord>;

export type GlossaryTermId = keyof typeof RAW_GLOSSARY_TERMS;

export const GLOSSARY_TERMS: Readonly<Record<GlossaryTermId, GlossaryRecord>> =
  deepFreeze(RAW_GLOSSARY_TERMS);
export interface PageTermOptions {
  readonly tone?: PageTone;
  readonly context?: string;
}

/**
 * Resolves a canonical glossary term by id (with safe fallback formatting
 * for dynamic keys) and optional tone/context enrichment.
 */
export function pageTerm(
  id: GlossaryTermId | (string & {}),
  options?: PageTermOptions
): PageTerm {
  const dict = GLOSSARY_TERMS as Readonly<Record<string, GlossaryRecord | undefined>>;
  const entry = dict[id];

  const fallbackTerm = id
    .split('-')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');

  const baseMeaning = entry?.meaning ?? 'Market metric shown in this view.';
  const meaning = options?.context
    ? `${baseMeaning} ${options.context}`
    : baseMeaning;

  return Object.freeze({
    id,
    term: entry?.term ?? fallbackTerm,
    meaning,
    ...(entry?.category ? { category: entry.category } : {}),
    ...(entry?.aliases ? { aliases: entry.aliases } : {}),
    ...(options?.tone ? { tone: options.tone } : {}),
  });
}

function splitSearchTokens(rawQuery: string): readonly string[] {
  return rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function scoreTermForTokens(
  item: PageTerm,
  tokens: readonly string[],
  fullQuery: string
): number {
  const termLower = item.term.toLowerCase();
  const meaningLower = item.meaning.toLowerCase();
  const aliasesLower = (item.aliases ?? []).map((alias) => alias.toLowerCase());

  // Every token must match at least one field (AND semantics for precision).
  let totalScore = 0;
  for (const token of tokens) {
    let tokenBest = 0;
    if (termLower === token) {
      tokenBest = 100;
    } else if (termLower.startsWith(token)) {
      tokenBest = 80;
    } else if (aliasesLower.some((alias) => alias === token)) {
      tokenBest = 75;
    } else if (aliasesLower.some((alias) => alias.startsWith(token))) {
      tokenBest = 65;
    } else if (termLower.includes(token)) {
      tokenBest = 55;
    } else if (aliasesLower.some((alias) => alias.includes(token))) {
      tokenBest = 45;
    } else if (meaningLower.includes(token)) {
      tokenBest = 25;
    }

    if (tokenBest === 0) {
      return 0;
    }
    totalScore += tokenBest;
  }

  // Bonus for exact full-phrase match on term or alias.
  if (termLower === fullQuery) totalScore += 40;
  else if (termLower.startsWith(fullQuery)) totalScore += 20;
  else if (aliasesLower.includes(fullQuery)) totalScore += 25;

  return totalScore;
}

/**
 * Weighted multi-token AND glossary search ranking exact, prefix, alias,
 * term substring, and meaning matches with stable tie-breaking.
 */
export function searchGlossaryTerms(
  terms: readonly PageTerm[],
  query: string
): PageTerm[] {
  const fullQuery = query.trim().toLowerCase();
  if (!fullQuery) return [...terms];

  const tokens = splitSearchTokens(fullQuery);
  if (tokens.length === 0) return [...terms];

  const scored: Array<{
    readonly item: PageTerm;
    readonly score: number;
    readonly index: number;
  }> = [];

  for (let index = 0; index < terms.length; index += 1) {
    const item = terms[index];
    if (!item) continue;
    const score = scoreTermForTokens(item, tokens, fullQuery);
    if (score > 0) {
      scored.push({ item, score, index });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}

interface TextInterval {
  readonly start: number;
  readonly end: number;
}

/**
 * Pure zero-XSS highlight-span tokenizer splitting `text` into matched and
 * unmatched segments for React `<mark>` rendering (escapes all regex chars
 * and coalesces overlapping multi-token intervals).
 */
export function tokenizeHighlightSpans(
  text: string,
  query: string
): readonly HighlightSpan[] {
  if (!text) return [];
  const tokens = splitSearchTokens(query);
  if (tokens.length === 0) {
    return [{ text, match: false }];
  }

  const lower = text.toLowerCase();
  const intervals: TextInterval[] = [];

  for (const token of tokens) {
    let cursor = 0;
    while (cursor < lower.length) {
      const found = lower.indexOf(token, cursor);
      if (found < 0) break;
      intervals.push({ start: found, end: found + token.length });
      cursor = found + token.length;
    }
  }

  if (intervals.length === 0) {
    return [{ text, match: false }];
  }

  intervals.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (!last || interval.start > last.end) {
      merged.push({ start: interval.start, end: interval.end });
    } else if (interval.end > last.end) {
      last.end = interval.end;
    }
  }

  const spans: HighlightSpan[] = [];
  let pos = 0;

  for (const seg of merged) {
    if (seg.start > pos) {
      spans.push({ text: text.slice(pos, seg.start), match: false });
    }
    spans.push({ text: text.slice(seg.start, seg.end), match: true });
    pos = seg.end;
  }

  if (pos < text.length) {
    spans.push({ text: text.slice(pos), match: false });
  }

  return spans;
}

/**
 * Merges dynamic `extraTerms` ahead of `baseTerms` with case-insensitive
 * deduplication on `id` or normalized `term`.
 */
export function mergePageTerms(
  extraTerms?: readonly PageTerm[],
  baseTerms?: readonly PageTerm[]
): readonly PageTerm[] {
  const extras = extraTerms ?? [];
  const bases = baseTerms ?? [];
  if (extras.length === 0) return bases;
  if (bases.length === 0) return extras;

  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const result: PageTerm[] = [];

  const appendUnique = (list: readonly PageTerm[]) => {
    for (const entry of list) {
      const idKey = entry.id ? normalizeLookupKey(entry.id) : '';
      const nameKey = normalizeLookupKey(entry.term);
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) {
        continue;
      }
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);
      result.push(entry);
    }
  };

  appendUnique(extras);
  appendUnique(bases);
  return result;
}

/**
 * Pure section-availability metadata resolver used by `PageInfoDialog`.
 */
export function resolveExplanationMeta(
  help: PageExplanation
): PageExplanationMeta {
  const actionCount = help.actions?.length ?? 0;
  const tipCount = help.tips?.length ?? 0;
  const termCount = help.terms?.length ?? 0;
  const legendCount = help.legend?.length ?? 0;

  return {
    hasControls: actionCount > 0 || tipCount > 0,
    hasTerms: termCount > 0,
    hasLegend: legendCount > 0,
    termCount,
    stepCount: help.steps.length,
  };
}
/* ── Workspace Explanations Registry (12 Workspaces — 100% Spot-Anchored) ── */

const RAW_PAGE_EXPLANATIONS = {
  'Intraday Booster': {
    title: 'Intraday Booster',
    summary:
      'Live top Spot gainers, losers, and verified option-buying setups priced strictly from real Option Chain premiums.',
    legend: [
      { label: 'Call', tone: 'call', hint: 'bullish inflow setups' },
      { label: 'Put', tone: 'put', hint: 'bearish outflow setups' },
      { label: '1-ITM / ATM', tone: 'accent', hint: 'real chain strikes' },
    ],
    measures:
      'Ranks active F&O stocks and core indices by live Spot momentum, then validates each candidate through active intraday strategies and real Option Chain liquidity checks.',
    steps: [
      'Scan 1-Glance Ready Setups for the highest-conviction active triggers.',
      'Check Top Gainers and Top Losers to see where Spot participation is concentrated.',
      'Inspect Entry, Fixed SL, T1–T3, Lot Size, and Capital on Stock and Index option cards, or open the AI Inspector modal.',
    ],
    caution:
      'Setups appear only when real Option Chain premiums and bid-ask spread checks pass; empty cards mean no validated liquid setup is active right now.',
    terms: [
      pageTerm('atm', { tone: 'accent' }),
      pageTerm('bid-ask-spread', { tone: 'warn' }),
      pageTerm('walk-forward'),
      pageTerm('protected-sl', { tone: 'warn' }),
    ],
    tips: [
      'Index setups select 1-Step ITM options for higher delta and lower theta decay; stock setups use the liquid ATM strike.',
    ],
  },

  'Order Flow': {
    title: 'Order Flow',
    summary:
      'Every F&O underlying sorted onto a side by live Spot price movement, Option Chain writer positioning, and heaviest OI support/resistance levels.',
    measures:
      'Left to right: each sector with a bar of its underlyings’ sides; every underlying plotted on the Spot change axis from 1-minute Spot candles; the four option build-up columns; and each side’s strongest names as full cards showing Spot candles, volume zone, and heaviest Put/Call Open Interest walls.',
    steps: [
      'Pick the scope in the page bar (Nifty 50 or All F&O) to focus the Spot flow plane.',
      'Read the plane: curves above the zero rule moved up in Spot, below it moved down, and the shaded band marks the flat noise floor.',
      'Read the halves: Bullish and Bearish tiles are ranked by Spot move with option writer conviction dots.',
      'Click any tile or card to inspect its 1-minute Spot candles, 15-minute volume zone, and Option Chain Support/Resistance walls.',
    ],
    caution:
      'A side is a current state, not a forecast. Open Interest has a buyer and a writer on every contract, so build-up describes option positioning shifts rather than guaranteed direction.',
    actions: [
      {
        label: 'Universe',
        text: 'Switch between Nifty 50 constituents and the full F&O universe in the page bar.',
      },
      {
        label: 'Theme',
        text: 'Toggle dark and light surfaces instantaneously from the page bar.',
      },
      {
        label: 'Inspect',
        text: 'Hover a sector pill to isolate its Spot curves; click any stock tile or card to pin its full detail panel and open its chart.',
      },
    ],
    terms: [
      pageTerm('flow-side'),
      pageTerm('build-up', {
        context:
          'On Order Flow it combines live Spot price direction with Option Chain Put/Call Open Interest shifts.',
      }),
      pageTerm('flow-strength'),
      pageTerm('flow-checks'),
      pageTerm('flow-zone'),
      pageTerm('flow-levels'),
    ],
    tips: [
      'Spot prices and Option Chain walls render immediately while 1-minute Spot candles stream in for the active universe.',
      'Confirm any strong Spot move against nearby Call and Put Open Interest walls before acting.',
    ],
  },

  Stocks: {
    title: 'Stocks',
    summary:
      'Unified view of all official NSE sectors and benchmark indices sorted live by Spot advance/decline breadth.',
    measures:
      'Groups every F&O stock under its canonical sector and benchmark index with real-time Spot percentage change and breadth bars.',
    steps: [
      'Switch between Sector and Indices tabs to inspect market breadth.',
      'Expand any sector row to compare top Spot gainers on the left and losers on the right.',
      'Click any stock card to launch its dedicated live chart.',
    ],
    caution:
      'Breadth counts reflect live Spot quotes only; flat or unquoted symbols remain neutral until live ticks arrive.',
    terms: [pageTerm('flow-side'), pageTerm('volume')],
  },

  'AI Agents': {
    title: 'AI Agents',
    summary:
      'Multi-agent quantitative desk evaluating Spot structure, order flow, news risk, walk-forward backtests, and option risk caps.',
    measures:
      'Coordinates 12 specialized agents covering intraday/swing strategy scanning, sector relative strength, news/event filtering, committee voting, and capital risk limits.',
    steps: [
      'Monitor the live 12-agent grid for active market scans and top-ranked triggers.',
      'Review the 23 Swing Lab tab for daily-timeframe breakout and pullback candidates.',
      'Configure capital and per-trade stop-loss caps inside the Doctor & Risk Budget panel.',
    ],
    caution:
      'Agent scores and walk-forward metrics summarize historical and live rules-based checks; they do not guarantee future results.',
    terms: [
      pageTerm('walk-forward', { tone: 'accent' }),
      pageTerm('risk-budget', { tone: 'warn' }),
      pageTerm('lots-and-quantity'),
    ],
  },

  Chart: {
    title: 'Chart',
    summary:
      'Institutional Spot chart featuring 3 permanent left-side profile strips (VOL, DELTA, GEX), bottom Net Drift flow pane, and a single active Intraday/Swing R:R Box.',
    legend: [
      { label: 'VOL / VPVR', tone: 'accent', hint: 'left strip 1 + VAH/VAL/LVN' },
      { label: 'DELTA / GEX', tone: 'call', hint: 'strips 2–3 + Call/Put Walls' },
      { label: 'NET DRIFT', tone: 'put', hint: 'bottom Call vs Put flow pane' },
    ],
    measures:
      'Combines Spot candles, Volume Profile (VPVR), Delta outliers, Dealer GEX walls (Call Wall, G-Flip, Put Wall), and cumulative option Net Drift alongside the #1 ranked Intraday or Swing setup.',
    steps: [
      'Read the 3 left vertical strips for VPVR volume clusters, delta outliers, and GEX Call/Put walls.',
      'Check the bottom Net Drift sub-pane to verify whether Call or Put option buyers are paying up.',
      'Follow the top HUD bar to see which #1 strategy controls the single active R:R Box on the chart.',
    ],
    caution:
      'Profile layers (GEX, VPVR, TPO) never draw trade boxes; only a confirmed Intraday or Swing signal with >= 1.5 structural R:R draws the single active box.',
    terms: [
      pageTerm('vpvr', { tone: 'accent' }),
      pageTerm('lvn', { tone: 'warn' }),
      pageTerm('gex', { tone: 'call' }),
      pageTerm('gamma-flip', { tone: 'warn' }),
      pageTerm('net-drift', { tone: 'put' }),
      pageTerm('tpo'),
      pageTerm('protected-sl', { tone: 'warn' }),
      pageTerm('reward-risk', { tone: 'accent' }),
    ],
    tips: [
      'Initial SL (red box) remains fixed at the protected swing/OB level while the trailing stop moves separately as a thin dashed line.',
    ],
  },

  Profile: {
    title: 'Profile',
    summary:
      'Workspace settings, live backend feed health, display theme preferences, and local journal/cache controls.',
    measures:
      'Reports live Upstox WebSocket & REST status, active F&O universe counts, theme selection, and local browser storage state.',
    steps: [
      'Verify backend connectivity and live tick freshness in the Feed Status panel.',
      'Adjust dark/light appearance and workspace display preferences.',
      'Review or clear locally cached journal records when needed.',
    ],
    caution:
      'Workspace preferences and trade journal entries are stored locally in your browser; clearing site data resets them.',
    terms: [
      pageTerm('risk-budget', { tone: 'warn' }),
      pageTerm('lots-and-quantity'),
    ],
  },

  'Stock Journal': {
    title: 'Stock Journal',
    summary:
      'Automated trade log tracking triggered setups, strategy attribution, and realized R-multiples.',
    measures:
      'Records entry time, contract strike, strategy name, timeframe, peak R, and final Win/SL outcome across sessions.',
    steps: [
      'Filter records by ALL, CE, PE, Triggered, or Target Hit.',
      'Inspect the Strategy Scorecard to compare 1-week and all-time Net R across strategies.',
    ],
    caution:
      'Journal stats reflect recorded setups and paper-feedback outcomes stored locally in your browser.',
    terms: [
      pageTerm('reward-risk', { tone: 'accent' }),
      pageTerm('protected-sl', { tone: 'warn' }),
    ],
  },

  'Option Chain': {
    title: 'Option Chain',
    summary:
      'Call and Put prices, open positions and activity, strike by strike.',
    legend: [
      { label: 'Call', tone: 'call', hint: 'left side' },
      { label: 'Put', tone: 'put', hint: 'right side' },
      { label: 'ATM', tone: 'accent', hint: 'strike nearest the spot' },
    ],
    measures:
      'One row per strike: Call figures on the left, Put figures on the right, the strike in the centre.',
    steps: [
      'Find the ATM row, the strike nearest the spot price.',
      'Compare the Call and Put Open Interest, its change and Volume at that strike.',
      'Open the insight bar for the walls and the reading.',
    ],
    caution:
      'The table shows positions and prices, not who holds them or why. Read it with spot price and volume.',
    example:
      'When Spot sits at 24520, the 24500 row holds 1-Step ITM Call and OTM Put, while 24500 acts as the ATM anchor.',
    terms: [
      pageTerm('open-interest', { tone: 'accent' }),
      pageTerm('oi-change', { tone: 'accent' }),
      pageTerm('volume'),
      pageTerm('long-buildup', { tone: 'up' }),
      pageTerm('short-buildup', { tone: 'down' }),
      pageTerm('short-covering', { tone: 'up' }),
      pageTerm('long-unwinding', { tone: 'down' }),
      pageTerm('call-wall', { tone: 'warn' }),
      pageTerm('put-wall', { tone: 'warn' }),
      pageTerm('max-pain', { tone: 'warn' }),
      pageTerm('pcr'),
      pageTerm('greeks'),
      pageTerm('expected-move'),
      pageTerm('oi-support-resistance', { tone: 'warn' }),
      pageTerm('vol-support-resistance'),
      pageTerm('gamma-flip'),
      pageTerm('atm'),
      pageTerm('days-to-expiry'),
    ],
    tips: [
      'Read Open Interest and its change together, never either alone.',
      'Little trading or a wide bid/ask gap makes the calculated figures less reliable.',
    ],
  },

  'GEX Levels': {
    title: 'GEX Levels',
    summary:
      'Estimated dealer gamma walls and zero-gamma flip levels derived from real Option Chain IV and Open Interest.',
    measures:
      'Net GEX per strike (Call minus Put exposure) with Call Wall, Put Wall, and the zero-crossing Gamma Flip price.',
    steps: [
      'Locate Call Wall and Put Wall markers where dealer gamma concentrates.',
      'Compare live Spot against the Gamma Flip level to identify calm (+ve) vs volatile (-ve) gamma regimes.',
    ],
    caution:
      'GEX is a model estimate built from real exchange Open Interest and IV using standard dealer positioning assumptions.',
    terms: [
      pageTerm('gex'),
      pageTerm('gamma-flip'),
      pageTerm('gamma-wall'),
      pageTerm('ladder-cross'),
      pageTerm('gamma-concentration'),
    ],
  },

  PCR: {
    title: 'PCR',
    summary:
      'Compare Put open positions with Call open positions to see how their balance changes.',
    measures:
      'Plots Put Open Interest divided by Call Open Interest through the session against the 1.00 balance line.',
    steps: [
      'Use the 1.00 line as the balance reference.',
      'Compare shifts in Put vs Call Open Interest alongside Spot trend.',
    ],
    caution:
      'A ratio measures open interest balance across chosen strikes, not guaranteed price direction.',
    terms: [
      pageTerm('pcr'),
      pageTerm('pcr-verdict'),
      pageTerm('pcr-crossing'),
      pageTerm('call-wall'),
      pageTerm('put-wall'),
      pageTerm('max-pain'),
    ],
  },

  Straddle: {
    title: 'Straddle',
    summary:
      'Track the combined price of an at-the-money Call and Put to read priced expected movement.',
    measures:
      'Combined premium of one Call and one Put at the Spot ATM strike.',
    steps: [
      'Check the chosen Call and Put strikes and combined premium.',
      'Compare combined premium movement with the implied expected move.',
    ],
    caution:
      'Combined premium moves with spot, implied volatility, and time decay together.',
    terms: [pageTerm('straddle-premium'), pageTerm('expected-move')],
  },

  'Implied Volatility': {
    title: 'Implied Volatility',
    summary:
      'Implied volatility (IV) reflects the size of move option prices are paying for, anchored to Spot.',
    measures:
      'ATM IV, priced move by expiry and per day, IV Percentile, IV Rank, and strike volatility smile.',
    steps: [
      'Compare per-day priced move against recent realized daily moves.',
      'Check IV Percentile to see where current IV sits in its historical range.',
    ],
    caution: 'IV indicates priced move magnitude, never market direction.',
    terms: [
      pageTerm('atm-iv'),
      pageTerm('priced-move'),
      pageTerm('actual-days'),
      pageTerm('iv-percentile'),
      pageTerm('iv-rank'),
      pageTerm('smile'),
    ],
  },
} as const satisfies Record<string, PageExplanation>;

export type PageExplanationKey = keyof typeof RAW_PAGE_EXPLANATIONS;

export const PAGE_EXPLANATIONS: Readonly<
  Record<PageExplanationKey, PageExplanation>
> = deepFreeze(RAW_PAGE_EXPLANATIONS);

const EXPLANATION_ALIASES: Readonly<Record<string, PageExplanationKey>> =
  Object.freeze({
    intraday: 'Intraday Booster',
    intradaybooster: 'Intraday Booster',
    market: 'Order Flow',
    marketflow: 'Order Flow',
    orderflow: 'Order Flow',
    stockstab: 'Stocks',
    sectors: 'Stocks',
    agents: 'AI Agents',
    aiagents: 'AI Agents',
    novaquantchart: 'Chart',
    charts: 'Chart',
    settings: 'Profile',
    journal: 'Stock Journal',
    stockjournal: 'Stock Journal',
    options: 'Option Chain',
    optionchain: 'Option Chain',
    gex: 'GEX Levels',
    gexlevels: 'GEX Levels',
    iv: 'Implied Volatility',
    impliedvolatility: 'Implied Volatility',
  });

const EXPLANATION_INDEX: ReadonlyMap<string, PageExplanation> = (() => {
  const index = new Map<string, PageExplanation>();
  for (const key of Object.keys(PAGE_EXPLANATIONS) as PageExplanationKey[]) {
    const entry = PAGE_EXPLANATIONS[key];
    index.set(normalizeLookupKey(key), entry);
    index.set(normalizeLookupKey(entry.title), entry);
  }
  for (const [alias, canonicalKey] of Object.entries(EXPLANATION_ALIASES)) {
    const entry = PAGE_EXPLANATIONS[canonicalKey];
    if (entry) {
      index.set(alias, entry);
    }
  }
  return index;
})();

/**
 * O(1) safe lookup for a workspace's explanation entry supporting exact
 * titles, route slugs (e.g. `'intraday-booster'`, `'market-flow'`), and aliases.
 */
export function getPageExplanation(
  key: PageExplanationKey | (string & {})
): PageExplanation | null {
  if (typeof key !== 'string' || key.trim().length === 0) return null;
  const direct = (
    PAGE_EXPLANATIONS as Readonly<Record<string, PageExplanation | undefined>>
  )[key];
  if (direct) return direct;
  return EXPLANATION_INDEX.get(normalizeLookupKey(key)) ?? null;
}

/**
 * Returns a frozen tuple of all canonical workspace explanation keys.
 */
export function listPageExplanationKeys(): readonly PageExplanationKey[] {
  return Object.freeze(
    Object.keys(PAGE_EXPLANATIONS) as PageExplanationKey[]
  );
}

/**
 * Returns all canonical glossary terms (optionally filtered by category).
 */
export function getAllGlossaryTerms(
  category?: GlossaryCategory
): readonly PageTerm[] {
  const result: PageTerm[] = [];
  for (const id of Object.keys(GLOSSARY_TERMS) as GlossaryTermId[]) {
    const record = GLOSSARY_TERMS[id];
    if (category && record.category !== category) continue;
    result.push(pageTerm(id));
  }
  return result;
}
