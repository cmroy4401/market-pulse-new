import React, { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { useMarketStore } from "../store/useMarketStore";
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from "../data/instruments";

export type Timeframe = "1m" | "3m" | "5m" | "15m" | "1h" | "D";

export interface Candle {
  t: number;          // Timestamp or index
  o: number;          // Open
  h: number;          // High
  l: number;          // Low
  c: number;          // Close
  v: number;          // Total Volume
  bv?: number;        // Buyer Volume
  timeLabel?: string;  // Formatted date or time label
}

export type DrawTool = "none" | "h" | "t";
export type DrawItem =
  | { kind: "h"; p: number }
  | { kind: "t"; a: [number, number]; b: [number, number] };

export function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export function vwapSeries(candles: Candle[]) {
  let pv = 0, vv = 0, pv2 = 0;
  return candles.map((k) => {
    const tp = (k.h + k.l + k.c) / 3;
    pv += tp * k.v;
    vv += k.v;
    pv2 += tp * tp * k.v;
    const vw = vv ? pv / vv : tp;
    const sd = vv ? Math.sqrt(Math.max(0, pv2 / vv - vw * vw)) : 0;
    return { vwap: vw, sd };
  });
}

export function findOrderBlocks(c: Candle[]) {
  const obs: { i: number; lo: number; hi: number; dir: 1 | -1 }[] = [];
  if (c.length < 8) return obs;
  for (let i = 1; i < c.length - 3; i++) {
    const move = c[i + 3].c - c[i].c;
    const range = Math.abs(c[i].h - c[i].l) || 1e-9;
    if (c[i].c < c[i].o && move > range * 1.8) obs.push({ i, lo: c[i].l, hi: c[i].h, dir: 1 });
    if (c[i].c > c[i].o && -move > range * 1.8) obs.push({ i, lo: c[i].l, hi: c[i].h, dir: -1 });
  }
  return obs.slice(-6);
}

export function findFVGs(c: Candle[]) {
  const out: { i: number; lo: number; hi: number; dir: 1 | -1 }[] = [];
  for (let i = 2; i < c.length; i++) {
    if (c[i - 2].h < c[i].l) out.push({ i, lo: c[i - 2].h, hi: c[i].l, dir: 1 });
    if (c[i - 2].l > c[i].h) out.push({ i, lo: c[i].h, hi: c[i - 2].l, dir: -1 });
  }
  return out.slice(-6);
}

export function aggregate(c: Candle[], n: number): Candle[] {
  if (n <= 1 || c.length === 0) return c;
  const out: Candle[] = [];
  for (let i = 0; i < c.length; i += n) {
    const g = c.slice(i, i + n);
    out.push({
      t: g[0].t,
      o: g[0].o,
      c: g[g.length - 1].c,
      h: Math.max(...g.map((k) => k.h)),
      l: Math.min(...g.map((k) => k.l)),
      v: g.reduce((a, k) => a + k.v, 0),
      bv: g.reduce((a, k) => a + (k.bv || 0), 0),
      timeLabel: g[0].timeLabel,
    });
  }
  return out;
}

export function minuteLabel(t: number): string {
  if (t > 1000000000) {
    const d = new Date(t * 1000);
    return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  const m = 555 + t;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}


/** 7-rule panel under chart (SMC / ICT / Vol / CVD / EMA / VWAP / ORB) */
export type ChartRule = { id: number; name: string; dir: -1 | 0 | 1; note: string };

function swingsHL(c: Candle[]) {
  const highs: { i: number; p: number }[] = [];
  const lows: { i: number; p: number }[] = [];
  for (let i = 2; i < c.length - 2; i++) {
    if (
      c[i].h > c[i - 1].h &&
      c[i].h > c[i - 2].h &&
      c[i].h >= c[i + 1].h &&
      c[i].h >= c[i + 2].h
    )
      highs.push({ i, p: c[i].h });
    if (
      c[i].l < c[i - 1].l &&
      c[i].l < c[i - 2].l &&
      c[i].l <= c[i + 1].l &&
      c[i].l <= c[i + 2].l
    )
      lows.push({ i, p: c[i].l });
  }
  return { highs, lows };
}

export function computeChartRules(
  candles: Candle[],
  ltp: number,
  prevClose: number
): ChartRule[] {
  const c = candles;
  if (c.length < 20 || ltp <= 0) {
    return [
      { id: 1, name: "SMC", dir: 0, note: "Need data" },
      { id: 2, name: "ICT", dir: 0, note: "Need data" },
      { id: 3, name: "Volume", dir: 0, note: "Need data" },
      { id: 4, name: "CVD", dir: 0, note: "Need data" },
      { id: 5, name: "EMA", dir: 0, note: "Need data" },
      { id: 6, name: "VWAP", dir: 0, note: "Need data" },
      { id: 7, name: "ORB", dir: 0, note: "Need data" },
    ];
  }

  const last = c[c.length - 1];
  const px = ltp || last.c;
  const rules: ChartRule[] = [];
  const { highs, lows } = swingsHL(c);
  const sh = highs.at(-1);
  const sl = lows.at(-1);

  // 1 SMC
  let smc: -1 | 0 | 1 = 0;
  let smcNote = "Ranging";
  const obs = findOrderBlocks(c);
  if (sh && px > sh.p) {
    const prevTrendDown = highs.length > 1 && highs.at(-2)!.p > sh.p;
    smc = 1;
    smcNote = prevTrendDown ? "Bullish CHoCH" : "Bullish BOS";
  } else if (sl && px < sl.p) {
    const prevTrendUp = lows.length > 1 && lows.at(-2)!.p < sl.p;
    smc = -1;
    smcNote = prevTrendUp ? "Bearish CHoCH" : "Bearish BOS";
  } else if (obs.length) {
    const ob = obs.at(-1)!;
    if (px >= ob.lo && px <= ob.hi * 1.003) {
      smc = ob.dir;
      smcNote = ob.dir > 0 ? "At bullish OB" : "At bearish OB";
    }
  }
  rules.push({ id: 1, name: "SMC", dir: smc, note: smcNote });

  // 2 ICT
  const fvgs = findFVGs(c.slice(-30));
  const lastF = fvgs.at(-1);
  let ict: -1 | 0 | 1 = 0;
  let ictNote = "No FVG";
  const sliceMid = c.slice(-12, -2);
  if (sliceMid.length >= 3) {
    const prevLow = Math.min(...sliceMid.map((k) => k.l));
    const prevHigh = Math.max(...sliceMid.map((k) => k.h));
    if (last.l < prevLow && last.c > prevLow) {
      ict = 1;
      ictNote = "SSL sweep";
    } else if (last.h > prevHigh && last.c < prevHigh) {
      ict = -1;
      ictNote = "BSL sweep";
    } else if (lastF) {
      ict = lastF.dir;
      ictNote = lastF.dir > 0 ? "Bull FVG" : "Bear FVG";
    }
  } else if (lastF) {
    ict = lastF.dir;
    ictNote = lastF.dir > 0 ? "Bull FVG" : "Bear FVG";
  }
  rules.push({ id: 2, name: "ICT", dir: ict, note: ictNote });

  // 3 Volume RVOL
  const recent = c.slice(-3).reduce((a, k) => a + k.v, 0) / 3;
  const baseSlice = c.slice(-33, -3);
  const base =
    baseSlice.length > 0
      ? baseSlice.reduce((a, k) => a + k.v, 0) / baseSlice.length
      : 1;
  const rvol = base ? recent / base : 1;
  const ref = c[Math.max(0, c.length - 4)];
  const vel = ref && ref.c ? ((last.c - ref.c) / ref.c) * 100 : 0;
  const vdir: -1 | 0 | 1 = rvol >= 2.5 ? (vel >= 0 ? 1 : -1) : 0;
  rules.push({
    id: 3,
    name: "Volume",
    dir: vdir,
    note: `RVOL ${rvol.toFixed(1)}x`,
  });

  // 4 CVD (approx buyer vol if bv missing)
  let cvd = 0;
  const cvdS: number[] = [];
  for (const k of c) {
    const bv =
      k.bv != null && k.bv > 0
        ? k.bv
        : k.c >= k.o
        ? k.v * 0.55
        : k.v * 0.45;
    cvd += 2 * bv - k.v;
    cvdS.push(cvd);
  }
  const slope = cvd - (cvdS[cvdS.length - 11] ?? 0);
  rules.push({
    id: 4,
    name: "CVD",
    dir: slope > 0 ? 1 : slope < 0 ? -1 : 0,
    note: slope > 0 ? "Accumulation" : slope < 0 ? "Distribution" : "Flat",
  });

  // 5 EMA ribbon
  const closes = c.map((k) => k.c);
  const e9 = ema(closes, 9).at(-1)!;
  const e21 = ema(closes, 21).at(-1)!;
  const e50 = ema(closes, 50).at(-1)!;
  const e200 = ema(closes, Math.min(200, closes.length)).at(-1)!;
  const er: -1 | 0 | 1 =
    e9 > e21 && e21 > e50 && e50 > e200
      ? 1
      : e9 < e21 && e21 < e50 && e50 < e200
      ? -1
      : 0;
  rules.push({
    id: 5,
    name: "EMA",
    dir: er,
    note: er ? (er > 0 ? "9>21>50>200" : "9<21<50<200") : "Mixed",
  });

  // 6 VWAP σ
  const vw = vwapSeries(c).at(-1)!;
  const dev = vw.sd ? (px - vw.vwap) / vw.sd : 0;
  rules.push({
    id: 6,
    name: "VWAP",
    dir: dev > 1 ? 1 : dev < -1 ? -1 : 0,
    note: `${dev >= 0 ? "+" : ""}${dev.toFixed(1)}σ`,
  });

  // 7 ORB — first ~15 bars of series as opening range proxy
  const or = c.slice(0, Math.min(15, c.length));
  const orH = Math.max(...or.map((k) => k.h));
  const orL = Math.min(...or.map((k) => k.l));
  const orb: -1 | 0 | 1 =
    c.length > 15 ? (px > orH ? 1 : px < orL ? -1 : 0) : 0;
  rules.push({
    id: 7,
    name: "ORB",
    dir: orb,
    note: orb ? (orb > 0 ? "Above ORH" : "Below ORL") : "Inside OR",
  });

  return rules;
}


const THEME = {
  bg: "#07090e",
  axisBg: "#0a0e17",
  grid: "#161c28",
  text: "#94a3b8",
  bull: "#00f0a8",
  bear: "#ff2e63",
  ema9: "#f59e0b",
  ema21: "#0ea5e9",
  ema50: "#a855f7",
  ema200: "#475569",
  vwap: "#ffffff",
  orb: "#eab308",
};

export interface InstitutionalChartProps {
  symbol?: string;
  name?: string;
  ltp?: number;
  prevClose?: number;
  candles?: Candle[];
  onClose?: () => void;
}

export function InstitutionalChart({
  symbol = "NIFTY 50",
  name,
  ltp: propLtp,
  prevClose: propPrevClose,
  candles: inputCandles,
  onClose,
}: InstitutionalChartProps) {
  const quotes = useMarketStore((s) => s.quotes);

  const cleanSymbol = useMemo(() => {
    return (symbol || "").toUpperCase().trim().replace(/^(NSE|BSE):/, "");
  }, [symbol]);

  const liveQuote = quotes[cleanSymbol] || quotes[symbol || ""] || null;

  const urlParams = useMemo(() => {
    if (typeof window === "undefined") return { ltp: null, prevClose: null, chg: null };
    const p = new URLSearchParams(window.location.search);
    const l = p.get("ltp");
    const pc = p.get("prevClose");
    const c = p.get("chg");
    return {
      ltp: l ? parseFloat(l) : null,
      prevClose: pc ? parseFloat(pc) : null,
      chg: c ? parseFloat(c) : null,
    };
  }, []);

  const [tf, setTf] = useState<Timeframe>("1m");
  const [indicators, setIndicators] = useState({ ema: true, vwap: true, ob: true, fvg: true });
  const [tool, setTool] = useState<DrawTool>("none");
  const [draws, setDraws] = useState<DrawItem[]>([]);
  const [pendingPoint, setPendingPoint] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const hoverRef = useRef<{ x: number; y: number } | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const rafRef = useRef(0);
  const panRafRef = useRef(0);

  // Zoom & Pan state (TradingView-like)
  const [zoomBars, setZoomBars] = useState<number>(80); // fewer bars = horizontal zoom in
  const [panOffset, setPanOffset] = useState<number>(0);   // Bars scrolled back in time
  const [priceScale, setPriceScale] = useState<number>(1); // >1 = candles taller (price zoom)
  const [isDragging, setIsDragging] = useState(false);
  const dragModeRef = useRef<"pan" | "price" | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; pan: number; priceScale: number }>({
    x: 0,
    y: 0,
    pan: 0,
    priceScale: 1,
  });
  const touchDistRef = useRef<number | null>(null);
  const touchBarsRef = useRef<number>(80);

  const [fetchedCandles, setFetchedCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [isDemo, setIsDemo] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const geo = useRef({ min: 0, max: 1, n: 1, w: 1, h: 1, visibleStart: 0, visibleEnd: 0 });

  useEffect(() => {
    setDraws([]);
    setPanOffset(0);
    setPriceScale(1);
  }, [symbol, tf]);

  // Match instrumentKey for Upstox API (must be exact trading key)
  const instrumentKey = useMemo(() => {
    const INDEX_KEYS: Record<string, string> = {
      NIFTY: "NSE_INDEX|Nifty 50",
      BANKNIFTY: "NSE_INDEX|Nifty Bank",
      FINNIFTY: "NSE_INDEX|Nifty Fin Service",
      MIDCPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
      SENSEX: "BSE_INDEX|SENSEX",
      INDIAVIX: "NSE_INDEX|India VIX",
    };
    if (INDEX_KEYS[cleanSymbol]) return INDEX_KEYS[cleanSymbol];

    const all = [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS];
    const found = all.find(
      (item) =>
        item.symbol.toUpperCase() === cleanSymbol ||
        item.name.toUpperCase() === (name || symbol || "").toUpperCase()
    );
    if (found?.instrumentKey) return found.instrumentKey;
    return `NSE_EQ|${cleanSymbol}`;
  }, [cleanSymbol, name, symbol]);

  // Fetch real market candles from Upstox (extended back dates)
  useEffect(() => {
    if (inputCandles && inputCandles.length > 0) return;

    let cancelled = false;
    setLoading(true);

    const fetchRealData = async () => {
      try {
        setFetchError(null);
        setIsDemo(false);

        // IST calendar date (UTC ISO date is wrong for Indian market near midnight)
        const istYmd = (d = new Date()) =>
          new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Kolkata",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(d);

        const toDate = istYmd();
        const past = new Date();
        if (tf === "D") past.setDate(past.getDate() - 400);
        else if (tf === "1h") past.setDate(past.getDate() - 30);
        else past.setDate(past.getDate() - 5);
        const fromDate = istYmd(past);

        const encodedKey = encodeURIComponent(instrumentKey);

        // Historical intervals: 1minute | 30minute | day
        // 3m/5m/15m → fetch 1m then aggregate
        let histInterval = "1minute";
        let intraInterval = "1minute";
        if (tf === "D") {
          histInterval = "day";
          intraInterval = "day";
        } else if (tf === "1h") {
          histInterval = "30minute";
          intraInterval = "30minute";
        }

        const token =
          useMarketStore.getState().settings?.accessToken ||
          (import.meta as any).env?.VITE_UPSTOX_ACCESS_TOKEN ||
          "";

        if (!token) {
          throw new Error("Upstox token missing (Cloudflare env VITE_UPSTOX_ACCESS_TOKEN)");
        }

        const headers: Record<string, string> = {
          Accept: "application/json",
          "Api-Version": "2.0",
          Authorization: `Bearer ${token}`,
        };

        const mapRaw = (raw: any[]): Candle[] =>
          (raw || [])
            .slice()
            .map((c: any, idx: number) => {
              const dt = new Date(c[0]);
              const timeLabel =
                tf === "D"
                  ? `${dt.getDate()} ${dt.toLocaleString("en-US", { month: "short", timeZone: "Asia/Kolkata" })}`
                  : dt.toLocaleTimeString("en-IN", {
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                      timeZone: "Asia/Kolkata",
                    });
              return {
                t: Math.floor(dt.getTime() / 1000) || idx,
                o: Number(c[1]),
                h: Number(c[2]),
                l: Number(c[3]),
                c: Number(c[4]),
                v: Number(c[5] || 0),
                timeLabel,
              };
            })
            .filter((c: Candle) => c.o > 0 && c.h > 0 && c.l > 0 && c.c > 0);

        // 1) Past days — historical endpoint (often EXCLUDES today)
        const histUrl = `https://api.upstox.com/v2/historical-candle/${encodedKey}/${histInterval}/${toDate}/${fromDate}`;
        const histRes = await fetch(histUrl, { headers });
        let histRaw: any[] = [];
        if (histRes.ok) {
          const histJson = await histRes.json();
          histRaw = histJson?.data?.candles || [];
        } else {
          const body = await histRes.text().catch(() => "");
          console.warn("Upstox historical HTTP", histRes.status, body.slice(0, 120));
        }

        // 2) TODAY session — intraday endpoint (this is what Zerodha/Upstox apps use for live day)
        // GET /v2/historical-candle/intraday/{instrument_key}/{interval}
        let intraRaw: any[] = [];
        if (tf !== "D") {
          const intraUrl = `https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/${intraInterval}`;
          const intraRes = await fetch(intraUrl, { headers });
          if (intraRes.ok) {
            const intraJson = await intraRes.json();
            intraRaw = intraJson?.data?.candles || [];
          } else {
            const body = await intraRes.text().catch(() => "");
            console.warn("Upstox intraday HTTP", intraRes.status, body.slice(0, 120));
            // Fallback: try historical with only today as from=to
            const todayUrl = `https://api.upstox.com/v2/historical-candle/${encodedKey}/${histInterval}/${toDate}/${toDate}`;
            const todayRes = await fetch(todayUrl, { headers });
            if (todayRes.ok) {
              const tj = await todayRes.json();
              intraRaw = tj?.data?.candles || [];
            }
          }
        }

        if (cancelled) return;

        // Merge: historical + today, dedupe by timestamp, sort ascending
        const byTs = new Map<number, Candle>();
        for (const c of [...mapRaw(histRaw), ...mapRaw(intraRaw)]) {
          byTs.set(c.t, c);
        }
        let list = Array.from(byTs.values()).sort((a, b) => a.t - b.t);

        if (list.length === 0) {
          throw new Error(
            `No candles from Upstox (key=${instrumentKey}). Check token scopes + instrument key.`
          );
        }

        if (tf === "3m") list = aggregate(list, 3);
        else if (tf === "5m") list = aggregate(list, 5);
        else if (tf === "15m") list = aggregate(list, 15);
        else if (tf === "1h" && histInterval === "30minute") list = aggregate(list, 2);

        // Keep recent bars for performance; prefer latest
        setFetchedCandles(list.length > 500 ? list.slice(-500) : list);
        setIsDemo(false);
        setLoading(false);
      } catch (e: any) {
        console.warn("Upstox candle fetch failed", e);
        if (!cancelled) {
          setFetchError(String(e?.message || e));
          setFetchedCandles([]);
          setIsDemo(true);
          setLoading(false);
        }
      }
    };

    fetchRealData();
    return () => {
      cancelled = true;
    };
  }, [inputCandles, instrumentKey, tf]);

  const ltp = useMemo(() => {
    return (
      liveQuote?.ltp ??
      urlParams.ltp ??
      propLtp ??
      (fetchedCandles.length ? fetchedCandles[fetchedCandles.length - 1].c : 0)
    );
  }, [liveQuote, urlParams, propLtp, fetchedCandles]);

  const prevClose = useMemo(() => {
    return (
      liveQuote?.prevClose ??
      urlParams.prevClose ??
      propPrevClose ??
      (fetchedCandles.length ? fetchedCandles[0].o : ltp)
    );
  }, [liveQuote, urlParams, propPrevClose, fetchedCandles, ltp]);

  const chg = useMemo(() => {
    return liveQuote?.changePct ?? urlParams.chg ?? (prevClose > 0 ? ((ltp - prevClose) / prevClose) * 100 : 0);
  }, [liveQuote, urlParams, prevClose, ltp]);

  // Real candles only — no demo / synthetic bars
  const allCandles: Candle[] = useMemo(() => {
    if (inputCandles && inputCandles.length > 0) return inputCandles;
    if (fetchedCandles && fetchedCandles.length > 0) return fetchedCandles;
    return [];
  }, [inputCandles, fetchedCandles]);

  const chartRules = useMemo(
    () => computeChartRules(allCandles, ltp || 0, prevClose || 0),
    [allCandles, ltp, prevClose]
  );

  // LIVE_LAST_CANDLE_PATCH: align last bar close with live WS LTP (today's tape)
  const displayCandles = useMemo(() => {
    if (!allCandles.length || !(ltp > 0)) return allCandles;
    const copy = allCandles.slice();
    const last = { ...copy[copy.length - 1] };
    last.c = ltp;
    last.h = Math.max(last.h, ltp);
    last.l = Math.min(last.l, ltp);
    copy[copy.length - 1] = last;
    return copy;
  }, [allCandles, ltp]);

  // Handle zoom bounds and visible slice
  const obZones = useMemo(() => findOrderBlocks(displayCandles), [displayCandles]);
  const fvgZones = useMemo(() => findFVGs(displayCandles), [displayCandles]);

  const { visibleCandles, startIndex, endIndex } = useMemo(() => {
    const total = displayCandles.length;
    if (total === 0) return { visibleCandles: [], startIndex: 0, endIndex: 0 };

    const bars = Math.min(total, Math.max(25, zoomBars));
    const maxPan = Math.max(0, total - bars);
    const clampedPan = Math.max(0, Math.min(maxPan, panOffset));

    const end = total - clampedPan;
    const start = Math.max(0, end - bars);
    return {
      visibleCandles: displayCandles.slice(start, end),
      startIndex: start,
      endIndex: end,
    };
  }, [displayCandles, zoomBars, panOffset]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2); // cap DPR for speed
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (!W || !H) return;

    // Resize canvas only when size/DPR changes (avoid full buffer clear every frame)
    if (sizeRef.current.w !== W || sizeRef.current.h !== H || sizeRef.current.dpr !== dpr) {
      cv.width = Math.floor(W * dpr);
      cv.height = Math.floor(H * dpr);
      sizeRef.current = { w: W, h: H, dpr };
    }
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, W, H);

    const rightGutter = W < 500 ? 75 : 85;
    const pw = W - rightGutter;

    if (!visibleCandles.length) return;

    const volH = Math.min(85, H * 0.14);
    const ph = H - volH - 26;

    let minPrice = Math.min(...visibleCandles.map((k) => k.l));
    let maxPrice = Math.max(...visibleCandles.map((k) => k.h));
    if (panOffset === 0 && ltp > 0) {
      minPrice = Math.min(minPrice, ltp);
      maxPrice = Math.max(maxPrice, ltp);
    }
    const mid = (minPrice + maxPrice) / 2;
    const half = Math.max((maxPrice - minPrice) / 2, 1e-6);
    // priceScale > 1 → tighter range → candles look bigger (TV / Zerodha style)
    const scale = Math.max(0.35, Math.min(8, priceScale));
    const pad = (half / scale) * 0.08 || 1;
    minPrice = mid - half / scale - pad;
    maxPrice = mid + half / scale + pad;

    geo.current = {
      min: minPrice,
      max: maxPrice,
      n: visibleCandles.length,
      w: pw,
      h: ph,
      visibleStart: startIndex,
      visibleEnd: endIndex,
      gutter: rightGutter,
    } as any;

    const X = (i: number) => (i + 0.5) * (pw / visibleCandles.length);
    const Y = (p: number) => ph - ((p - minPrice) / (maxPrice - minPrice)) * ph;
    const barW = Math.max(2, (pw / visibleCandles.length) * 0.72);

    // Grid lines
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = 1;
    for (let i = 1; i <= 6; i++) {
      const y = (ph / 6) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(pw, y);
      ctx.stroke();
    }
    for (let i = 1; i <= 6; i++) {
      const x = (pw / 6) * i;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H - 24);
      ctx.stroke();
    }

    // SMC Order Blocks — short segments only (not full page width)
    if (indicators.ob) {
      const segW = Math.max(barW * 4, 28);
      for (const ob of obZones) {
        const vi = ob.i - startIndex;
        if (vi < -5 || vi >= visibleCandles.length + 5) continue;
        const x = Math.max(0, X(vi) - segW * 0.15);
        const yTop = Y(ob.hi);
        const yBot = Y(ob.lo);
        const h = Math.max(2, yBot - yTop);
        ctx.fillStyle = ob.dir > 0 ? "rgba(0, 240, 168, 0.12)" : "rgba(255, 46, 99, 0.12)";
        ctx.fillRect(x, yTop, segW, h);
        ctx.strokeStyle = ob.dir > 0 ? "rgba(0, 240, 168, 0.55)" : "rgba(255, 46, 99, 0.55)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x, yTop, segW, h);
        ctx.fillStyle = ob.dir > 0 ? THEME.bull : THEME.bear;
        ctx.font = "9px monospace";
        ctx.fillText(ob.dir > 0 ? "OB+" : "OB-", x + 2, yTop - 3);
      }
    }

    // SMC FVGs — short segments
    if (indicators.fvg) {
      const segW = Math.max(barW * 4, 28);
      for (const f of fvgZones) {
        const vi = f.i - startIndex;
        if (vi < -5 || vi >= visibleCandles.length + 5) continue;
        const x = Math.max(0, X(vi) - segW * 0.15);
        const yTop = Y(f.hi);
        const yBot = Y(f.lo);
        const h = Math.max(2, yBot - yTop);
        ctx.fillStyle = f.dir > 0 ? "rgba(14, 165, 233, 0.14)" : "rgba(234, 179, 8, 0.14)";
        ctx.fillRect(x, yTop, segW, h);
        ctx.strokeStyle = f.dir > 0 ? "rgba(14, 165, 233, 0.45)" : "rgba(234, 179, 8, 0.45)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x, yTop, segW, h);
      }
    }

    // Candlesticks & Volume Histogram
    const maxVol = Math.max(...visibleCandles.map((k) => k.v), 1);
    visibleCandles.forEach((k, i) => {
      const isUp = k.c >= k.o;
      const x = X(i);
      const color = isUp ? THEME.bull : THEME.bear;

      // Wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, Y(k.h));
      ctx.lineTo(x, Y(k.l));
      ctx.stroke();

      // Body
      const yO = Y(k.o);
      const yC = Y(k.c);
      const top = Math.min(yO, yC);
      const height = Math.max(1, Math.abs(yC - yO));
      ctx.fillStyle = color;
      ctx.fillRect(x - barW / 2, top, barW, height);

      // Volume bar
      const vh = (k.v / maxVol) * (volH - 10);
      ctx.fillStyle = isUp ? "rgba(0, 240, 168, 0.22)" : "rgba(255, 46, 99, 0.22)";
      ctx.fillRect(x - barW / 2, H - 24 - vh, barW, vh);
    });

    // Indicators: EMA
    const closes = allCandles.map((k) => k.c);
    const drawEmaLine = (period: number, col: string) => {
      const full = ema(closes, period);
      const vals = full.slice(startIndex, endIndex);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      vals.forEach((val, i) => {
        if (val == null || Number.isNaN(val)) return;
        const x = X(i);
        const y = Y(val);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };

    if (indicators.ema) {
      drawEmaLine(9, THEME.ema9);
      drawEmaLine(21, THEME.ema21);
      drawEmaLine(50, THEME.ema50);
      drawEmaLine(200, THEME.ema200);
    }

    // Indicators: VWAP
    if (indicators.vwap && (tf === "1m" || tf === "3m" || tf === "5m" || tf === "15m")) {
      const v = vwapSeries(displayCandles).slice(startIndex, endIndex);
      ctx.strokeStyle = THEME.vwap;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      v.forEach((val, i) => {
        const x = X(i);
        const y = Y(val.vwap);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    // User Drawings (H-Line / Trend) — high contrast
    for (const d of draws) {
      if (d.kind === "h") {
        const y = Y(d.p);
        if (!Number.isFinite(y)) continue;
        ctx.strokeStyle = "#f8fafc";
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(pw, y);
        ctx.stroke();
        ctx.setLineDash([]);
        // price label
        ctx.fillStyle = "#f8fafc";
        ctx.font = "bold 10px monospace";
        ctx.textAlign = "left";
        ctx.fillText(d.p.toFixed(2), 6, y - 4);
      } else if (d.kind === "t") {
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(d.a[0], d.a[1]);
        ctx.lineTo(d.b[0], d.b[1]);
        ctx.stroke();
        // endpoints
        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.arc(d.a[0], d.a[1], 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(d.b[0], d.b[1], 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Pending first point for Trend tool
    if (pendingPoint) {
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(pendingPoint[0], pendingPoint[1], 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(pendingPoint[0], pendingPoint[1]);
      const hv = hoverRef.current || hover;
      if (hv) {
        ctx.lineTo(hv.x, hv.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // Live LTP dashed tracker line
    if (ltp > 0 && panOffset === 0) {
      const ltpY = Y(ltp);
      ctx.strokeStyle = chg >= 0 ? THEME.bull : THEME.bear;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, ltpY);
      ctx.lineTo(pw, ltpY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Right-side Price Axis & Scales
    ctx.fillStyle = THEME.axisBg;
    ctx.fillRect(pw, 0, rightGutter, H);
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pw, 0);
    ctx.lineTo(pw, H);
    ctx.stroke();

    ctx.fillStyle = THEME.text;
    ctx.font = "10px monospace";
    ctx.textAlign = "left";

    const priceSteps = 6;
    for (let i = 0; i <= priceSteps; i++) {
      const p = minPrice + ((maxPrice - minPrice) / priceSteps) * i;
      const y = Y(p);
      if (y >= 10 && y <= ph + 10) {
        ctx.fillText(p.toFixed(2), pw + 6, y + 3);
      }
    }

    // Live LTP badge
    if (ltp > 0 && panOffset === 0) {
      const ltpY = Y(ltp);
      const badgeH = 20;
      const badgeW = rightGutter - 8;
      const badgeY = Math.max(12, Math.min(ph - 10, ltpY));

      ctx.fillStyle = chg >= 0 ? THEME.bull : THEME.bear;
      ctx.beginPath();
      ctx.roundRect(pw + 4, badgeY - badgeH / 2, badgeW, badgeH, 3);
      ctx.fill();

      ctx.fillStyle = "#000000";
      ctx.font = "bold 11px monospace";
      ctx.fillText(ltp.toFixed(2), pw + 7, badgeY + 4);
    }

    // Bottom Time Axis
    ctx.fillStyle = THEME.axisBg;
    ctx.fillRect(0, H - 24, W, 24);
    ctx.strokeStyle = THEME.grid;
    ctx.beginPath();
    ctx.moveTo(0, H - 24);
    ctx.lineTo(W, H - 24);
    ctx.stroke();

    ctx.fillStyle = THEME.text;
    ctx.font = "10px sans-serif";
    ctx.textAlign = "center";

    const labelInterval = Math.max(1, Math.floor(visibleCandles.length / 6));
    for (let i = 0; i < visibleCandles.length; i += labelInterval) {
      const label = visibleCandles[i].timeLabel || minuteLabel(visibleCandles[i].t);
      ctx.fillText(label, X(i), H - 8);
    }

    // Interactive Crosshair HUD
    const hoverNow = hoverRef.current || hover;
    if (hoverNow && hoverNow.x < pw && hoverNow.y < ph) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.4)";
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);

      ctx.beginPath();
      ctx.moveTo(hoverNow.x, 0);
      ctx.lineTo(hoverNow.x, ph);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, hoverNow.y);
      ctx.lineTo(pw, hoverNow.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const idx = Math.min(
        visibleCandles.length - 1,
        Math.max(0, Math.floor((hoverNow.x / pw) * visibleCandles.length))
      );
      const k = visibleCandles[idx];
      const hoverPrice = maxPrice - (hoverNow.y / ph) * (maxPrice - minPrice);

      ctx.fillStyle = "#1e293b";
      ctx.fillRect(pw + 2, hoverNow.y - 9, rightGutter - 4, 18);
      ctx.fillStyle = "#ffffff";
      ctx.font = "10px monospace";
      ctx.textAlign = "left";
      ctx.fillText(hoverPrice.toFixed(2), pw + 6, hoverNow.y + 4);

      ctx.fillStyle = "rgba(7, 9, 14, 0.85)";
      ctx.fillRect(8, 8, 330, 20);
      ctx.fillStyle = THEME.text;
      ctx.font = "10px monospace";
      ctx.textAlign = "left";
      const ohlcText = `O:${k.o.toFixed(2)} H:${k.h.toFixed(2)} L:${k.l.toFixed(2)} C:${k.c.toFixed(2)} V:${(k.v / 1000).toFixed(0)}k`;
      ctx.fillText(ohlcText, 12, 22);
    }
  }, [visibleCandles, startIndex, endIndex, indicators, draws, hover, pendingPoint, ltp, chg, tf, panOffset, priceScale, obZones, fvgZones]);

  // Pointer: pan chart OR vertical-zoom on right price scale (TV / Zerodha style)
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool !== "none") return;
    const cv = canvasRef.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left;
    const pw = geo.current.w || r.width * 0.85;
    const mode = x >= pw ? "price" : "pan";
    dragModeRef.current = mode;
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      pan: panOffset,
      priceScale,
    };
    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch (_) {}
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    hoverRef.current = { x, y };

    if (!isDragging) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        setHover(hoverRef.current);
      });
      return;
    }

    if (tool !== "none") return;

    if (dragModeRef.current === "price") {
      // Drag up on price axis → candles bigger; down → smaller
      const dy = dragStartRef.current.y - e.clientY;
      const next = Math.max(
        0.35,
        Math.min(8, dragStartRef.current.priceScale * Math.exp(dy / 180))
      );
      cancelAnimationFrame(panRafRef.current);
      panRafRef.current = requestAnimationFrame(() => setPriceScale(next));
      return;
    }

    // Horizontal pan
    const dx = e.clientX - dragStartRef.current.x;
    const pw = geo.current.w || 300;
    const barWidth = pw / Math.max(1, visibleCandles.length || 80);
    const barsShift = Math.round(dx / Math.max(barWidth, 2));
    const next = Math.max(0, dragStartRef.current.pan + barsShift);
    cancelAnimationFrame(panRafRef.current);
    panRafRef.current = requestAnimationFrame(() => setPanOffset(next));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasDrag = isDragging;
    const mode = dragModeRef.current;
    setIsDragging(false);
    dragModeRef.current = null;
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (tool !== "none" && !wasDrag && e.pointerType !== "mouse" && mode !== "price") {
      placeDrawing(e.clientX, e.clientY);
    }
  };

  // Wheel: over price axis = vertical zoom; over chart = time zoom / pan
  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const cv = canvasRef.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left;
    const pw = geo.current.w || r.width * 0.85;

    if (x >= pw || e.shiftKey) {
      // Price scale zoom
      const factor = e.deltaY > 0 ? 0.92 : 1.08;
      setPriceScale((prev) => Math.max(0.35, Math.min(8, prev * factor)));
      return;
    }

    if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      const factor = e.deltaY > 0 ? 1.12 : 0.88;
      setZoomBars((prev) => Math.min(180, Math.max(30, Math.round(prev * factor))));
    } else {
      const shift = e.deltaX > 0 ? 4 : -4;
      setPanOffset((prev) => Math.max(0, prev + shift));
    }
  };

  // Two-finger pinch zoom (mobile) — same as Upstox / TV chart area
  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchDistRef.current = Math.hypot(dx, dy);
      touchBarsRef.current = zoomBars;
      setIsDragging(false);
      dragModeRef.current = null;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 2 && touchDistRef.current) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = touchDistRef.current / Math.max(dist, 1);
      // Pinch out → fewer bars (zoom in); pinch in → more bars
      const next = Math.min(180, Math.max(30, Math.round(touchBarsRef.current * ratio)));
      setZoomBars(next);
    }
  };

  const handleTouchEnd = () => {
    touchDistRef.current = null;
  };

  const placeDrawing = (clientX: number, clientY: number) => {
    if (tool === "none") return;
    const cv = canvasRef.current;
    if (!cv) return;
    const r = cv.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;

    const { min, max, h } = geo.current;
    if (!h || !Number.isFinite(min) || !Number.isFinite(max) || max === min) return;

    // Only place inside price pane (not volume gutter)
    if (y < 0 || y > h) return;

    const p = max - (y / h) * (max - min);
    if (!Number.isFinite(p)) return;

    if (tool === "h") {
      setDraws((d) => [...d, { kind: "h", p }]);
      setTool("none");
      setPendingPoint(null);
    } else if (tool === "t") {
      if (!pendingPoint) {
        setPendingPoint([x, y]);
      } else {
        setDraws((d) => [...d, { kind: "t", a: pendingPoint, b: [x, y] }]);
        setPendingPoint(null);
        setTool("none");
      }
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.stopPropagation();
    placeDrawing(e.clientX, e.clientY);
  };

  return (
    <div
      ref={containerRef}
      className="flex flex-col w-full h-full bg-[#07090e] text-slate-100 p-2 sm:p-4 select-none font-sans overflow-hidden"
    >
      {/* Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#161c28] pb-2 mb-2 shrink-0">
        <div className="flex items-center gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base sm:text-xl font-bold tracking-tight text-white">{symbol}</span>
              <span className="text-[10px] sm:text-xs px-2 py-0.5 rounded bg-[#161c28] text-emerald-400 font-semibold border border-emerald-500/20">
                NSE · SMC Institutional
              </span>
              {loading && <span className="text-[10px] text-amber-400 animate-pulse">Loading data...</span>}
            </div>
            {name && name !== symbol && (
              <span className="text-[11px] text-slate-400 block">{name}</span>
            )}
          </div>
          <div className="flex items-baseline gap-2 pl-3 border-l border-[#161c28]">
            <span className="text-base sm:text-2xl font-bold font-mono">₹{ltp.toFixed(2)}</span>
            <span
              className="text-xs sm:text-sm font-semibold"
              style={{ color: chg >= 0 ? THEME.bull : THEME.bear }}
            >
              {chg >= 0 ? "+" : ""}{chg.toFixed(2)}%
            </span>
          </div>
        </div>

        {onClose && (
          <button
            onClick={onClose}
            className="px-3 py-1 rounded bg-[#161c28] hover:bg-[#1e293b] text-slate-300 hover:text-white text-xs transition-colors border border-[#1e293b]"
          >
            ✕ Close Tab
          </button>
        )}
      </div>

      {/* Toolbar Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs shrink-0">
        {/* Timeframes */}
        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
          {(["1m", "3m", "5m", "15m", "1h", "D"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTf(t)}
              className={`px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors ${
                tf === t
                  ? "bg-[#1e293b] border-emerald-500 text-[#00f0a8]"
                  : "border-[#1e293b] text-slate-400 hover:text-white hover:bg-[#161c28]"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Zoom & Pan Controls + Indicators */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Zoom In & Out */}
          <div className="flex items-center border border-[#1e293b] rounded bg-[#0d131f] overflow-hidden">
            <button
              onClick={() => setZoomBars((z) => Math.max(30, z - 25))}
              className="px-2 py-0.5 text-xs text-slate-300 hover:text-white hover:bg-[#1e293b] font-bold"
              title="Zoom In (Bada Karein)"
            >
              +
            </button>
            <span className="px-1.5 text-[10px] text-slate-500 border-x border-[#1e293b]">Zoom</span>
            <button
              onClick={() => setZoomBars((z) => Math.min(180, z + 25))}
              className="px-2 py-0.5 text-xs text-slate-300 hover:text-white hover:bg-[#1e293b] font-bold"
              title="Zoom Out (Chota Karein)"
            >
              -
            </button>
          </div>

          {panOffset > 0 && (
            <button
              onClick={() => setPanOffset(0)}
              className="px-2 py-0.5 rounded border border-cyan-800 text-cyan-400 hover:bg-cyan-950/40 text-[10px] font-semibold"
            >
              Live
            </button>
          )}

          <span className="text-slate-700">|</span>

          {(["ema", "vwap", "ob", "fvg"] as const).map((k) => (
            <button
              key={k}
              onClick={() => setIndicators((s) => ({ ...s, [k]: !s[k] }))}
              className={`px-2 py-1 rounded border text-[11px] font-semibold transition-colors ${
                indicators[k]
                  ? "bg-[#1e293b] border-sky-500 text-sky-400"
                  : "border-[#1e293b] text-slate-500 hover:text-slate-300"
              }`}
            >
              {k.toUpperCase()}
            </button>
          ))}

          <span className="text-slate-700">|</span>

          <button
            type="button"
            onClick={() => {
              setPendingPoint(null);
              setTool((t) => (t === "h" ? "none" : "h"));
            }}
            className={`px-2 py-1 rounded border text-[11px] font-semibold transition-colors ${
              tool === "h"
                ? "bg-[#1e293b] border-emerald-500 text-[#00f0a8]"
                : "border-[#1e293b] text-slate-400 hover:text-slate-200"
            }`}
          >
            H-Line
          </button>

          <button
            type="button"
            onClick={() => {
              setPendingPoint(null);
              setTool((t) => (t === "t" ? "none" : "t"));
            }}
            className={`px-2 py-1 rounded border text-[11px] font-semibold transition-colors ${
              tool === "t"
                ? "bg-[#1e293b] border-emerald-500 text-[#00f0a8]"
                : "border-[#1e293b] text-slate-400 hover:text-slate-200"
            }`}
          >
            Trend
          </button>

          {tool !== "none" && (
            <span className="text-[10px] text-amber-300/90 font-medium">
              {tool === "h" ? "Click chart = horizontal line" : pendingPoint ? "Click 2nd point" : "Click 1st point"}
            </span>
          )}

          {draws.length > 0 && (
            <button
              onClick={() => setDraws([])}
              className="px-2 py-1 rounded border border-rose-950 text-rose-400 hover:bg-rose-950/40 text-[11px] font-semibold transition-colors"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Main Responsive Canvas View with Drag Pan & Wheel Zoom */}
      <div className="relative flex-1 w-full min-h-0 bg-[#07090e] rounded border border-[#161c28] overflow-hidden">
        {!loading && allCandles.length === 0 && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <div className="rounded-xl border border-rose-500/30 bg-slate-950/95 px-4 py-3 text-center shadow-xl max-w-sm">
            <div className="text-sm font-bold text-rose-300">No live candles</div>
            <div className="text-[11px] text-slate-400 mt-1">
              {fetchError
                ? fetchError.slice(0, 120)
                : "Upstox history empty — check access token / CORS"}
            </div>
          </div>
        </div>
      )}
      {loading && (
        <div className="absolute top-12 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-emerald-500/30 bg-slate-950/90 px-3 py-1.5 text-[11px] font-bold text-emerald-300 pointer-events-none">
          Loading candles…
        </div>
      )}
      <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            setHover(null);
            setIsDragging(false);
            dragModeRef.current = null;
          }}
          onWheel={handleWheel}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onClick={handleClick}
          className={`absolute inset-0 w-full h-full touch-none select-none ${
            tool !== "none"
              ? "cursor-crosshair"
              : isDragging
              ? "cursor-grabbing"
              : "cursor-grab"
          }`}
          style={{ touchAction: "none" }}
        />
      </div>

      {/* 7-Rule signal panel (stock + index) */}
      <div className="mt-2 grid grid-cols-2 gap-1.5 shrink-0">
        {chartRules.map((r) => {
          const color =
            r.dir > 0
              ? "text-emerald-400 border-emerald-500/25 bg-emerald-950/20"
              : r.dir < 0
              ? "text-rose-400 border-rose-500/25 bg-rose-950/20"
              : "text-slate-400 border-slate-700/50 bg-slate-900/40";
          return (
            <div
              key={r.id}
              className={`rounded-lg border px-2.5 py-1.5 ${color}`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                {r.id}. {r.name}
              </div>
              <div className="text-[11px] sm:text-xs font-semibold mt-0.5 leading-tight">
                {r.note}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default InstitutionalChart;
