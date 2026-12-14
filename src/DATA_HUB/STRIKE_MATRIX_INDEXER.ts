// src/DATA_HUB/STRIKE_MATRIX_INDEXER.ts

import type {
  ContractSide,
  OptionChainWalls,
  ParsedContractQuote,
  StrikeMatrixEntry,
} from './OPTION_CHAIN_TYPES';

/**
 * ============================================================================
 * STRIKE MATRIX INDEXER & O(1) / O(log K) LOOKUP ENGINE
 * Single Responsibility: Strike-indexed Call/Put Matrix Building, Bisect Lookups,
 * Liquid ATM / 1-Step ITM Selection, Max Pain, and OI Wall Pure Math.
 * Benchmarked Patterns:
 *   1. QuantConnect Lean: O(log K) bisect lookups & liquid strike resolution.
 *   2. OpenBB: Symmetric proximity tie-breaking for Call & Put OI Walls.
 * Pure Math & Memory Indexing. Zero UI, Zero Network Fetch, Zero Fake Strikes.
 * ============================================================================
 */

export interface IndexedStrikeMatrix {
  readonly matrix: Map<number, StrikeMatrixEntry>;
  readonly strikes: number[];
  readonly minStrike: number;
  readonly maxStrike: number;
}

export interface StrikePairResult {
  readonly strike: number;
  readonly ce: ParsedContractQuote | null;
  readonly pe: ParsedContractQuote | null;
  readonly straddlePremium: number | null;
  readonly totalOi: number;
  readonly totalVolume: number;
}

export interface AtmSelectionResult {
  readonly atmStrike: number;
  readonly itmCeStrike: number | null;
  readonly itmPeStrike: number | null;
  readonly atmPair: StrikePairResult | null;
  readonly itmCeQuote: ParsedContractQuote | null;
  readonly itmPeQuote: ParsedContractQuote | null;
}

export interface ChainTotalsResult {
  readonly totalCeOi: number;
  readonly totalPeOi: number;
  readonly totalCeVolume: number;
  readonly totalPeVolume: number;
  readonly pcrOi: number | null;
  readonly pcrVolume: number | null;
}

/**
 * First index i where arr[i] >= target (O(log K), zero allocation).
 */
function lowerBoundIndex(arr: readonly number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * First index i where arr[i] > target (O(log K), zero allocation).
 */
function upperBoundIndex(arr: readonly number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Index of the nearest value to target in an ascending array (O(log K)).
 * Returns -1 if arr is empty.
 */
function binarySearchNearestIndex(
  arr: readonly number[],
  target: number
): number {
  const n = arr.length;
  if (n === 0) return -1;
  if (n === 1 || target <= arr[0]) return 0;
  if (target >= arr[n - 1]) return n - 1;

  const idx = lowerBoundIndex(arr, target);
  if (idx === 0) return 0;
  if (idx >= n) return n - 1;

  const distPrev = Math.abs(target - arr[idx - 1]);
  const distCurr = Math.abs(target - arr[idx]);
  return distCurr <= distPrev ? idx : idx - 1;
}

/**
 * Builds an O(1) lookup Map pairing CE and PE contracts at every listed strike.
 * Prioritizes active traded quotes over idle/zero-LTP quotes.
 */
export function buildStrikeMatrix(
  quotes: readonly ParsedContractQuote[],
  idleQuotes: readonly ParsedContractQuote[] = [],
  listedStrikes: readonly number[] = []
): IndexedStrikeMatrix {
  const matrix = new Map<number, StrikeMatrixEntry>();
  const strikeSet = new Set<number>();

  for (let i = 0; i < listedStrikes.length; i++) {
    const k = listedStrikes[i];
    if (Number.isFinite(k) && k > 0) {
      strikeSet.add(k);
    }
  }

  const processQuote = (q: ParsedContractQuote): void => {
    strikeSet.add(q.strike);
    let entry = matrix.get(q.strike);
    if (!entry) {
      entry = { strike: q.strike, ce: null, pe: null };
      matrix.set(q.strike, entry);
    }

    if (q.side === 'CE') {
      if (
        !entry.ce ||
        (q.isTradeable && !entry.ce.isTradeable) ||
        (q.ltp > 0 && entry.ce.ltp <= 0)
      ) {
        entry.ce = q;
      }
    } else {
      if (
        !entry.pe ||
        (q.isTradeable && !entry.pe.isTradeable) ||
        (q.ltp > 0 && entry.pe.ltp <= 0)
      ) {
        entry.pe = q;
      }
    }
  };

  for (let i = 0; i < quotes.length; i++) {
    processQuote(quotes[i]);
  }

  for (let i = 0; i < idleQuotes.length; i++) {
    processQuote(idleQuotes[i]);
  }

  const sortedStrikes = Array.from(strikeSet).sort((a, b) => a - b);
  const minStrike = sortedStrikes.length > 0 ? sortedStrikes[0] : 0;
  const maxStrike =
    sortedStrikes.length > 0 ? sortedStrikes[sortedStrikes.length - 1] : 0;

  return {
    matrix,
    strikes: sortedStrikes,
    minStrike,
    maxStrike,
  };
}

/**
 * O(1) Instant Strike Pair Lookup with combined Straddle premium.
 */
export function getStrikePair(
  matrix: ReadonlyMap<number, StrikeMatrixEntry>,
  strike: number
): StrikePairResult | null {
  const entry = matrix.get(strike);
  if (!entry) return null;

  const ce = entry.ce;
  const pe = entry.pe;

  const ceLtp = ce && ce.ltp > 0 ? ce.ltp : null;
  const peLtp = pe && pe.ltp > 0 ? pe.ltp : null;

  const straddlePremium =
    ceLtp !== null && peLtp !== null
      ? Number((ceLtp + peLtp).toFixed(2))
      : null;

  const totalOi = (ce?.oi ?? 0) + (pe?.oi ?? 0);
  const totalVolume = (ce?.volume ?? 0) + (pe?.volume ?? 0);

  return {
    strike,
    ce,
    pe,
    straddlePremium,
    totalOi,
    totalVolume,
  };
}

/**
 * Fast O(log K) ATM strike finder.
 * Returns 0 when strike ladder is empty or spot is invalid (never fabricates a strike).
 */
export function findNearestAtmStrike(
  strikes: readonly number[],
  spot: number
): number {
  if (strikes.length === 0 || !(spot > 0)) return 0;
  const idx = binarySearchNearestIndex(strikes, spot);
  return idx >= 0 ? strikes[idx] : 0;
}

/**
 * Liquid ATM Strike Finder:
 * Prefers the nearest strike to spot that has a positive LTP (ltp > 0) in the matrix.
 */
export function findLiquidAtmStrike(
  matrix: ReadonlyMap<number, StrikeMatrixEntry>,
  strikes: readonly number[],
  spot: number,
  side?: ContractSide
): number {
  const n = strikes.length;
  if (n === 0 || !(spot > 0)) return 0;

  const centerIdx = binarySearchNearestIndex(strikes, spot);
  if (centerIdx < 0) return 0;

  const hasLiquidLeg = (strike: number): boolean => {
    const entry = matrix.get(strike);
    if (!entry) return false;
    if (side === 'CE') return Boolean(entry.ce && entry.ce.ltp > 0);
    if (side === 'PE') return Boolean(entry.pe && entry.pe.ltp > 0);
    return Boolean(
      (entry.ce && entry.ce.ltp > 0) || (entry.pe && entry.pe.ltp > 0)
    );
  };

  if (hasLiquidLeg(strikes[centerIdx])) {
    return strikes[centerIdx];
  }

  for (let offset = 1; offset <= 3; offset++) {
    const loIdx = centerIdx - offset;
    const hiIdx = centerIdx + offset;
    const loOk = loIdx >= 0 && hasLiquidLeg(strikes[loIdx]);
    const hiOk = hiIdx < n && hasLiquidLeg(strikes[hiIdx]);

    if (loOk && hiOk) {
      return Math.abs(spot - strikes[loIdx]) <= Math.abs(spot - strikes[hiIdx])
        ? strikes[loIdx]
        : strikes[hiIdx];
    }
    if (loOk) return strikes[loIdx];
    if (hiOk) return strikes[hiIdx];
  }

  return strikes[centerIdx];
}

/**
 * True O(log K) zero-allocation Step-ITM Strike Finder:
 * - CE: K-th strike strictly less than spot (highest < spot for steps=1).
 * - PE: K-th strike strictly greater than spot (lowest > spot for steps=1).
 */
export function findStepItmStrike(
  strikes: readonly number[],
  spot: number,
  side: ContractSide,
  steps = 1
): number | null {
  const n = strikes.length;
  if (n === 0 || !(spot > 0) || steps < 1) return null;

  if (side === 'CE') {
    const lb = lowerBoundIndex(strikes, spot);
    if (lb <= 0) return null;
    const targetIdx = Math.max(0, lb - steps);
    return strikes[targetIdx];
  }

  const ub = upperBoundIndex(strikes, spot);
  if (ub >= n) return null;
  const targetIdx = Math.min(n - 1, ub + steps - 1);
  return strikes[targetIdx];
}

/**
 * Liquid Step-ITM Strike Finder:
 * Skips unquoted/zero-LTP intermediate strikes in the ladder (up to 3 ITM steps)
 * so 1-Step ITM selection always lands on an actively quoted contract.
 */
export function findLiquidStepItmStrike(
  matrix: ReadonlyMap<number, StrikeMatrixEntry>,
  strikes: readonly number[],
  spot: number,
  side: ContractSide,
  steps = 1
): number | null {
  const n = strikes.length;
  if (n === 0 || !(spot > 0) || steps < 1) return null;

  const hasLiquidSide = (strike: number): boolean => {
    const entry = matrix.get(strike);
    if (!entry) return false;
    const q = side === 'CE' ? entry.ce : entry.pe;
    return Boolean(q && q.ltp > 0);
  };

  if (side === 'CE') {
    const lb = lowerBoundIndex(strikes, spot);
    if (lb <= 0) return null;
    const startIdx = Math.max(0, lb - steps);
    for (let idx = startIdx; idx >= Math.max(0, startIdx - 3); idx--) {
      if (hasLiquidSide(strikes[idx])) return strikes[idx];
    }
    return strikes[startIdx];
  }

  const ub = upperBoundIndex(strikes, spot);
  if (ub >= n) return null;
  const startIdx = Math.min(n - 1, ub + steps - 1);
  for (let idx = startIdx; idx <= Math.min(n - 1, startIdx + 3); idx++) {
    if (hasLiquidSide(strikes[idx])) return strikes[idx];
  }
  return strikes[startIdx];
}

/**
 * Combined O(log K) ATM and 1-Step ITM Selection for AI Agents & Option Desks.
 */
export function resolveAtmAndItmSelection(
  matrixData: IndexedStrikeMatrix,
  spot: number
): AtmSelectionResult {
  const atmStrike = findLiquidAtmStrike(
    matrixData.matrix,
    matrixData.strikes,
    spot
  );
  const itmCeStrike = findLiquidStepItmStrike(
    matrixData.matrix,
    matrixData.strikes,
    spot,
    'CE',
    1
  );
  const itmPeStrike = findLiquidStepItmStrike(
    matrixData.matrix,
    matrixData.strikes,
    spot,
    'PE',
    1
  );

  const atmPair =
    atmStrike > 0 ? getStrikePair(matrixData.matrix, atmStrike) : null;
  const itmCePair =
    itmCeStrike !== null
      ? getStrikePair(matrixData.matrix, itmCeStrike)
      : null;
  const itmPePair =
    itmPeStrike !== null
      ? getStrikePair(matrixData.matrix, itmPeStrike)
      : null;

  return {
    atmStrike,
    itmCeStrike,
    itmPeStrike,
    atmPair,
    itmCeQuote: itmCePair?.ce ?? null,
    itmPeQuote: itmPePair?.pe ?? null,
  };
}

/**
 * O(log K + C) Multi-Strike Slicer (ATM +/- countEachSide strikes).
 */
export function getStrikesAroundSpot(
  matrixData: IndexedStrikeMatrix,
  spot: number,
  countEachSide = 5
): StrikePairResult[] {
  const n = matrixData.strikes.length;
  if (n === 0 || !(spot > 0)) return [];

  const atmIdx = binarySearchNearestIndex(matrixData.strikes, spot);
  if (atmIdx < 0) return [];

  const startIdx = Math.max(0, atmIdx - countEachSide);
  const endIdx = Math.min(n - 1, atmIdx + countEachSide);

  const results: StrikePairResult[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const pair = getStrikePair(matrixData.matrix, matrixData.strikes[i]);
    if (pair) results.push(pair);
  }

  return results;
}

/**
 * Single-pass Chain Aggregator: Computes total OI, Volume and Put-Call Ratios (PCR).
 */
export function calculateTotalChainMetrics(
  matrixData: IndexedStrikeMatrix
): ChainTotalsResult {
  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeVolume = 0;
  let totalPeVolume = 0;

  matrixData.matrix.forEach((entry) => {
    if (entry.ce) {
      totalCeOi += entry.ce.oi;
      totalCeVolume += entry.ce.volume;
    }
    if (entry.pe) {
      totalPeOi += entry.pe.oi;
      totalPeVolume += entry.pe.volume;
    }
  });

  const pcrOi =
    totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : null;
  const pcrVolume =
    totalCeVolume > 0
      ? Number((totalPeVolume / totalCeVolume).toFixed(2))
      : null;

  return {
    totalCeOi,
    totalPeOi,
    totalCeVolume,
    totalPeVolume,
    pcrOi,
    pcrVolume,
  };
}

/**
 * Pure Max Pain Calculator:
 * Finds the strike where combined option buyers face the highest aggregate intrinsic loss at expiry.
 */
export function calculateMaxPainStrike(
  strikes: readonly number[],
  quotes: readonly ParsedContractQuote[]
): number | null {
  if (strikes.length === 0 || quotes.length === 0) return null;

  const activeOiQuotes: ParsedContractQuote[] = [];
  for (let i = 0; i < quotes.length; i++) {
    if (quotes[i].oi > 0) {
      activeOiQuotes.push(quotes[i]);
    }
  }
  if (activeOiQuotes.length === 0) return null;

  let minTotalPain = Infinity;
  let maxPainStrike: number | null = null;

  for (let sIdx = 0; sIdx < strikes.length; sIdx++) {
    const testStrike = strikes[sIdx];
    let pain = 0;

    for (let qIdx = 0; qIdx < activeOiQuotes.length; qIdx++) {
      const q = activeOiQuotes[qIdx];
      if (q.side === 'CE' && testStrike > q.strike) {
        pain += (testStrike - q.strike) * q.oi;
      } else if (q.side === 'PE' && testStrike < q.strike) {
        pain += (q.strike - testStrike) * q.oi;
      }
    }

    if (pain < minTotalPain) {
      minTotalPain = pain;
      maxPainStrike = testStrike;
    }
  }

  return maxPainStrike;
}

/**
 * Pure Open Interest Walls & PCR Calculator:
 * - Put Wall: heaviest PE OI at or below `spot` (tied OI prefers strike closest to spot)
 * - Call Wall: heaviest CE OI at or above `spot` (tied OI prefers strike closest to spot)
 * - Order-independent symmetric proximity tie-breaker on both sides.
 */
export function computeOiWalls(
  quotes: readonly ParsedContractQuote[],
  strikes: readonly number[],
  spot: number,
  precomputed?: {
    readonly maxPainStrike?: number | null;
    readonly pcr?: number | null;
  }
): OptionChainWalls {
  const validSpot = Number.isFinite(spot) && spot > 0;
  let putOiSum = 0;
  let callOiSum = 0;
  let maxPutOi = -1;
  let maxCallOi = -1;
  let putWallStrike: number | null = null;
  let callWallStrike: number | null = null;

  for (let i = 0; i < quotes.length; i++) {
    const q = quotes[i];
    if (q.oi <= 0) continue;

    if (q.side === 'PE') {
      putOiSum += q.oi;
      if (validSpot && q.strike <= spot) {
        if (
          q.oi > maxPutOi ||
          (q.oi === maxPutOi &&
            (putWallStrike === null || q.strike > putWallStrike))
        ) {
          maxPutOi = q.oi;
          putWallStrike = q.strike;
        }
      }
    } else {
      callOiSum += q.oi;
      if (validSpot && q.strike >= spot) {
        if (
          q.oi > maxCallOi ||
          (q.oi === maxCallOi &&
            (callWallStrike === null || q.strike < callWallStrike))
        ) {
          maxCallOi = q.oi;
          callWallStrike = q.strike;
        }
      }
    }
  }

  const pcr =
    precomputed?.pcr !== undefined
      ? precomputed.pcr
      : callOiSum > 0
        ? Number((putOiSum / callOiSum).toFixed(2))
        : null;

  const maxPainStrike =
    precomputed?.maxPainStrike !== undefined
      ? precomputed.maxPainStrike
      : calculateMaxPainStrike(strikes, quotes);

  return {
    putWallStrike,
    callWallStrike,
    maxPainStrike,
    pcr,
  };
}