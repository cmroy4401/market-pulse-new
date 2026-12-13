// src/SHARED_LIB/FORMAT/MARKET_VOCABULARY.ts

import { normalizeBuildUpCode, type BuildUpCode } from './BUILDUP_LOGIC';

/**
 * ============================================================================
 * INSTITUTIONAL MARKET VOCABULARY & TERMINOLOGY REGISTRY
 * Single Responsibility: Canonical user-facing Call/Put labels, Spot-anchored
 * OI/GEX/IV wording, Build-up terminology/tooltips, Strike/Contract naming,
 * and descriptive-vs-advisory copy compliance guards.
 * Zero DOM, Zero React, Zero Fake Defaults, Frozen O(1) Lookup Tables.
 * ============================================================================
 */

export type VocabularyCase = 'title' | 'lower' | 'upper';
export type BuildUpTone = 'up' | 'down' | 'flat';
export type BuildUpOiDir = 'add' | 'drop' | 'same';

export interface OptionSideLabelOptions {
  readonly plural?: boolean;
  readonly case?: VocabularyCase;
}

export interface BuildUpTerm {
  readonly name: string;
  readonly code: string;
  readonly legs: string;
  readonly meaning: string;
  readonly tip: string;
  readonly tone: BuildUpTone;
  readonly dir: BuildUpOiDir;
}

export interface AdvisoryPatternRule {
  readonly pattern: RegExp;
  readonly why: string;
}

export interface AdvisoryMatch {
  readonly phrase: string;
  readonly why: string;
}

const EM_DASH = '—';

/* ── Option Side Labels (Call / Put) ──────────────────────────────────────── */

const CALL_TOKENS = new Set(['CE', 'CALL', 'CALLS']);
const PUT_TOKENS = new Set(['PE', 'PUT', 'PUTS']);

/**
 * Converts internal discriminants ('CE' | 'PE') into canonical UI wording ('Call' | 'Put').
 * Zero Fake Data Rule: Returns '—' if side is missing or invalid instead of guessing.
 */
export function optionSideLabel(
  side: string | null | undefined,
  opts: OptionSideLabelOptions = {}
): string {
  const token = (side ?? '').trim().toUpperCase();
  if (!token) return EM_DASH;

  let base: 'Call' | 'Put' | null = null;
  if (CALL_TOKENS.has(token)) base = 'Call';
  else if (PUT_TOKENS.has(token)) base = 'Put';

  if (!base) return EM_DASH;

  const word = opts.plural ? `${base}s` : base;
  if (opts.case === 'lower') return word.toLowerCase();
  if (opts.case === 'upper') return word.toUpperCase();
  return word;
}

/* ── Open Interest, Gamma Exposure & Implied Volatility Wording ───────────── */

export const OPEN_INTEREST = 'Open Interest';
export const OI_ABBR = 'OI';

export function openInterestTitle(detail?: string): string {
  return detail ? `${OPEN_INTEREST} — ${detail}` : OPEN_INTEREST;
}

export const GAMMA_EXPOSURE = 'Gamma Exposure';
export const GEX_ABBR = 'GEX';

export function gammaExposureTitle(detail?: string): string {
  return detail ? `${GAMMA_EXPOSURE} — ${detail}` : GAMMA_EXPOSURE;
}

export const IMPLIED_VOLATILITY = 'Implied Volatility';
export const IV_ABBR = 'IV';

export function impliedVolatilityTitle(detail?: string): string {
  return detail ? `${IMPLIED_VOLATILITY} — ${detail}` : IMPLIED_VOLATILITY;
}

export const ATM_IMPLIED_VOLATILITY = 'At-the-money Implied Volatility';
export const ATM_IV_ABBR = 'ATM IV';

/**
 * 100% Spot-anchored ATM IV hover wording (zero Futures/Forward pricing references).
 */
export function atmIvTitle(detail?: string): string {
  const base = `${ATM_IMPLIED_VOLATILITY} — anchored to live Spot strike`;
  return detail ? `${base}. ${detail}` : base;
}

/* ── Build-Up Vocabulary Registry ─────────────────────────────────────────── */

function createTerm(
  name: string,
  code: string,
  legs: string,
  meaning: string,
  tone: BuildUpTone,
  dir: BuildUpOiDir
): BuildUpTerm {
  return Object.freeze({
    name,
    code,
    legs,
    meaning,
    tip: `${name} (${code}) — ${legs}. ${meaning}.`,
    tone,
    dir,
  });
}

export const BUILDUP_TERMS: Readonly<Record<BuildUpCode, BuildUpTerm>> =
  Object.freeze({
    LONG_BUILD: createTerm(
      'Long build-up',
      'LB',
      'price rose and Open Interest rose',
      'Fresh long positions are being opened, which is conventionally read as bullish conviction',
      'up',
      'add'
    ),
    SHORT_BUILD: createTerm(
      'Short build-up',
      'SB',
      'price fell and Open Interest rose',
      'Fresh short positions are being opened, which is conventionally read as bearish conviction',
      'down',
      'add'
    ),
    SHORT_COVER: createTerm(
      'Short covering',
      'SC',
      'price rose and Open Interest fell',
      'Existing short positions are being closed, which is conventionally read as bullish relief rather than fresh buying',
      'up',
      'drop'
    ),
    LONG_UNWIND: createTerm(
      'Long unwinding',
      'LU',
      'price fell and Open Interest fell',
      'Existing long positions are being closed, which is conventionally read as bearish pressure rather than fresh selling',
      'down',
      'drop'
    ),
    NEUTRAL: createTerm(
      'No clear pattern',
      EM_DASH,
      'the move in price and Open Interest is inside this window’s noise floor',
      'Nothing is being claimed about positioning at this strike',
      'flat',
      'same'
    ),
  });

/**
 * Single O(1) accessor accepting both canonical BuildUpCode ('LONG_BUILD')
 * and DATA_HUB BuildupType strings ('Long Buildup', 'Short Covering').
 */
export function getBuildUpTerm(
  code: BuildUpCode | string | null | undefined
): BuildUpTerm {
  if (!code) return BUILDUP_TERMS.NEUTRAL;
  const canonical = normalizeBuildUpCode(code);
  return BUILDUP_TERMS[canonical] ?? BUILDUP_TERMS.NEUTRAL;
}

export function buildUpName(
  code: BuildUpCode | string | null | undefined
): string {
  return getBuildUpTerm(code).name;
}

/** Drop-in alias for Market Flow & Option Scanner modules. */
export const buildUpWord = buildUpName;

export function buildUpNameLower(
  code: BuildUpCode | string | null | undefined
): string {
  return getBuildUpTerm(code).name.toLowerCase();
}

export function buildUpCode(
  code: BuildUpCode | string | null | undefined
): string {
  return getBuildUpTerm(code).code;
}

export function buildUpTip(
  code: BuildUpCode | string | null | undefined
): string {
  return getBuildUpTerm(code).tip;
}

export function buildUpTone(
  code: BuildUpCode | string | null | undefined
): BuildUpTone {
  return getBuildUpTerm(code).tone;
}

export function buildUpOiDir(
  code: BuildUpCode | string | null | undefined
): BuildUpOiDir {
  return getBuildUpTerm(code).dir;
}

/* ── Strike & Contract Label Formatters (Zero Grouping Commas) ────────────── */

/**
 * Formats strike and optional option side without digit-grouping commas.
 * Example: strikeLabel(24500, 'CE') -> '24500 Call'
 */
export function strikeLabel(strike: number, side?: string | null): string {
  if (!Number.isFinite(strike) || strike <= 0) return EM_DASH;
  const digits = String(Math.round(strike * 100) / 100);
  if (!side) return digits;

  const sideWord = optionSideLabel(side);
  return sideWord === EM_DASH ? digits : `${digits} ${sideWord}`;
}

/**
 * Formats a full canonical option contract label without commas.
 * Example: contractLabel('NIFTY', 24500, 'CE') -> 'NIFTY 24500 Call'
 * Returns '—' if symbol or strike is invalid.
 */
export function contractLabel(
  symbol: string | null | undefined,
  strike: number,
  side?: string | null
): string {
  const cleanSym = (symbol ?? '').trim().toUpperCase();
  if (!cleanSym) return EM_DASH;

  const formattedStrike = strikeLabel(strike, side);
  if (formattedStrike === EM_DASH) return EM_DASH;

  return `${cleanSym} ${formattedStrike}`;
}

/* ── Descriptive vs Advisory Copy Compliance Guard ────────────────────────── */

export const ADVISORY_PATTERNS: readonly AdvisoryPatternRule[] = Object.freeze([
  {
    pattern: /\bexpect(?:s|ed|ing|ation|ations)?\b/i,
    why: 'forecasts what price or the market does next',
  },
  {
    pattern: /\b(?:un)?likely\b/i,
    why: 'forecasts an outcome',
  },
  {
    pattern: /\bprobab(?:le|ly|ility|ilities)\b/i,
    why: 'states a probability no heuristic here computes',
  },
  {
    pattern: /\bwill\b/i,
    why: 'states a future outcome as fact',
  },
  {
    pattern: /\b(?:going to|poised to|bound to|set to (?:rise|fall|move|break))\b/i,
    why: 'states a future outcome as fact',
  },
  {
    pattern: /\bshould\b/i,
    why: 'tells the reader, or the market, what ought to happen',
  },
  {
    pattern: /\b(?:consider|recommend\w*|suggest(?:s|ed)?)\b/i,
    why: 'advises the reader',
  },
  {
    pattern: /\b(?:watch|wait|look) (?:for|out)\b/i,
    why: 'instructs the reader',
  },
  {
    pattern: /\bavoid\b/i,
    why: 'instructs the reader',
  },
  {
    pattern:
      /(?:^|[.!?;:—]\s*)(?:Buy|Sell|Hold|Enter|Exit|Avoid|Consider|Watch|Wait|Check|Compare|Book|Go)\b/,
    why: 'opens a sentence with an instruction',
  },
  {
    pattern:
      /\b(?:go|going) (?:long|short)\b|\bstrong (?:buy|sell)\b|\b(?:buy|sell)(?:ing)? (?:signal|setup|zone|opportunity)\b/i,
    why: 'is a trade call',
  },
  {
    pattern: /\b(?:entry|stop[- ]?loss|take[- ]profit)\b/i,
    why: 'is a trade instruction',
  },
  {
    pattern:
      /\b(?:iron condors?|credit spreads?|debit spreads?|bull call spreads?|bear put spreads?)\b/i,
    why: 'recommends a strategy',
  },
  {
    pattern: /\bfavou?r(?:s|ed)\b/i,
    why: 'recommends a side or a strategy',
  },
  {
    pattern: /\bgame ?plans?\b|\binvalidation\b/i,
    why: 'frames the read as a trading plan',
  },
  {
    pattern: /\btargets?\b/i,
    why: 'names a price the market is said to be heading for',
  },
  {
    pattern: /\bmomentum\b/i,
    why: 'frames positioning as a move already under way',
  },
  {
    pattern: /\bbreak(?:out|down)s?\b/i,
    why: 'names a move before it happens',
  },
  {
    pattern: /\bforecast(?:s|ed|ing)?\b|\bpredict(?:s|ed|ing|ion|ions|ive)?\b/i,
    why: 'forecasts',
  },
  {
    pattern:
      /\bpotential (?:for|upside|downside)\b|\b(?:upside|downside) potential\b/i,
    why: 'forecasts a move',
  },
  {
    pattern: /\bnext (?:move|direction(?:al)?)\b/i,
    why: 'forecasts the next move',
  },
  {
    pattern: /\bcontinued (?:bullish|bearish|upward|downward|upside|downside)\b/i,
    why: 'forecasts a continuation',
  },
  {
    pattern: /\b(?:pinning|magnet|gravitational)\b/i,
    why: 'says price is drawn to a level',
  },
  {
    pattern: /\boutlook\b/i,
    why: 'frames a state as a forecast',
  },
  {
    pattern: /\binstitution(?:al|s)?\b|\bsmart money\b/i,
    why: 'names who holds the positions, which open interest cannot show',
  },
]);

const ADVISORY_EXEMPT: readonly RegExp[] = Object.freeze([
  /\bexpected[- ]moves?\b/gi,
  /\b(?:not|never|no|nor)\s+(?:a\s+|an\s+|any\s+)?(?:[\w-]+\s+)?(?:forecasts?|forecasted|predictions?|predicted|probability|probabilities|targets?)\b/gi,
  /\b(?:does|do|did|can)\s*not\s+(?:predict|forecast)\b/gi,
]);

/**
 * Returns the first advisory or predictive phrase found in descriptive insight copy,
 * or null when the copy is strictly descriptive.
 */
export function findAdvisoryPhrase(copy: string): AdvisoryMatch | null {
  if (!copy) return null;
  let text = copy;
  for (let i = 0; i < ADVISORY_EXEMPT.length; i += 1) {
    text = text.replace(ADVISORY_EXEMPT[i], ' ');
  }
  for (let i = 0; i < ADVISORY_PATTERNS.length; i += 1) {
    const rule = ADVISORY_PATTERNS[i];
    const hit = text.match(rule.pattern);
    if (hit) {
      return {
        phrase: hit[0].replace(/^[.!?;:—\s]+/, ''),
        why: rule.why,
      };
    }
  }
  return null;
}

export function isDescriptiveCopy(copy: string): boolean {
  return findAdvisoryPhrase(copy) === null;
}