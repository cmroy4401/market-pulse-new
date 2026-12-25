// server/ENGINE/FLOW_ENGINE.mjs
/**
 * ============================================================================
 * FILE: server/ENGINE/FLOW_ENGINE.mjs — STEP 00 (FILE 08/18)
 * SPOT + OPTION CHAIN SCHEMA-1 ENGINE & SERVER-SIDE GEX / OI WALLS / PCR
 * ============================================================================
 *
 * Single Responsibility:
 *   Download official Upstox NSE/BSE gzip option metadata asynchronously off
 *   the main thread, sweep real Upstox v2 option chains across tracked spot
 *   indices and F&O equities via the shared pooled HTTP client (<= 4 workers,
 *   auth fail-fast, circuit breaker), encode Schema-1 snapshots using
 *   MARKET_FILE, and compute zero-fabrication server-side institutional
 *   analytics (Spot-Shift Dealer GEX & Zero-Gamma Flip, Call/Put OI Walls &
 *   Max Pain, OI/Volume/OI-Change PCR, and Session-Locked Intraday ATM Drift
 *   + Straddle %) with session-aware same-day SWR caching and self-healing
 *   structural-rotation retries.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  server/CONFIG.mjs (CONFIG, getIstDateKey, hasUpstoxToken, isIstMarketSession)
 *              server/INSTRUMENTS_DATA.mjs (TRACKED_INDICES, TRACKED_STOCKS,
 *                getInstrumentCatalogueStatus, isSpotInstrumentKey,
 *                resolveInstrumentSymbol, subscribeCatalogue)
 *              server/UTILS/HTTP_CLIENT.mjs (HttpClientError, fetchBoundedBuffer,
 *                runBoundedPool, upstoxHttpClient)
 *              server/UTILS/CACHE_STORE.mjs (resolveSessionTtlMs)
 *              server/ENGINE/MARKET_FILE.mjs (encodeOptionSeries, validateSchema1Snapshot)
 *   - Exports: computeSeriesAnalytics, createFlowEngine
 *   - State:   Per-instance option-contract master Map, signature-guarded
 *              structural-revision-locked Schema-1 snapshot + O(1) series /
 *              analytics Maps, session-locked open-ATM drift Map, session-
 *              gated 390-slot IST minutes ring buffer, in-flight promises,
 *              and catalogue subscription.
 *
 * Connected Modules:
 *   - Imports: server/CONFIG.mjs, server/INSTRUMENTS_DATA.mjs,
 *              server/UTILS/HTTP_CLIENT.mjs, server/UTILS/CACHE_STORE.mjs,
 *              server/ENGINE/MARKET_FILE.mjs
 *   - Used by: server/ROUTES/MARKET.mjs, server/ROUTES/STATUS.mjs,
 *              server/INDEX.mjs
 * ============================================================================
 */

import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import {
  CONFIG,
  getIstDateKey,
  hasUpstoxToken,
  isIstMarketSession,
} from '../CONFIG.mjs';
import {
  TRACKED_INDICES,
  TRACKED_STOCKS,
  getInstrumentCatalogueStatus,
  isSpotInstrumentKey,
  resolveInstrumentSymbol,
  subscribeCatalogue,
} from '../INSTRUMENTS_DATA.mjs';
import {
  HttpClientError,
  fetchBoundedBuffer,
  runBoundedPool,
  upstoxHttpClient,
} from '../UTILS/HTTP_CLIENT.mjs';
import { resolveSessionTtlMs } from '../UTILS/CACHE_STORE.mjs';
import {
  encodeOptionSeries,
  validateSchema1Snapshot,
} from './MARKET_FILE.mjs';

const gunzipAsync = promisify(gunzip);

const IST_OFFSET_MS = CONFIG.MARKET_SESSION.IST_OFFSET_MINUTES * 60_000;
const MASTER_MAX_GZIP_BYTES = 24 * 1024 * 1024; // 24 MB streaming cap
const CLOSED_FRESH_TTL_MS = 5 * 60_000;
const OPEN_SWR_MAX_STALE_MS = 5 * 60_000;
const CLOSED_SWR_MAX_STALE_MS = 15 * 60_000;
const MAX_MINUTES_HISTORY = 390;
const TOP_WALL_LIMIT = 3;

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
const YEAR_MS = 365 * 24 * 60 * 60_000;
const MIN_TTX_YEARS = 1 / (365 * 24); // 1-hour floor for 0DTE numerical stability
const FLIP_GRID_STEPS = 48;
const FLIP_BISECT_ITERS = 12;
const FLIP_SPOT_BAND_PCT = 0.12;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Priority order for core option indices so benchmark indices always lead sweeps.
 *
 * @type {Readonly<Record<string, number>>}
 */
const INDEX_PRIORITY = Object.freeze({
  NIFTY: 0,
  BANKNIFTY: 1,
  FINNIFTY: 2,
  MIDCPNIFTY: 3,
  SENSEX: 4,
});

/**
 * Runtime guard for plain non-array objects.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Returns IST HHMM string (e.g. "0915") using CONFIG's UTC+05:30 offset.
 *
 * @param {number} [ms]
 * @returns {string}
 */
function hhmmIST(ms = Date.now()) {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safeMs + IST_OFFSET_MS).toISOString().slice(11, 16).replace(':', '');
}

/**
 * Converts unknown input into a finite number or null (never invents zero).
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNum(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Converts unknown input into a strictly positive finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toPositive(value) {
  const n = toNum(value);
  return n !== null && n > 0 ? n : null;
}

/**
 * Converts unknown input into a non-negative finite number or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegative(value) {
  const n = toNum(value);
  return n !== null && n >= 0 ? n : null;
}

/**
 * Converts unknown input into a rounded non-negative integer or null.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function toNonNegativeInt(value) {
  const n = toNonNegative(value);
  return n === null ? null : Math.round(n);
}

/**
 * Rounds a nullable number to 2 decimal places while preserving null.
 *
 * @param {number | null} value
 * @returns {number | null}
 */
function round2(value) {
  return value === null ? null : Math.round(value * 100) / 100;
}

/**
 * Rounds a nullable number to 3 decimal places while preserving null.
 *
 * @param {number | null} value
 * @returns {number | null}
 */
function round3(value) {
  return value === null ? null : Math.round(value * 1_000) / 1_000;
}

/**
 * Normalizes Upstox option IV (percentage e.g. 14.5 or decimal e.g. 0.145)
 * into a bounded decimal volatility [0.01, 5.0] or null.
 *
 * @param {unknown} rawIv
 * @returns {number | null}
 */
function normalizeIvDecimal(rawIv) {
  const n = toPositive(rawIv);
  if (n === null) {
    return null;
  }
  const dec = n > 1 ? n / 100 : n;
  return dec >= 0.01 && dec <= 5.0 ? dec : null;
}

/**
 * Computes annualized time-to-expiry in years until NSE/BSE 15:30 IST close
 * (10:00 UTC) on the expiry date, floored at 1 hour for 0DTE stability.
 *
 * @param {unknown} expiryDateStr
 * @param {number} nowMs
 * @returns {number | null}
 */
function resolveTimeToExpiryYears(expiryDateStr, nowMs) {
  if (typeof expiryDateStr !== 'string' || !ISO_DATE_RE.test(expiryDateStr)) {
    return null;
  }
  const closeUtcMs = Date.parse(`${expiryDateStr}T10:00:00.000Z`);
  if (
    !Number.isFinite(closeUtcMs) ||
    new Date(closeUtcMs).toISOString().slice(0, 10) !== expiryDateStr
  ) {
    return null;
  }
  const remainingMs = closeUtcMs - nowMs;
  if (remainingMs <= 0) {
    return MIN_TTX_YEARS;
  }
  return Math.max(MIN_TTX_YEARS, remainingMs / YEAR_MS);
}

/**
 * Zero-drift Black-Scholes gamma evaluated at hypothetical spot `spotPrice`.
 *
 * @param {number} spotPrice
 * @param {number} strike
 * @param {number} sqrtT
 * @param {number} sigma
 * @returns {number}
 */
function bsGamma(spotPrice, strike, sqrtT, sigma) {
  const denom = sigma * sqrtT;
  if (spotPrice <= 0 || strike <= 0 || denom <= 0) {
    return 0;
  }
  const d1 = (Math.log(spotPrice / strike) + 0.5 * denom * denom) / denom;
  const pdf = INV_SQRT_2PI * Math.exp(-0.5 * d1 * d1);
  return pdf / (spotPrice * denom);
}

/**
 * Solves for the institutional Spot-Shift Zero-Gamma Flip Strike where total
 * dealer NetGEX(S') crosses 0, choosing the root closest to current spot.
 * Uses only real Upstox OI and IV legs; returns null if no crossing exists.
 *
 * @param {Array<{ strike: number, ceOi: number, ceSigma: number | null, peOi: number, peSigma: number | null }>} bsLegs
 * @param {number} spot
 * @param {number} lot
 * @param {number} ttxYears
 * @returns {number | null}
 */
function solveZeroGammaFlip(bsLegs, spot, lot, ttxYears) {
  if (bsLegs.length < 2 || spot <= 0 || lot <= 0 || ttxYears <= 0) {
    return null;
  }

  const minStrike = bsLegs[0].strike;
  const maxStrike = bsLegs[bsLegs.length - 1].strike;
  const lo = Math.max(minStrike, spot * (1 - FLIP_SPOT_BAND_PCT));
  const hi = Math.min(maxStrike, spot * (1 + FLIP_SPOT_BAND_PCT));
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) {
    return null;
  }

  const sqrtT = Math.sqrt(ttxYears);

  /**
   * Evaluates total dealer Net GEX at hypothetical spot level `s`.
   *
   * @param {number} s
   * @returns {number}
   */
  function evalNetGex(s) {
    const scale = lot * s * s * 0.01;
    let total = 0;
    for (const leg of bsLegs) {
      if (leg.ceOi > 0 && leg.ceSigma !== null) {
        total += leg.ceOi * bsGamma(s, leg.strike, sqrtT, leg.ceSigma) * scale;
      }
      if (leg.peOi > 0 && leg.peSigma !== null) {
        total -= leg.peOi * bsGamma(s, leg.strike, sqrtT, leg.peSigma) * scale;
      }
    }
    return total;
  }

  /** @type {number[]} */
  const probes = [];
  const step = (hi - lo) / FLIP_GRID_STEPS;
  for (let i = 0; i <= FLIP_GRID_STEPS; i += 1) {
    probes.push(lo + step * i);
  }
  if (spot > lo && spot < hi) {
    probes.push(spot);
    probes.sort((a, b) => a - b);
  }

  let bestFlip = /** @type {number | null} */ (null);
  let bestDist = Number.POSITIVE_INFINITY;

  let prevS = probes[0];
  let prevVal = evalNetGex(prevS);

  for (let i = 1; i < probes.length; i += 1) {
    const currS = probes[i];
    if (currS <= prevS) {
      continue;
    }
    const currVal = evalNetGex(currS);

    let root = /** @type {number | null} */ (null);
    if (prevVal === 0) {
      root = prevS;
    } else if (currVal === 0) {
      root = currS;
    } else if ((prevVal < 0 && currVal > 0) || (prevVal > 0 && currVal < 0)) {
      let a = prevS;
      let b = currS;
      let fa = prevVal;
      for (let iter = 0; iter < FLIP_BISECT_ITERS; iter += 1) {
        const mid = 0.5 * (a + b);
        const fm = evalNetGex(mid);
        if (fm === 0) {
          a = mid;
          b = mid;
          break;
        }
        if ((fa < 0 && fm > 0) || (fa > 0 && fm < 0)) {
          b = mid;
        } else {
          a = mid;
          fa = fm;
        }
      }
      root = 0.5 * (a + b);
    }

    if (root !== null) {
      const dist = Math.abs(root - spot);
      if (dist < bestDist) {
        bestDist = dist;
        bestFlip = root;
      }
    }

    prevS = currS;
    prevVal = currVal;
  }

  return bestFlip !== null ? round2(bestFlip) : null;
}

/**
 * Builds the active optionable spot universe with Core Indices prioritized first,
 * followed by F&O equities. Strictly excludes India VIX and non-spot keys.
 *
 * @returns {Array<{ symbol: string, name: string, instrumentKey: string, kind: 'index' | 'stock' }>}
 */
function currentUniverse() {
  const indices = TRACKED_INDICES
    .filter((item) => item.symbol !== 'INDIAVIX' && isSpotInstrumentKey(item.instrumentKey))
    .map((item) => ({
      symbol: item.symbol,
      name: item.name,
      instrumentKey: item.instrumentKey,
      kind: /** @type {'index'} */ ('index'),
    }))
    .sort((a, b) => {
      const pa = Object.hasOwn(INDEX_PRIORITY, a.symbol) ? INDEX_PRIORITY[a.symbol] : 99;
      const pb = Object.hasOwn(INDEX_PRIORITY, b.symbol) ? INDEX_PRIORITY[b.symbol] : 99;
      return pa - pb || a.symbol.localeCompare(b.symbol);
    });

  const stocks = TRACKED_STOCKS
    .filter((item) => isSpotInstrumentKey(item.instrumentKey))
    .map((item) => ({
      symbol: item.symbol,
      name: item.name,
      instrumentKey: item.instrumentKey,
      kind: /** @type {'stock'} */ ('stock'),
    }));

  return [...indices, ...stocks];
}

/**
 * Computes a deterministic structural signature across all optionable symbols
 * and their Upstox spot instrument keys so metadata-only catalogue updates
 * never falsely invalidate active builds or option master maps.
 *
 * @returns {string}
 */
function computeUniverseSignature() {
  return currentUniverse()
    .map((item) => `${item.symbol}=${item.instrumentKey.trim().toUpperCase()}`)
    .sort()
    .join('|');
}
/**
 * Computes institutional server-side analytics for one real option chain:
 *   - PCR (OI, Volume, and real OI-Change ratios + raw totals)
 *   - OI Walls (Primary Call Resistance, Put Support, Top-3 Walls & Max Pain)
 *   - Dealer GEX (SpotGamma sign convention: Call GEX >= 0, Put GEX <= 0,
 *     Net GEX = Call + Put, and Spot-Shift BS Zero-Gamma Flip strike using
 *     real Upstox IV + OI with local strike-GEX sign-change fallback).
 *   - Intraday ATM Drift vs session opening ATM + real ATM Straddle % of spot.
 *
 * @param {unknown[]} rows
 * @param {{ s: string, sp: number, atm: number, lot: number, e: string }} series
 * @param {{ openAtm?: number | null, nowMs?: number }} [sessionBaseline]
 */
export function computeSeriesAnalytics(rows, series, sessionBaseline = {}) {
  const spot = toPositive(series?.sp);
  const atm = toPositive(series?.atm);
  const lot = Number.isInteger(series?.lot) && series.lot > 0 ? series.lot : null;

  if (!Array.isArray(rows) || rows.length === 0 || spot === null || atm === null || lot === null) {
    return null;
  }

  /** @type {Array<{ strike: number, ceOi: number, peOi: number, ceOiChg: number | null, peOiChg: number | null, netGex: number | null }>} */
  const strikeProfiles = [];
  /** @type {Array<{ strike: number, ceOi: number, ceSigma: number | null, peOi: number, peSigma: number | null }>} */
  const bsLegs = [];

  let totalCallOi = 0;
  let totalPutOi = 0;
  let totalCallVol = 0;
  let totalPutVol = 0;

  let callOiChgSum = 0;
  let callOiChgCount = 0;
  let putOiChgSum = 0;
  let putOiChgCount = 0;

  let callGexTotal = 0;
  let putGexTotal = 0;
  let realGammaLegs = 0;

  let atmCeLtp = /** @type {number | null} */ (null);
  let atmPeLtp = /** @type {number | null} */ (null);

  const gexScale = lot * spot * spot * 0.01;

  for (const rawRow of rows) {
    if (!isPlainObject(rawRow)) {
      continue;
    }

    const strike = toPositive(rawRow.strike_price);
    if (strike === null) {
      continue;
    }

    const callLeg = isPlainObject(rawRow.call_options) ? rawRow.call_options : null;
    const putLeg = isPlainObject(rawRow.put_options) ? rawRow.put_options : null;
    const callMd = callLeg && isPlainObject(callLeg.market_data) ? callLeg.market_data : null;
    const putMd = putLeg && isPlainObject(putLeg.market_data) ? putLeg.market_data : null;
    const callGreeks = callLeg && isPlainObject(callLeg.option_greeks) ? callLeg.option_greeks : null;
    const putGreeks = putLeg && isPlainObject(putLeg.option_greeks) ? putLeg.option_greeks : null;

    const ceOi = toNonNegativeInt(callMd?.oi) ?? 0;
    const peOi = toNonNegativeInt(putMd?.oi) ?? 0;
    const cePrevOi = toNonNegativeInt(callMd?.prev_oi);
    const pePrevOi = toNonNegativeInt(putMd?.prev_oi);
    const ceVol = toNonNegativeInt(callMd?.volume) ?? 0;
    const peVol = toNonNegativeInt(putMd?.volume) ?? 0;

    totalCallOi += ceOi;
    totalPutOi += peOi;
    totalCallVol += ceVol;
    totalPutVol += peVol;

    let ceOiChg = /** @type {number | null} */ (null);
    if (callMd?.oi !== undefined && callMd?.oi !== null && cePrevOi !== null) {
      ceOiChg = ceOi - cePrevOi;
      callOiChgSum += ceOiChg;
      callOiChgCount += 1;
    }

    let peOiChg = /** @type {number | null} */ (null);
    if (putMd?.oi !== undefined && putMd?.oi !== null && pePrevOi !== null) {
      peOiChg = peOi - pePrevOi;
      putOiChgSum += peOiChg;
      putOiChgCount += 1;
    }

    if (strike === atm) {
      atmCeLtp = toNonNegative(callMd?.ltp);
      atmPeLtp = toNonNegative(putMd?.ltp);
    }

    const ceGamma = toPositive(callGreeks?.gamma);
    const peGamma = toPositive(putGreeks?.gamma);
    const ceSigma = normalizeIvDecimal(callGreeks?.iv);
    const peSigma = normalizeIvDecimal(putGreeks?.iv);
    let strikeNetGex = /** @type {number | null} */ (null);

    if (ceGamma !== null || peGamma !== null) {
      let localGex = 0;
      if (ceGamma !== null && ceOi > 0) {
        const cGex = ceOi * ceGamma * gexScale;
        callGexTotal += cGex;
        localGex += cGex;
        realGammaLegs += 1;
      }
      if (peGamma !== null && peOi > 0) {
        const pGex = -peOi * peGamma * gexScale;
        putGexTotal += pGex;
        localGex += pGex;
        realGammaLegs += 1;
      }
      if (localGex !== 0) {
        strikeNetGex = localGex;
      }
    }

    if ((ceOi > 0 && ceSigma !== null) || (peOi > 0 && peSigma !== null)) {
      bsLegs.push({ strike, ceOi, ceSigma, peOi, peSigma });
    }

    if (ceOi > 0 || peOi > 0 || strikeNetGex !== null) {
      strikeProfiles.push({
        strike,
        ceOi,
        peOi,
        ceOiChg,
        peOiChg,
        netGex: strikeNetGex,
      });
    }
  }

  strikeProfiles.sort((a, b) => a.strike - b.strike);
  bsLegs.sort((a, b) => a.strike - b.strike);

  // 1. OI Walls (Top Call Resistance & Top Put Support)
  const callWalls = strikeProfiles
    .filter((p) => p.ceOi > 0)
    .sort((a, b) => b.ceOi - a.ceOi || a.strike - b.strike)
    .slice(0, TOP_WALL_LIMIT)
    .map((p) => ({ strike: p.strike, oi: p.ceOi, oiChange: p.ceOiChg }));

  const putWalls = strikeProfiles
    .filter((p) => p.peOi > 0)
    .sort((a, b) => b.peOi - a.peOi || b.strike - a.strike)
    .slice(0, TOP_WALL_LIMIT)
    .map((p) => ({ strike: p.strike, oi: p.peOi, oiChange: p.peOiChg }));

  // 2. Exact Expiry Max Pain across active OI strikes (zero guesswork)
  let maxPain = /** @type {number | null} */ (null);
  if (totalCallOi + totalPutOi > 0 && strikeProfiles.length > 0) {
    let minPayout = Number.POSITIVE_INFINITY;
    for (const candidate of strikeProfiles) {
      const k = candidate.strike;
      let payout = 0;
      for (const leg of strikeProfiles) {
        if (leg.ceOi > 0 && k > leg.strike) {
          payout += (k - leg.strike) * leg.ceOi;
        }
        if (leg.peOi > 0 && leg.strike > k) {
          payout += (leg.strike - k) * leg.peOi;
        }
      }
      if (payout < minPayout) {
        minPayout = payout;
        maxPain = k;
      }
    }
  }

  // 3. Dealer GEX & True Spot-Shift Zero-Gamma Flip Strike (real gamma/IV only)
  let netGex = /** @type {number | null} */ (null);
  let callGex = /** @type {number | null} */ (null);
  let putGex = /** @type {number | null} */ (null);
  let flipStrike = /** @type {number | null} */ (null);
  /** @type {'positive-gamma' | 'negative-gamma' | 'neutral' | null} */
  let regime = null;

  if (realGammaLegs > 0) {
    callGex = round2(callGexTotal);
    putGex = round2(putGexTotal);
    netGex = round2(callGexTotal + putGexTotal);
    regime =
      netGex !== null && netGex > 0
        ? 'positive-gamma'
        : netGex !== null && netGex < 0
          ? 'negative-gamma'
          : 'neutral';

    const nowMs =
      typeof sessionBaseline.nowMs === 'number' && Number.isFinite(sessionBaseline.nowMs)
        ? sessionBaseline.nowMs
        : Date.now();
    const ttxYears = resolveTimeToExpiryYears(series.e, nowMs);

    if (bsLegs.length >= 2 && ttxYears !== null) {
      flipStrike = solveZeroGammaFlip(bsLegs, spot, lot, ttxYears);
    } else {
      // Fallback when real gamma exists without IV: nearest local strike-GEX sign crossing.
      const gexPoints = strikeProfiles.filter((p) => p.netGex !== null);
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let i = 1; i < gexPoints.length; i += 1) {
        const prev = gexPoints[i - 1];
        const curr = gexPoints[i];
        const prevG = /** @type {number} */ (prev.netGex);
        const currG = /** @type {number} */ (curr.netGex);
        const crossed =
          (prevG <= 0 && currG >= 0) ||
          (prevG >= 0 && currG <= 0);
        if (crossed && prevG !== currG) {
          const fraction = Math.abs(prevG) / Math.abs(currG - prevG);
          const zeroPoint = prev.strike + (curr.strike - prev.strike) * fraction;
          const dist = Math.abs(zeroPoint - spot);
          if (dist < bestDistance) {
            bestDistance = dist;
            flipStrike = round2(zeroPoint);
          }
        }
      }
    }
  }

  // 4. PCR Metrics (null when denominator is zero or invalid)
  const pcrOi = totalCallOi > 0 ? round3(totalPutOi / totalCallOi) : null;
  const pcrVolume = totalCallVol > 0 ? round3(totalPutVol / totalCallVol) : null;
  const pcrOiChange =
    callOiChgCount > 0 && putOiChgCount > 0 && callOiChgSum > 0 && putOiChgSum >= 0
      ? round3(putOiChgSum / callOiChgSum)
      : null;

  // 5. Intraday ATM Drift & Real ATM Straddle %
  const openAtm = toPositive(sessionBaseline.openAtm) ?? atm;
  const driftPts = round2(atm - openAtm);
  const straddlePremium =
    atmCeLtp !== null && atmPeLtp !== null && atmCeLtp > 0 && atmPeLtp > 0
      ? round2(atmCeLtp + atmPeLtp)
      : null;
  const straddlePct =
    straddlePremium !== null ? round2((straddlePremium / spot) * 100) : null;

  return {
    symbol: series.s,
    expiry: series.e,
    spot,
    pcr: {
      oi: pcrOi,
      volume: pcrVolume,
      oiChange: pcrOiChange,
      totalCallOi,
      totalPutOi,
      totalCallVolume: totalCallVol,
      totalPutVolume: totalPutVol,
      callOiChange: callOiChgCount > 0 ? callOiChgSum : null,
      putOiChange: putOiChgCount > 0 ? putOiChgSum : null,
    },
    oiWalls: {
      callWall: callWalls[0]?.strike ?? null,
      callWallOi: callWalls[0]?.oi ?? null,
      putWall: putWalls[0]?.strike ?? null,
      putWallOi: putWalls[0]?.oi ?? null,
      maxPain,
      topCallStrikes: callWalls,
      topPutStrikes: putWalls,
    },
    gex: {
      netGex,
      callGex,
      putGex,
      flipStrike,
      regime,
    },
    atmDrift: {
      openAtm,
      currentAtm: atm,
      driftPts,
      straddlePremium,
      straddlePct,
    },
  };
}

/**
 * Creates one isolated Flow Engine instance backed by the shared Upstox HTTP
 * client, bounded 4-worker concurrency pool, and Schema-1 encoder.
 *
 * @param {{
 *   getQuoteCache?: () => Map<string, unknown>,
 *   httpClient?: typeof upstoxHttpClient
 * }} [options]
 */
export function createFlowEngine({
  getQuoteCache,
  httpClient = upstoxHttpClient,
} = {}) {
  /** @type {Map<string, Map<string, number | null>>} */
  let master = new Map();
  let lastUniverseSignature = computeUniverseSignature();
  let structuralRevision = 0;
  let masterStructuralRevision = -1;
  let marketStructuralRevision = -1;
  let masterDay = '';
  let masterAt = 0;

  /** @type {Promise<void> | null} */
  let refreshPromise = null;

  /** @type {Record<string, unknown> | null} */
  let cachedMarket = null;
  /** @type {Map<string, Record<string, unknown>>} */
  let cachedSeriesBySymbol = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  let cachedAnalyticsBySymbol = new Map();
  let marketAt = 0;
  /** @type {Promise<Record<string, unknown>> | null} */
  let marketBuilding = null;

  // Session-gated intraday minutes ring buffer & session-locked open-ATM tracker.
  let sessionDay = '';
  /** @type {Array<[string, number]>} */
  let minutesHistory = [];
  /** @type {Map<string, { atm: number, lockedInSession: boolean }>} */
  const openAtmBySymbol = new Map();

  let destroyed = false;

  let lastStatus = {
    ready: false,
    error: /** @type {string | null} */ (null),
    refreshedAt: /** @type {number | null} */ (null),
    mapped: 0,
    lastMarketAt: /** @type {number | null} */ (null),
    lastBuildDurationMs: /** @type {number | null} */ (null),
    lastSeriesCount: 0,
    lastAnalyticsCount: 0,
    lastMissingCount: 0,
  };

  /**
   * Resets daily intraday baselines whenever the IST calendar date rolls over.
   *
   * @param {string} date
   */
  function ensureSessionDay(date) {
    if (date !== sessionDay) {
      sessionDay = date;
      minutesHistory = [];
      openAtmBySymbol.clear();
    }
  }

  /**
   * Invalidates cached market snapshot whenever tracked symbols structurally rotate.
   */
  function invalidateSnapshot() {
    cachedMarket = null;
    cachedSeriesBySymbol = new Map();
    cachedAnalyticsBySymbol = new Map();
    marketAt = 0;
    marketStructuralRevision = -1;
  }

  // Signature-verified structural guard: metadata-only updates (lotSize / sector
  // backfill) leave active builds and option master intact with zero abort noise.
  const unsubscribeCatalogue = subscribeCatalogue(() => {
    if (destroyed) {
      return;
    }
    const nextSignature = computeUniverseSignature();
    if (nextSignature === lastUniverseSignature) {
      return;
    }

    lastUniverseSignature = nextSignature;
    structuralRevision += 1;
    invalidateSnapshot();
    masterStructuralRevision = -1;
  });

  /**
   * Executes one async gzip master download & indexing pass, retrying once
   * cleanly if a real structural F&O universe rotation landed mid-download.
   *
   * @param {number} attempt
   * @returns {Promise<void>}
   */
  async function loadMasterAttempt(attempt = 0) {
    if (destroyed) {
      throw new Error('Flow engine destroyed');
    }

    const today = getIstDateKey();
    const targetStructRev = structuralRevision;
    const universe = currentUniverse();
    const wanted = new Map(
      universe.map((item) => [item.instrumentKey.toUpperCase(), item.symbol])
    );
    /** @type {Map<string, Map<string, number | null>>} */
    const next = new Map();

    const urls = CONFIG.UPSTOX.INSTRUMENTS_URLS;
    if (!Array.isArray(urls) || urls.length === 0) {
      throw new Error('Instrument master URLs missing');
    }

    for (const url of urls) {
      if (destroyed) {
        throw new Error('Flow engine destroyed');
      }

      const { buffer } = await fetchBoundedBuffer(url, {
        timeoutMs: CONFIG.UPSTOX.INSTRUMENTS_DOWNLOAD_TIMEOUT_MS,
        maxBytes: MASTER_MAX_GZIP_BYTES,
      });

      const decompressed = await gunzipAsync(buffer);
      const rows = JSON.parse(decompressed.toString('utf8'));
      if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error('Instrument master archive is empty or invalid');
      }

      for (const raw of rows) {
        if (!isPlainObject(raw)) {
          continue;
        }
        if (raw.segment !== 'NSE_FO' && raw.segment !== 'BSE_FO') {
          continue;
        }

        const instrumentType =
          typeof raw.instrument_type === 'string'
            ? raw.instrument_type.trim().toUpperCase()
            : '';
        if (instrumentType !== 'CE' && instrumentType !== 'PE') {
          continue;
        }

        const key =
          typeof raw.underlying_key === 'string'
            ? raw.underlying_key.trim().toUpperCase()
            : '';
        const symbol = wanted.get(key);
        const expiryMs = toPositive(raw.expiry);
        const lot = toPositive(raw.lot_size);

        if (!symbol || expiryMs === null || lot === null || !Number.isInteger(lot)) {
          continue;
        }

        const expiry = getIstDateKey(expiryMs);
        if (expiry < today) {
          continue;
        }

        let held = next.get(symbol);
        if (!held) {
          held = new Map();
          next.set(symbol, held);
        }

        const prior = held.get(expiry);
        if (prior === undefined) {
          held.set(expiry, lot);
        } else if (prior !== lot) {
          held.set(expiry, null);
        }
      }
    }

    if (next.size === 0) {
      throw new Error('No matching current option contracts found');
    }

    if (structuralRevision !== targetStructRev) {
      if (attempt < 1 && !destroyed) {
        return loadMasterAttempt(attempt + 1);
      }
      throw new Error('Catalogue changed during master refresh');
    }

    master = next;
    masterStructuralRevision = targetStructRev;
    masterDay = today;
    masterAt = Date.now();
    invalidateSnapshot();

    lastStatus = {
      ...lastStatus,
      ready: true,
      error: null,
      refreshedAt: masterAt,
      mapped: master.size,
    };
  }

  /**
   * Downloads official public NSE/BSE gzip instrument masters (streaming
   * byte-capped, decompressed asynchronously) and indexes active CE/PE expiry
   * & lot-size metadata. Conflicting lot sizes are marked null (never guessed).
   *
   * @param {boolean} [force]
   * @returns {Promise<void>}
   */
  async function refreshMaster(force = false) {
    const today = getIstDateKey();
    const targetStructRev = structuralRevision;
    const ttlMs = CONFIG.TIMERS.INSTRUMENT_MASTER_TTL_MS;

    const masterIsFresh =
      masterStructuralRevision === targetStructRev &&
      masterDay === today &&
      master.size > 0 &&
      Date.now() - masterAt < ttlMs;

    if (!force && masterIsFresh) {
      return;
    }

    if (refreshPromise) {
      return refreshPromise;
    }

    refreshPromise = loadMasterAttempt(0)
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        lastStatus = {
          ...lastStatus,
          ready: false,
          error: message,
          refreshedAt: masterAt || null,
          mapped: master.size,
        };
        throw new Error(`Option instrument master unavailable: ${message}`);
      })
      .finally(() => {
        refreshPromise = null;
      });

    return refreshPromise;
  }
  /**
   * Fetches one real option chain via the shared pooled Upstox HTTP client.
   *
   * @param {{ instrumentKey: string }} underlying
   * @param {string} expiry
   * @returns {Promise<unknown[]>}
   */
  async function fetchChain(underlying, expiry) {
    const reqPath =
      `${CONFIG.UPSTOX.ENDPOINTS.OPTION_CHAIN}` +
      `?instrument_key=${encodeURIComponent(underlying.instrumentKey)}` +
      `&expiry_date=${encodeURIComponent(expiry)}`;
    const data = await httpClient.get(reqPath);
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error('Empty option chain');
    }
    return data;
  }

  /**
   * Appends or updates the bounded IST minute bucket ring buffer ONLY during
   * active IST market trading sessions (prevents midnight / off-market buckets).
   *
   * @param {string} date
   * @param {number} now
   * @returns {Array<[string, number]>}
   */
  function recordMinuteStamp(date, now) {
    ensureSessionDay(date);

    if (isIstMarketSession(now)) {
      const hhmm = hhmmIST(now);
      const last = minutesHistory[minutesHistory.length - 1];
      if (last && last[0] === hhmm) {
        last[1] = now;
      } else {
        minutesHistory.push([hhmm, now]);
        if (minutesHistory.length > MAX_MINUTES_HISTORY) {
          minutesHistory.shift();
        }
      }
    }

    return minutesHistory.map((pair) => [pair[0], pair[1]]);
  }

  /**
   * Resolves the session-locked opening ATM strike for intraday drift tracking.
   * Pre-market builds keep a provisional ATM; the first live-session build
   * locks the true opening ATM for the remainder of the IST trading day.
   *
   * @param {string} symbol
   * @param {number} currentAtm
   * @param {boolean} marketOpen
   * @returns {number}
   */
  function resolveSessionOpenAtm(symbol, currentAtm, marketOpen) {
    const existing = openAtmBySymbol.get(symbol);
    if (!existing) {
      openAtmBySymbol.set(symbol, {
        atm: currentAtm,
        lockedInSession: marketOpen,
      });
      return currentAtm;
    }

    if (!existing.lockedInSession) {
      existing.atm = currentAtm;
      if (marketOpen) {
        existing.lockedInSession = true;
      }
    }

    return existing.atm;
  }

  /**
   * Executes one full Schema-1 option-chain sweep, retrying once cleanly if a
   * structural F&O catalogue rotation landed during master refresh or sweep.
   *
   * @param {number} attempt
   * @returns {Promise<Record<string, unknown>>}
   */
  async function executeMarketBuild(attempt = 0) {
    const startedAt = Date.now();
    const targetStructRev = structuralRevision;

    if (!hasUpstoxToken()) {
      const authErr = new HttpClientError('UPSTOX_ACCESS_TOKEN is not configured.', {
        status: 401,
        code: 'NO_TOKEN',
        isAuthError: true,
      });
      lastStatus = { ...lastStatus, error: authErr.message };
      throw authErr;
    }

    try {
      await refreshMaster();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (
        attempt < 1 &&
        !destroyed &&
        (structuralRevision !== targetStructRev || message.includes('Catalogue changed'))
      ) {
        return executeMarketBuild(attempt + 1);
      }
      throw err;
    }

    if (structuralRevision !== targetStructRev) {
      if (attempt < 1 && !destroyed) {
        return executeMarketBuild(attempt + 1);
      }
      throw new Error('Catalogue changed during market build');
    }

    const now = Date.now();
    const date = getIstDateKey(now);
    const marketOpen = isIstMarketSession(now);
    ensureSessionDay(date);

    const universe = currentUniverse();
    const quotes = typeof getQuoteCache === 'function' ? getQuoteCache() : new Map();

    /** @type {Array<{ underlying: (typeof universe)[number], nearestExpiry: string, lot: number }>} */
    const tasks = [];
    /** @type {Record<string, string[]>} */
    const ladders = {};
    /** @type {string[]} */
    const failures = [];

    for (const underlying of universe) {
      const held = master.get(underlying.symbol);
      /** @type {string[]} */
      const expiries = [];
      if (held) {
        for (const [exp, lotVal] of held.entries()) {
          if (exp >= date && typeof lotVal === 'number' && lotVal > 0) {
            expiries.push(exp);
          }
        }
        expiries.sort();
      }

      if (expiries.length === 0) {
        failures.push(underlying.symbol);
        continue;
      }

      ladders[underlying.symbol] = expiries;
      const nearestExpiry = expiries[0];
      const lot = held ? held.get(nearestExpiry) : null;

      if (typeof lot !== 'number' || lot <= 0) {
        failures.push(underlying.symbol);
        continue;
      }

      tasks.push({ underlying, nearestExpiry, lot });
    }

    let poolResults;
    try {
      poolResults = await runBoundedPool(
        tasks,
        async (task) => {
          if (destroyed) {
            throw new Error('Flow engine destroyed');
          }
          const rows = await fetchChain(task.underlying, task.nearestExpiry);
          const quote = quotes instanceof Map ? quotes.get(task.underlying.symbol) : undefined;
          const legNow = Date.now();
          const encoded = encodeOptionSeries(
            task.underlying,
            task.nearestExpiry,
            task.lot,
            rows,
            quote,
            legNow
          );

          if (!encoded) {
            return null;
          }

          const openAtm = resolveSessionOpenAtm(encoded.s, encoded.atm, marketOpen);
          const analytics = computeSeriesAnalytics(rows, encoded, {
            openAtm,
            nowMs: legNow,
          });

          return { encoded, analytics };
        },
        {
          concurrency: CONFIG.UPSTOX.MAX_WORKERS,
          stopOnAuthError: true,
        }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      lastStatus = { ...lastStatus, error: message };
      throw err;
    }

    if (structuralRevision !== targetStructRev) {
      if (attempt < 1 && !destroyed) {
        return executeMarketBuild(attempt + 1);
      }
      throw new Error('Catalogue changed during market build');
    }

    /** @type {Array<Record<string, unknown>>} */
    const series = [];
    /** @type {Record<string, Record<string, unknown>>} */
    const analyticsByObj = {};

    for (let i = 0; i < poolResults.length; i += 1) {
      const outcome = poolResults[i];
      const sym = tasks[i].underlying.symbol;

      if (!outcome || !outcome.ok || !outcome.value) {
        failures.push(sym);
        continue;
      }

      series.push(outcome.value.encoded);
      if (outcome.value.analytics) {
        analyticsByObj[sym] = outcome.value.analytics;
      }
    }

    if (series.length === 0) {
      const errMsg = 'No real option-chain data available';
      lastStatus = {
        ...lastStatus,
        error: errMsg,
        lastMissingCount: failures.length,
        lastBuildDurationMs: Date.now() - startedAt,
      };
      throw new Error(errMsg);
    }

    series.sort((a, b) => String(a.s).localeCompare(String(b.s)));

    /** @type {Map<string, Record<string, unknown>>} */
    const nextSeriesMap = new Map();
    for (const item of series) {
      if (typeof item.s === 'string') {
        nextSeriesMap.set(item.s, item);
      }
    }

    /** @type {Map<string, Record<string, unknown>>} */
    const nextAnalyticsMap = new Map(Object.entries(analyticsByObj));
    const minutes = recordMinuteStamp(date, now);

    const snapshot = {
      schema: 1,
      t: now,
      date,
      series,
      analytics: analyticsByObj,
      minutes,
      ladders,
      status: failures.length > 0 ? 'partial' : 'complete',
      missingCount: failures.length,
    };

    if (!validateSchema1Snapshot(snapshot)) {
      throw new Error('Generated Schema-1 market snapshot failed structural validation.');
    }

    if (destroyed) {
      throw new Error('Flow engine destroyed during market snapshot build.');
    }

    cachedMarket = snapshot;
    cachedSeriesBySymbol = nextSeriesMap;
    cachedAnalyticsBySymbol = nextAnalyticsMap;
    marketAt = Date.now();
    marketStructuralRevision = targetStructRev;

    lastStatus = {
      ...lastStatus,
      ready: true,
      error: null,
      lastMarketAt: marketAt,
      lastBuildDurationMs: marketAt - startedAt,
      lastSeriesCount: series.length,
      lastAnalyticsCount: nextAnalyticsMap.size,
      lastMissingCount: failures.length,
    };

    return snapshot;
  }

  /**
   * Singleflight wrapper for Schema-1 option-chain sweeps.
   *
   * @returns {Promise<Record<string, unknown>>}
   */
  async function buildMarket() {
    if (marketBuilding) {
      return marketBuilding;
    }

    marketBuilding = executeMarketBuild(0).finally(() => {
      marketBuilding = null;
    });

    return marketBuilding;
  }

  /**
   * Initializes the option-contract master archive.
   */
  async function init() {
    return refreshMaster();
  }

  /**
   * Returns a fresh same-day Schema-1 snapshot, serves session-aware same-day
   * SWR while refreshing in the background (prevents Render 30s timeouts),
   * or awaits a full build when cold.
   *
   * @param {{ force?: boolean }} [options]
   * @returns {Promise<Record<string, unknown>>}
   */
  async function getMarket({ force = false } = {}) {
    const now = Date.now();
    const today = getIstDateKey(now);

    const freshTtlMs = resolveSessionTtlMs({
      openTtlMs: CONFIG.CACHE.MARKET_CHAIN_TTL_MS,
      closedTtlMs: CLOSED_FRESH_TTL_MS,
      now,
    });
    const swrMaxStaleMs = isIstMarketSession(now)
      ? OPEN_SWR_MAX_STALE_MS
      : CLOSED_SWR_MAX_STALE_MS;

    const sameDayValid =
      cachedMarket !== null &&
      cachedMarket.date === today &&
      marketStructuralRevision === structuralRevision;

    if (!force && sameDayValid) {
      const ageMs = now - marketAt;
      if (ageMs < freshTtlMs) {
        return cachedMarket;
      }

      if (ageMs < swrMaxStaleMs) {
        const circuit = httpClient.getDiagnostics().circuit;
        if (!marketBuilding && circuit.state !== 'OPEN') {
          void buildMarket().catch(() => {
            // Background SWR failure is captured in lastStatus; keep serving valid same-day cache.
          });
        }
        return cachedMarket;
      }
    }

    return buildMarket();
  }

  /**
   * O(1) lookup for a single underlying's latest same-day Schema-1 series.
   *
   * @param {string} symbol
   * @returns {Record<string, unknown> | null}
   */
  function getSeries(symbol) {
    if (!cachedMarket || cachedMarket.date !== getIstDateKey()) {
      return null;
    }
    const resolved =
      resolveInstrumentSymbol(symbol) || String(symbol || '').trim().toUpperCase();
    return cachedSeriesBySymbol.get(resolved) ?? null;
  }

  /**
   * O(1) lookup for a single underlying's server-side GEX / OI Walls / PCR / ATM Drift.
   *
   * @param {string} symbol
   * @returns {Record<string, unknown> | null}
   */
  function getAnalytics(symbol) {
    if (!cachedMarket || cachedMarket.date !== getIstDateKey()) {
      return null;
    }
    const resolved =
      resolveInstrumentSymbol(symbol) || String(symbol || '').trim().toUpperCase();
    return cachedAnalyticsBySymbol.get(resolved) ?? null;
  }

  /**
   * Returns a shallow copy of all same-day symbol analytics.
   *
   * @returns {Record<string, Record<string, unknown>>}
   */
  function getAllAnalytics() {
    if (!cachedMarket || cachedMarket.date !== getIstDateKey()) {
      return {};
    }
    return Object.fromEntries(cachedAnalyticsBySymbol);
  }

  /**
   * Returns a shallow copy of the current same-day expiry ladders map.
   *
   * @returns {Record<string, string[]>}
   */
  function getLadders() {
    if (!cachedMarket || cachedMarket.date !== getIstDateKey()) {
      return {};
    }
    const raw = cachedMarket.ladders;
    return isPlainObject(raw) ? /** @type {Record<string, string[]>} */ ({ ...raw }) : {};
  }

  /**
   * Returns factual Flow Engine & circuit diagnostics for /api/status.
   */
  function getStatus() {
    const circuit = httpClient.getDiagnostics().circuit;
    return {
      ...lastStatus,
      catalogueRevision: getInstrumentCatalogueStatus().revision,
      circuitState: circuit.state,
      circuitOpenUntil: circuit.openUntil,
      building: marketBuilding !== null,
    };
  }

  /**
   * Releases catalogue subscriptions and in-memory structures on shutdown.
   */
  function destroy() {
    destroyed = true;
    unsubscribeCatalogue();
    invalidateSnapshot();
    master.clear();
    minutesHistory = [];
    openAtmBySymbol.clear();
  }

  return {
    init,
    getMarket,
    refreshMaster,
    getSeries,
    getAnalytics,
    getAllAnalytics,
    getLadders,
    getStatus,
    invalidateSnapshot,
    destroy,
  };
}
