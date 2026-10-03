import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import {
  X,
  ExternalLink,
  RefreshCw,
  BarChart2,
  MousePointer,
  Minus,
  TrendingUp,
  Trash2,
} from 'lucide-react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  CandlestickData,
  Time,
  ColorType,
  CrosshairMode,
  TrackingModeExitMode,
} from 'lightweight-charts';
import { useMarketStore } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../data/instruments';

type Resolution = '1minute' | '5minute' | '15minute' | '30minute' | 'day';
type DrawingTool = 'cursor' | 'trendline' | 'horizontal';

interface HorizontalLineDrawing {
  id: string;
  type: 'horizontal';
  price: number;
  color: string;
}

interface TrendlineDrawing {
  id: string;
  type: 'trendline';
  time1: number;
  price1: number;
  time2: number;
  price2: number;
  color: string;
}

type Drawing = HorizontalLineDrawing | TrendlineDrawing;

const RESOLUTION_OPTIONS: { label: string; value: Resolution }[] = [
  { label: '1m', value: '1minute' },
  { label: '5m', value: '5minute' },
  { label: '15m', value: '15minute' },
  { label: '30m', value: '30minute' },
  { label: '1D', value: 'day' },
];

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

  // Drawing Tools State
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [trendlinePending, setTrendlinePending] = useState<{ time: number; price: number } | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);

  // Hovered OHLC for display
  const [hoveredOhlc, setHoveredOhlc] = useState<{
    open: number;
    high: number;
    low: number;
    close: number;
    time?: Time;
  } | null>(null);

  const chartContainerRef = useRef<HTMLDivElement>(null);
  const drawingCanvasRef = useRef<HTMLCanvasElement>(null);
  const chartInstanceRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const lastBarRef = useRef<{ time: number; open: number; high: number; low: number; close: number } | null>(null);

  // 1. Resolve Instrument Key & TradingView Link Symbol
  const { instrumentKey, tvSymbol, displayName, quoteKey } = useMemo(() => {
    if (!activeChart) return { instrumentKey: '', tvSymbol: '', displayName: '', quoteKey: '' };

    const raw = (activeChart.symbol || '').toUpperCase().trim();
    const clean = raw.replace(/^(NSE|BSE):/, '');
    const rawName = (activeChart.name || '').toUpperCase().trim();

    const indexMatch = INDEX_CONFIG_MAP[clean] || INDEX_CONFIG_MAP[raw] || INDEX_CONFIG_MAP[rawName];
    if (indexMatch) {
      return {
        instrumentKey: (activeChart as any).instrumentKey || indexMatch.instrumentKey,
        tvSymbol: indexMatch.tvSymbol,
        displayName: activeChart.name || indexMatch.name,
        quoteKey: indexMatch.quoteKey,
      };
    }

    const all = [...TRACKED_INDICES, ...TRACKED_SECTOR_INDICES, ...TRACKED_STOCKS];
    const found = all.find(
      (item) => item.symbol.toUpperCase() === clean || item.instrumentKey === (activeChart as any).instrumentKey
    );

    const key = (activeChart as any).instrumentKey || (found ? found.instrumentKey : `NSE_EQ|${clean}`);
    let tv = clean;
    if (found?.isIndex || (activeChart as any).isIndex) {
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

  // Unique storage key for each stock / index
  const storageKey = useMemo(() => {
    const key = instrumentKey || cleanSymbol;
    return key ? `stock_chart_drawings_${key}` : null;
  }, [instrumentKey, cleanSymbol]);

  // Load drawings from localStorage when stock changes
  useEffect(() => {
    if (!storageKey) {
      setDrawings([]);
      setTrendlinePending(null);
      return;
    }
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setDrawings(parsed);
          setTrendlinePending(null);
          return;
        }
      }
    } catch (err) {
      console.error('Failed to load saved drawings:', err);
    }
    setDrawings([]);
    setTrendlinePending(null);
  }, [storageKey]);

  // Helper to persist drawings
  const saveDrawings = useCallback((nextDrawings: Drawing[]) => {
    setDrawings(nextDrawings);
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(nextDrawings));
      } catch (err) {
        console.error('Failed to save drawings to localStorage:', err);
      }
    }
  }, [storageKey]);

  // Render Drawings on Canvas Overlay
  const renderDrawings = useCallback(() => {
    const canvas = drawingCanvasRef.current;
    const chart = chartInstanceRef.current;
    const series = candleSeriesRef.current;
    if (!canvas || !chart || !series) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // 1. Draw saved drawings
    for (const d of drawings) {
      if (d.type === 'horizontal') {
        const y = series.priceToCoordinate(d.price);
        if (y !== null && y >= 0 && y <= canvas.height) {
          ctx.beginPath();
          ctx.strokeStyle = d.color;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.moveTo(0, y);
          ctx.lineTo(canvas.width, y);
          ctx.stroke();
          ctx.setLineDash([]);

          // Price label tag on right side
          const tagText = d.price.toFixed(2);
          ctx.font = '10px monospace';
          const textWidth = ctx.measureText(tagText).width;
          ctx.fillStyle = d.color;
          ctx.fillRect(canvas.width - textWidth - 14, y - 9, textWidth + 12, 18);
          ctx.fillStyle = '#0f172a';
          ctx.fillText(tagText, canvas.width - textWidth - 8, y + 4);
        }
      } else if (d.type === 'trendline') {
        const x1 = chart.timeScale().timeToCoordinate(d.time1 as Time);
        const y1 = series.priceToCoordinate(d.price1);
        const x2 = chart.timeScale().timeToCoordinate(d.time2 as Time);
        const y2 = series.priceToCoordinate(d.price2);

        if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
          ctx.beginPath();
          ctx.strokeStyle = d.color;
          ctx.lineWidth = 2;
          ctx.setLineDash([]);
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          // Anchor points
          ctx.fillStyle = d.color;
          ctx.beginPath();
          ctx.arc(x1, y1, 4, 0, Math.PI * 2);
          ctx.arc(x2, y2, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 2. Live preview for pending trendline
    if (activeTool === 'trendline' && trendlinePending && mousePos) {
      const x1 = chart.timeScale().timeToCoordinate(trendlinePending.time as Time);
      const y1 = series.priceToCoordinate(trendlinePending.price);

      if (x1 !== null && y1 !== null) {
        ctx.beginPath();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 5]);
        ctx.moveTo(x1, y1);
        ctx.lineTo(mousePos.x, mousePos.y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(x1, y1, 4, 0, Math.PI * 2);
        ctx.arc(mousePos.x, mousePos.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Live horizontal line preview under cursor
    if (activeTool === 'horizontal' && mousePos) {
      const price = series.coordinateToPrice(mousePos.y);
      if (price !== null) {
        ctx.beginPath();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.moveTo(0, mousePos.y);
        ctx.lineTo(canvas.width, mousePos.y);
        ctx.stroke();
        ctx.setLineDash([]);

        const previewText = price.toFixed(2);
        ctx.font = '10px monospace';
        const textWidth = ctx.measureText(previewText).width;
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(canvas.width - textWidth - 14, mousePos.y - 8, textWidth + 10, 16);
        ctx.fillStyle = '#0f172a';
        ctx.fillText(previewText, canvas.width - textWidth - 9, mousePos.y + 4);
      }
    }
  }, [drawings, activeTool, trendlinePending, mousePos]);

  useEffect(() => {
    renderDrawings();
  }, [renderDrawings]);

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
        const apiInterval = resolution === '5minute' || resolution === '15minute' ? '1minute' : resolution;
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
        }
        setLoading(false);
        renderDrawings();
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
  }, [activeChart, instrumentKey, resolution, renderDrawings]);

  // 3. Initialize Lightweight Chart Container with Free Movement & Smooth Dragging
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

    // Crosshair hover OHLC
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point || !param.seriesData) {
        setHoveredOhlc(null);
        return;
      }
      const data = param.seriesData.get(candleSeries);
      if (data && typeof (data as any).open === 'number') {
        const cd = data as any;
        setHoveredOhlc({
          open: cd.open,
          high: cd.high,
          low: cd.low,
          close: cd.close,
          time: param.time,
        });
      } else {
        setHoveredOhlc(null);
      }
    });

    // Re-render drawings on scroll/zoom
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      renderDrawings();
    });

    const handleResize = () => {
      if (chartContainerRef.current && chartInstanceRef.current) {
        const width = chartContainerRef.current.clientWidth;
        const height = chartContainerRef.current.clientHeight;
        chartInstanceRef.current.applyOptions({ width, height });

        if (drawingCanvasRef.current) {
          drawingCanvasRef.current.width = width;
          drawingCanvasRef.current.height = height;
        }
        renderDrawings();
      }
    };

    if (drawingCanvasRef.current) {
      drawingCanvasRef.current.width = container.clientWidth;
      drawingCanvasRef.current.height = container.clientHeight || 420;
    }

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      chart.remove();
      chartInstanceRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [activeChart, renderDrawings]);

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

  // Canvas Mouse & Click Handlers for Drawing Tools
  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setMousePos({ x, y });
    renderDrawings();
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const chart = chartInstanceRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const price = series.coordinateToPrice(y);
    const time = chart.timeScale().coordinateToTime(x) as number | null;

    if (activeTool === 'horizontal' && price !== null) {
      const newLine: HorizontalLineDrawing = {
        id: 'h_' + Date.now(),
        type: 'horizontal',
        price,
        color: '#f59e0b',
      };
      saveDrawings([...drawings, newLine]);
      setActiveTool('cursor');
      setMousePos(null);
    } else if (activeTool === 'trendline' && price !== null && time !== null) {
      if (!trendlinePending) {
        setTrendlinePending({ time, price });
      } else {
        const newTrend: TrendlineDrawing = {
          id: 't_' + Date.now(),
          type: 'trendline',
          time1: trendlinePending.time,
          price1: trendlinePending.price,
          time2: time,
          price2: price,
          color: '#38bdf8',
        };
        saveDrawings([...drawings, newTrend]);
        setTrendlinePending(null);
        setActiveTool('cursor');
        setMousePos(null);
      }
    }
  };

  // Keyboard shortcut: Esc to cancel drawing
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveTool('cursor');
        setTrendlinePending(null);
        setMousePos(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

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

        {/* Main Chart Area with Left Tools Toolbar */}
        <div className="flex-1 w-full flex relative overflow-hidden bg-[#0f172a]">
          {/* Left Native Drawing Toolbar */}
          <div className="w-11 bg-[#0b1329] border-r border-slate-800/80 flex flex-col items-center py-2.5 gap-2 z-20 flex-shrink-0 select-none">
            {/* Pointer / Cursor */}
            <button
              onClick={() => {
                setActiveTool('cursor');
                setTrendlinePending(null);
              }}
              title="Pointer (Normal Pan/Zoom)"
              className={`p-2 rounded-lg transition-colors ${
                activeTool === 'cursor'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <MousePointer className="w-4 h-4" />
            </button>

            {/* Trendline Tool */}
            <button
              onClick={() => {
                setActiveTool('trendline');
                setTrendlinePending(null);
              }}
              title="Trendline (Click 2 points)"
              className={`p-2 rounded-lg transition-colors relative ${
                activeTool === 'trendline'
                  ? 'bg-blue-600 text-white shadow ring-1 ring-blue-400'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <TrendingUp className="w-4 h-4" />
            </button>

            {/* Horizontal Line Tool */}
            <button
              onClick={() => {
                setActiveTool('horizontal');
                setTrendlinePending(null);
              }}
              title="Horizontal Line (Click any price level)"
              className={`p-2 rounded-lg transition-colors ${
                activeTool === 'horizontal'
                  ? 'bg-amber-600 text-white shadow ring-1 ring-amber-400'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Minus className="w-4 h-4" />
            </button>

            {/* Clear All Drawings */}
            {drawings.length > 0 && (
              <div className="mt-auto flex flex-col items-center gap-1">
                <button
                  onClick={() => {
                    setDrawings([]);
                    setTrendlinePending(null);
                    setActiveTool('cursor');
                    if (storageKey) {
                      try {
                        localStorage.removeItem(storageKey);
                      } catch (err) {
                        console.error('Failed to clear drawings from localStorage:', err);
                      }
                    }
                  }}
                  title="Clear all drawings"
                  className="p-2 rounded-lg text-rose-400 hover:text-rose-200 hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <span className="text-[10px] font-mono text-slate-500">{drawings.length}</span>
              </div>
            )}
          </div>

          {/* Chart Canvas Area */}
          <div className="flex-1 h-full relative overflow-hidden">
            {/* Active tool hint badge */}
            {activeTool !== 'cursor' && (
              <div className="absolute top-2 right-4 z-20 flex items-center gap-2 bg-slate-900/90 text-amber-300 text-xs px-2.5 py-1 rounded-md border border-amber-500/30 shadow-lg pointer-events-none">
                <span>
                  {activeTool === 'horizontal'
                    ? 'Click chart to place Horizontal Line'
                    : trendlinePending
                    ? 'Click 2nd point to finish Trendline'
                    : 'Click 1st point to start Trendline'}
                </span>
                <span className="text-[10px] text-slate-400">(Esc to cancel)</span>
              </div>
            )}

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
              const displayOhlc =
                hoveredOhlc ||
                (lastBarRef.current
                  ? {
                      open: lastBarRef.current.open,
                      high: lastBarRef.current.high,
                      low: lastBarRef.current.low,
                      close: lastBarRef.current.close,
                    }
                  : null);

              if (!displayOhlc) return null;

              const diff = displayOhlc.close - displayOhlc.open;
              const diffPct = displayOhlc.open > 0 ? (diff / displayOhlc.open) * 100 : 0;
              const isBullish = diff >= 0;

              return (
                <div className="absolute top-2 left-3 z-10 flex items-center flex-wrap gap-x-3 gap-y-1 bg-slate-900/85 backdrop-blur-xs px-2.5 py-1 rounded-md border border-slate-700/60 text-[11px] font-mono shadow-md pointer-events-none">
                  <span className="text-gray-400">
                    O: <strong className="text-white font-medium">{displayOhlc.open.toFixed(2)}</strong>
                  </span>
                  <span className="text-gray-400">
                    H: <strong className="text-emerald-400 font-medium">{displayOhlc.high.toFixed(2)}</strong>
                  </span>
                  <span className="text-gray-400">
                    L: <strong className="text-rose-400 font-medium">{displayOhlc.low.toFixed(2)}</strong>
                  </span>
                  <span className="text-gray-400">
                    C:{' '}
                    <strong className={isBullish ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                      {displayOhlc.close.toFixed(2)}
                    </strong>
                  </span>
                  <span className={isBullish ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
                    {isBullish ? '+' : ''}
                    {diff.toFixed(2)} ({isBullish ? '+' : ''}
                    {diffPct.toFixed(2)}%)
                  </span>
                  {hoveredOhlc && (
                    <span className="text-[9px] uppercase px-1 rounded bg-blue-500/20 text-blue-300 font-sans tracking-wide">
                      Selected
                    </span>
                  )}
                </div>
              );
            })()}

            {/* Lightweight Charts Container */}
            <div ref={chartContainerRef} className="w-full h-full min-h-[380px]" />

            {/* Synchronized Drawing Canvas Overlay */}
            <canvas
              ref={drawingCanvasRef}
              onClick={handleCanvasClick}
              onMouseMove={handleCanvasMouseMove}
              onMouseLeave={() => {
                setMousePos(null);
                renderDrawings();
              }}
              className={`absolute inset-0 z-10 ${
                activeTool === 'cursor' ? 'pointer-events-none' : 'pointer-events-auto cursor-crosshair'
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
