// src/DATA_HUB/STRIKE_MATRIX_INDEXER.ts

import type {
  ContractSide,
  OptionChainWalls,
  ParsedContractQuote,
  StrikeMatrixEntry,
} from './OPTION_CHAIN_TYPES';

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
  readonly totalOi: number | null;
  readonly totalVolume: number | null;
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
  readonly totalCeOi: number | null;
  readonly totalPeOi: number | null;
  readonly totalCeVolume: number | null;
  readonly totalPeVolume: number | null;
  readonly pcrOi: number | null;
  readonly pcrVolume: number | null;
}

function lowerBoundIndex(
  arr: readonly number[],
  target: number
): number {
  let lo = 0;
  let hi = arr.length;

  while (lo < hi) {
    const mid = (lo + hi) >>> 1;

    if (arr[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  return lo;
}

function upperBoundIndex(
  arr: readonly number[],
  target: number
): number {
  let lo = 0;
  let hi = arr.length;

  while (lo < hi) {
    const mid = (lo + hi) >>> 1;

    if (arr[mid] <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  return lo;
}

function binarySearchNearestIndex(
  arr: readonly number[],
  target: number
): number {
  const n = arr.length;

  if (n === 0) return -1;
  if (n === 1 || target <= arr[0]) return 0;
  if (target >= arr[n - 1]) return n - 1;

  const index = lowerBoundIndex(arr, target);

  if (index === 0) return 0;
  if (index >= n) return n - 1;

  const previousDistance = Math.abs(
    target - arr[index - 1]
  );

  const currentDistance = Math.abs(
    target - arr[index]
  );

  // Equal distance: choose the higher strike.
  return currentDistance <= previousDistance
    ? index
    : index - 1;
}

/**
 * Build a matrix by real strike and side.
 * Listed strikes without quotes remain in the strike ladder.
 */
export function buildStrikeMatrix(
  quotes: readonly ParsedContractQuote[],
  idleQuotes: readonly ParsedContractQuote[] = [],
  listedStrikes: readonly number[] = []
): IndexedStrikeMatrix {
  const matrix = new Map<number, StrikeMatrixEntry>();
  const strikeSet = new Set<number>();

  for (const strike of listedStrikes) {
    if (Number.isFinite(strike) && strike > 0) {
      strikeSet.add(strike);
    }
  }

  const processQuote = (
    quote: ParsedContractQuote
  ): void => {
    if (
      !quote ||
      !Number.isFinite(quote.strike) ||
      quote.strike <= 0 ||
      (quote.side !== 'CE' && quote.side !== 'PE')
    ) {
      return;
    }

    strikeSet.add(quote.strike);

    let entry = matrix.get(quote.strike);

    if (!entry) {
      entry = {
        strike: quote.strike,
        ce: null,
        pe: null,
      };

      matrix.set(quote.strike, entry);
    }

    if (quote.side === 'CE') {
      if (
        !entry.ce ||
        (quote.isTradeable && !entry.ce.isTradeable) ||
        ((quote.ltp ?? 0) > 0 && (entry.ce.ltp ?? 0) <= 0)
      ) {
        entry.ce = quote;
      }
    } else {
      if (
        !entry.pe ||
        (quote.isTradeable && !entry.pe.isTradeable) ||
        ((quote.ltp ?? 0) > 0 && (entry.pe.ltp ?? 0) <= 0)
      ) {
        entry.pe = quote;
      }
    }
  };

  for (const quote of quotes) {
    processQuote(quote);
  }

  for (const quote of idleQuotes) {
    processQuote(quote);
  }

  const strikes = Array.from(strikeSet).sort(
    (a, b) => a - b
  );

  return {
    matrix,
    strikes,
    minStrike: strikes.length > 0 ? strikes[0] : 0,
    maxStrike:
      strikes.length > 0
        ? strikes[strikes.length - 1]
        : 0,
  };
}

/**
 * A straddle premium exists only when both legs have positive LTP.
 */
export function getStrikePair(
  matrix: ReadonlyMap<number, StrikeMatrixEntry>,
  strike: number
): StrikePairResult | null {
  const entry = matrix.get(strike);

  if (!entry) {
    return null;
  }

  const ce = entry.ce;
  const pe = entry.pe;

  const ceLtp = ce && ce.ltp !== null && ce.ltp > 0 ? ce.ltp : null;
  const peLtp = pe && pe.ltp !== null && pe.ltp > 0 ? pe.ltp : null;

  const straddlePremium =
    ceLtp !== null && peLtp !== null
      ? Number((ceLtp + peLtp).toFixed(2))
      : null;

  // A total requires both reported legs; missing data is not zero.
  const totalOi = ce?.oi != null && pe?.oi != null
    ? ce.oi + pe.oi
    : null;
  const totalVolume = ce?.volume != null && pe?.volume != null
    ? ce.volume + pe.volume
    : null;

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
 * Input strikes must be sorted ascending.
 * Returns 0 when spot or ladder is unavailable.
 */
export function findNearestAtmStrike(
  strikes: readonly number[],
  spot: number
): number {
  if (
    strikes.length === 0 ||
    !Number.isFinite(spot) ||
    !(spot > 0)
  ) {
    return 0;
  }

  const index = binarySearchNearestIndex(
    strikes,
    spot
  );

  return index >= 0 ? strikes[index] : 0;
}

/**
 * Returns the nearest strike with a positive LTP for the requested side.
 * Positive LTP does not itself prove liquidity or freshness.
 * Returns 0 if no eligible strike is present.
 */
export function findLiquidAtmStrike(
  matrix: ReadonlyMap<number, StrikeMatrixEntry>,
  strikes: readonly number[],
  spot: number,
  side?: ContractSide
): number {
  if (
    !Number.isFinite(spot) ||
    spot <= 0 ||
    strikes.length === 0 ||
    (
      side !== undefined &&
      side !== 'CE' &&
      side !== 'PE'
    )
  ) {
    return 0;
  }

  let best = 0;
  let bestDistance = Infinity;

  for (const strike of strikes) {
    const entry = matrix.get(strike);

    const ce = entry?.ce;
    const pe = entry?.pe;

    const ceValid =
      !!ce &&
      ce.ltp !== null &&
      Number.isFinite(ce.ltp) &&
      ce.ltp > 0;

    const peValid =
      !!pe &&
      pe.ltp !== null &&
      Number.isFinite(pe.ltp) &&
      pe.ltp > 0;

    const eligible =
      side === 'CE'
        ? ceValid
        : side === 'PE'
          ? peValid
          : ceValid || peValid;

    if (!eligible) {
      continue;
    }

    const distance = Math.abs(strike - spot);

    if (
      distance < bestDistance ||
      (distance === bestDistance && strike > best)
    ) {
      best = strike;
      bestDistance = distance;
    }
  }

  return best;
}

/**
 * Select the K-th listed strike strictly ITM relative to spot.
 * Returns null when that many strikes do not exist.
 */
export function findStepItmStrike(
  strikes: readonly number[],
  spot: number,
  side: ContractSide,
  steps = 1
): number | null {
  const n = strikes.length;

  if (
    n === 0 ||
    !Number.isFinite(spot) ||
    !(spot > 0) ||
    !Number.isSafeInteger(steps) ||
    steps < 1 ||
    (side !== 'CE' && side !== 'PE')
  ) {
    return null;
  }

  if (side === 'CE') {
    const lowerBound = lowerBoundIndex(
      strikes,
      spot
    );

    if (lowerBound <= 0) {
      return null;
    }

    const targetIndex = lowerBound - steps;

    return targetIndex >= 0
      ? strikes[targetIndex]
      : null;
  }

  const upperBound = upperBoundIndex(
    strikes,
    spot
  );

  if (upperBound >= n) {
    return null;
  }

  const targetIndex = upperBound + steps - 1;

  return targetIndex < n
    ? strikes[targetIndex]
    : null;
}

/**
 * Scan at most three further ITM strikes for a positive LTP.
 * Returns null when none is available.
 */
export function findLiquidStepItmStrike(
  matrix: ReadonlyMap<number, StrikeMatrixEntry>,
  strikes: readonly number[],
  spot: number,
  side: ContractSide,
  steps = 1
): number | null {
  const n = strikes.length;

  if (
    n === 0 ||
    !Number.isFinite(spot) ||
    !(spot > 0) ||
    !Number.isSafeInteger(steps) ||
    steps < 1 ||
    (side !== 'CE' && side !== 'PE')
  ) {
    return null;
  }

  const hasQuotedSide = (strike: number): boolean => {
    const entry = matrix.get(strike);

    if (!entry) {
      return false;
    }

    const quote =
      side === 'CE' ? entry.ce : entry.pe;

    return Boolean(
      quote &&
      quote.ltp !== null &&
      Number.isFinite(quote.ltp) &&
      quote.ltp > 0
    );
  };

  if (side === 'CE') {
    const lowerBound = lowerBoundIndex(
      strikes,
      spot
    );

    if (lowerBound <= 0) {
      return null;
    }

    const startIndex = lowerBound - steps;

    if (startIndex < 0) {
      return null;
    }

    for (
      let index = startIndex;
      index >= Math.max(0, startIndex - 3);
      index--
    ) {
      if (hasQuotedSide(strikes[index])) {
        return strikes[index];
      }
    }

    return null;
  }

  const upperBound = upperBoundIndex(
    strikes,
    spot
  );

  if (upperBound >= n) {
    return null;
  }

  const startIndex = upperBound + steps - 1;

  if (startIndex >= n) {
    return null;
  }

  for (
    let index = startIndex;
    index <= Math.min(n - 1, startIndex + 3);
    index++
  ) {
    if (hasQuotedSide(strikes[index])) {
      return strikes[index];
    }
  }

  return null;
}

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
    atmStrike > 0
      ? getStrikePair(matrixData.matrix, atmStrike)
      : null;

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

export function getStrikesAroundSpot(
  matrixData: IndexedStrikeMatrix,
  spot: number,
  countEachSide = 5
): StrikePairResult[] {
  const n = matrixData.strikes.length;

  if (
    n === 0 ||
    !Number.isFinite(spot) ||
    !(spot > 0) ||
    !Number.isSafeInteger(countEachSide) ||
    countEachSide < 0
  ) {
    return [];
  }

  const atmIndex = binarySearchNearestIndex(
    matrixData.strikes,
    spot
  );

  if (atmIndex < 0) {
    return [];
  }

  const startIndex = Math.max(
    0,
    atmIndex - countEachSide
  );

  const endIndex = Math.min(
    n - 1,
    atmIndex + countEachSide
  );

  const results: StrikePairResult[] = [];

  for (
    let index = startIndex;
    index <= endIndex;
    index++
  ) {
    const pair = getStrikePair(
      matrixData.matrix,
      matrixData.strikes[index]
    );

    if (pair) {
      results.push(pair);
    }
  }

  return results;
}

/**
 * Aggregate the rows present in the matrix.
 * Values may be partial if the upstream chain is partial.
 */
export function calculateTotalChainMetrics(
  matrixData: IndexedStrikeMatrix
): ChainTotalsResult {
  let ceOi = 0;
  let peOi = 0;
  let ceVolume = 0;
  let peVolume = 0;
  let ceCount = 0;
  let peCount = 0;
  let ceOiComplete = true;
  let peOiComplete = true;
  let ceVolumeComplete = true;
  let peVolumeComplete = true;

  // Report null rather than a fabricated complete total for missing values.
  matrixData.matrix.forEach((entry) => {
    if (entry.ce) {
      ceCount++;
      if (entry.ce.oi === null) ceOiComplete = false;
      else ceOi += entry.ce.oi;
      if (entry.ce.volume === null) ceVolumeComplete = false;
      else ceVolume += entry.ce.volume;
    }
    if (entry.pe) {
      peCount++;
      if (entry.pe.oi === null) peOiComplete = false;
      else peOi += entry.pe.oi;
      if (entry.pe.volume === null) peVolumeComplete = false;
      else peVolume += entry.pe.volume;
    }
  });

  const totalCeOi = ceCount && ceOiComplete ? ceOi : null;
  const totalPeOi = peCount && peOiComplete ? peOi : null;
  const totalCeVolume = ceCount && ceVolumeComplete ? ceVolume : null;
  const totalPeVolume = peCount && peVolumeComplete ? peVolume : null;
  const pcrOi = totalCeOi !== null && totalCeOi > 0 && totalPeOi !== null
    ? Number((totalPeOi / totalCeOi).toFixed(2)) : null;
  const pcrVolume = totalCeVolume !== null && totalCeVolume > 0 && totalPeVolume !== null
    ? Number((totalPeVolume / totalCeVolume).toFixed(2)) : null;

  return {
    totalCeOi,
    totalPeOi,
    totalCeVolume,
    totalPeVolume,
    pcrOi,
    pcrVolume,
  };
}

export function calculateMaxPainStrike(
  strikes: readonly number[],
  quotes: readonly ParsedContractQuote[]
): number | null {
  if (
    strikes.length === 0 ||
    quotes.length === 0
  ) {
    return null;
  }

  // Missing OI prevents a reliable max-pain calculation.
  if (quotes.some(quote => quote.oi === null)) return null;

  const activeOiQuotes: Array<ParsedContractQuote & { oi: number }> = [];

  for (const quote of quotes) {
    if (
      quote.oi !== null &&
      Number.isFinite(quote.oi) &&
      quote.oi > 0 &&
      Number.isFinite(quote.strike) &&
      quote.strike > 0 &&
      (quote.side === 'CE' || quote.side === 'PE')
    ) {
      activeOiQuotes.push(quote as ParsedContractQuote & { oi: number });
    }
  }

  if (activeOiQuotes.length === 0) {
    return null;
  }

  let minimumTotalPain = Infinity;
  let maxPainStrike: number | null = null;

  for (const testStrike of strikes) {
    if (
      !Number.isFinite(testStrike) ||
      testStrike <= 0
    ) {
      continue;
    }

    let pain = 0;

    for (const quote of activeOiQuotes) {
      if (
        quote.side === 'CE' &&
        testStrike > quote.strike
      ) {
        pain +=
          (testStrike - quote.strike) *
          quote.oi;
      } else if (
        quote.side === 'PE' &&
        testStrike < quote.strike
      ) {
        pain +=
          (quote.strike - testStrike) *
          quote.oi;
      }
    }

    if (pain < minimumTotalPain) {
      minimumTotalPain = pain;
      maxPainStrike = testStrike;
    }
  }

  return maxPainStrike;
}

export function computeOiWalls(
  quotes: readonly ParsedContractQuote[],
  strikes: readonly number[],
  spot: number,
  precomputed?: {
    readonly maxPainStrike?: number | null;
    readonly pcr?: number | null;
  }
): OptionChainWalls {
  const validSpot =
    Number.isFinite(spot) && spot > 0;

  let putOiSum = 0;
  let callOiSum = 0;

  let maxPutOi = -1;
  let maxCallOi = -1;

  let putWallStrike: number | null = null;
  let callWallStrike: number | null = null;

  for (const quote of quotes) {
    if (
      !quote ||
      quote.oi === null ||
      !Number.isFinite(quote.oi) ||
      quote.oi <= 0 ||
      !Number.isFinite(quote.strike) ||
      quote.strike <= 0 ||
      (quote.side !== 'CE' && quote.side !== 'PE')
    ) {
      continue;
    }

    if (quote.side === 'PE') {
      putOiSum += quote.oi;

      if (validSpot && quote.strike <= spot) {
        if (
          quote.oi > maxPutOi ||
          (
            quote.oi === maxPutOi &&
            (
              putWallStrike === null ||
              quote.strike > putWallStrike
            )
          )
        ) {
          maxPutOi = quote.oi;
          putWallStrike = quote.strike;
        }
      }
    } else {
      callOiSum += quote.oi;

      if (validSpot && quote.strike >= spot) {
        if (
          quote.oi > maxCallOi ||
          (
            quote.oi === maxCallOi &&
            (
              callWallStrike === null ||
              quote.strike < callWallStrike
            )
          )
        ) {
          maxCallOi = quote.oi;
          callWallStrike = quote.strike;
        }
      }
    }
  }

  // Existing walls can describe available rows, but a partial OI set cannot
  // support an independently calculated PCR or max-pain value.
  const hasMissingOi = quotes.some(quote => quote.oi === null);
  const pcr =
    precomputed?.pcr !== undefined
      ? precomputed.pcr
      : !hasMissingOi && callOiSum > 0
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