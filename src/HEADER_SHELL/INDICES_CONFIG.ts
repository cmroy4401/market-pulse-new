// src/HEADER_SHELL/INDICES_CONFIG.ts
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/INDICES_CONFIG.ts — STEP 04 (FILE 9/20)
 * CANONICAL INDEX GRID & TICKER CONFIGURATION (ZERO HARDCODED PRICES)
 * ============================================================================
 *
 * Single Responsibility:
 *   Define and freeze the canonical Indian index slots used by `INDICES_GRID`
 *   (Intraday tab) and `INDICES_TICKER` (non-Intraday tabs) without any
 *   hardcoded LTP, points, percentage change, or synthetic quote state:
 *     - Uses canonical `DATA_HUB` symbols (`NIFTY`, `BANKNIFTY`, `FINNIFTY`,
 *       `MIDCPNIFTY`, `SENSEX`, `INDIAVIX`, `NIFTY_IT`, etc.).
 *     - Resolves display labels and lookup keys deterministically against
 *       `ALL_MASTER_INDICES` and `universeStore` from `../DATA_HUB`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `ALL_MASTER_INDICES`, `universeStore`, `MasterInstrument` from
 *              `../DATA_HUB`.
 *   - Exports: `IndexGroupKey`, `IndexSlotKind`, `ShellIndexConfigItem`,
 *              `SHELL_INDICES_CONFIG`, `GRID_INDICES`, `TICKER_INDICES`,
 *              `findIndexConfig`, `resolveIndexLookupKeys`.
 *   - State:   Pure immutable constants (`Object.freeze`); zero quote state.
 *
 * Connected Modules:
 *   - Consumed by: `INDEX_CARD.tsx` (10/20), `INDICES_GRID.tsx` (11/20),
 *                  `INDICES_TICKER.tsx` (12/20), and `index.ts` (20/20).
 * ============================================================================
 */

import {
  ALL_MASTER_INDICES,
  universeStore,
  type MasterInstrument,
} from "../DATA_HUB";

export type IndexGroupKey = "core" | "sectoral" | "volatility";

export type IndexSlotKind = "grid" | "ticker" | "both";

export interface ShellIndexConfigItem {
  readonly symbol: string;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly group: IndexGroupKey;
  readonly slots: IndexSlotKind;
  readonly aliases: readonly string[];
}

interface RawIndexSlotSpec {
  readonly symbol: string;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly group: IndexGroupKey;
  readonly slots: IndexSlotKind;
  readonly aliases: readonly string[];
}

const RAW_INDEX_SPECS: readonly RawIndexSlotSpec[] = [
  {
    symbol: "NIFTY",
    shortLabel: "NIFTY 50",
    fullLabel: "Nifty 50",
    group: "core",
    slots: "both",
    aliases: ["NIFTY 50", "NIFTY50", "NSE_INDEX|Nifty 50"],
  },
  {
    symbol: "SENSEX",
    shortLabel: "SENSEX",
    fullLabel: "BSE Sensex",
    group: "core",
    slots: "both",
    aliases: ["BSE SENSEX", "SENSEX 30", "BSE_INDEX|SENSEX"],
  },
  {
    symbol: "BANKNIFTY",
    shortLabel: "BANKNIFTY",
    fullLabel: "Nifty Bank",
    group: "core",
    slots: "both",
    aliases: ["NIFTY BANK", "BANK NIFTY", "NSE_INDEX|Nifty Bank"],
  },
  {
    symbol: "FINNIFTY",
    shortLabel: "FINNIFTY",
    fullLabel: "Nifty Fin Service",
    group: "core",
    slots: "both",
    aliases: ["NIFTY FIN SERVICE", "FIN SERVICE", "NSE_INDEX|Nifty Fin Service"],
  },
  {
    symbol: "MIDCPNIFTY",
    shortLabel: "MIDCPNIFTY",
    fullLabel: "Nifty Midcap Select",
    group: "core",
    slots: "both",
    aliases: ["NIFTY MID SELECT", "MIDCAP NIFTY", "NSE_INDEX|NIFTY MID SELECT"],
  },
  {
    symbol: "INDIAVIX",
    shortLabel: "INDIA VIX",
    fullLabel: "India VIX",
    group: "volatility",
    slots: "both",
    aliases: ["INDIA VIX", "VIX", "NSE_INDEX|India VIX"],
  },
  {
    symbol: "NIFTY_IT",
    shortLabel: "IT",
    fullLabel: "Nifty IT",
    group: "sectoral",
    slots: "ticker",
    aliases: ["NIFTY IT", "CNXIT", "NSE_INDEX|Nifty IT"],
  },
  {
    symbol: "NIFTY_AUTO",
    shortLabel: "AUTO",
    fullLabel: "Nifty Auto",
    group: "sectoral",
    slots: "ticker",
    aliases: ["NIFTY AUTO", "CNXAUTO", "NSE_INDEX|Nifty Auto"],
  },
  {
    symbol: "NIFTY_PHARMA",
    shortLabel: "PHARMA",
    fullLabel: "Nifty Pharma",
    group: "sectoral",
    slots: "ticker",
    aliases: ["NIFTY PHARMA", "CNXPHARMA", "NSE_INDEX|Nifty Pharma"],
  },
  {
    symbol: "NIFTY_FMCG",
    shortLabel: "FMCG",
    fullLabel: "Nifty FMCG",
    group: "sectoral",
    slots: "ticker",
    aliases: ["NIFTY FMCG", "CNXFMCG", "NSE_INDEX|Nifty FMCG"],
  },
  {
    symbol: "NIFTY_METAL",
    shortLabel: "METAL",
    fullLabel: "Nifty Metal",
    group: "sectoral",
    slots: "ticker",
    aliases: ["NIFTY METAL", "CNXMETAL", "NSE_INDEX|Nifty Metal"],
  },
  {
    symbol: "NIFTY_ENERGY",
    shortLabel: "ENERGY",
    fullLabel: "Nifty Energy",
    group: "sectoral",
    slots: "ticker",
    aliases: ["NIFTY ENERGY", "CNXENERGY", "NSE_INDEX|Nifty Energy"],
  },
];

function normalizeKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, " ");
}

function collectCatalogueAliases(symbol: string, aliases: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const add = (candidate: string | undefined) => {
    if (!candidate) return;
    const trimmed = candidate.trim();
    if (trimmed) seen.add(trimmed);
  };

  add(symbol);
  for (const alias of aliases) add(alias);

  const masterList: readonly MasterInstrument[] = Array.isArray(ALL_MASTER_INDICES)
    ? ALL_MASTER_INDICES
    : [];
  const targetNorm = normalizeKey(symbol);

  for (const item of masterList) {
    const itemSymNorm = normalizeKey(item.symbol ?? "");
    const matchesTarget =
      itemSymNorm === targetNorm ||
      aliases.some((a) => normalizeKey(a) === itemSymNorm);
    if (!matchesTarget) continue;

    add(item.symbol);
    add(item.instrumentKey);
    if (Array.isArray(item.aliases)) {
      for (const a of item.aliases) add(a);
    }
  }

  const runtimeInstrument =
    typeof universeStore?.getInstrument === "function"
      ? universeStore.getInstrument(symbol)
      : undefined;
  if (runtimeInstrument) {
    add(runtimeInstrument.symbol);
    add(runtimeInstrument.instrumentKey);
  }

  return Object.freeze(Array.from(seen));
}

export const SHELL_INDICES_CONFIG: readonly ShellIndexConfigItem[] = Object.freeze(
  RAW_INDEX_SPECS.map((spec) =>
    Object.freeze({
      symbol: spec.symbol,
      shortLabel: spec.shortLabel,
      fullLabel: spec.fullLabel,
      group: spec.group,
      slots: spec.slots,
      aliases: collectCatalogueAliases(spec.symbol, spec.aliases),
    }),
  ),
);

export const GRID_INDICES: readonly ShellIndexConfigItem[] = Object.freeze(
  SHELL_INDICES_CONFIG.filter(
    (item) => item.slots === "grid" || item.slots === "both",
  ),
);

export const TICKER_INDICES: readonly ShellIndexConfigItem[] = Object.freeze(
  SHELL_INDICES_CONFIG.filter(
    (item) => item.slots === "ticker" || item.slots === "both",
  ),
);

/**
 * Finds a configured index descriptor by canonical symbol, instrument key,
 * or alias.
 */
export function findIndexConfig(
  symbolOrAlias: string,
): ShellIndexConfigItem | undefined {
  const target = normalizeKey(symbolOrAlias);
  if (!target) return undefined;
  for (const item of SHELL_INDICES_CONFIG) {
    if (normalizeKey(item.symbol) === target) return item;
    if (item.aliases.some((alias) => normalizeKey(alias) === target)) {
      return item;
    }
  }
  return undefined;
}

/**
 * Returns all candidate keys (canonical symbol + catalogue/runtime aliases)
 * for resolving a quote inside a store map.
 */
export function resolveIndexLookupKeys(
  item: ShellIndexConfigItem,
): readonly string[] {
  return item.aliases;
}
