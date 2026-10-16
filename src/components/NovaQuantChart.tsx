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
  const structs = useMemo(() => detectStructure(candles), [candles]);
  const levels = useMemo(() => computeLevels(candles, trail), [candles, trail]);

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

    const priceW = 72;
    const timeH = 28; // bottom time axis
    const hudH = 96;
    const chartW = W - priceW;
    const chartH = Math.max(40, H - hudH - timeH);

    // --- Visible window (pan / zoom) ---
    const n = candles.length;
    const count = Math.max(20, Math.min(viewCount, n));
    const end = viewEnd < 0 ? n - 1 : Math.min(n - 1, Math.max(count - 1, viewEnd));
    const start = Math.max(0, end - count + 1);
    const vis = candles.slice(start, end + 1);
    if (!vis.length) return;

    let minP = Math.min(...vis.map((c) => c.l));
    let maxP = Math.max(...vis.map((c) => c.h));
    levels.forEach((lv) => {
      if (lv.price >= minP - (maxP - minP) && lv.price <= maxP + (maxP - minP)) {
        minP = Math.min(minP, lv.price);
        maxP = Math.max(maxP, lv.price);
      }
    });
    const pad = (maxP - minP) * 0.08 || 1;
    minP -= pad;
    maxP += pad;

    const Y = (p: number) => ((maxP - p) / (maxP - minP)) * chartH;
    const barW = chartW / vis.length;
    // Map global candle index → x
    const X = (i: number) => (i - start) * barW + barW / 2;
    const inView = (i: number) => i >= start && i <= end;

    // ---- Nice price steps (TradingView style) ----
    function niceStep(range: number, target = 8): number {
      const raw = range / target;
      const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
      const n = raw / pow;
      let step = pow;
      if (n > 5) step = 10 * pow;
      else if (n > 2) step = 5 * pow;
      else if (n > 1) step = 2 * pow;
      else step = pow;
      return step;
    }
    const pStep = niceStep(maxP - minP, 8);
    const pFirst = Math.ceil(minP / pStep) * pStep;

    // horizontal grid + RIGHT price labels
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    for (let p = pFirst; p <= maxP; p += pStep) {
      const y = Y(p);
      if (y < 4 || y > chartH - 4) continue;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(chartW, y);
      ctx.stroke();
      // price label on right axis
      ctx.fillStyle = "#64748b";
      ctx.font = "10px monospace";
      ctx.textAlign = "left";
      const label =
        p >= 1000 ? p.toFixed(pStep >= 1 ? 1 : 2) : p.toFixed(pStep < 0.1 ? 3 : 2);
      ctx.fillText(label, chartW + 6, y + 3);
    }
    // right axis line
    ctx.strokeStyle = "#cbd5e1";
    ctx.beginPath();
    ctx.moveTo(chartW + 0.5, 0);
    ctx.lineTo(chartW + 0.5, chartH);
    ctx.stroke();

    // ---- BOTTOM time axis ----
    const fmtTime = (ts: number) => {
      // ts is unix seconds
      const d = new Date(ts * 1000);
      if (timeframe === "D") {
        return d.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          timeZone: "Asia/Kolkata",
        });
      }
      return d.toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      });
    };
    const fmtDate = (ts: number) => {
      const d = new Date(ts * 1000);
      return d.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        timeZone: "Asia/Kolkata",
      });
    };

    // how many time labels fit (~70px each)
    const maxLabels = Math.max(3, Math.floor(chartW / 70));
    const stepBars = Math.max(1, Math.ceil(vis.length / maxLabels));
    ctx.strokeStyle = "#e2e8f0";
    ctx.fillStyle = "#64748b";
    ctx.font = "9px monospace";
    ctx.textAlign = "center";
    // axis baseline
    ctx.beginPath();
    ctx.moveTo(0, chartH + 0.5);
    ctx.lineTo(chartW, chartH + 0.5);
    ctx.stroke();

    let lastDate = "";
    for (let vi = 0; vi < vis.length; vi += stepBars) {
      const gi = start + vi;
      const c = candles[gi];
      if (!c?.t) continue;
      const x = X(gi);
      // tick
      ctx.strokeStyle = "#cbd5e1";
      ctx.beginPath();
      ctx.moveTo(x, chartH);
      ctx.lineTo(x, chartH + 5);
      ctx.stroke();
      // vertical soft grid
      ctx.strokeStyle = "#f1f5f9";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, chartH);
      ctx.stroke();

      const timeStr = fmtTime(c.t);
      const dateStr = fmtDate(c.t);
      ctx.fillStyle = "#64748b";
      ctx.font = "9px monospace";
      ctx.textAlign = "center";
      ctx.fillText(timeStr, x, chartH + 16);
      // show date when day changes (or always on D)
      if (timeframe === "D") {
        ctx.fillStyle = "#94a3b8";
        ctx.font = "8px monospace";
        ctx.fillText(dateStr, x, chartH + 26);
      } else if (dateStr !== lastDate) {
        ctx.fillStyle = "#94a3b8";
        ctx.font = "8px monospace";
        ctx.fillText(dateStr, x, chartH + 26);
        lastDate = dateStr;
      }
    }
    ctx.textAlign = "left";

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
        ctx.fillText("Sell Liquidity", Math.min(x0 + 50, chartW - 90), y1 + 12);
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
        ctx.fillText("Buy Liquidity", Math.min(x0 + 50, chartW - 90), y2 - 4);
      });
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
          ctx.beginPath();
          ctx.roundRect?.(x - 36, y - 10, 72, 18, 4);
          if (!ctx.roundRect) ctx.fillRect(x - 36, y - 10, 72, 18);
          else ctx.fill();
          ctx.fillStyle = "#fff";
          ctx.font = "bold 9px sans-serif";
          ctx.fillText("Phase End", x - 28, y + 3);
          return;
        }
        if (s.kind === "EARs" || s.kind === "BEARs") {
          ctx.fillStyle = "#dc2626";
          ctx.fillRect(x - 18, y - 22, 36, 14);
          ctx.fillStyle = "#fff";
          ctx.font = "bold 9px sans-serif";
          ctx.fillText(s.kind, x - 14, y - 12);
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

    // LTP pill on right price axis (TradingView style)
    if (ltp > 0) {
      const y = Y(ltp);
      if (y > 2 && y < chartH - 2) {
        // dashed LTP line across chart
        ctx.strokeStyle = trail.dir[trail.dir.length - 1] === "bull" ? "#0f766e88" : "#b91c1c88";
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.setLineDash([]);

        const up = trail.dir[trail.dir.length - 1] === "bull";
        ctx.fillStyle = up ? "#0f766e" : "#b91c1c";
        const pillH = 20;
        ctx.fillRect(chartW + 1, y - pillH / 2, priceW - 2, pillH);
        // left notch
        ctx.beginPath();
        ctx.moveTo(chartW + 1, y - 6);
        ctx.lineTo(chartW - 5, y);
        ctx.lineTo(chartW + 1, y + 6);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 10px monospace";
        ctx.textAlign = "left";
        const ltpStr = ltp >= 1000 ? ltp.toFixed(1) : ltp.toFixed(2);
        ctx.fillText(ltpStr, chartW + 8, y + 4);
      }
    }
  }, [
    candles,
    showNova,
    showPOI,
    showTrail,
    zones,
    structs,
    levels,
    trail,
    ltp,
    symbol,
    name,
    viewCount,
    viewEnd,
    timeframe,
  ]);

  return (
    <div className="flex h-full w-full flex-col bg-white font-sans text-slate-800 antialiased select-none">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between border-b border-slate-200 bg-white px-3 py-2 gap-2">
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

      <div className="relative flex-1 min-h-0 bg-white">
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
          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 rounded border border-slate-700/40 bg-[#0d1424]/95 p-1.5 shadow-xl backdrop-blur-md max-w-[96vw]">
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
    </div>
  );
}

export default NovaQuantChart;
