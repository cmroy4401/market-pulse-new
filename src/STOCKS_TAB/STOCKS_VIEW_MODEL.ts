// src/STOCKS_TAB/STOCKS_VIEW_MODEL.ts
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/STOCKS_VIEW_MODEL.ts — STEP 08 (FILE 02/10)
 * PURE SECTOR GROUPING, LIVE BREADTH, SEARCH & SORT VIEW MODEL
 * ============================================================================
 *
 * Single Responsibility:
 *   Transform canonical `DATA_HUB` sector boards (`MASTER_SECTOR_BOARD`,
 *   `getMasterStocksByBoardCard`) + real live `quotes` into sorted, filtered
 *   `SectorGroupView` records with zero fake fallbacks:
 *     - Splits constituents cleanly into gainers (`>= 0` or unquoted on left)
 *       and losers (`< 0` on right) for balanced 2-column scanning.
 *     - Computes live index `changePct` when quoted, else constituent mean
 *       `changePct`, else `null`.
 *     - Supports sorting by `NAME`, `CHANGE`, `BREADTH`, or `COUNT`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `MASTER_SECTOR_BOARD`, `getMasterStocksByBoardCard`, `Quote`
 *              from `../DATA_HUB`.
 *   - Exports: `buildSectorDirectory`, `filterAndSortSectors`,
 *              `countMatchedStocks`.
 *   - State:   Stateless pure functions.
 *
 * Connected Modules:
 *   - Upstream:   `../DATA_HUB`, `STOCKS_TYPES.ts`.
 *   - Downstream: `STOCKS_TAB.tsx`.
 * ============================================================================
 */

import {
  MASTER_SECTOR_BOARD,
  getMasterStocksByBoardCard,
  type Quote,
  type SectorBoardCard,
} from "../DATA_HUB";
import type {
  SectorGroupView,
  SectorSortMode,
  SectorStockRow,
} from "./STOCKS_TYPES";

function finiteNumOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function buildRowsForCard(
  card: SectorBoardCard,
  quotes: Readonly<Record<string, Quote>>,
): readonly SectorStockRow[] {
  const instruments = getMasterStocksByBoardCard(card.slug);
  let maxAbs = 0;
  for (const inst of instruments) {
    const chg = finiteNumOrNull(quotes[inst.symbol]?.changePct);
    if (chg !== null) {
      const abs = Math.abs(chg);
      if (abs > maxAbs) maxAbs = abs;
    }
  }

  return instruments.map((inst) => {
    const q = quotes[inst.symbol] ?? null;
    const ltp = q && Number.isFinite(q.ltp) && q.ltp > 0 ? q.ltp : null;
    const changePct = finiteNumOrNull(q?.changePct);
    const changePts = finiteNumOrNull(q?.changePts);
    const barRatio =
      changePct !== null && maxAbs > 0
        ? Math.max(0.06, Math.min(1, Math.abs(changePct) / maxAbs))
        : 0;

    return {
      symbol: inst.symbol,
      name: inst.name,
      sector: inst.sector ?? card.sector,
      lotSize: finiteNumOrNull(inst.lotSize),
      ltp,
      changePct,
      changePts,
      barRatio,
      quote: q,
    };
  });
}

function splitAndSortRows(rows: readonly SectorStockRow[]): {
  readonly gainers: readonly SectorStockRow[];
  readonly losers: readonly SectorStockRow[];
} {
  const gainers: SectorStockRow[] = [];
  const losers: SectorStockRow[] = [];

  for (const row of rows) {
    if (row.changePct !== null && row.changePct < 0) {
      losers.push(row);
    } else {
      gainers.push(row);
    }
  }

  gainers.sort((a, b) => {
    const av = a.changePct;
    const bv = b.changePct;
    if (av !== null && bv !== null && av !== bv) return bv - av;
    if (av !== null && bv === null) return -1;
    if (av === null && bv !== null) return 1;
    return a.symbol.localeCompare(b.symbol);
  });

  losers.sort((a, b) => {
    const av = a.changePct ?? 0;
    const bv = b.changePct ?? 0;
    if (av !== bv) return av - bv;
    return a.symbol.localeCompare(b.symbol);
  });

  return { gainers, losers };
}

function buildGroupFromRows(
  card: SectorBoardCard,
  rows: readonly SectorStockRow[],
  quotes: Readonly<Record<string, Quote>>,
): SectorGroupView {
  let quotedCount = 0;
  let advances = 0;
  let declines = 0;
  let unchanged = 0;
  let sumChg = 0;
  let chgCount = 0;

  for (const row of rows) {
    if (row.ltp !== null) quotedCount += 1;
    if (row.changePct !== null) {
      sumChg += row.changePct;
      chgCount += 1;
      if (row.changePct > 0) advances += 1;
      else if (row.changePct < 0) declines += 1;
      else unchanged += 1;
    }
  }

  const indexPct =
    finiteNumOrNull(quotes[card.quoteSymbol]?.changePct) ??
    finiteNumOrNull(quotes[card.indexSymbol]?.changePct);
  const indexChangePct =
    indexPct !== null ? indexPct : chgCount > 0 ? sumChg / chgCount : null;

  const { gainers, losers } = splitAndSortRows(rows);

  return {
    slug: card.slug,
    sector: card.sector,
    shortLabel: card.shortLabel,
    displayName: card.displayName,
    indexSymbol: card.indexSymbol,
    quoteSymbol: card.quoteSymbol,
    indexChangePct,
    totalStocks: rows.length,
    quotedCount,
    advances,
    declines,
    unchanged,
    stocks: rows,
    gainers,
    losers,
  };
}

/**
 * Builds all canonical NSE sector groups populated strictly from `DATA_HUB`
 * master instruments and real live quotes.
 */
export function buildSectorDirectory(
  quotes: Readonly<Record<string, Quote>>,
  boardCards: readonly SectorBoardCard[] = MASTER_SECTOR_BOARD,
): readonly SectorGroupView[] {
  const groups: SectorGroupView[] = [];
  for (const card of boardCards) {
    const rows = buildRowsForCard(card, quotes);
    if (rows.length === 0) continue;
    groups.push(buildGroupFromRows(card, rows, quotes));
  }
  return groups;
}

/**
 * Filters sector groups by sector name/symbol/stock name and sorts by the
 * selected `SectorSortMode`.
 */
export function filterAndSortSectors(
  groups: readonly SectorGroupView[],
  query: string,
  sortMode: SectorSortMode,
): readonly SectorGroupView[] {
  const q = query.trim().toLowerCase();
  const filtered: SectorGroupView[] = [];

  for (const g of groups) {
    if (!q) {
      filtered.push(g);
      continue;
    }

    const sectorMatch =
      g.sector.toLowerCase().includes(q) ||
      g.shortLabel.toLowerCase().includes(q) ||
      g.displayName.toLowerCase().includes(q) ||
      g.indexSymbol.toLowerCase().includes(q);

    const matchingStocks = g.stocks.filter(
      (s) =>
        s.symbol.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.sector.toLowerCase().includes(q),
    );

    if (sectorMatch || matchingStocks.length > 0) {
      const nextStocks = matchingStocks.length > 0 ? matchingStocks : g.stocks;
      const { gainers, losers } = splitAndSortRows(nextStocks);
      filtered.push({
        ...g,
        stocks: nextStocks,
        gainers,
        losers,
        totalStocks: nextStocks.length,
      });
    }
  }

  return [...filtered].sort((a, b) => {
    if (sortMode === "CHANGE") {
      const ac = a.indexChangePct;
      const bc = b.indexChangePct;
      if (ac !== null && bc !== null && ac !== bc) return bc - ac;
      if (ac !== null && bc === null) return -1;
      if (ac === null && bc !== null) return 1;
      return a.sector.localeCompare(b.sector);
    }
    if (sortMode === "BREADTH") {
      const ab = a.advances - a.declines;
      const bb = b.advances - b.declines;
      if (ab !== bb) return bb - ab;
      return a.sector.localeCompare(b.sector);
    }
    if (sortMode === "COUNT") {
      if (a.totalStocks !== b.totalStocks) return b.totalStocks - a.totalStocks;
      return a.sector.localeCompare(b.sector);
    }
    return a.sector.localeCompare(b.sector);
  });
}

export function countMatchedStocks(
  groups: readonly SectorGroupView[],
): number {
  const seen = new Set<string>();
  for (const g of groups) {
    for (const s of g.stocks) seen.add(s.symbol);
  }
  return seen.size;
}
