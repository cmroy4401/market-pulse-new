import type { BuildUp } from '../lib/buildUp';

export { optionSideLabel } from './formatters';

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

export const ATM_IMPLIED_VOLATILITY = 'At-the-money Implied Volatility';
export const ATM_IV_ABBR = 'ATM IV';

export function atmIvTitle(detail?: string): string {
  const base = `${ATM_IMPLIED_VOLATILITY} — measured at the forward, not at spot`;
  return detail ? `${base}. ${detail}` : base;
}

type BuildUpTerm = {
  readonly name: string;
  readonly code: string;
  readonly legs: string;
  readonly meaning: string;
  readonly tip: string;
  readonly tone: 'up' | 'down' | 'flat';
  readonly dir: 'add' | 'drop' | 'same';
};

function term(
  name: string,
  code: string,
  legs: string,
  meaning: string,
  tone: BuildUpTerm['tone'],
  dir: BuildUpTerm['dir']
): BuildUpTerm {
  return { name, code, legs, meaning, tip: `${name} (${code}) — ${legs}. ${meaning}.`, tone, dir };
}

export const BUILDUP_TERMS: Record<BuildUp, BuildUpTerm> = {
  LONG_BUILD: term(
    'Long build-up',
    'LB',
    'price rose and Open Interest rose',
    'Fresh long positions are being opened, which is conventionally read as bullish conviction',
    'up',
    'add'
  ),
  SHORT_BUILD: term(
    'Short build-up',
    'SB',
    'price fell and Open Interest rose',
    'Fresh short positions are being opened, which is conventionally read as bearish conviction',
    'down',
    'add'
  ),
  SHORT_COVER: term(
    'Short covering',
    'SC',
    'price rose and Open Interest fell',
    'Existing short positions are being closed, which is conventionally read as bullish relief rather than fresh buying',
    'up',
    'drop'
  ),
  LONG_UNWIND: term(
    'Long unwinding',
    'LU',
    'price fell and Open Interest fell',
    'Existing long positions are being closed, which is conventionally read as bearish pressure rather than fresh selling',
    'down',
    'drop'
  ),
  NEUTRAL: term(
    'No clear pattern',
    '—',
    'the move in price and Open Interest is inside this window’s noise floor',
    'Nothing is being claimed about positioning at this strike',
    'flat',
    'same'
  ),
};

export function buildUpName(code: BuildUp | null | undefined): string {
  return BUILDUP_TERMS[code ?? 'NEUTRAL'].name;
}

export function buildUpCode(code: BuildUp | null | undefined): string {
  return BUILDUP_TERMS[code ?? 'NEUTRAL'].code;
}

export function buildUpTip(code: BuildUp | null | undefined): string {
  return BUILDUP_TERMS[code ?? 'NEUTRAL'].tip;
}

export function buildUpNameLower(code: BuildUp | null | undefined): string {
  return buildUpName(code).toLowerCase();
}

export function strikeLabel(strike: number, side?: string | null): string {
  const digits = Number.isFinite(strike) ? String(Math.round(strike * 100) / 100) : '—';
  if (!side) return digits;
  const token = side.trim().toUpperCase();
  const word = token === 'CE' || token === 'CALL' || token === 'CALLS' ? 'Call' : 'Put';
  return `${digits} ${word}`;
}

export const ADVISORY_PATTERNS: ReadonlyArray<{ pattern: RegExp; why: string }> = [
  { pattern: /\bexpect(?:s|ed|ing|ation|ations)?\b/i, why: 'forecasts what price or the market does next' },
  { pattern: /\b(?:un)?likely\b/i, why: 'forecasts an outcome' },
  { pattern: /\bprobab(?:le|ly|ility|ilities)\b/i, why: 'states a probability no heuristic here computes' },
  { pattern: /\bwill\b/i, why: 'states a future outcome as fact' },
  { pattern: /\b(?:going to|poised to|bound to|set to (?:rise|fall|move|break))\b/i, why: 'states a future outcome as fact' },
  { pattern: /\bshould\b/i, why: 'tells the reader, or the market, what ought to happen' },
  { pattern: /\b(?:consider|recommend\w*|suggest(?:s|ed)?)\b/i, why: 'advises the reader' },
  { pattern: /\b(?:watch|wait|look) (?:for|out)\b/i, why: 'instructs the reader' },
  { pattern: /\bavoid\b/i, why: 'instructs the reader' },
  { pattern: /(?:^|[.!?;:—]\s*)(?:Buy|Sell|Hold|Enter|Exit|Avoid|Consider|Watch|Wait|Check|Compare|Book|Go)\b/, why: 'opens a sentence with an instruction' },
  { pattern: /\b(?:go|going) (?:long|short)\b|\bstrong (?:buy|sell)\b|\b(?:buy|sell)(?:ing)? (?:signal|setup|zone|opportunity)\b/i, why: 'is a trade call' },
  { pattern: /\b(?:entry|stop[- ]?loss|take[- ]profit)\b/i, why: 'is a trade instruction' },
  { pattern: /\b(?:iron condors?|credit spreads?|debit spreads?|bull call spreads?|bear put spreads?)\b/i, why: 'recommends a strategy' },
  { pattern: /\bfavou?r(?:s|ed)\b/i, why: 'recommends a side or a strategy' },
  { pattern: /\bgame ?plans?\b|\binvalidation\b/i, why: 'frames the read as a trading plan' },
  { pattern: /\btargets?\b/i, why: 'names a price the market is said to be heading for' },
  { pattern: /\bmomentum\b/i, why: 'frames positioning as a move already under way' },
  { pattern: /\bbreak(?:out|down)s?\b/i, why: 'names a move before it happens' },
  { pattern: /\bforecast(?:s|ed|ing)?\b|\bpredict(?:s|ed|ing|ion|ions|ive)?\b/i, why: 'forecasts' },
  { pattern: /\bpotential (?:for|upside|downside)\b|\b(?:upside|downside) potential\b/i, why: 'forecasts a move' },
  { pattern: /\bnext (?:move|direction(?:al)?)\b/i, why: 'forecasts the next move' },
  { pattern: /\bcontinued (?:bullish|bearish|upward|downward|upside|downside)\b/i, why: 'forecasts a continuation' },
  { pattern: /\b(?:pinning|magnet|gravitational)\b/i, why: 'says price is drawn to a level' },
  { pattern: /\boutlook\b/i, why: 'frames a state as a forecast' },
  { pattern: /\binstitution(?:al|s)?\b|\bsmart money\b/i, why: 'names who holds the positions, which open interest cannot show' },
];

const ADVISORY_EXEMPT: readonly RegExp[] = [
  /\bexpected[- ]moves?\b/gi,
  /\b(?:not|never|no|nor)\s+(?:a\s+|an\s+|any\s+)?(?:[\w-]+\s+)?(?:forecasts?|forecasted|predictions?|predicted|probability|probabilities|targets?)\b/gi,
  /\b(?:does|do|did|can)\s*not\s+(?:predict|forecast)\b/gi,
];

export function findAdvisoryPhrase(copy: string): { phrase: string; why: string } | null {
  const text = ADVISORY_EXEMPT.reduce((out, exempt) => out.replace(exempt, ' '), copy);
  for (const { pattern, why } of ADVISORY_PATTERNS) {
    const hit = text.match(pattern);
    if (hit) return { phrase: hit[0].replace(/^[.!?;:—\s]+/, ''), why };
  }
  return null;
}
