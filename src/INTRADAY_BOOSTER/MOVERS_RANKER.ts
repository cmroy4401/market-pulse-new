// src/INTRADAY_BOOSTER/MOVERS_RANKER.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/MOVERS_RANKER.ts — STEP 07 (FILE 03/20)
 * PURE LIVE GAINERS / LOSERS & RVOL RANKER
 * ============================================================================
 *
 * Single Responsibility:
 *   Rank top intraday F&O stock gainers and losers strictly from real live
 *   `DATA_HUB` quotes (`selectTopMovers`). Computes relative volume (`rvol`)
 *   only when both `volume` and `avgVolume` are strictly positive numbers.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `selectTopMovers`, `getMasterIndex`, `getMasterStock`,
 *              `isOptionEligibleSymbol` from `../DATA_HUB`.
 *   - Exports: `rankIntradayMovers`, `selectScanCandidateSymbols`,
 *              `RankedMoversResult`.
 *   - State:   Stateless pure functions.
 *
 * Connected Modules:
 *   - Upstream:   `../DATA_HUB`, `BOOSTER_CONFIG.ts`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `BOOSTER_CONTROLLER.ts`, `MOVER_ROW_CARD.tsx`.
 * ============================================================================
 */

import {
  getMasterIndex,
  getMasterStock,
  isOptionEligibleSymbol,
  selectTopMovers,
  type Quote,
} from "../DATA_HUB";
import { BOOSTER_CONFIG, BOOSTER_INDEX_OPTION_SYMBOLS } from "./BOOSTER_CONFIG";
import type { MoverItem } from "./BOOSTER_TYPES";

export interface RankedMoversResult {
  readonly gainers: readonly MoverItem[];
  readonly losers: readonly MoverItem[];
  readonly maxGainerAbsPct: number;
  readonly maxLoserAbsPct: number;
}

function resolveDisplayMeta(symbol: string): {
  readonly name: string;
  readonly sector: string | null;
  readonly isIndex: boolean;
} {
  const idx = getMasterIndex(symbol);
  if (idx) {
    return {
      name: idx.name,
      sector: idx.sector ?? null,
      isIndex: true,
    };
  }
  const stk = getMasterStock(symbol);
  if (stk) {
    return {
      name: stk.name,
      sector: stk.sector ?? null,
      isIndex: false,
    };
  }
  return { name: symbol, sector: null, isIndex: false };
}

function computeRealRvol(quote: Quote): number | null {
  if (
    typeof quote.volume === "number" &&
    Number.isFinite(quote.volume) &&
    quote.volume > 0 &&
    typeof quote.avgVolume === "number" &&
    Number.isFinite(quote.avgVolume) &&
    quote.avgVolume > 0
  ) {
    return Math.round((quote.volume / quote.avgVolume) * 100) / 100;
  }
  return null;
}

function toMoverItems(
  entries: ReturnType<typeof selectTopMovers>,
  direction: "GAINER" | "LOSER",
): { readonly items: readonly MoverItem[]; readonly maxAbsPct: number } {
  let maxAbs = 0;
  for (const e of entries) {
    const chg = e.quote.changePct;
    if (typeof chg === "number" && Number.isFinite(chg)) {
      const abs = Math.abs(chg);
      if (abs > maxAbs) maxAbs = abs;
    }
  }

  const items: MoverItem[] = entries.map((entry) => {
    const meta = resolveDisplayMeta(entry.symbol);
    const chgPct =
      typeof entry.quote.changePct === "number" &&
      Number.isFinite(entry.quote.changePct)
        ? entry.quote.changePct
        : null;
    const chgPts =
      typeof entry.quote.changePts === "number" &&
      Number.isFinite(entry.quote.changePts)
        ? entry.quote.changePts
        : null;
    const barRatio =
      chgPct !== null && maxAbs > 0
        ? Math.max(0.06, Math.min(1, Math.abs(chgPct) / maxAbs))
        : 0;

    return {
      symbol: entry.symbol,
      name: meta.name,
      sector: meta.sector,
      isIndex: meta.isIndex,
      isOptionEligible: isOptionEligibleSymbol(entry.symbol),
      rank: entry.rank,
      direction,
      ltp: entry.quote.ltp,
      changePct: chgPct,
      changePts: chgPts,
      volume:
        typeof entry.quote.volume === "number" && Number.isFinite(entry.quote.volume)
          ? entry.quote.volume
          : null,
      avgVolume:
        typeof entry.quote.avgVolume === "number" &&
        Number.isFinite(entry.quote.avgVolume)
          ? entry.quote.avgVolume
          : null,
      rvol: computeRealRvol(entry.quote),
      quote: entry.quote,
      barRatio,
    };
  });

  return { items, maxAbsPct: maxAbs };
}

/**
 * Ranks top live intraday F&O stock gainers and losers strictly from real
 * `changePct` values (`null` changes are never promoted as fake movers).
 */
export function rankIntradayMovers(
  quotes: Readonly<Record<string, Quote>>,
  limit: number = BOOSTER_CONFIG.moversLimit,
): RankedMoversResult {
  const safeLimit = Math.max(1, Math.min(30, Math.floor(limit)));
  const rawGainers = selectTopMovers(quotes, {
    kind: "gainers",
    limit: safeLimit,
    stocksOnly: true,
  }).filter(
    (e) =>
      typeof e.quote.changePct === "number" &&
      Number.isFinite(e.quote.changePct) &&
      e.quote.changePct > 0,
  );

  const rawLosers = selectTopMovers(quotes, {
    kind: "losers",
    limit: safeLimit,
    stocksOnly: true,
  }).filter(
    (e) =>
      typeof e.quote.changePct === "number" &&
      Number.isFinite(e.quote.changePct) &&
      e.quote.changePct < 0,
  );

  const g = toMoverItems(rawGainers, "GAINER");
  const l = toMoverItems(rawLosers, "LOSER");

  return {
    gainers: g.items,
    losers: l.items,
    maxGainerAbsPct: g.maxAbsPct,
    maxLoserAbsPct: l.maxAbsPct,
  };
}

/**
 * Selects the de-duplicated priority scan list for a cycle:
 *   1. All quoted core option-eligible indices (`NIFTY`, `BANKNIFTY`, etc.)
 *   2. Top live gainers & losers (interleaved) up to `maxStocks`
 */
export function selectScanCandidateSymbols(
  quotes: Readonly<Record<string, Quote>>,
  movers: RankedMoversResult,
  maxStocks: number = BOOSTER_CONFIG.maxStockScanCandidates,
): {
  readonly indexSymbols: readonly string[];
  readonly stockSymbols: readonly string[];
} {
  const indexSymbols: string[] = [];
  for (const idxSym of BOOSTER_INDEX_OPTION_SYMBOLS) {
    const q = quotes[idxSym];
    if (q && Number.isFinite(q.ltp) && q.ltp > 0) {
      indexSymbols.push(idxSym);
    }
  }

  const seenStocks = new Set<string>();
  const stockSymbols: string[] = [];
  const cap = Math.max(0, Math.floor(maxStocks));
  const maxLen = Math.max(movers.gainers.length, movers.losers.length);

  for (let i = 0; i < maxLen && stockSymbols.length < cap; i += 1) {
    const g = movers.gainers[i];
    if (g && !seenStocks.has(g.symbol)) {
      seenStocks.add(g.symbol);
      stockSymbols.push(g.symbol);
    }
    if (stockSymbols.length >= cap) break;
    const l = movers.losers[i];
    if (l && !seenStocks.has(l.symbol)) {
      seenStocks.add(l.symbol);
      stockSymbols.push(l.symbol);
    }
  }

  // Also backfill by highest traded volume if fewer movers have prevClose yet.
  if (stockSymbols.length < cap) {
    const byVol = selectTopMovers(quotes, {
      kind: "volume",
      limit: cap * 2,
      stocksOnly: true,
    });
    for (const entry of byVol) {
      if (stockSymbols.length >= cap) break;
      if (!seenStocks.has(entry.symbol)) {
        seenStocks.add(entry.symbol);
        stockSymbols.push(entry.symbol);
      }
    }
  }

  return { indexSymbols, stockSymbols };
}
