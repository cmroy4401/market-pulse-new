// src/DATA_HUB/STRIKE_MATRIX_INDEXER.ts

import type {
  ContractSide,
  ParsedContractQuote,
  StrikeMatrixEntry,
} from './OPTION_CHAIN_TYPES';

/**
 * ============================================================================
 * STRIKE MATRIX INDEXER & O(1) LOOKUP ENGINE
 * Single Responsibility: Instant O(1) Strike-indexed Call/Put Mapping & Lookups.
 * Pure Math & Memory Indexing. Zero UI, Zero Network Fetch, Zero Fake Data.
 * ============================================================================
 */

export interface IndexedStrikeMatrix {
  matrix: Map<number, StrikeMatrixEntry>;
  strikes: number[];
  minStrike: number;
  maxStrike: number;
}

export interface StrikePairResult {
  strike: number;
  ce: ParsedContractQuote | null;
  pe: ParsedContractQuote | null;
  straddlePremium: number | null;
  totalOi: number;
  totalVolume: number;
}

export interface AtmSelectionResult {
  atmStrike: number;
  itmCeStrike: number | null;
  itmPeStrike: number | null;
  atmPair: StrikePairResult | null;
  itmCeQuote: ParsedContractQuote | null;
  itmPeQuote: ParsedContractQuote | null;
}

export interface ChainTotalsResult {
  totalCeOi: number;
  totalPeOi: number;
  totalCeVolume: number;
  totalPeVolume: number;
  pcrOi: number | null;
  pcrVolume: number | null;
}

/**
 * Binary search to find the nearest number in a sorted array (O(log K) vs O(N)).
 */
function binarySearchNearest(arr: number[], target: number): number {
  if (arr.length === 0) return target;
  if (arr.length === 1) return arr[0];

  let left = 0;
  let right = arr.length - 1;

  if (target <= arr[left]) return arr[left];
  if (target >= arr[right]) return arr[right];

  while (left <= right) {
    const mid = (left + right) >> 1;
    if (arr[mid] === target) return arr[mid];

    if (target < arr[mid]) {
      if (mid > 0 && target > arr[mid - 1]) {
        return target - arr[mid - 1] >= arr[mid] - target ? arr[mid] : arr[mid - 1];
      }
      right = mid - 1;
    } else {
      if (mid < arr.length - 1 && target < arr[mid + 1]) {
        return target - arr[mid] >= arr[mid + 1] - target ? arr[mid + 1] : arr[mid];
      }
      left = mid + 1;
    }
  }

  return arr[left] ?? target;
}

/**
 * Builds an O(1) lookup Map pairing CE and PE contracts at every unique listed strike.
 * Prioritizes active traded quotes over idle zero-volume quotes.
 */
export function buildStrikeMatrix(
  quotes: ParsedContractQuote[],
  idleQuotes: ParsedContractQuote[] = []
): IndexedStrikeMatrix {
  const matrix = new Map<number, StrikeMatrixEntry>();
  const strikeSet = new Set<number>();

  const processQuote = (q: ParsedContractQuote) => {
    strikeSet.add(q.strike);
    let entry = matrix.get(q.strike);
    if (!entry) {
      entry = { strike: q.strike, ce: null, pe: null };
      matrix.set(q.strike, entry);
    }

    if (q.side === 'CE') {
      if (!entry.ce || (q.isTradeable && !entry.ce.isTradeable)) {
        entry.ce = q;
      }
    } else {
      if (!entry.pe || (q.isTradeable && !entry.pe.isTradeable)) {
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
  const maxStrike = sortedStrikes.length > 0 ? sortedStrikes[sortedStrikes.length - 1] : 0;

  return {
    matrix,
    strikes: sortedStrikes,
    minStrike,
    maxStrike,
  };
}

/**
 * O(1) Instant Strike Pair Lookup with combined Straddle math.
 */
export function getStrikePair(
  matrix: Map<number, StrikeMatrixEntry>,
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
 * Fast O(log K) ATM strike finder using binary search on pre-sorted strikes.
 */
export function findNearestAtmStrike(strikes: number[], spot: number): number {
  if (strikes.length === 0 || spot <= 0) return Math.round(spot);
  return binarySearchNearest(strikes, spot);
}

/**
 * O(log K) Step-ITM Strike Finder (e.g. 1-Step ITM for Indices):
 * - CE: Highest listed strike strictly less than spot.
 * - PE: Lowest listed strike strictly greater than spot.
 */
export function findStepItmStrike(
  strikes: number[],
  spot: number,
  side: ContractSide,
  steps = 1
): number | null {
  if (strikes.length === 0 || spot <= 0 || steps < 1) return null;

  if (side === 'CE') {
    const below = strikes.filter((s) => s < spot);
    if (below.length === 0) return null;
    const targetIdx = below.length - steps;
    return targetIdx >= 0 ? below[targetIdx] : below[0];
  } else {
    const above = strikes.filter((s) => s > spot);
    if (above.length === 0) return null;
    const targetIdx = steps - 1;
    return targetIdx < above.length ? above[targetIdx] : above[above.length - 1];
  }
}

/**
 * High-performance Combined ATM and 1-ITM Selection for AI Agents & Option Desks.
 */
export function resolveAtmAndItmSelection(
  matrixData: IndexedStrikeMatrix,
  spot: number
): AtmSelectionResult {
  const atmStrike = findNearestAtmStrike(matrixData.strikes, spot);
  const itmCeStrike = findStepItmStrike(matrixData.strikes, spot, 'CE', 1);
  const itmPeStrike = findStepItmStrike(matrixData.strikes, spot, 'PE', 1);

  const atmPair = getStrikePair(matrixData.matrix, atmStrike);
  const itmCePair = itmCeStrike !== null ? getStrikePair(matrixData.matrix, itmCeStrike) : null;
  const itmPePair = itmPeStrike !== null ? getStrikePair(matrixData.matrix, itmPeStrike) : null;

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
 * Safe Multi-Strike Slicer (Returns ATM +/- N strikes for Option Chains, Heatmaps & Grids).
 */
export function getStrikesAroundSpot(
  matrixData: IndexedStrikeMatrix,
  spot: number,
  countEachSide = 5
): StrikePairResult[] {
  if (matrixData.strikes.length === 0) return [];

  const atm = findNearestAtmStrike(matrixData.strikes, spot);
  const atmIdx = matrixData.strikes.indexOf(atm);
  if (atmIdx === -1) return [];

  const startIdx = Math.max(0, atmIdx - countEachSide);
  const endIdx = Math.min(matrixData.strikes.length - 1, atmIdx + countEachSide);

  const results: StrikePairResult[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const pair = getStrikePair(matrixData.matrix, matrixData.strikes[i]);
    if (pair) results.push(pair);
  }

  return results;
}

/**
 * Single-pass Aggregator: Computes total chain OI, Volume and Put-Call Ratios (PCR).
 */
export function calculateTotalChainMetrics(
  matrixData: IndexedStrikeMatrix
): ChainTotalsResult {
  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeVolume = 0;
  let totalPeVolume = 0;

  for (const entry of matrixData.matrix.values()) {
    if (entry.ce) {
      totalCeOi += entry.ce.oi;
      totalCeVolume += entry.ce.volume;
    }
    if (entry.pe) {
      totalPeOi += entry.pe.oi;
      totalPeVolume += entry.pe.volume;
    }
  }

  const pcrOi = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : null;
  const pcrVolume = totalCeVolume > 0 ? Number((totalPeVolume / totalCeVolume).toFixed(2)) : null;

  return {
    totalCeOi,
    totalPeOi,
    totalCeVolume,
    totalPeVolume,
    pcrOi,
    pcrVolume,
  };
}