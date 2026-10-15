/**
 * NovaQuant V6.9 Chart — design as provided
 * Candles: live Upstox historical/intraday (no mock)
 * Opens via ?chart=SYMBOL (own tab)
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMarketStore } from '../store/useMarketStore';
import { TRACKED_INDICES } from '../data/instruments';

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface NovaStep {
  idx: number;
  val: number;
  dir: 'bear' | 'bull';
}

export interface NovaHUD {
  rsi: number;
  diPlus: number;
  diMinus: number;
  adx: number;
  vol: number;
  mtf: { tf: string; bull: boolean }[];
  heatMapScore: number;
}

function rsiWilder(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }
  const ag = gains / period;
  const al = losses / period;
  if (al === 0) return 100;
  const rs = ag / al;
  return Math.round((100 - 100 / (1 + rs)) * 10) / 10;
}

/** Step trailing ribbon hugging highs/lows */
export function computeNovaSteps(candles: Candle[]): NovaStep[] {
  if (!candles.length) return [];
  const steps: NovaStep[] = [];
  let dir: 'bear' | 'bull' = candles[candles.length - 1].c < candles[0].c ? 'bear' : 'bull';
  let currentStep = dir === 'bear' ? candles[0].h : candles[0].l;

  for (let i = 0; i < candles.length; i++) {
    const k = candles[i];
    if (dir === 'bear') {
      if (k.h < currentStep - (currentStep * 0.0003 || 2)) {
        currentStep = Math.max(k.h * 1.0002, currentStep * 0.9995);
      } else {
        currentStep = Math.max(currentStep, k.h * 1.0003);
      }
      if (i > 5 && k.c > currentStep) dir = 'bull';
    } else {
      if (k.l > currentStep + (currentStep * 0.0003 || 2)) {
        currentStep = Math.min(k.l * 0.9998, currentStep * 1.0005);
      } else {
        currentStep = Math.min(currentStep, k.l * 0.9997);
      }
      if (i > 5 && k.c < currentStep) dir = 'bear';
    }
    steps.push({ idx: i, val: currentStep, dir });
  }
  return steps;
}

function swingPOIs(candles: Candle[]) {
  if (candles.length < 10) return { sell: null as null | { top: number; bot: number; startIdx: number }, buy: null as null | { top: number; bot: number; startIdx: number } };
  const n = candles.length;
  // recent swing high zone (sell liquidity)
  let hiIdx = 0;
  let hi = candles[0].h;
  for (let i = Math.floor(n * 0.3); i < n - 3; i++) {
    if (candles[i].h > hi) {
      hi = candles[i].h;
      hiIdx = i;
    }
  }
  // recent swing low zone (buy liquidity)
  let loIdx = 0;
  let lo = candles[0].l;
  for (let i = Math.floor(n * 0.2); i < n - 3; i++) {
    if (candles[i].l < lo) {
      lo = candles[i].l;
      loIdx = i;
    }
  }
  const rng = Math.max(hi - lo, candles[n - 1].c * 0.001);
  return {
    sell: {
      top: hi,
      bot: hi - rng * 0.08,
      startIdx: Math.max(0, hiIdx - 2),
    },
    buy: {
      top: lo + rng * 0.08,
      bot: lo,
      startIdx: Math.max(0, loIdx - 2),
    },
  };
}

function targetLevelsFromCandles(candles: Candle[]) {
  if (!candles.length) return [];
  const last = candles[candles.length - 1].c;
  const highs = candles.map((c) => c.h);
  const lows = candles.map((c) => c.l);
  const hi = Math.max(...highs);
  const lo = Math.min(...lows);
  const mid = (hi + lo) / 2;
  return [
    { price: hi, color: '#dc2626', label: 'R3 / High' },
    { price: (hi + mid) / 2, color: '#3b82f6', label: 'EQ' },
    { price: mid, color: '#16a34a', label: 'Mid' },
    { price: (lo + mid) / 2, color: '#16a34a', label: 'S2' },
    { price: lo, color: '#16a34a', label: 'S1 / Low' },
    { price: last, color: '#0f766e', label: 'LTP' },
  ];
}

function resolveInstrumentKey(symbol: string): string {
  const clean = (symbol || '')
    .toUpperCase()
    .trim()
    .replace(/^(NSE|BSE):/, '')
    .replace(/\s+/g, '');
  const map: Record<string, string> = {
    NIFTY: 'NSE_INDEX|Nifty 50',
    NIFTY50: 'NSE_INDEX|Nifty 50',
    BANKNIFTY: 'NSE_INDEX|Nifty Bank',
    FINNIFTY: 'NSE_INDEX|Nifty Fin Service',
    MIDCPNIFTY: 'NSE_INDEX|NIFTY MID SELECT',
    SENSEX: 'BSE_INDEX|SENSEX',
    INDIAVIX: 'NSE_INDEX|India VIX',
  };
  if (map[clean]) return map[clean];
  const found = (TRACKED_INDICES || []).find(
    (x: any) =>
      (x.symbol || '').toUpperCase() === clean ||
      (x.instrumentKey || '').includes(clean)
  );
  if (found?.instrumentKey) return found.instrumentKey;
  return `NSE_EQ|${clean}`;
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

export function NovaQuantChart({
  symbol = 'NIFTY',
  name,
  onClose,
}: {
  symbol?: string;
  name?: string;
  onClose?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [timeframe, setTimeframe] = useState<string>('5m');
  const [showNovaQuant, setShowNovaQuant] = useState(true);
  const [showPOI, setShowPOI] = useState(true);
  const [showStepRibbon, setShowStepRibbon] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const quote = useMarketStore((s) => {
    const raw = (symbol || '').toUpperCase().trim();
    return s.quotes[raw] || s.quotes[symbol || ''] || null;
  });

  const instrumentKey = useMemo(() => resolveInstrumentKey(symbol || 'NIFTY'), [symbol]);

  // Fetch Upstox candles
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const token =
          useMarketStore.getState().settings?.accessToken ||
          (import.meta as any).env?.VITE_UPSTOX_ACCESS_TOKEN ||
          '';
        if (!token) throw new Error('Upstox token missing');

        const headers: Record<string, string> = {
          Accept: 'application/json',
          'Api-Version': '2.0',
          Authorization: `Bearer ${token}`,
        };

        const encodedKey = encodeURIComponent(instrumentKey);
        const istYmd = (d = new Date()) =>
          new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(d);

        let interval = '1minute';
        let agg = 1;
        if (timeframe === '3m') agg = 3;
        else if (timeframe === '5m') agg = 5;
        else if (timeframe === '15m') agg = 15;
        else if (timeframe === '1h') {
          interval = '30minute';
          agg = 2;
        } else if (timeframe === 'D') {
          interval = 'day';
          agg = 1;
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
        if (timeframe === 'D') {
          const past = new Date();
          past.setDate(past.getDate() - 200);
          const url = `https://api.upstox.com/v2/historical-candle/${encodedKey}/day/${istYmd()}/${istYmd(past)}`;
          const res = await fetch(url, { headers });
          if (res.ok) {
            const j = await res.json();
            raw = mapRaw(j?.data?.candles || []);
          }
        } else {
          const intraUrl = `https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/${interval}`;
          const res = await fetch(intraUrl, { headers });
          if (res.ok) {
            const j = await res.json();
            raw = mapRaw(j?.data?.candles || []);
          }
          // also try merge recent hist if empty
          if (!raw.length) {
            const past = new Date();
            past.setDate(past.getDate() - 3);
            const histUrl = `https://api.upstox.com/v2/historical-candle/${encodedKey}/${interval}/${istYmd()}/${istYmd(past)}`;
            const hr = await fetch(histUrl, { headers });
            if (hr.ok) {
              const j = await hr.json();
              raw = mapRaw(j?.data?.candles || []);
            }
          }
        }

        let series = aggregateCandles(raw, agg);
        // keep last ~80 bars for chart density
        if (series.length > 90) series = series.slice(-90);

        // append live LTP as last tick if available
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
          if (!series.length) setError('No candles from Upstox');
          setCandles(series);
        }
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Fetch failed');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [instrumentKey, timeframe, symbol]);

  // Live LTP patch on last candle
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
  const targetLevels = useMemo(() => targetLevelsFromCandles(candles), [candles]);
  const pois = useMemo(() => swingPOIs(candles), [candles]);

  const hudData: NovaHUD = useMemo(() => {
    const closes = candles.map((c) => c.c);
    const vol = candles.reduce((a, c) => a + (c.v || 0), 0);
    const up = ltp >= (candles[0]?.o || ltp);
    return {
      rsi: rsiWilder(closes),
      diPlus: up ? 22 : 14,
      diMinus: up ? 14 : 22,
      adx: 20,
      vol,
      mtf: [
        { tf: '1M', bull: up },
        { tf: '3M', bull: up },
        { tf: '5M', bull: up },
        { tf: '15M', bull: up },
        { tf: '30M', bull: up },
        { tf: '1H', bull: up },
        { tf: '2H', bull: false },
        { tf: '4H', bull: false },
        { tf: '8H', bull: false },
        { tf: 'D', bull: up },
        { tf: 'W', bull: false },
        { tf: 'M', bull: false },
      ],
      heatMapScore: Math.min(10, Math.max(1, Math.round(Math.abs((quote?.changePct || 0) * 2) + 5))),
    };
  }, [candles, ltp, quote?.changePct]);

  // Canvas draw — same structure as provided design
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !candles.length) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (W < 40 || H < 40) return;
    cv.width = Math.floor(W * dpr);
    cv.height = Math.floor(H * dpr);
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    const priceWidth = 75;
    const chartW = W - priceWidth;
    const bottomHUDHeight = 90;
    const chartH = H - bottomHUDHeight;

    let minP = Math.min(...candles.map((c) => c.l));
    let maxP = Math.max(...candles.map((c) => c.h));
    const pad = (maxP - minP) * 0.08 || 1;
    minP -= pad;
    maxP += pad;

    const Y = (p: number) => ((maxP - p) / (maxP - minP)) * chartH;
    const barWidth = chartW / candles.length;
    const X = (i: number) => i * barWidth + barWidth / 2;

    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    targetLevels.forEach((lvl) => {
      const y = Y(lvl.price);
      if (y > 0 && y < chartH) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.fillStyle = lvl.color;
        ctx.beginPath();
        ctx.moveTo(chartW, y - 4);
        ctx.lineTo(chartW + 6, y);
        ctx.lineTo(chartW, y + 4);
        ctx.fill();
        ctx.font = '10px monospace';
        ctx.fillStyle = '#334155';
        ctx.fillText(lvl.price.toFixed(2), chartW + 8, y + 3);
      }
    });

    if (showNovaQuant && showPOI) {
      if (pois.sell) {
        const { top, bot, startIdx } = pois.sell;
        const sY1 = Y(top);
        const sY2 = Y(bot);
        const sX = X(startIdx);
        ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
        ctx.fillRect(sX, sY1, chartW - sX, Math.max(2, sY2 - sY1));
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1;
        ctx.strokeRect(sX, sY1, chartW - sX, Math.max(2, sY2 - sY1));
        ctx.fillStyle = '#dc2626';
        ctx.font = 'bold 9px sans-serif';
        ctx.fillText('• POI', sX + 6, sY2 - 3);
        ctx.fillStyle = '#ef4444';
        ctx.font = '9px sans-serif';
        ctx.fillText('Sell Liquidity', Math.max(sX + 40, chartW - 85), sY2 - 3);
      }
      if (pois.buy) {
        const { top, bot, startIdx } = pois.buy;
        const bY1 = Y(top);
        const bY2 = Y(bot);
        const bX = X(startIdx);
        ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
        ctx.fillRect(bX, bY1, chartW - bX, Math.max(2, bY2 - bY1));
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 1;
        ctx.strokeRect(bX, bY1, chartW - bX, Math.max(2, bY2 - bY1));
        ctx.fillStyle = '#16a34a';
        ctx.font = 'bold 9px sans-serif';
        ctx.fillText('• POI', bX + 6, bY2 - 3);
        ctx.fillStyle = '#15803d';
        ctx.font = '9px sans-serif';
        ctx.fillText('Buy Liquidity', Math.max(bX + 40, chartW - 85), bY2 - 3);
      }
    }

    if (showNovaQuant && showStepRibbon) {
      const steps = computeNovaSteps(candles);
      ctx.strokeStyle = steps[0]?.dir === 'bull' ? '#16a34a' : '#dc2626';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const x1 = X(i) - barWidth / 2;
        const x2 = X(i) + barWidth / 2;
        const y = Y(step.val);
        if (i === 0) {
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
        } else {
          ctx.lineTo(x1, y);
          ctx.lineTo(x2, y);
        }
        ctx.fillStyle =
          step.dir === 'bear' ? 'rgba(239, 68, 68, 0.18)' : 'rgba(34, 197, 94, 0.18)';
        const candleY = step.dir === 'bear' ? Y(candles[i].h) : Y(candles[i].l);
        const h = Math.abs(candleY - y);
        ctx.fillRect(x1 + 1, Math.min(y, candleY), barWidth - 2, Math.max(3, h));
      }
      ctx.stroke();
    }

    // volume spike as trigger
    const vols = candles.map((c) => c.v);
    const avgVol = vols.reduce((a, b) => a + b, 0) / (vols.length || 1);
    candles.forEach((k, i) => {
      const x = X(i);
      const isUp = k.c >= k.o;
      let bodyColor = isUp ? '#16a34a' : '#dc2626';
      const isTriggerBar = k.v > avgVol * 2.5 && avgVol > 0;
      if (isTriggerBar) bodyColor = '#eab308';

      ctx.strokeStyle = bodyColor;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, Y(k.h));
      ctx.lineTo(x, Y(k.l));
      ctx.stroke();

      const topY = Y(Math.max(k.o, k.c));
      const bodyH = Math.max(1.5, Math.abs(Y(k.o) - Y(k.c)));
      ctx.fillStyle = bodyColor;
      ctx.fillRect(x - barWidth * 0.35, topY, barWidth * 0.7, bodyH);

      if (isTriggerBar && showNovaQuant && !isUp) {
        const arrowY = Y(k.h) - 8;
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(x - 6, arrowY - 12);
        ctx.lineTo(x + 6, arrowY - 12);
        ctx.lineTo(x + 6, arrowY - 6);
        ctx.lineTo(x + 10, arrowY - 6);
        ctx.lineTo(x, arrowY + 2);
        ctx.lineTo(x - 10, arrowY - 6);
        ctx.lineTo(x - 6, arrowY - 6);
        ctx.closePath();
        ctx.fill();
      }
    });

    if (ltp > 0) {
      const ltpY = Y(ltp);
      ctx.fillStyle = '#0f766e';
      ctx.fillRect(chartW, ltpY - 10, priceWidth, 20);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(`${ltp.toFixed(2)}`, chartW + 6, ltpY + 4);
    }
  }, [
    candles,
    showNovaQuant,
    showPOI,
    showStepRibbon,
    targetLevels,
    pois,
    ltp,
    symbol,
  ]);

  // resize
  useEffect(() => {
    const onResize = () => {
      // trigger redraw via candles dep by no-op state not needed — effect on candles runs on layout via ref
      const cv = canvasRef.current;
      if (cv) {
        cv.style.width = '100%';
        cv.style.height = '100%';
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return (
    <div className="flex h-full w-full flex-col bg-slate-50 font-sans text-slate-800 antialiased select-none">
      <div className="flex flex-wrap items-center justify-between border-b border-slate-200 bg-white px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-amber-500 font-bold text-base">⚡</span>
          <span className="font-bold text-sm tracking-tight text-slate-900">
            NovaQuant V6.9. The Price Pilot
          </span>
          <span className="rounded bg-teal-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-teal-800">
            {name || symbol}: ₹{ltp ? ltp.toFixed(2) : '—'}
          </span>
          {loading && (
            <span className="text-[10px] text-slate-400 font-medium">Loading…</span>
          )}
          {error && (
            <span className="text-[10px] text-rose-500 font-medium">{error}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {['1m', '3m', '5m', '15m', '1h', 'D'].map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={`rounded px-2 py-0.5 font-mono text-xs transition ${
                timeframe === tf
                  ? 'bg-slate-900 font-bold text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tf}
            </button>
          ))}

          <span className="mx-1 h-4 w-px bg-slate-200" />

          <button
            type="button"
            onClick={() => setShowNovaQuant((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-bold transition ${
              showNovaQuant ? 'bg-amber-500 text-white shadow-xs' : 'bg-slate-100 text-slate-500'
            }`}
          >
            NOVA V6.9
          </button>
          <button
            type="button"
            onClick={() => setShowPOI((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-semibold transition ${
              showPOI ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-500'
            }`}
          >
            POI ZONES
          </button>
          <button
            type="button"
            onClick={() => setShowStepRibbon((v) => !v)}
            className={`rounded px-2 py-0.5 text-xs font-semibold transition ${
              showStepRibbon ? 'bg-red-600 text-white shadow-xs' : 'bg-slate-100 text-slate-500'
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

      <div className="relative flex-1 bg-white min-h-0">
        <canvas ref={canvasRef} className="h-full w-full block cursor-crosshair" />

        {!loading && !candles.length && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">
            No candle data
          </div>
        )}

        {showNovaQuant && (
          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 rounded border border-slate-700/40 bg-[#0d1424]/95 p-1.5 shadow-xl backdrop-blur-md max-w-[95vw]">
            <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px] text-white">
              <div className="rounded bg-slate-800 px-3 py-0.5">
                <div className="text-[9px] text-slate-400 font-bold">RSI</div>
                <div className="font-bold">{hudData.rsi}</div>
              </div>
              <div className="rounded bg-emerald-500 px-3 py-0.5 text-white">
                <div className="text-[9px] opacity-80 font-bold">DI+</div>
                <div className="font-bold">{hudData.diPlus}</div>
              </div>
              <div className="rounded bg-rose-500 px-3 py-0.5 text-white">
                <div className="text-[9px] opacity-80 font-bold">DI-</div>
                <div className="font-bold">{hudData.diMinus}</div>
              </div>
              <div className="rounded bg-slate-800 px-3 py-0.5">
                <div className="text-[9px] text-slate-400 font-bold">ADX</div>
                <div className="font-bold">{hudData.adx}</div>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded bg-slate-900/80 px-2 py-1 font-mono text-[9px] text-white overflow-x-auto">
              <div className="border-r border-slate-700 pr-2 shrink-0">
                <span className="text-slate-400">VOL: </span>
                <span className="font-bold text-amber-400">
                  {hudData.vol.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {hudData.mtf.map((m) => (
                  <div key={m.tf} className="flex flex-col items-center gap-0.5">
                    <span className="text-[8px] text-slate-400">{m.tf}</span>
                    <span
                      className={`h-2.5 w-2.5 rounded-full shadow-sm ${
                        m.bull
                          ? 'bg-emerald-500 shadow-emerald-500/80'
                          : 'bg-rose-600 shadow-rose-600/80'
                      }`}
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex w-full items-center justify-between gap-1 rounded bg-slate-900 px-2 py-0.5 font-mono text-[8px]">
              <span className="text-slate-400 font-bold">Heat Map:</span>
              <div className="h-2 flex-1 rounded-sm bg-gradient-to-r from-emerald-600 via-amber-500 to-rose-600 relative overflow-hidden">
                <div
                  className="absolute top-0 bottom-0 w-1 bg-white shadow-xs"
                  style={{ left: `${hudData.heatMapScore * 10}%` }}
                />
              </div>
              <span className="rounded bg-rose-600 px-1 text-white font-bold">
                {hudData.heatMapScore}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default NovaQuantChart;
