import React, { useEffect, useRef, useState, useMemo } from 'react';
import { X, ExternalLink, RefreshCw, BarChart2 } from 'lucide-react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  IPriceLine,
  CandlestickData,
  Time,
  ColorType,
  CrosshairMode,
  TrackingModeExitMode,
} from 'lightweight-charts';
import { useMarketStore } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../data/instruments';

type Resolution = '1minute' | '5minute' | '15minute' | '30minute' | 'day';

type CandleBar = CandlestickData<Time> & { open: number; high: number; low: number; close: number };

/** Fair Value Gaps — last few 3-candle imbalances */
function detectFvgs(candles: CandleBar[]) {
  const zones: Array<{ kind: 'bull' | 'bear'; top: number; bottom: number; time: Time }> = [];
  for (let i = 2; i < candles.length; i++) {
    const c0 = candles[i - 2];
    const c2 = candles[i];
    if (c2.low > c0.high) {
      zones.push({ kind: 'bull', top: c2.low, bottom: c0.high, time: c2.time });
    }
    if (c2.high < c0.low) {
      zones.push({ kind: 'bear', top: c0.low, bottom: c2.high, time: c2.time });
    }
  }
  return zones.slice(-4);
}

/** Order Blocks — last opposite candle before strong impulse */
function detectOrderBlocks(candles: CandleBar[]) {
  const blocks: Array<{ kind: 'bull' | 'bear'; top: number; bottom: number; time: Time }> = [];
  if (candles.length < 8) return blocks;
  for (let i = 3; i < candles.length - 2; i++) {
    const c = candles[i];
    const isRed = c.close < c.open;
    const isGreen = c.close > c.open;
    const body = Math.abs(c.close - c.open);
    if (body <= 0) continue;
    const next1 = candles[i + 1];
    const next2 = candles[i + 2];
    const range = Math.max(c.high - c.low, 0.01);
    const moveUp = next2.high - c.low;
    const moveDown = c.high - next2.low;
    if (isRed && moveUp > range * 2.2 && next1.close > c.open) {
      blocks.push({
        kind: 'bull',
        top: Math.max(c.open, c.close),
        bottom: Math.min(c.open, c.close),
        time: c.time,
      });
    }
    if (isGreen && moveDown > range * 2.2 && next1.close < c.open) {
      blocks.push({
        kind: 'bear',
        top: Math.max(c.open, c.close),
        bottom: Math.min(c.open, c.close),
        time: c.time,
      });
    }
  }
  return blocks.slice(-3);
}

function drawObFvgZones(
  series: ISeriesApi<'Candlestick'>,
  candles: CandleBar[],
  priceLinesRef: { current: IPriceLine[] }
) {
  priceLinesRef.current.forEach((pl) => {
    try { series.removePriceLine(pl); } catch { /* */ }
  });
  priceLinesRef.current = [];

  const fvgs = detectFvgs(candles);
  const obs = detectOrderBlocks(candles);

  fvgs.forEach((z) => {
    const color = z.kind === 'bull' ? 'rgba(16, 185, 129, 0.85)' : 'rgba(244, 63, 94, 0.85)';
    const label = z.kind === 'bull' ? 'FVG▲' : 'FVG▼';
    priceLinesRef.current.push(
      series.createPriceLine({
        price: z.top, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: `${label} top`,
      })
    );
    priceLinesRef.current.push(
      series.createPriceLine({
        price: z.bottom, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: `${label} bot`,
      })
    );
  });

  obs.forEach((z) => {
    const color = z.kind === 'bull' ? 'rgba(59, 130, 246, 0.9)' : 'rgba(249, 115, 22, 0.9)';
    const label = z.kind === 'bull' ? 'OB▲' : 'OB▼';
    priceLinesRef.current.push(
      series.createPriceLine({
        price: z.top, color, lineWidth: 2, lineStyle: 0, axisLabelVisible: true, title: label,
      })
    );
    priceLinesRef.current.push(
      series.createPriceLine({
        price: z.bottom, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '',
      })
    );
  });

  try {
    series.setMarkers(
      obs.map((z) => ({
        time: z.time,
        position: (z.kind === 'bull' ? 'belowBar' : 'aboveBar') as 'belowBar' | 'aboveBar',
        color: z.kind === 'bull' ? '#3b82f6' : '#f97316',
        shape: (z.kind === 'bull' ? 'arrowUp' : 'arrowDown') as 'arrowUp' | 'arrowDown',
        text: 'OB',
      }))
    );
  } catch { /* */ }
}

const RESOLUTION_OPTIONS: { label: string; value: Resolution }[] = [
  { label: '1m', value: '1minute' },
  { label: '5m', value: '5minute' },
  { label: '15m', value: '15minute' },
  { label: '30m', value: '30minute' },
  { label: '1D', value: 'day' },
];

// Comprehensive Index mapping for Upstox API instrument keys and TradingView symbols
const INDEX_CONFIG_MAP: Record<string, { instrumentKey: string; name: string; tvSymbol: string; quoteKey: string }> = {
  NIFTY: { instrumentKey: 'NSE_INDEX|Nifty 50', name: 'Nifty 50', tvSymbol: 'NSE:NIFTY', quoteKey: 'NIFTY' },
  NIFTY_50: { instrumentKey: 'NSE_INDEX|Nifty 50', name: 'Nifty 50', tvSymbol: 'NSE:NIFTY', quoteKey: 'NIFTY' },
  'NIFTY 50': { instrumentKey: 'NSE_INDEX|Nifty 50', name: 'Nifty 50', tvSymbol: 'NSE:NIFTY', quoteKey: 'NIFTY' },
  BANKNIFTY: { instrumentKey: 'NSE_INDEX|Nifty Bank', name: 'Bank Nifty', tvSymbol: 'NSE:BANKNIFTY', quoteKey: 'BANKNIFTY' },
  BANK_NIFTY: { instrumentKey: 'NSE_INDEX|Nifty Bank', name: 'Bank Nifty', tvSymbol: 'NSE:BANKNIFTY', quoteKey: 'BANKNIFTY' },
  'BANK NIFTY': { instrumentKey: 'NSE_INDEX|Nifty Bank', name: 'Bank Nifty', tvSymbol: 'NSE:BANKNIFTY', quoteKey: 'BANKNIFTY' },
  MIDCPNIFTY: { instrumentKey: 'NSE_INDEX|NIFTY MID SELECT', name: 'Nifty Midcap Select', tvSymbol: 'NSE:NIFTY_MID_SELECT', quoteKey: 'MIDCPNIFTY' },
  MIDCAP_NIFTY: { instrumentKey: 'NSE_INDEX|NIFTY MID SELECT', name: 'Nifty Midcap Select', tvSymbol: 'NSE:NIFTY_MID_SELECT', quoteKey: 'MIDCPNIFTY' },
  'MIDCAP NIFTY': { instrumentKey: 'NSE_INDEX|NIFTY MID SELECT', name: 'Nifty Midcap Select', tvSymbol: 'NSE:NIFTY_MID_SELECT', quoteKey: 'MIDCPNIFTY' },
  FINNIFTY: { instrumentKey: 'NSE_INDEX|Nifty Fin Service', name: 'FinNifty', tvSymbol: 'NSE:CNXFINANCE', quoteKey: 'FINNIFTY' },
  FIN_NIFTY: { instrumentKey: 'NSE_INDEX|Nifty Fin Service', name: 'FinNifty', tvSymbol: 'NSE:CNXFINANCE', quoteKey: 'FINNIFTY' },
  'FIN NIFTY': { instrumentKey: 'NSE_INDEX|Nifty Fin Service', name: 'FinNifty', tvSymbol: 'NSE:CNXFINANCE', quoteKey: 'FINNIFTY' },
  INDIAVIX: { instrumentKey: 'NSE_INDEX|India VIX', name: 'India VIX', tvSymbol: 'NSE:INDIAVIX', quoteKey: 'INDIAVIX' },
  INDIA_VIX: { instrumentKey: 'NSE_INDEX|India VIX', name: 'India VIX', tvSymbol: 'NSE:INDIAVIX', quoteKey: 'INDIAVIX' },
  'INDIA VIX': { instrumentKey: 'NSE_INDEX|India VIX', name: 'India VIX', tvSymbol: 'NSE:INDIAVIX', quoteKey: 'INDIAVIX' },
  SENSEX: { instrumentKey: 'BSE_INDEX|SENSEX', name: 'Sensex', tvSymbol: 'BSE:SENSEX', quoteKey: 'SENSEX' },
};

export const StockChartDrawer: React.FC = () => {
  const activeChart = useMarketStore((state) => state.activeChart);
  const closeChart = useMarketStore((state) => state.closeChart);
  const quotes = useMarketStore((state) => state.quotes);

  const [resolution, setResolution] = useState<Resolution>('5minute');
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hoveredOhlc, setHoveredOhlc] = useState<{
    open: number;
    high: number;
    low: number;
    close: number;
    time?: Time;
  } | null>(null);

  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartInstanceRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const lastBarRef = useRef<{ time: number; open: number; high: number; low: number; close: number } | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);

  // 1. Resolve Instrument Key & TradingView Link Symbol
  const { instrumentKey, tvSymbol, displayName, quoteKey } = useMemo(() => {
    if (!activeChart) return { instrumentKey: '', tvSymbol: '', displayName: '', quoteKey: '' };

    const raw = (activeChart.symbol || '').toUpperCase().trim();
    const clean = raw.replace(/^(NSE|BSE):/, '');
    const rawName = (activeChart.name || '').toUpperCase().trim();

    // Check pre-configured indices map first (supports NIFTY_50, nifty_50, BANK_NIFTY, MIDCAP_NIFTY, etc.)
    const indexMatch = INDEX_CONFIG_MAP[clean] || INDEX_CONFIG_MAP[raw] || INDEX_CONFIG_MAP[rawName];
    if (indexMatch) {
      return {
        instrumentKey: activeChart.instrumentKey || indexMatch.instrumentKey,
        tvSymbol: indexMatch.tvSymbol,
        displayName: activeChart.name || indexMatch.name,
        quoteKey: indexMatch.quoteKey,
      };
    }

    const all = [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS];
    const found = all.find(
      (item) => item.symbol.toUpperCase() === clean || item.instrumentKey === activeChart.instrumentKey
    );

    const key = activeChart.instrumentKey || (found ? found.instrumentKey : `NSE_EQ|${clean}`);
    let tv = clean;
    if (found?.isIndex || activeChart.isIndex) {
      if (clean === 'NIFTY' || clean.includes('NIFTY 50')) tv = 'NSE:NIFTY';
      else if (clean === 'BANKNIFTY') tv = 'NSE:BANKNIFTY';
      else if (clean === 'FINNIFTY') tv = 'NSE:CNXFINANCE';
      else if (clean === 'MIDCPNIFTY') tv = 'NSE:NIFTY_MID_SELECT';
      else if (clean === 'SENSEX') tv = 'BSE:SENSEX';
      else if (clean === 'INDIAVIX') tv = 'NSE:INDIAVIX';
      else tv = `NSE:${clean}`;
    } else {
      tv = `NSE:${clean}`;
    }

    return {
      instrumentKey: key,
      tvSymbol: tv,
      displayName: activeChart.name || found?.name || clean,
      quoteKey: found?.symbol || clean,
    };
  }, [activeChart]);

  const rawSymbol = (activeChart?.symbol || '').toUpperCase().trim();
  const cleanSymbol = rawSymbol.replace(/^(NSE|BSE):/, '');
  const liveQuote = quotes[quoteKey] || quotes[rawSymbol] || quotes[cleanSymbol];

  // 2. Fetch Historical Candles from Upstox
  useEffect(() => {
    if (!activeChart || !instrumentKey) return;

    let isMounted = true;
    setLoading(true);
    setErrorMsg(null);

    const fetchCandles = async () => {
      try {
        const today = new Date();
        const toDate = today.toISOString().split('T')[0];
        const past = new Date();
        past.setDate(past.getDate() - (resolution === 'day' ? 180 : 7));
        const fromDate = past.toISOString().split('T')[0];

        const encodedKey = encodeURIComponent(instrumentKey);
        // Upstox API accepts: 1minute, 30minute, day, week, month.
        // For 5m and 15m, fetch 1minute candles and aggregate client-side.
        const apiInterval = (resolution === '5minute' || resolution === '15minute') ? '1minute' : resolution;
        const url = `https://api.upstox.com/v2/historical-candle/${encodedKey}/${apiInterval}/${toDate}/${fromDate}`;

        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const rawCandles = json?.data?.candles || [];

        if (!isMounted) return;

        if (rawCandles.length === 0) {
          setErrorMsg('No historical data available for this timeframe.');
          setLoading(false);
          return;
        }

        let formatted: CandlestickData<Time>[] = rawCandles
          .slice()
          .reverse()
          .map((c: any) => {
            const timeSec = Math.floor(new Date(c[0]).getTime() / 1000) as Time;
            return {
              time: timeSec,
              open: Number(c[1]),
              high: Number(c[2]),
              low: Number(c[3]),
              close: Number(c[4]),
            };
          });

        if (resolution === '5minute' || resolution === '15minute') {
          const bucketSeconds = resolution === '5minute' ? 300 : 900;
          const aggregated: CandlestickData<Time>[] = [];
          let currentBucket: CandlestickData<Time> | null = null;

          for (const candle of formatted) {
            const bucketTime = (Math.floor(Number(candle.time) / bucketSeconds) * bucketSeconds) as Time;
            if (!currentBucket || currentBucket.time !== bucketTime) {
              if (currentBucket) aggregated.push(currentBucket);
              currentBucket = {
                time: bucketTime,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
              };
            } else {
              currentBucket.high = Math.max(currentBucket.high, candle.high);
              currentBucket.low = Math.min(currentBucket.low, candle.low);
              currentBucket.close = candle.close;
            }
          }
          if (currentBucket) aggregated.push(currentBucket);
          formatted = aggregated;
        }

        if (candleSeriesRef.current) {
          candleSeriesRef.current.setData(formatted);
          chartInstanceRef.current?.timeScale().fitContent();
          const last = formatted[formatted.length - 1];
          if (last) {
            lastBarRef.current = {
              time: Number(last.time),
              open: last.open,
              high: last.high,
              low: last.low,
              close: last.close,
            };
          }
          // OB + FVG lines on chart (from candle structure)
          drawObFvgZones(
            candleSeriesRef.current,
            formatted as CandleBar[],
            priceLinesRef
          );
        }
        setLoading(false);
      } catch (err: any) {
        if (!isMounted) return;
        console.warn('[StockChartDrawer] Fetch candle error:', err);
        setErrorMsg('Unable to load in-app chart data. You can open full chart on TradingView.');
        setLoading(false);
      }
    };

    fetchCandles();

    return () => {
      isMounted = false;
    };
  }, [activeChart, instrumentKey, resolution]);

  // 3. Initialize Lightweight Chart Container
  useEffect(() => {
    if (!chartContainerRef.current) return;

    const container = chartContainerRef.current;
    container.innerHTML = '';

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0f172a' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: 'rgba(30, 41, 59, 0.5)' },
        horzLines: { color: 'rgba(30, 41, 59, 0.5)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#38bdf8',
          width: 1,
          style: 3,
          labelBackgroundColor: '#0284c7',
        },
        horzLine: {
          color: '#38bdf8',
          width: 1,
          style: 3,
          labelBackgroundColor: '#0284c7',
        },
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
      kineticScroll: {
        touch: true,
        mouse: true,
      },
      trackingMode: {
        exitMode: TrackingModeExitMode.OnTouchEnd,
      },
      timeScale: {
        borderColor: '#1e293b',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 5,
        barSpacing: 8,
        minBarSpacing: 3,
      },
      rightPriceScale: {
        borderColor: '#1e293b',
        autoScale: true,
      },
      width: container.clientWidth,
      height: container.clientHeight || 420,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
    });

    chartInstanceRef.current = chart;
    candleSeriesRef.current = candleSeries;

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point || !param.seriesData) {
        setHoveredOhlc(null);
        return;
      }
      const data = param.seriesData.get(candleSeries) as any;
      if (data && typeof data.open === 'number') {
        setHoveredOhlc({
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
          time: param.time,
        });
      } else {
        setHoveredOhlc(null);
      }
    });

    const handleResize = () => {
      if (chartContainerRef.current && chartInstanceRef.current) {
        chartInstanceRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
          height: chartContainerRef.current.clientHeight,
        });
      }
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
      chartInstanceRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [activeChart]);

  // 4. Live Tick Update from WebSocket
  useEffect(() => {
    if (!liveQuote || !candleSeriesRef.current || !lastBarRef.current) return;
    const ltp = liveQuote.ltp;
    if (!ltp || ltp <= 0) return;

    const last = lastBarRef.current;
    const updated = {
      time: last.time as Time,
      open: last.open,
      high: Math.max(last.high, ltp),
      low: Math.min(last.low, ltp),
      close: ltp,
    };
    lastBarRef.current = {
      time: last.time,
      open: updated.open,
      high: updated.high,
      low: updated.low,
      close: updated.close,
    };
    candleSeriesRef.current.update(updated);
  }, [liveQuote]);

  if (!activeChart) return null;

  const officialTvUrl = `https://in.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="flex-1" onClick={closeChart} />

      <div
        className="w-full bg-[#0a0f1d] border-t border-gray-800 rounded-t-2xl shadow-2xl flex flex-col overflow-hidden max-h-[88vh] h-[580px] transition-transform duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#0f172a] border-b border-gray-800 flex items-center justify-between flex-shrink-0 flex-wrap gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BarChart2 className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white truncate">{displayName}</h3>
            <span className="text-xs px-2 py-0.5 rounded bg-blue-900/40 text-blue-300 border border-blue-500/30 font-mono">
              {cleanSymbol}
            </span>
            {liveQuote && liveQuote.ltp > 0 && (
              <span className="text-xs font-semibold text-gray-200 hidden sm:inline ml-2">
                ₹{liveQuote.ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                <span className={`ml-1.5 ${liveQuote.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {liveQuote.changePct >= 0 ? '+' : ''}{liveQuote.changePct.toFixed(2)}%
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Timeframe selector */}
            <div className="flex items-center bg-gray-900/80 rounded-lg p-0.5 border border-gray-800">
              {RESOLUTION_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setResolution(opt.value)}
                  className={`px-2 py-1 text-xs font-semibold rounded-md transition-colors ${
                    resolution === opt.value
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-gray-400 hover:text-white hover:bg-gray-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* TradingView Full Tab Link */}
            <a
              href={officialTvUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors shadow-sm"
              title="TradingView full chart with tools"
            >
              <span>Full Tab</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>

            <button
              onClick={closeChart}
              className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
              aria-label="Close chart"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Chart Canvas Area */}
        <div className="flex-1 w-full relative bg-[#0f172a]">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs">
              <div className="flex items-center gap-2 text-xs text-gray-300 font-medium bg-slate-800/90 px-3 py-2 rounded-xl border border-gray-700">
                <RefreshCw className="w-4 h-4 animate-spin text-blue-400" />
                Loading {resolution} candles...
              </div>
            </div>
          )}

          {errorMsg && !loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-4 text-center bg-slate-900/80">
              <p className="text-xs text-gray-300 mb-3">{errorMsg}</p>
              <a
                href={officialTvUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white"
              >
                <span>Open on TradingView</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* OHLC floating overlay */}
          {(() => {
            const displayOhlc = hoveredOhlc || (lastBarRef.current ? {
              open: lastBarRef.current.open,
              high: lastBarRef.current.high,
              low: lastBarRef.current.low,
              close: lastBarRef.current.close,
            } : null);

            if (!displayOhlc) return null;

            const diff = displayOhlc.close - displayOhlc.open;
            const diffPct = displayOhlc.open > 0 ? (diff / displayOhlc.open) * 100 : 0;
            const isBullish = diff >= 0;

            return (
              <div className="absolute top-2 left-3 z-10 flex items-center flex-wrap gap-x-3 gap-y-1 bg-slate-900/85 backdrop-blur-xs px-2.5 py-1 rounded-md border border-slate-700/60 text-[11px] font-mono shadow-md pointer-events-none">
                <span className="text-gray-400">O: <strong className="text-white font-medium">{displayOhlc.open.toFixed(2)}</strong></span>
                <span className="text-gray-400">H: <strong className="text-emerald-400 font-medium">{displayOhlc.high.toFixed(2)}</strong></span>
                <span className="text-gray-400">L: <strong className="text-rose-400 font-medium">{displayOhlc.low.toFixed(2)}</strong></span>
                <span className="text-gray-400">C: <strong className={isBullish ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>{displayOhlc.close.toFixed(2)}</strong></span>
                <span className={isBullish ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
                  {isBullish ? '+' : ''}{diff.toFixed(2)} ({isBullish ? '+' : ''}{diffPct.toFixed(2)}%)
                </span>
                {hoveredOhlc && (
                  <span className="text-[9px] uppercase px-1 rounded bg-blue-500/20 text-blue-300 font-sans tracking-wide">
                    Selected
                  </span>
                )}
              </div>
            );
          })()}

          <div ref={chartContainerRef} className="w-full h-full min-h-[380px]" />
          <div className="absolute bottom-2 left-2 z-10 flex flex-wrap gap-1.5 text-[10px] font-semibold pointer-events-none">
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">FVG▲</span>
            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">FVG▼</span>
            <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">OB▲</span>
            <span className="px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30">OB▼</span>
          </div>
        </div>
      </div>
    </div>
  );
};
