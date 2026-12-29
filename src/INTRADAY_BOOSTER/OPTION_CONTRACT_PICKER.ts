// src/INTRADAY_BOOSTER/OPTION_CONTRACT_PICKER.ts
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/OPTION_CONTRACT_PICKER.ts — STEP 07 (FILE 04/20)
 * REAL UPSTOX OPTION CHAIN & ATM/1-ITM CONTRACT SELECTOR
 * ============================================================================
 *
 * Single Responsibility:
 *   Select the cleanest real CE/PE contract for an intraday directional setup:
 *     - Indices (`NIFTY`, `BANKNIFTY`, `SENSEX`, `FINNIFTY`, `MIDCPNIFTY`)
 *       prefer `1-ITM` (`bundle.execution.call`/`put`), matching platform rules.
 *     - F&O Equities prefer `ATM` (`bundle.execution.atmCall`/`atmPut`).
 *     - Falls back cleanly to real `atmPremiums` snapshot from `MARKET_STORE`
 *       (enriched via `enrichAtmOptionPremium` + `assessOptionLegLiquidity`)
 *       when the full option-chain bundle hasn't been fetched yet.
 *     - ZERO fabricated LTP, bid, ask, OI, IV, or lot sizes — missing fields
 *       always remain `null` with an explicit `unavailableReason`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `assessOptionLegLiquidity`, `computeDaysToExpiryIst`,
 *              `computeOptionLegMetrics`, `enrichAtmOptionPremium`,
 *              `getIndexStrikeStep`, `resolveUniverseLotSize`,
 *              `OptionChainDeskBundle`, `OptionLegSnapshot` from `../DATA_HUB`.
 *   - Exports: `pickOptionContract`, `inferChainStrikeStep`,
 *              `buildUnavailableOptionPick`.
 *   - State:   Stateless pure functions.
 *
 * Connected Modules:
 *   - Upstream:   `../DATA_HUB`, `BOOSTER_CONFIG.ts`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `OPTION_RISK_PLANNER.ts`, `SETUP_ENGINE.ts`,
 *                 `BOOSTER_CONTROLLER.ts`.
 * ============================================================================
 */

import {
  assessOptionLegLiquidity,
  computeDaysToExpiryIst,
  computeOptionLegMetrics,
  enrichAtmOptionPremium,
  getIndexStrikeStep,
  getTodayIstDateKey,
  resolveUniverseLotSize,
  type OptionChainDeskBundle,
  type OptionLegSnapshot,
} from "../DATA_HUB";
import type { TradeSide } from "../STRATEGIES_LIB";
import type { OptionContractPick } from "./BOOSTER_TYPES";

const NO_BOOK_LIQUIDITY = Object.freeze({
  grade: "no-book" as const,
  spreadPct: null,
  spreadPts: null,
  oi: null,
  executable: false,
});

function round2(value: number | null): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const r = Math.round(value * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function posOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function formatExpiryFromMs(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms + 330 * 60_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function buildUnavailableOptionPick(
  symbol: string,
  direction: TradeSide,
  isIndex: boolean,
  reason: string,
): OptionContractPick {
  return {
    source: "unavailable",
    symbol: symbol.toUpperCase(),
    optionSide: direction === "LONG" ? "CE" : "PE",
    strikeMode: isIndex ? "ITM_1" : "ATM",
    strike: null,
    expiry: null,
    dteDays: null,
    lotSize: resolveUniverseLotSize(symbol),
    ltp: null,
    bid: null,
    ask: null,
    midPrice: null,
    spreadPts: null,
    spreadPct: null,
    oi: null,
    ivPct: null,
    liquidity: NO_BOOK_LIQUIDITY,
    unavailableReason: reason,
  };
}

/**
 * Infers real option strike step from the cached option chain rows (sorted
 * positive strike differences), falling back to verified index strike step.
 */
export function inferChainStrikeStep(
  symbol: string,
  bundle: OptionChainDeskBundle | null,
): number | null {
  const strikes = bundle?.series?.strikes;
  if (strikes && strikes.length >= 2) {
    let minStep = Infinity;
    for (let i = 1; i < strikes.length; i += 1) {
      const diff = strikes[i] - strikes[i - 1];
      if (Number.isFinite(diff) && diff > 0 && diff < minStep) {
        minStep = diff;
      }
    }
    if (Number.isFinite(minStep) && minStep > 0) {
      return minStep;
    }
  }
  return getIndexStrikeStep(symbol);
}

/**
 * Picks the best real live option contract strictly from `OptionChainDeskBundle`
 * (preferred, includes IV & expiry) or `OptionLegSnapshot` (`atmPremiums`).
 */
export function pickOptionContract(params: {
  readonly symbol: string;
  readonly direction: TradeSide;
  readonly isIndex: boolean;
  readonly spotLtp: number;
  readonly bundle: OptionChainDeskBundle | null;
  readonly atmSnapshot: OptionLegSnapshot | null;
  readonly nowMs?: number;
}): OptionContractPick {
  const sym = params.symbol.toUpperCase();
  const optionSide: "CE" | "PE" = params.direction === "LONG" ? "CE" : "PE";
  const strikeMode: "ITM_1" | "ATM" = params.isIndex ? "ITM_1" : "ATM";
  const nowMs = params.nowMs ?? Date.now();
  const universeLot = resolveUniverseLotSize(sym);

  // 1) Preferred: full live OptionChainDeskBundle (real IV, Greeks, spread, lot)
  if (params.bundle) {
    const exec = params.bundle.execution;
    const preferred =
      params.isIndex
        ? optionSide === "CE"
          ? exec.call
          : exec.put
        : optionSide === "CE"
          ? exec.atmCall
          : exec.atmPut;
    const fallback =
      optionSide === "CE"
        ? exec.atmCall ?? exec.call
        : exec.atmPut ?? exec.put;
    const chosen =
      preferred && posOrNull(preferred.leg.ltp) !== null
        ? preferred
        : fallback && posOrNull(fallback.leg.ltp) !== null
          ? fallback
          : preferred ?? fallback;

    if (chosen) {
      const leg = chosen.leg;
      const metrics = computeOptionLegMetrics(leg.ltp, leg.bid, leg.ask, leg.oi);
      const liquidity = assessOptionLegLiquidity(metrics);
      const expiryStr = params.bundle.expiry || null;
      const dteDays = expiryStr ? computeDaysToExpiryIst(expiryStr, getTodayIstDateKey(nowMs)) : null;
      const lotSize = posOrNull(params.bundle.series.lot) ?? universeLot;
      const ltp = posOrNull(leg.ltp);

      return {
        source: "chain-bundle",
        symbol: sym,
        optionSide,
        strikeMode: chosen.mode === "1-itm" ? "ITM_1" : "ATM",
        strike: posOrNull(chosen.strike),
        expiry: expiryStr,
        dteDays,
        lotSize,
        ltp: round2(ltp),
        bid: round2(posOrNull(leg.bid)),
        ask: round2(posOrNull(leg.ask)),
        midPrice: round2(metrics.midPrice),
        spreadPts: round2(metrics.spreadPts),
        spreadPct: round2(metrics.spreadPct),
        oi: leg.oi !== null && Number.isFinite(leg.oi) ? leg.oi : null,
        ivPct: posOrNull(leg.iv) !== null ? round2(leg.iv) : null,
        liquidity,
        unavailableReason:
          ltp === null ? "Selected strike has no live traded premium yet." : null,
      };
    }
  }

  // 2) Secondary: real MARKET_STORE ATM/1-ITM premium snapshot (no IV field)
  if (params.atmSnapshot) {
    const enriched = enrichAtmOptionPremium(params.atmSnapshot, params.spotLtp);
    const useItm =
      params.isIndex &&
      (optionSide === "CE"
        ? posOrNull(enriched.itmCeStrike) !== null &&
          posOrNull(enriched.itmCeLtp) !== null
        : posOrNull(enriched.itmPeStrike) !== null &&
          posOrNull(enriched.itmPeLtp) !== null);

    const strike = useItm
      ? optionSide === "CE"
        ? posOrNull(enriched.itmCeStrike)
        : posOrNull(enriched.itmPeStrike)
      : posOrNull(enriched.strike);

    const legMetrics = useItm
      ? optionSide === "CE"
        ? enriched.metrics?.itmCe
        : enriched.metrics?.itmPe
      : optionSide === "CE"
        ? enriched.metrics?.atmCe
        : enriched.metrics?.atmPe;

    const ltp = posOrNull(legMetrics?.ltp);
    const bid = posOrNull(legMetrics?.bid);
    const ask = posOrNull(legMetrics?.ask);
    const oi =
      typeof legMetrics?.oi === "number" && Number.isFinite(legMetrics.oi)
        ? legMetrics.oi
        : null;

    if (strike !== null) {
      const metrics = legMetrics ?? computeOptionLegMetrics(ltp, bid, ask, oi);
      const liquidity = assessOptionLegLiquidity(metrics);
      const expiryStr = formatExpiryFromMs(enriched.expiry);
      const dteDays = expiryStr ? computeDaysToExpiryIst(expiryStr, getTodayIstDateKey(nowMs)) : null;

      return {
        source: "atm-snapshot",
        symbol: sym,
        optionSide,
        strikeMode: useItm ? "ITM_1" : "ATM",
        strike,
        expiry: expiryStr,
        dteDays,
        lotSize: universeLot,
        ltp: round2(ltp),
        bid: round2(bid),
        ask: round2(ask),
        midPrice: round2(metrics.midPrice),
        spreadPts: round2(metrics.spreadPts),
        spreadPct: round2(metrics.spreadPct),
        oi,
        ivPct: null,
        liquidity,
        unavailableReason:
          ltp === null
            ? "ATM premium snapshot has no live LTP yet."
            : "Live option chain IV not loaded yet — expand Inspector or refresh chain.",
      };
    }
  }

  return buildUnavailableOptionPick(
    sym,
    params.direction,
    params.isIndex,
    "Live option chain / ATM snapshot unavailable for this symbol.",
  );
}
