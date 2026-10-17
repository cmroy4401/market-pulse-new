/**
 * NovaQuant V6.9 — Price Pilot style chart
 * Matches: step trail, Sell/Buy Liquidity, POI, CHoCH/BOS, Z1-Z3, RISK/BASE, Phase End, HUD
 * Data: Upstox live candles
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMarketStore } from "../store/useMarketStore";
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from "../data/instruments";

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

type StructLabel = {
  idx: number;
  kind: "CHoCH" | "BOS" | "HH" | "LH" | "HL" | "LL" | "Phase End" | "EARs" | "BEARs";
  price: number;
  bull: boolean;
};

function resolveInstrumentKey(symbol: string, name?: string): string {
  const clean = (symbol || "")
    .toUpperCase()
    .trim()
    .replace(/^(NSE|BSE):/, "")
    .replace(/^NSE_EQ\|/, "")
    .replace(/^NSE_INDEX\|/, "")
    .replace(/^BSE_INDEX\|/, "")
    .replace(/\s+/g, " ")
    .trim();
  const compact = clean.replace(/\s+/g, "");

  const INDEX_KEYS: Record<string, string> = {
    NIFTY: "NSE_INDEX|Nifty 50",
    NIFTY50: "NSE_INDEX|Nifty 50",
    "NIFTY 50": "NSE_INDEX|Nifty 50",
    BANKNIFTY: "NSE_INDEX|Nifty Bank",
    "BANK NIFTY": "NSE_INDEX|Nifty Bank",
    FINNIFTY: "NSE_INDEX|Nifty Fin Service",
    MIDCPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
    MIDCAPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
    SENSEX: "BSE_INDEX|SENSEX",
    INDIAVIX: "NSE_INDEX|India VIX",
    "INDIA VIX": "NSE_INDEX|India VIX",
  };
  if (INDEX_KEYS[clean] || INDEX_KEYS[compact]) {
    return INDEX_KEYS[clean] || INDEX_KEYS[compact];
  }

  const all = [
    ...(TRACKED_INDICES || []),
    ...(TRACKED_SECTOR_INDICES || []),
    ...(TRACKED_STOCKS || []),
  ];
  const found = all.find((x: any) => {
    const sym = (x.symbol || "").toUpperCase();
    const nm = (x.name || "").toUpperCase();
    const symC = sym.replace(/[-\s]/g, "");
    const compactC = compact.replace(/[-\s]/g, "");
    return (
      sym === compact ||
      sym === clean ||
      symC === compactC ||
      nm === (name || "").toUpperCase() ||
      nm === clean
    );
  });
  if (found?.instrumentKey) return found.instrumentKey;

  // Equity keys on Upstox are ISIN-based; symbol-only often returns empty
  return `NSE_EQ|${compact}`;
}

function aggregateCandles(raw: Candle[], factor: number): Candle[] {
  if (factor <= 1) return raw;
  const out: Candle[] = [];
  for (let i = 0; i < raw.length; i += factor) {
    const slice = raw.slice(i, i + factor);
    if (!slice.length) continue;
    out.push({
      t: slice[0].t,
      o: slice[0].o,
      h: Math.max(...slice.map((c) => c.h)),
      l: Math.min(...slice.map((c) => c.l)),
      c: slice[slice.length - 1].c,
      v: slice.reduce((a, c) => a + c.v, 0),
    });
  }
  return out;
}

function rsiWilder(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0,
    losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }
  const ag = gains / period;
  const al = losses / period;
  if (al === 0) return 100;
  return Math.round((100 - 100 / (1 + ag / al)) * 10) / 10;
}

/** Supertrend-like step ribbon (staircase hugging highs/lows) */
function computeStepTrail(candles: Candle[]) {
  if (candles.length < 5) return { vals: [] as number[], dir: [] as ("bull" | "bear")[] };
  const atrPeriod = 10;
  const mult = 1.8;
  const vals: number[] = [];
  const dir: ("bull" | "bear")[] = [];
  let atr = 0;
  for (let i = 1; i < Math.min(atrPeriod + 1, candles.length); i++) {
    atr += Math.max(
      candles[i].h - candles[i].l,
      Math.abs(candles[i].h - candles[i - 1].c),
      Math.abs(candles[i].l - candles[i - 1].c)
    );
  }
  atr = atr / atrPeriod || candles[0].c * 0.002;
  let upper = candles[0].h + mult * atr;
  let lower = candles[0].l - mult * atr;
  let trend: "bull" | "bear" = "bull";

  for (let i = 0; i < candles.length; i++) {
    const k = candles[i];
    if (i > 0) {
      const tr = Math.max(
        k.h - k.l,
        Math.abs(k.h - candles[i - 1].c),
        Math.abs(k.l - candles[i - 1].c)
      );
      atr = atr * 0.9 + tr * 0.1;
    }
    const mid = (k.h + k.l) / 2;
    let newUpper = mid + mult * atr;
    let newLower = mid - mult * atr;
    if (trend === "bull") {
      newLower = Math.max(newLower, lower);
      if (k.c < newLower) {
        trend = "bear";
        newUpper = mid + mult * atr;
      }
    } else {
      newUpper = Math.min(newUpper, upper);
      if (k.c > newUpper) {
        trend = "bull";
        newLower = mid - mult * atr;
      }
    }
    upper = newUpper;
    lower = newLower;
    vals.push(trend === "bull" ? lower : upper);
    dir.push(trend);
  }
  return { vals, dir };
}

/** Structure: proper HH / LH / HL / LL + BOS / CHoCH */
function detectStructure(candles: Candle[]): StructLabel[] {
  const labels: StructLabel[] = [];
  if (candles.length < 15) return labels;

  // 1) Pivot swings (wider window = cleaner structure)
  const w = 3;
  const swingH: { i: number; p: number }[] = [];
  const swingL: { i: number; p: number }[] = [];
  for (let i = w; i < candles.length - w; i++) {
    let isH = true;
    let isL = true;
    for (let j = 1; j <= w; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h <= candles[i + j].h) isH = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l >= candles[i + j].l) isL = false;
    }
    if (isH) swingH.push({ i, p: candles[i].h });
    if (isL) swingL.push({ i, p: candles[i].l });
  }

  // 2) De-noise: min bars between same-type swings + min price gap
  const minGapBars = 4;
  const avgRange =
    candles.slice(-30).reduce((a, c) => a + (c.h - c.l), 0) / Math.min(30, candles.length) ||
    candles[0].c * 0.001;
  const minGapPx = avgRange * 0.35;

  const clean = (arr: { i: number; p: number }[]) => {
    const out: { i: number; p: number }[] = [];
    for (const s of arr) {
      const prev = out[out.length - 1];
      if (!prev) {
        out.push(s);
        continue;
      }
      if (s.i - prev.i < minGapBars) {
        // keep more extreme
        if (Math.abs(s.p - prev.p) < minGapPx) continue;
        // replace if further extreme for highs/lows handled by caller order
        if (s.i - prev.i < minGapBars) {
          out[out.length - 1] = s;
          continue;
        }
      }
      if (Math.abs(s.p - prev.p) < minGapPx * 0.5) continue;
      out.push(s);
    }
    return out;
  };

  const highs = clean(swingH);
  const lows = clean(swingL);

  // 3) Classify HH / LH on successive swing highs
  for (let s = 1; s < highs.length; s++) {
    const prev = highs[s - 1];
    const cur = highs[s];
    if (cur.p > prev.p) {
      labels.push({ idx: cur.i, kind: "HH", price: cur.p, bull: true });
    } else if (cur.p < prev.p) {
      labels.push({ idx: cur.i, kind: "LH", price: cur.p, bull: false });
    }
  }

  // 4) Classify HL / LL on successive swing lows
  for (let s = 1; s < lows.length; s++) {
    const prev = lows[s - 1];
    const cur = lows[s];
    if (cur.p > prev.p) {
      labels.push({ idx: cur.i, kind: "HL", price: cur.p, bull: true });
    } else if (cur.p < prev.p) {
      labels.push({ idx: cur.i, kind: "LL", price: cur.p, bull: false });
    }
  }

  // 5) BOS / CHoCH — break of prior opposite swing with candle close
  // Track last confirmed swing high/low and structure bias
  let lastSH = highs[0];
  let lastSL = lows[0];
  let bias: "bull" | "bear" | null = null;

  const events: { i: number; kind: "BOS" | "CHoCH"; bull: boolean; price: number }[] = [];

  // walk candles after first swings
  const startI = Math.min(lastSH?.i ?? 10, lastSL?.i ?? 10) + 1;
  for (let i = startI; i < candles.length; i++) {
    // update swing references when we pass a pivot index
    for (const h of highs) {
      if (h.i === i) lastSH = h;
    }
    for (const l of lows) {
      if (l.i === i) lastSL = l;
    }

    const c = candles[i];
    if (!lastSH || !lastSL) continue;

    // Break above last swing high
    if (c.c > lastSH.p && c.o <= lastSH.p + avgRange * 0.1) {
      // find if this SH was already broken
      const already = events.some((e) => e.i === i);
      if (!already) {
        if (bias === "bear") {
          events.push({ i, kind: "CHoCH", bull: true, price: lastSH.p });
        } else {
          events.push({ i, kind: "BOS", bull: true, price: lastSH.p });
        }
        bias = "bull";
      }
    }
    // Break below last swing low
    if (c.c < lastSL.p && c.o >= lastSL.p - avgRange * 0.1) {
      const already = events.some((e) => e.i === i);
      if (!already) {
        if (bias === "bull") {
          events.push({ i, kind: "CHoCH", bull: false, price: lastSL.p });
        } else {
          events.push({ i, kind: "BOS", bull: false, price: lastSL.p });
        }
        bias = "bear";
      }
    }
  }

  // keep last few BOS/CHoCH only (avoid clutter)
  for (const e of events.slice(-6)) {
    labels.push({ idx: e.i, kind: e.kind, price: e.price, bull: e.bull });
  }

  // Phase End on last trail flip
  const trail = computeStepTrail(candles);
  if (trail.dir.length > 20) {
    const lastDir = trail.dir[trail.dir.length - 1];
    for (let i = trail.dir.length - 2; i >= 5; i--) {
      if (trail.dir[i] !== lastDir) {
        labels.push({
          idx: i,
          kind: "Phase End",
          price: candles[i].c,
          bull: lastDir === "bull",
        });
        break;
      }
    }
  }

  // EARs / BEARs at last CHoCH
  const chochs = labels.filter((l) => l.kind === "CHoCH");
  const lastC = chochs[chochs.length - 1];
  if (lastC) {
    labels.push({
      idx: lastC.idx,
      kind: lastC.bull ? "EARs" : "BEARs",
      price: lastC.price,
      bull: lastC.bull,
    });
  }

  // Prefer recent structure labels (last ~25 bars + all HH/HL/LH/LL in view but cap)
  const structureMarks = labels.filter((l) =>
    ["HH", "LH", "HL", "LL"].includes(l.kind)
  );
  const others = labels.filter((l) => !["HH", "LH", "HL", "LL"].includes(l.kind));
  // keep all structure in last 40% of chart + spaced older ones
  const cut = Math.floor(candles.length * 0.35);
  const recentStruct = structureMarks.filter((l) => l.idx >= cut);
  const olderStruct = structureMarks.filter((l) => l.idx < cut).slice(-4);
  return [...olderStruct, ...recentStruct, ...others.slice(-8)];
}

function liquidityZones(candles: Candle[]) {
  if (candles.length < 15) return { sells: [] as any[], buys: [] as any[] };
  const n = candles.length;
  const sells: { top: number; bot: number; start: number }[] = [];
  const buys: { top: number; bot: number; start: number }[] = [];
  // top equal highs clusters
  const highs = candles.map((c) => c.h);
  const lows = candles.map((c) => c.l);
  const rng = Math.max(...highs) - Math.min(...lows) || 1;

  // scan for equal high zones
  for (let i = 8; i < n - 3; i++) {
    let matches = 0;
    for (let j = Math.max(0, i - 12); j < i; j++) {
      if (Math.abs(candles[j].h - candles[i].h) < rng * 0.004) matches++;
    }
    if (matches >= 2 && candles[i].h > candles[n - 1].c) {
      const top = candles[i].h;
      sells.push({ top, bot: top - rng * 0.012, start: Math.max(0, i - 6) });
      if (sells.length >= 2) break;
    }
  }
  for (let i = 8; i < n - 3; i++) {
    let matches = 0;
    for (let j = Math.max(0, i - 12); j < i; j++) {
      if (Math.abs(candles[j].l - candles[i].l) < rng * 0.004) matches++;
    }
    if (matches >= 2 && candles[i].l < candles[n - 1].c) {
      const bot = candles[i].l;
      buys.push({ bot, top: bot + rng * 0.012, start: Math.max(0, i - 6) });
      if (buys.length >= 2) break;
    }
  }
  // fallback single zones from swing high/low
  if (!sells.length) {
    let hi = 0,
      hiI = 0;
    for (let i = Math.floor(n * 0.25); i < n - 2; i++) {
      if (candles[i].h > hi) {
        hi = candles[i].h;
        hiI = i;
      }
    }
    sells.push({ top: hi, bot: hi - rng * 0.01, start: Math.max(0, hiI - 4) });
  }
  if (!buys.length) {
    let lo = Infinity,
      loI = 0;
    for (let i = Math.floor(n * 0.2); i < n - 2; i++) {
      if (candles[i].l < lo) {
        lo = candles[i].l;
        loI = i;
      }
    }
    buys.push({ bot: lo, top: lo + rng * 0.01, start: Math.max(0, loI - 4) });
  }
  return { sells, buys };
}


/** Order Blocks + Fair Value Gaps — relaxed so they actually show on real data */
function detectOBFVG(candles: Candle[]) {
  type Zone = {
    top: number;
    bot: number;
    start: number;
    end: number;
    kind: "OB" | "FVG";
    bull: boolean;
  };
  const obs: Zone[] = [];
  const fvgs: Zone[] = [];
  if (candles.length < 10) return { obs, fvgs };

  const n = candles.length;
  const ranges = candles.map((c) => c.h - c.l).filter((r) => r > 0);
  const avg = ranges.reduce((a, b) => a + b, 0) / (ranges.length || 1) || candles[0].c * 0.001;

  // --- Order Blocks (last opposite candle before displacement) ---
  for (let i = 2; i < n - 1; i++) {
    const b = candles[i];
    const c = candles[i + 1];
    const bodyB = Math.abs(b.c - b.o);
    const bodyC = Math.abs(c.c - c.o);
    // Bullish OB: red/down candle then green displacement
    if (b.c < b.o && c.c > c.o && c.c >= b.h - avg * 0.1 && bodyC > avg * 0.2) {
      const top = Math.max(b.o, b.c);
      const bot = Math.min(b.l, b.o, b.c);
      if (top > bot) {
        obs.push({
          top,
          bot,
          start: i,
          end: Math.min(n - 1, i + 18),
          kind: "OB",
          bull: true,
        });
      }
    }
    // Bearish OB: green then red displacement
    if (b.c > b.o && c.c < c.o && c.c <= b.l + avg * 0.1 && bodyC > avg * 0.2) {
      const top = Math.max(b.h, b.o, b.c);
      const bot = Math.min(b.o, b.c);
      if (top > bot) {
        obs.push({
          top,
          bot,
          start: i,
          end: Math.min(n - 1, i + 18),
          kind: "OB",
          bull: false,
        });
      }
    }
  }

  // --- Fair Value Gaps (3-candle imbalance) ---
  for (let i = 1; i < n - 1; i++) {
    const left = candles[i - 1];
    const right = candles[i + 1];
    // Bullish FVG
    if (left.h < right.l) {
      const gap = right.l - left.h;
      if (gap >= avg * 0.08) {
        fvgs.push({
          top: right.l,
          bot: left.h,
          start: i - 1,
          end: Math.min(n - 1, i + 14),
          kind: "FVG",
          bull: true,
        });
      }
    }
    // Bearish FVG
    if (left.l > right.h) {
      const gap = left.l - right.h;
      if (gap >= avg * 0.08) {
        fvgs.push({
          top: left.l,
          bot: right.h,
          start: i - 1,
          end: Math.min(n - 1, i + 14),
          kind: "FVG",
          bull: false,
        });
      }
    }
  }

  // Prefer recent zones; keep last few of each type
  const takeLast = (arr: Zone[], nKeep: number) => arr.slice(-nKeep);
  return { obs: takeLast(obs, 5), fvgs: takeLast(fvgs, 6) };
}

/** Standard Floor Pivot Points — always returns values near price */
function computeStandardPivots(candles: Candle[]) {
  if (candles.length < 3) return [] as { price: number; color: string; label: string }[];

  // Group by IST day
  const byDay = new Map<string, Candle[]>();
  for (const c of candles) {
    const ms = c.t > 1e12 ? c.t : c.t * 1000;
    const key = new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push(c);
  }
  const days = [...byDay.keys()].sort();
  let prior: Candle[] | null = null;
  if (days.length >= 2) {
    prior = byDay.get(days[days.length - 2]) || null;
  }
  // Fallback: previous half of series (still valid H/L/C)
  if (!prior || prior.length < 2) {
    prior = candles.slice(0, Math.max(3, Math.floor(candles.length * 0.6)));
  }

  const H = Math.max(...prior.map((c) => c.h));
  const L = Math.min(...prior.map((c) => c.l));
  const C = prior[prior.length - 1].c;
  if (!(H >= L) || !C) return [];

  const PP = (H + L + C) / 3;
  const R1 = 2 * PP - L;
  const S1 = 2 * PP - H;
  const R2 = PP + (H - L);
  const S2 = PP - (H - L);
  const R3 = H + 2 * (PP - L);
  const S3 = L - 2 * (H - PP);

  return [
    { price: R3, color: "#b91c1c", label: "R3" },
    { price: R2, color: "#dc2626", label: "R2" },
    { price: R1, color: "#f87171", label: "R1" },
    { price: PP, color: "#6366f1", label: "PP" },
    { price: S1, color: "#4ade80", label: "S1" },
    { price: S2, color: "#16a34a", label: "S2" },
    { price: S3, color: "#15803d", label: "S3" },
  ];
}


/** Educational Buy/Sell markers from structure + OB/FVG + trail (not a guarantee) */
function detectTradeSignals(
  candles: Candle[],
  structs: StructLabel[],
  obfvg: { obs: { top: number; bot: number; start: number; end: number; kind: string; bull: boolean }[]; fvgs: { top: number; bot: number; start: number; end: number; kind: string; bull: boolean }[] },
  trail: { vals: number[]; dir: ("bull" | "bear")[] }
) {
  type Sig = { idx: number; price: number; side: "BUY" | "SELL"; reason: string };
  const out: Sig[] = [];
  if (candles.length < 20) return out;

  const n = candles.length;
  const lastClose = candles[n - 1].c;

  // 1) Bullish CHoCH / BOS → BUY near that bar low
  for (const s of structs) {
    if ((s.kind === "CHoCH" || s.kind === "BOS") && s.bull) {
      out.push({
        idx: s.idx,
        price: candles[s.idx]?.l ?? s.price,
        side: "BUY",
        reason: s.kind,
      });
    }
    if ((s.kind === "CHoCH" || s.kind === "BOS") && !s.bull) {
      out.push({
        idx: s.idx,
        price: candles[s.idx]?.h ?? s.price,
        side: "SELL",
        reason: s.kind,
      });
    }
  }

  // 2) Price revisits bullish OB/FVG while trail bull → BUY
  for (const z of [...obfvg.obs, ...obfvg.fvgs]) {
    if (z.end < n - 25) continue; // recent only
    for (let i = Math.max(z.start, n - 40); i <= Math.min(z.end, n - 1); i++) {
      const c = candles[i];
      if (!c) continue;
      const inZone = c.l <= z.top && c.h >= z.bot;
      if (!inZone) continue;
      const trailBull = trail.dir[i] === "bull";
      if (z.bull && trailBull && c.c >= c.o) {
        out.push({ idx: i, price: z.bot, side: "BUY", reason: z.kind + " hold" });
        break;
      }
      if (!z.bull && !trailBull && c.c <= c.o) {
        out.push({ idx: i, price: z.top, side: "SELL", reason: z.kind + " reject" });
        break;
      }
    }
  }

  // 3) Trail flip → signal
  for (let i = 5; i < n; i++) {
    if (!trail.dir[i] || !trail.dir[i - 1]) continue;
    if (trail.dir[i] !== trail.dir[i - 1]) {
      if (trail.dir[i] === "bull") {
        out.push({ idx: i, price: candles[i].l, side: "BUY", reason: "Trail flip" });
      } else {
        out.push({ idx: i, price: candles[i].h, side: "SELL", reason: "Trail flip" });
      }
    }
  }

  // De-dupe: same side within 4 bars keep one
  out.sort((a, b) => a.idx - b.idx);
  const cleaned: Sig[] = [];
  for (const s of out) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.side === s.side && s.idx - prev.idx < 5) continue;
    cleaned.push(s);
  }
  // Cap so chart not noisy
  return cleaned.slice(-12);
}

/** Z1 Z2 Z3 targets + RISK + BASE from structure */
function computeLevels(candles: Candle[], trail: { vals: number[]; dir: ("bull" | "bear")[] }) {
  if (!candles.length) return [] as { price: number; color: string; label: string; side: "left" | "right" }[];
  const last = candles[candles.length - 1];
  const hi = Math.max(...candles.map((c) => c.h));
  const lo = Math.min(...candles.map((c) => c.l));
  const mid = (hi + lo) / 2;
  const range = hi - lo || last.c * 0.01;
  const bear = trail.dir[trail.dir.length - 1] === "bear";

  if (bear) {
    // downside targets Z1 Z2 Z3 green, RISK above, BASE mid
    return [
      { price: last.c + range * 0.35, color: "#dc2626", label: "RISK", side: "right" as const },
      { price: mid, color: "#3b82f6", label: "BASE", side: "right" as const },
      { price: last.c - range * 0.15, color: "#16a34a", label: "Z1", side: "right" as const },
      { price: last.c - range * 0.35, color: "#16a34a", label: "Z2", side: "right" as const },
      { price: last.c - range * 0.55, color: "#16a34a", label: "Z3", side: "right" as const },
    ];
  }
  return [
    { price: last.c - range * 0.35, color: "#dc2626", label: "RISK", side: "right" as const },
    { price: mid, color: "#3b82f6", label: "BASE", side: "right" as const },
    { price: last.c + range * 0.15, color: "#16a34a", label: "Z1", side: "right" as const },
    { price: last.c + range * 0.35, color: "#16a34a", label: "Z2", side: "right" as const },
    { price: last.c + range * 0.55, color: "#16a34a", label: "Z3", side: "right" as const },
  ];
}

export function NovaQuantChart({
  symbol = "NIFTY",
  name,
  onClose,
}: {
  symbol?: string;
  name?: string;
  onClose?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [timeframe, setTimeframe] = useState("5m");
  const [showNova, setShowNova] = useState(true);
  const [showPOI, setShowPOI] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Viewport: how many bars on screen + end index (pan left = older candles)
  const [viewCount, setViewCount] = useState(80);
  const [viewEnd, setViewEnd] = useState(-1); // -1 = stick to latest
  const dragRef = useRef<{ x: number; end: number; active: boolean } | null>(null);
  const [timeLabels, setTimeLabels] = useState<{ xPct: number; text: string; sub?: string }[]>([]);
  const timeLabelsKeyRef = useRef("");

  const quote = useMarketStore((s) => {
    const raw = (symbol || "").toUpperCase().trim();
    return s.quotes[raw] || s.quotes[symbol || ""] || null;
  });

  const instrumentKey = useMemo(() => resolveInstrumentKey(symbol || "NIFTY", name), [symbol, name]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const token =
          useMarketStore.getState().settings?.accessToken ||
          (import.meta as any).env?.VITE_UPSTOX_ACCESS_TOKEN ||
          "";
        if (!token) throw new Error("Upstox token missing");

        const headers: Record<string, string> = {
          Accept: "application/json",
          "Api-Version": "2.0",
          Authorization: `Bearer ${token}`,
        };
        const encodedKey = encodeURIComponent(instrumentKey);
        const istYmd = (d = new Date()) =>
          new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Kolkata",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(d);

        let interval = "1minute";
        let agg = 1;
        if (timeframe === "3m") agg = 3;
        else if (timeframe === "5m") agg = 5;
        else if (timeframe === "15m") agg = 15;
        else if (timeframe === "1h") {
          interval = "30minute";
          agg = 2;
        } else if (timeframe === "D") {
          interval = "day";
        }

        const mapRaw = (raw: any[]): Candle[] =>
          (raw || [])
            .map((c: any, idx: number) => ({
              t: Math.floor(new Date(c[0]).getTime() / 1000) || idx,
              o: Number(c[1]),
              h: Number(c[2]),
              l: Number(c[3]),
              c: Number(c[4]),
              v: Number(c[5] || 0),
            }))
            .filter((c) => c.o > 0 && c.c > 0)
            .sort((a, b) => a.t - b.t);

        let raw: Candle[] = [];
        // Always pull multi-day history so 1m/3m/5m/15m/1h show many candles
        {
          const past = new Date();
          const days =
            timeframe === "D"
              ? 250
              : timeframe === "1h"
                ? 30
                : timeframe === "15m"
                  ? 12
                  : timeframe === "5m"
                    ? 8
                    : timeframe === "3m"
                      ? 6
                      : 4;
          past.setDate(past.getDate() - days);
          const histInterval = timeframe === "D" ? "day" : interval;
          const histUrl = `https://api.upstox.com/v2/historical-candle/${encodedKey}/${histInterval}/${istYmd()}/${istYmd(past)}`;
          const histRes = await fetch(histUrl, { headers });
          if (histRes.ok) {
            const j = await histRes.json();
            raw = mapRaw(j?.data?.candles || []);
          } else {
            const body = await histRes.text().catch(() => "");
            console.warn("Upstox hist", histRes.status, instrumentKey, body.slice(0, 160));
          }
        }
        // Merge today's intraday (hist often excludes live session)
        if (timeframe !== "D") {
          const intraUrl = `https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/${interval}`;
          const intraRes = await fetch(intraUrl, { headers });
          if (intraRes.ok) {
            const j = await intraRes.json();
            const intra = mapRaw(j?.data?.candles || []);
            if (intra.length) {
              const byT = new Map<number, Candle>();
              for (const c of raw) byT.set(c.t, c);
              for (const c of intra) byT.set(c.t, c);
              raw = Array.from(byT.values()).sort((a, b) => a.t - b.t);
            }
          }
        }

        let series = aggregateCandles(raw, agg);
        if (series.length > 200) series = series.slice(-200);
        if (quote?.ltp && series.length) {
          const last = series[series.length - 1];
          series = [
            ...series.slice(0, -1),
            {
              ...last,
              c: quote.ltp,
              h: Math.max(last.h, quote.ltp),
              l: Math.min(last.l, quote.ltp),
            },
          ];
        }
        if (!cancelled) {
          if (!series.length) setError(`No candles (key=${instrumentKey}). Check ISIN in instruments.`);
          setCandles(series);
          setViewEnd(-1); // snap to latest on new data / TF change
        }
      } catch (e: any) {
        if (!cancelled) setError(e?.message || "Fetch failed");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [instrumentKey, timeframe, symbol]);

  useEffect(() => {
    if (!quote?.ltp || !candles.length) return;
    setCandles((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      if (Math.abs(last.c - quote.ltp) < 0.001) return prev;
      return [
        ...prev.slice(0, -1),
        {
          ...last,
          c: quote.ltp,
          h: Math.max(last.h, quote.ltp),
          l: Math.min(last.l, quote.ltp),
        },
      ];
    });
  }, [quote?.ltp]);

  const ltp = quote?.ltp || candles[candles.length - 1]?.c || 0;
  const trail = useMemo(() => computeStepTrail(candles), [candles]);
  const zones = useMemo(() => liquidityZones(candles), [candles]);
  const obfvg = useMemo(() => detectOBFVG(candles), [candles]);
  const structs = useMemo(() => detectStructure(candles), [candles]);
  const levels = useMemo(() => computeLevels(candles, trail), [candles, trail]);
  const pivots = useMemo(() => computeStandardPivots(candles), [candles]);
  const tradeSignals = useMemo(
    () => detectTradeSignals(candles, structs, obfvg, trail),
    [candles, structs, obfvg, trail]
  );

  // Time axis labels from data (not only canvas paint — works on desktop + mobile)
  const axisTimeLabels = useMemo(() => {
    if (!candles.length) return [] as { xPct: number; text: string; sub?: string }[];
    const n = candles.length;
    const count = Math.max(20, Math.min(viewCount, n));
    const end = viewEnd < 0 ? n - 1 : Math.min(n - 1, Math.max(count - 1, viewEnd));
    const start = Math.max(0, end - count + 1);
    const vis = candles.slice(start, end + 1);
    if (!vis.length) return [];

    const fmtHM = (ts: number) => {
      const d = new Date(ts > 1e12 ? ts : ts * 1000);
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      });
    };
    const dayNum = (ts: number) => {
      const d = new Date(ts > 1e12 ? ts : ts * 1000);
      if (Number.isNaN(d.getTime())) return "";
      return String(
        d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" })
      );
    };

    const maxLab = 8;
    const step = Math.max(1, Math.ceil(vis.length / maxLab));
    const labs: { xPct: number; text: string; sub?: string }[] = [];
    let prevDay = "";
    for (let vi = 0; vi < vis.length; vi += step) {
      const c = vis[vi];
      if (!c) continue;
      const xPct = ((vi + 0.5) / vis.length) * 100;
      const main = c.t ? fmtHM(c.t) : `#${start + vi + 1}`;
      const d = c.t ? dayNum(c.t) : "";
      const sub = d && d !== prevDay ? d : undefined;
      if (d) prevDay = d;
      labs.push({ xPct, text: main || "—", sub });
    }
    return labs;
  }, [candles, viewCount, viewEnd, timeframe]);



  const hud = useMemo(() => {
    const closes = candles.map((c) => c.c);
    const vol = candles.reduce((a, c) => a + (c.v || 0), 0);
    const up = trail.dir[trail.dir.length - 1] === "bull";
    const rsi = rsiWilder(closes);
    return {
      rsi,
      diPlus: up ? 24 : 12,
      diMinus: up ? 12 : 26,
      adx: 22,
      vol,
      mtf: [
        { tf: "1M", bull: up },
        { tf: "3M", bull: up },
        { tf: "5M", bull: up },
        { tf: "15M", bull: up },
        { tf: "30M", bull: !up },
        { tf: "1H", bull: !up },
        { tf: "2H", bull: !up },
        { tf: "4H", bull: !up },
        { tf: "8H", bull: !up },
        { tf: "D", bull: up },
        { tf: "W", bull: false },
        { tf: "M", bull: false },
      ],
      heat: Math.min(10, Math.max(1, Math.round(Math.abs(quote?.changePct || 0) * 2 + (up ? 3 : 7)))),
    };
  }, [candles, trail, quote?.changePct]);

  // Non-passive wheel so preventDefault works (zoom)
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!candles.length) return;
      if (e.deltaY > 0) setViewCount((c) => Math.min(220, c + 10));
      else setViewCount((c) => Math.max(20, c - 10));
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
  }, [candles.length]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !candles.length) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (W < 40 || H < 40) return;
    cv.width = Math.floor(W * dpr);
    cv.height = Math.floor(H * dpr);
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    // Layout like TradingView: chart body + right price scale + bottom time scale
    // HUD floats over bottom; does not steal axis space
    const priceW = Math.max(64, Math.min(88, Math.floor(W * 0.12)));
    const timeH = 36; // canvas footer backup; primary labels on HTML bar
    const chartW = W - priceW;
    const chartH = Math.max(60, H - timeH);

    // --- Visible window (pan / zoom) ---
    const n = candles.length;
    const count = Math.max(20, Math.min(viewCount, n));
    const end = viewEnd < 0 ? n - 1 : Math.min(n - 1, Math.max(count - 1, viewEnd));
    const start = Math.max(0, end - count + 1);
    const vis = candles.slice(start, end + 1);
    if (!vis.length) return;

    // Candle range + only nearby pivots (PP/R1/S1) so pivots visible without 200pt gaps
    let minP = Math.min(...vis.map((c) => c.l));
    let maxP = Math.max(...vis.map((c) => c.h));
    if (!(maxP > minP)) {
      minP = (vis[0]?.c || 0) * 0.99;
      maxP = (vis[0]?.c || 0) * 1.01;
    }
    const mid0 = (minP + maxP) / 2;
    const band = Math.max(maxP - minP, mid0 * 0.002) * 1.25;
    for (const pv of pivots) {
      // only pull in levels close to price action
      if (Math.abs(pv.price - mid0) <= band * 1.15) {
        minP = Math.min(minP, pv.price);
        maxP = Math.max(maxP, pv.price);
      }
    }
    const pad = Math.max((maxP - minP) * 0.05, mid0 * 0.0003);
    minP -= pad;
    maxP += pad;

    const Y = (p: number) => ((maxP - p) / (maxP - minP)) * chartH;
    const barW = chartW / vis.length;
    // Map global candle index → x
    const X = (i: number) => (i - start) * barW + barW / 2;
    const inView = (i: number) => i >= start && i <= end;

    // ---- TradingView-style price + time scales ----
    function niceStep(range: number, target = 10): number {
      const raw = range / Math.max(1, target);
      const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-12))));
      const n = raw / pow;
      if (n <= 1) return pow;
      if (n <= 2) return 2 * pow;
      if (n <= 5) return 5 * pow;
      return 10 * pow;
    }
    function fmtPrice(p: number, step: number): string {
      // Match video: 4,180.000 style for indices, 2–3 dp for stocks
      const abs = Math.abs(p);
      let dec = 2;
      if (step >= 10) dec = 1;
      if (step >= 50) dec = 0;
      if (step < 0.1) dec = 3;
      if (step < 0.01) dec = 4;
      if (abs >= 1000) {
        return p.toLocaleString("en-IN", {
          minimumFractionDigits: abs >= 10000 ? 1 : 2,
          maximumFractionDigits: abs >= 10000 ? 1 : 2,
        });
      }
      return p.toFixed(dec);
    }

    const targetLines = Math.max(10, Math.min(16, Math.floor(chartH / 28)));
    const pStep = niceStep(maxP - minP, targetLines);
    const pFirst = Math.ceil(minP / pStep) * pStep;

    // soft horizontal grid
    ctx.save();
    for (let p = pFirst; p <= maxP + pStep * 0.01; p += pStep) {
      const y = Y(p);
      if (y < 2 || y > chartH - 2) continue;
      ctx.strokeStyle = "#eef2f7";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartW, y);
      ctx.stroke();
    }
    // right price scale background strip
    ctx.fillStyle = "#fafbfc";
    ctx.fillRect(chartW, 0, priceW, chartH);
    ctx.strokeStyle = "#d0d7e2";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(chartW + 0.5, 0);
    ctx.lineTo(chartW + 0.5, chartH);
    ctx.stroke();

    // price labels — right aligned in scale
    ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let p = pFirst; p <= maxP + pStep * 0.01; p += pStep) {
      const y = Y(p);
      if (y < 10 || y > chartH - 10) continue;
      // tick
      ctx.strokeStyle = "#94a3b8";
      ctx.beginPath();
      ctx.moveTo(chartW, y);
      ctx.lineTo(chartW + 5, y);
      ctx.stroke();
      ctx.fillStyle = "#475569";
      ctx.fillText(fmtPrice(p, pStep), chartW + priceW - 8, y);
    }
    ctx.restore();

    // ---- BOTTOM time axis (TV style) ----
    const fmtHM = (ts: number) => {
      const d = new Date((ts > 1e12 ? ts : ts * 1000));
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      });
    };
    const fmtDay = (ts: number) => {
      const d = new Date((ts > 1e12 ? ts : ts * 1000));
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        timeZone: "Asia/Kolkata",
      });
    };
    const dayNum = (ts: number) => {
      const d = new Date((ts > 1e12 ? ts : ts * 1000));
      if (Number.isNaN(d.getTime())) return "";
      return String(d.toLocaleDateString("en-GB", { day: "2-digit", timeZone: "Asia/Kolkata" }));
    };

    // time strip bg
    ctx.fillStyle = "#fafbfc";
    ctx.fillRect(0, chartH, chartW + priceW, timeH);
    ctx.strokeStyle = "#d0d7e2";
    ctx.beginPath();
    ctx.moveTo(0, chartH + 0.5);
    ctx.lineTo(chartW, chartH + 0.5);
    ctx.stroke();

    // pick ~1 label per 64–80px
    const labelPx = 72;
    const maxLab = Math.max(3, Math.floor(chartW / labelPx));
    const stepBars = Math.max(1, Math.ceil(vis.length / maxLab));

    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    let prevDay = "";
    const htmlTimeLabs: { xPct: number; text: string; sub?: string }[] = [];
    for (let vi = 0; vi < vis.length; vi += stepBars) {
      const gi = start + vi;
      const c = candles[gi];
      if (!c) continue;
      const x = X(gi);
      if (x < 8 || x > chartW - 8) continue;

      // vertical grid
      ctx.strokeStyle = "#f1f5f9";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, chartH);
      ctx.stroke();

      // tick on canvas time strip
      ctx.strokeStyle = "#94a3b8";
      ctx.beginPath();
      ctx.moveTo(x, chartH);
      ctx.lineTo(x, chartH + 5);
      ctx.stroke();

      const ts = c.t || 0;
      let main = ts ? fmtHM(ts) : "";
      if (!main) main = `#${gi + 1}`;
      const dstr = ts ? fmtDay(ts) : "";
      const dnum = ts ? dayNum(ts) : "";

      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(main, x, chartH + 8);

      let sub: string | undefined;
      if (dnum && dnum !== prevDay) {
        sub = timeframe === "D" ? dstr : dnum;
        ctx.fillStyle = "#64748b";
        ctx.font = "8px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(sub, x, chartH + 18);
        prevDay = dnum;
      }

      const xPct = chartW > 0 ? (x / chartW) * 100 : 0;
      htmlTimeLabs.push({ xPct, text: main, sub });
    }
    // HTML time bar under canvas (mobile-safe)
    const labKey = htmlTimeLabs.map((l) => l.text + (l.sub || "")).join("|");
    if (labKey !== timeLabelsKeyRef.current) {
      timeLabelsKeyRef.current = labKey;
      queueMicrotask(() => setTimeLabels(htmlTimeLabs));
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    // Liquidity zones
    if (showNova && showPOI) {
      zones.sells.forEach((z) => {
        const y1 = Y(z.top);
        const y2 = Y(z.bot);
        const x0 = Math.max(0, X(Math.max(z.start, start)));
        ctx.fillStyle = "rgba(239, 68, 68, 0.12)";
        ctx.fillRect(x0, y1, chartW - x0, Math.max(3, y2 - y1));
        ctx.strokeStyle = "#f87171";
        ctx.lineWidth = 1;
        ctx.strokeRect(x0, y1, chartW - x0, Math.max(3, y2 - y1));
        ctx.fillStyle = "#dc2626";
        ctx.font = "bold 9px sans-serif";
        ctx.fillText("● POI", x0 + 4, y1 + 12);
        ctx.fillStyle = "#ef4444";
        ctx.font = "9px sans-serif";
        ctx.fillText("Sell Liquidity", Math.min(x0 + 48, chartW - 100), y1 + 12);
        ctx.fillStyle = "#f87171";
        ctx.font = "8px sans-serif";
        ctx.fillText("Protected High", Math.min(x0 + 48, chartW - 100), y1 + 24);
      });
      zones.buys.forEach((z) => {
        const y1 = Y(z.top);
        const y2 = Y(z.bot);
        const x0 = Math.max(0, X(Math.max(z.start, start)));
        ctx.fillStyle = "rgba(34, 197, 94, 0.12)";
        ctx.fillRect(x0, y1, chartW - x0, Math.max(3, y2 - y1));
        ctx.strokeStyle = "#4ade80";
        ctx.lineWidth = 1;
        ctx.strokeRect(x0, y1, chartW - x0, Math.max(3, y2 - y1));
        ctx.fillStyle = "#16a34a";
        ctx.font = "bold 9px sans-serif";
        ctx.fillText("● POI", x0 + 4, y2 - 4);
        ctx.fillStyle = "#15803d";
        ctx.font = "9px sans-serif";
        ctx.fillText("Buy Liquidity", Math.min(x0 + 48, chartW - 100), y2 - 4);
        ctx.fillStyle = "#4ade80";
        ctx.font = "8px sans-serif";
        ctx.fillText("SUPPORT ZONE", Math.min(x0 + 48, chartW - 100), y2 + 10);
      });
    }

    // OB + FVG boxes — always draw if POI on
    if (showNova && showPOI) {
      const drawZ = (
        z: { top: number; bot: number; start: number; end: number; kind: string; bull: boolean }
      ) => {
        // clamp into visible index range
        const zs = Math.max(z.start, start);
        const ze = Math.min(z.end, end);
        if (ze < start || zs > end) return;
        const x1 = Math.max(0, X(zs) - barW * 0.5);
        let w = Math.max(barW * 3, X(ze) - X(zs) + barW);
        w = Math.min(w, barW * 14, chartW - x1);
        let y1 = Y(z.top);
        let y2 = Y(z.bot);
        // if zone outside scale, skip
        if (y2 < -20 || y1 > chartH + 20) return;
        y1 = Math.max(0, Math.min(chartH, y1));
        y2 = Math.max(0, Math.min(chartH, y2));
        const h = Math.max(4, Math.abs(y2 - y1));
        const topY = Math.min(y1, y2);
        if (z.kind === "OB") {
          ctx.fillStyle = z.bull ? "rgba(34, 197, 94, 0.35)" : "rgba(239, 68, 68, 0.35)";
          ctx.strokeStyle = z.bull ? "#16a34a" : "#ef4444";
        } else {
          ctx.fillStyle = z.bull ? "rgba(14, 165, 233, 0.3)" : "rgba(249, 115, 22, 0.3)";
          ctx.strokeStyle = z.bull ? "#0284c7" : "#ea580c";
        }
        ctx.lineWidth = 1.5;
        ctx.fillRect(x1, topY, w, h);
        ctx.strokeRect(x1, topY, w, h);
        ctx.font = "bold 9px sans-serif";
        ctx.fillStyle = z.kind === "OB" ? (z.bull ? "#166534" : "#991b1b") : (z.bull ? "#075985" : "#9a3412");
        ctx.fillText(z.kind + (z.bull ? "▲" : "▼"), x1 + 3, topY + 11);
      };
      (obfvg?.obs || []).forEach(drawZ);
      (obfvg?.fvgs || []).forEach(drawZ);
    }

    // Step trail ribbon
    if (showNova && showTrail && trail.vals.length) {
      // staircase blocks
      for (let i = start; i <= end && i < trail.vals.length; i++) {
        const x1 = X(i) - barW / 2 + 1;
        const y = Y(trail.vals[i]);
        const isBull = trail.dir[i] === "bull";
        const cy = isBull ? Y(candles[i].l) : Y(candles[i].h);
        ctx.fillStyle = isBull ? "rgba(34, 197, 94, 0.25)" : "rgba(239, 68, 68, 0.25)";
        ctx.fillRect(x1, Math.min(y, cy), barW - 2, Math.max(4, Math.abs(cy - y)));
      }
      // trail line
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      let trailStarted = false;
      for (let i = start; i <= end && i < trail.vals.length; i++) {
        const x = X(i);
        const y = Y(trail.vals[i]);
        const col = trail.dir[i] === "bull" ? "#16a34a" : "#dc2626";
        if (!trailStarted) {
          trailStarted = true;
          ctx.strokeStyle = col;
          ctx.moveTo(x - barW / 2, y);
          ctx.lineTo(x + barW / 2, y);
        } else {
          if (trail.dir[i] !== trail.dir[i - 1]) {
            ctx.stroke();
            ctx.beginPath();
            ctx.strokeStyle = col;
            ctx.moveTo(x - barW / 2, Y(trail.vals[i - 1]));
            ctx.lineTo(x - barW / 2, y);
          }
          ctx.lineTo(x - barW / 2, y);
          ctx.lineTo(x + barW / 2, y);
        }
      }
      ctx.stroke();

      // TRAIL TREND text (center of visible window)
      const midI = Math.floor((start + end) / 2);
      if (midI < trail.vals.length && inView(midI)) {
        ctx.fillStyle = trail.dir[midI] === "bull" ? "#16a34a88" : "#3b82f688";
        ctx.font = "bold 11px sans-serif";
        ctx.fillText("TRAIL TREND", X(midI) - 30, Y(trail.vals[midI]) - 8);
      }
    }

    // Target levels Z1 Z2 Z3 RISK BASE
    if (showNova) {
      levels.forEach((lv) => {
        const y = Y(lv.price);
        if (y < 0 || y > chartH) return;
        ctx.strokeStyle = lv.color + "99";
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);

        // label inside chart (left of price axis) — doesn't clash with price scale
        const tag = `${lv.label} ${lv.price.toFixed(lv.price >= 1000 ? 1 : 2)}`;
        ctx.font = "bold 9px monospace";
        const tw = ctx.measureText(tag).width + 10;
        const tx = chartW - tw - 6;
        ctx.fillStyle = lv.color;
        ctx.globalAlpha = 0.92;
        if (ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(tx, y - 8, tw, 16, 3);
          ctx.fill();
        } else {
          ctx.fillRect(tx, y - 8, tw, 16);
        }
        ctx.globalAlpha = 1;
        // small triangle pointing to axis
        ctx.beginPath();
        ctx.moveTo(chartW - 1, y);
        ctx.lineTo(chartW + 5, y - 5);
        ctx.lineTo(chartW + 5, y + 5);
        ctx.closePath();
        ctx.fillStyle = lv.color;
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.fillText(tag, tx + 5, y + 3);
      });
    }

    // Candles + trigger
    const avgVol =
      candles.reduce((a, c) => a + c.v, 0) / (candles.length || 1);
    for (let i = start; i <= end; i++) {
      const k = candles[i];
      const x = X(i);
      const isUp = k.c >= k.o;
      let col = isUp ? "#16a34a" : "#dc2626";
      const isTrigger = k.v > avgVol * 2.2 && avgVol > 0;
      if (isTrigger) col = "#eab308";

      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, Y(k.h));
      ctx.lineTo(x, Y(k.l));
      ctx.stroke();

      const top = Y(Math.max(k.o, k.c));
      const bh = Math.max(1.5, Math.abs(Y(k.o) - Y(k.c)));
      ctx.fillStyle = col;
      ctx.fillRect(x - barW * 0.35, top, barW * 0.7, bh);

      // Yellow sweep / interest circle (video style)
      if (showNova && k.v > 0) {
        const avgV =
          candles.slice(Math.max(0, i - 20), i + 1).reduce((a, c) => a + c.v, 0) /
          Math.min(21, i + 1);
        const longWick =
          Math.max(k.h - Math.max(k.o, k.c), Math.min(k.o, k.c) - k.l) >
          Math.abs(k.c - k.o) * 1.8;
        if (avgV > 0 && (k.v > avgV * 2.2 || longWick)) {
          ctx.strokeStyle = "#eab308";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, isUp ? Y(k.l) + 6 : Y(k.h) - 6, 7, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (isTrigger && showNova) {
        const ay = isUp ? Y(k.l) + 14 : Y(k.h) - 10;
        ctx.fillStyle = isUp ? "#16a34a" : "#ef4444";
        ctx.beginPath();
        if (isUp) {
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 7, ay - 10);
          ctx.lineTo(x + 7, ay - 10);
        } else {
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 7, ay + 10);
          ctx.lineTo(x + 7, ay + 10);
        }
        ctx.closePath();
        ctx.fill();
      }
    }

    // Structure labels
    if (showNova) {
      structs.forEach((s) => {
        if (s.idx < start || s.idx > end) return;
        const x = X(s.idx);
        const y = Y(s.price);
        if (s.kind === "Phase End") {
          ctx.fillStyle = "#16a34a";
          if (ctx.roundRect) {
            ctx.beginPath();
            ctx.roundRect(x - 40, y - 11, 80, 20, 5);
            ctx.fill();
          } else ctx.fillRect(x - 40, y - 11, 80, 20);
          ctx.fillStyle = "#fff";
          ctx.font = "bold 10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText("Phase End", x, y + 3);
          ctx.textAlign = "left";
          return;
        }
        if (s.kind === "BEARs" || s.kind === "EARs" || s.kind === "BULLs") {
          const isBull = s.kind === "BULLs" || (s.kind === "EARs" && s.bull);
          const label = s.kind === "EARs" ? (s.bull ? "BULLs" : "BEARs") : s.kind;
          const tw = 48;
          const bx = x - tw / 2;
          const by = isBull ? y + 8 : y - 28;
          ctx.fillStyle = isBull ? "#16a34a" : "#dc2626";
          if (ctx.roundRect) {
            ctx.beginPath();
            ctx.roundRect(bx, by, tw, 18, 4);
            ctx.fill();
          } else ctx.fillRect(bx, by, tw, 18);
          // speech tip
          ctx.beginPath();
          if (isBull) {
            ctx.moveTo(x - 5, by);
            ctx.lineTo(x, by - 6);
            ctx.lineTo(x + 5, by);
          } else {
            ctx.moveTo(x - 5, by + 18);
            ctx.lineTo(x, by + 24);
            ctx.lineTo(x + 5, by + 18);
          }
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#fff";
          ctx.font = "bold 10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(label, x, by + 13);
          ctx.textAlign = "left";
          return;
        }
        if (s.kind === "DBL TOP" || s.kind === "DBL BOT") {
          ctx.fillStyle = s.kind === "DBL BOT" ? "#0ea5e9" : "#a855f7";
          ctx.font = "bold 9px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(s.kind, x, s.kind === "DBL BOT" ? y + 16 : y - 10);
          ctx.textAlign = "left";
          return;
        }
        // HH / LH above highs; HL / LL below lows
        const isHighMark = s.kind === "HH" || s.kind === "LH" || s.kind === "CHoCH" || s.kind === "BOS";
        const tagY = isHighMark && !s.bull && s.kind !== "BOS" && s.kind !== "CHoCH"
          ? y - 8
          : s.kind === "HH" || (s.kind === "BOS" && s.bull) || (s.kind === "CHoCH" && s.bull)
            ? y - 8
            : s.kind === "HL" || s.kind === "LL"
              ? y + 14
              : s.bull
                ? y - 8
                : y + 14;
        // pill background
        ctx.font = "bold 9px sans-serif";
        const tw = ctx.measureText(s.kind).width + 6;
        const isBullMark = s.kind === "HH" || s.kind === "HL" || (s.kind === "BOS" && s.bull) || (s.kind === "CHoCH" && s.bull);
        ctx.fillStyle = isBullMark ? "rgba(22, 163, 74, 0.9)" : "rgba(220, 38, 38, 0.9)";
        ctx.fillRect(x - tw / 2, tagY - 10, tw, 13);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(s.kind, x - tw / 2 + 3, tagY);
      });
    }


    // BUY / SELL arrows (SOT-style educational markers)
    if (showNova && tradeSignals.length) {
      tradeSignals.forEach((sig) => {
        if (sig.idx < start || sig.idx > end) return;
        const x = X(sig.idx);
        const y = Y(sig.price);
        const isBuy = sig.side === "BUY";
        // yellow pointer triangle
        ctx.fillStyle = "#eab308";
        ctx.beginPath();
        if (isBuy) {
          // arrow up below bar
          const ay = Math.min(chartH - 8, y + 6);
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 7, ay + 12);
          ctx.lineTo(x + 7, ay + 12);
        } else {
          const ay = Math.max(8, y - 6);
          ctx.moveTo(x, ay);
          ctx.lineTo(x - 7, ay - 12);
          ctx.lineTo(x + 7, ay - 12);
        }
        ctx.closePath();
        ctx.fill();
        // label pill
        const label = isBuy ? "Buy ▲" : "Sell ▼";
        ctx.font = "bold 10px sans-serif";
        const tw = ctx.measureText(label).width + 10;
        const lx = x - tw / 2;
        const ly = isBuy ? Math.min(chartH - 28, y + 22) : Math.max(4, y - 34);
        ctx.fillStyle = isBuy ? "#16a34a" : "#dc2626";
        if (ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(lx, ly, tw, 16, 3);
          ctx.fill();
        } else ctx.fillRect(lx, ly, tw, 16);
        ctx.fillStyle = "#fff";
        ctx.textAlign = "center";
        ctx.fillText(label, x, ly + 12);
        ctx.textAlign = "left";
        // small reason
        ctx.font = "8px sans-serif";
        ctx.fillStyle = isBuy ? "#166534" : "#991b1b";
        ctx.textAlign = "center";
        ctx.fillText(sig.reason, x, isBuy ? ly + 26 : ly - 4);
        ctx.textAlign = "left";
      });
    }

    // Standard Pivot Points PP R1-R3 S1-S3 (full width dashed)
    if (showNova && pivots.length) {
      pivots.forEach((pv) => {
        const y = Y(pv.price);
        if (y < 2 || y > chartH - 2) return;
        ctx.strokeStyle = pv.color + "99";
        ctx.lineWidth = pv.label === "PP" ? 1.6 : 1;
        ctx.setLineDash(pv.label === "PP" ? [6, 3] : [3, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        // left tag
        ctx.font = "bold 9px ui-monospace, monospace";
        const tag = `${pv.label} ${pv.price >= 1000 ? pv.price.toFixed(1) : pv.price.toFixed(2)}`;
        const tw = ctx.measureText(tag).width + 8;
        ctx.fillStyle = pv.color;
        ctx.globalAlpha = 0.9;
        ctx.fillRect(4, y - 8, tw, 15);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#fff";
        ctx.fillText(tag, 8, y + 3);
      });
    }

    // LTP box on right scale (matches NovaQuant video green/red pill)
    if (ltp > 0) {
      const y = Y(ltp);
      if (y > 4 && y < chartH - 4) {
        const up = trail.dir[trail.dir.length - 1] === "bull";
        // crosshair-style dashed line
        ctx.strokeStyle = up ? "rgba(15,118,110,0.45)" : "rgba(185,28,28,0.45)";
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);

        const boxH = 22;
        const boxY = y - boxH / 2;
        ctx.fillStyle = up ? "#0f766e" : "#dc2626";
        // full width of price scale
        ctx.fillRect(chartW + 1, boxY, priceW - 2, boxH);
        // left caret
        ctx.beginPath();
        ctx.moveTo(chartW + 1, y - 7);
        ctx.lineTo(chartW - 6, y);
        ctx.lineTo(chartW + 1, y + 7);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 11px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(fmtPrice(ltp, pStep), chartW + priceW - 8, y);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
      }
    }
  }, [
    candles,
    showNova,
    showPOI,
    showTrail,
    zones,
    obfvg,
    structs,
    levels,
    pivots,
    tradeSignals,
    trail,
    ltp,
    symbol,
    name,
    viewCount,
    viewEnd,
    timeframe,
  ]);

  return (
    <div className="flex h-full max-h-full w-full flex-col overflow-hidden bg-white font-sans text-slate-800 antialiased select-none">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between border-b border-slate-200 bg-white px-3 py-2 gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-amber-500 font-bold text-base">⚡</span>
          <span className="font-bold text-sm tracking-tight text-slate-900">
            NovaQuant V6.9. The Price Pilot
          </span>
          <span
            className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${
              (quote?.changePct || 0) >= 0
                ? "bg-teal-100 text-teal-800"
                : "bg-rose-100 text-rose-800"
            }`}
          >
            {name || symbol}: ₹{ltp ? ltp.toFixed(2) : "—"}
          </span>
          {loading && <span className="text-[10px] text-slate-400">Loading…</span>}
          {error && <span className="text-[10px] text-rose-500">{error}</span>}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {["1m", "3m", "5m", "15m", "1h", "D"].map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={`rounded px-2 py-0.5 font-mono text-xs transition ${
                timeframe === tf
                  ? "bg-slate-900 font-bold text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {tf}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-200" />
          <button
            type="button"
            onClick={() => setShowNova((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-bold ${
              showNova ? "bg-amber-500 text-white" : "bg-slate-100 text-slate-500"
            }`}
          >
            NOVA V6.9
          </button>
          <button
            type="button"
            onClick={() => setShowPOI((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-semibold ${
              showPOI ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500"
            }`}
          >
            POI ZONES
          </button>
          <button
            type="button"
            onClick={() => setShowTrail((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-semibold ${
              showTrail ? "bg-red-600 text-white" : "bg-slate-100 text-slate-500"
            }`}
          >
            STEP TRAIL
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="ml-2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      <div className="relative flex-1 min-h-0 bg-white flex flex-col">
        <div className="relative flex-1 min-h-0 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="h-full w-full block cursor-grab active:cursor-grabbing touch-none"
          onPointerDown={(e) => {
            const cv = canvasRef.current;
            if (!cv || !candles.length) return;
            cv.setPointerCapture(e.pointerId);
            const n = candles.length;
            const count = Math.max(20, Math.min(viewCount, n));
            const end = viewEnd < 0 ? n - 1 : Math.min(n - 1, Math.max(count - 1, viewEnd));
            dragRef.current = { x: e.clientX, end, active: true };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d?.active || !candles.length) return;
            const cv = canvasRef.current;
            if (!cv) return;
            const chartW = cv.clientWidth - 78;
            const count = Math.max(20, Math.min(viewCount, candles.length));
            const barW = chartW / count;
            if (barW < 0.5) return;
            const dx = e.clientX - d.x;
            const shift = Math.round(-dx / barW); // drag right → older (lower end)
            const n = candles.length;
            let next = d.end + shift;
            next = Math.max(count - 1, Math.min(n - 1, next));
            setViewEnd(next >= n - 1 ? -1 : next);
          }}
          onPointerUp={(e) => {
            if (dragRef.current) dragRef.current.active = false;
            try {
              canvasRef.current?.releasePointerCapture(e.pointerId);
            } catch {}
          }}
          onPointerCancel={() => {
            if (dragRef.current) dragRef.current.active = false;
          }}
                  />
        {/* Pan hint */}
        <div className="pointer-events-none absolute top-2 right-20 rounded bg-slate-900/70 px-2 py-0.5 text-[9px] text-white/80 font-mono">
          Drag ← → scroll history · Wheel zoom
        </div>
        {!loading && !candles.length && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">
            No candle data
          </div>
        )}

        {/* Bottom HUD — video style */}
        {showNova && (
          <div className="absolute bottom-12 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 rounded border border-slate-700/40 bg-[#0d1424]/95 p-1.5 shadow-xl backdrop-blur-md max-w-[96vw]">
            <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px] text-white">
              <div className="rounded bg-slate-800 px-3 py-0.5">
                <div className="text-[9px] text-slate-400 font-bold">RSI</div>
                <div className="font-bold">{hud.rsi}</div>
              </div>
              <div className="rounded bg-emerald-500 px-3 py-0.5">
                <div className="text-[9px] opacity-80 font-bold">DI+</div>
                <div className="font-bold">{hud.diPlus}</div>
              </div>
              <div className="rounded bg-rose-500 px-3 py-0.5">
                <div className="text-[9px] opacity-80 font-bold">DI-</div>
                <div className="font-bold">{hud.diMinus}</div>
              </div>
              <div className="rounded bg-slate-800 px-3 py-0.5">
                <div className="text-[9px] text-slate-400 font-bold">ADX</div>
                <div className="font-bold">{hud.adx}</div>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded bg-slate-900/80 px-2 py-1 font-mono text-[9px] text-white overflow-x-auto">
              <div className="border-r border-slate-700 pr-2 shrink-0">
                <span className="text-slate-400">VOL: </span>
                <span className="font-bold text-amber-400">{hud.vol.toLocaleString()}</span>
              </div>
              <div className="flex items-center gap-1.5">
                {hud.mtf.map((m) => (
                  <div key={m.tf} className="flex flex-col items-center gap-0.5">
                    <span className="text-[8px] text-slate-400">{m.tf}</span>
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        m.bull ? "bg-emerald-500" : "bg-rose-600"
                      }`}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="flex w-full min-w-[220px] items-center gap-1 rounded bg-slate-900 px-2 py-0.5 font-mono text-[8px]">
              <span className="text-slate-400 font-bold">Heat Map:</span>
              <div className="h-2 flex-1 rounded-sm bg-gradient-to-r from-emerald-600 via-amber-500 to-rose-600 relative overflow-hidden">
                <div
                  className="absolute top-0 bottom-0 w-1 bg-white"
                  style={{ left: `${hud.heat * 10}%` }}
                />
              </div>
              <span
                className={`rounded px-1 font-bold text-white ${
                  hud.heat >= 7 ? "bg-rose-600" : "bg-emerald-600"
                }`}
              >
                {hud.heat}
              </span>
              <span className="rounded bg-slate-800 px-1 text-slate-400">5</span>
            </div>
          </div>
        )}
        </div>
        {/* Time axis — flex row, shrink-0, never clipped on PC */}
        <div className="z-30 flex h-12 min-h-[48px] shrink-0 items-center border-t-2 border-slate-500 bg-slate-200 px-1 select-none">
          <div className="flex h-full flex-1 items-stretch">
            {axisTimeLabels.length === 0 ? (
              <div className="flex flex-1 items-center justify-center font-mono text-[11px] text-slate-600">
                {candles.length ? "loading time…" : "no candles"}
              </div>
            ) : (
              axisTimeLabels.map((lab, i) => (
                <div
                  key={`${lab.text}-${i}-${lab.sub || ""}`}
                  className="flex flex-1 flex-col items-center justify-center border-l border-slate-300 first:border-l-0 px-0.5"
                >
                  <span className="text-[12px] font-bold font-mono text-slate-900 leading-tight">
                    {lab.text}
                  </span>
                  {lab.sub ? (
                    <span className="text-[10px] font-mono text-slate-600 leading-tight">
                      {lab.sub}
                    </span>
                  ) : (
                    <span className="h-3" />
                  )}
                </div>
              ))
            )}
          </div>
          <div className="flex w-20 shrink-0 items-center justify-center border-l border-slate-400 font-mono text-[10px] text-slate-500">
            IST
          </div>
        </div>
      </div>
    </div>
  );
}

export default NovaQuantChart;
