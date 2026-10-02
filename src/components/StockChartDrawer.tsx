import React, { useEffect, useRef, useState, useMemo } from 'react';
import { X, ExternalLink, RefreshCw, Trash2, Eye, PenTool } from 'lucide-react';
import { init, dispose, Chart, KLineData } from 'klinecharts';
import { useMarketStore } from '../store/useMarketStore';
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from '../data/instruments';

type Resolution = '1minute' | '5minute' | '15minute' | '30minute' | 'day';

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

  // Active Indicators state
  const [activeIndicators, setActiveIndicators] = useState<{ [name: string]: boolean }>({
    EMA: true,
    VOL: true,
    RSI: false,
    MACD: false,
    BOLL: false,
  });

  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartInstanceRef = useRef<Chart | null>(null);
  const lastBarRef = useRef<KLineData | null>(null);

  // 1. Resolve Instrument Key & TradingView Link Symbol
  const { instrumentKey, tvSymbol, displayName, quoteKey } = useMemo(() => {
    if (!activeChart) return { instrumentKey: '', tvSymbol: '', displayName: '', quoteKey: '' };

    const raw = (activeChart.symbol || '').toUpperCase().trim();
    const clean = raw.replace(/^(NSE|BSE):/, '');
    const rawName = (activeChart.name || '').toUpperCase().trim();

    // Check pre-configured indices map first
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

  // 2. Initialize KLineCharts Instance
  useEffect(() => {
    if (!activeChart || !chartContainerRef.current) return;

    if (chartInstanceRef.current) {
      dispose(chartInstanceRef.current);
      chartInstanceRef.current = null;
    }

    const chart = init(chartContainerRef.current, {
      styles: {
        grid: {
          show: true,
          horizontal: { show: true, size: 1, color: '#1a2333', style: 'dash', dashedValue: [4, 4] },
          vertical: { show: true, size: 1, color: '#1a2333', style: 'dash', dashedValue: [4, 4] },
        },
        candle: {
          type: 'candle_solid',
          bar: {
            upColor: '#10b981',
            downColor: '#f43f5e',
            noChangeColor: '#888888',
            upBorderColor: '#10b981',
            downBorderColor: '#f43f5e',
            noChangeBorderColor: '#888888',
            upWickColor: '#10b981',
            downWickColor: '#f43f5e',
            noChangeWickColor: '#888888',
          },
          priceMark: {
            show: true,
            high: { show: true, color: '#94a3b8' },
            low: { show: true, color: '#94a3b8' },
            last: {
              show: true,
              upColor: '#10b981',
              downColor: '#f43f5e',
              noChangeColor: '#888888',
              line: { show: true, style: 'dash', dashedValue: [4, 4] },
              text: { show: true, color: '#ffffff' },
            },
          },
          tooltip: {
            showRule: 'always',
            showType: 'rect',
            labels: ['Time: ', 'Open: ', 'Close: ', 'High: ', 'Low: ', 'Vol: '],
            text: { size: 11, color: '#94a3b8' },
          },
        },
        indicator: {
          tooltip: {
            showRule: 'always',
            showType: 'standard',
            text: { size: 11 },
          },
        },
        xAxis: {
          show: true,
          size: 1,
          color: '#334155',
          tickLine: { show: true, size: 1, length: 3, color: '#334155' },
          tickText: { show: true, color: '#94a3b8', size: 11 },
        },
        yAxis: {
          show: true,
          size: 1,
          color: '#334155',
          tickLine: { show: true, size: 1, length: 3, color: '#334155' },
          tickText: { show: true, color: '#94a3b8', size: 11 },
        },
      },
    });

    if (chart) {
      chartInstanceRef.current = chart;
      // Default indicators
      chart.createIndicator('EMA', false, { id: 'candle_pane' });
      chart.createIndicator('VOL', false);
    }

    const handleResize = () => {
      chartInstanceRef.current?.resize();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (chartInstanceRef.current) {
        dispose(chartInstanceRef.current);
        chartInstanceRef.current = null;
      }
    };
  }, [activeChart]);

  // 3. Fetch Historical Candles from Upstox
  useEffect(() => {
    if (!activeChart || !instrumentKey || !chartInstanceRef.current) return;

    let isMounted = true;
    setLoading(true);
    setErrorMsg(null);

    const toDate = new Date().toISOString().split('T')[0];
    const pastDate = new Date();
    pastDate.setDate(pastDate.getDate() - 10);
    const fromDate = pastDate.toISOString().split('T')[0];

    // For 5m and 15m, fetch 1minute candles and aggregate client-side
    const apiInterval = resolution === '5minute' || resolution === '15minute' ? '1minute' : resolution;
    const encodedKey = encodeURIComponent(instrumentKey);
    const url = `https://api.upstox.com/v2/historical-candle/${encodedKey}/${apiInterval}/${toDate}/${fromDate}`;

    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (!isMounted) return;
        const rawCandles = json?.data?.candles;
        if (!rawCandles || !Array.isArray(rawCandles) || rawCandles.length === 0) {
          setErrorMsg('Chart data not available for this instrument.');
          setLoading(false);
          return;
        }

        const parsed1m: KLineData[] = rawCandles
          .map((c: any) => {
            const timeMs = new Date(c[0]).getTime();
            return {
              timestamp: timeMs,
              open: Number(c[1]),
              high: Number(c[2]),
              low: Number(c[3]),
              close: Number(c[4]),
              volume: Number(c[5] || 0),
            };
          })
          .sort((a, b) => a.timestamp - b.timestamp);

        let finalCandles: KLineData[] = parsed1m;

        // Client-side aggregation for 5m and 15m
        if (resolution === '5minute' || resolution === '15minute') {
          const bucketSeconds = resolution === '5minute' ? 300 : 900;
          const bucketMs = bucketSeconds * 1000;
          const aggregated: KLineData[] = [];
          let currentBucket: KLineData | null = null;
          let currentBucketStart = 0;

          for (const bar of parsed1m) {
            const bucketStart = Math.floor(bar.timestamp / bucketMs) * bucketMs;
            if (!currentBucket || bucketStart !== currentBucketStart) {
              if (currentBucket) aggregated.push(currentBucket);
              currentBucketStart = bucketStart;
              currentBucket = {
                timestamp: bucketStart,
                open: bar.open,
                high: bar.high,
                low: bar.low,
                close: bar.close,
                volume: bar.volume,
              };
            } else {
              currentBucket.high = Math.max(currentBucket.high, bar.high);
              currentBucket.low = Math.min(currentBucket.low, bar.low);
              currentBucket.close = bar.close;
              currentBucket.volume = (currentBucket.volume || 0) + (bar.volume || 0);
            }
          }
          if (currentBucket) aggregated.push(currentBucket);
          finalCandles = aggregated;
        }

        if (chartInstanceRef.current && finalCandles.length > 0) {
          chartInstanceRef.current.applyNewData(finalCandles);
          lastBarRef.current = finalCandles[finalCandles.length - 1];
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Upstox historical candle fetch error:', err);
        setErrorMsg('In-app chart data could not load.');
        setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [activeChart, instrumentKey, resolution]);

  // 4. Update Candle with Live Tick from WebSocket
  useEffect(() => {
    if (!liveQuote || !liveQuote.ltp || !chartInstanceRef.current || !lastBarRef.current) return;

    const ltp = liveQuote.ltp;
    const lastBar = lastBarRef.current;
    const updatedBar: KLineData = {
      timestamp: lastBar.timestamp,
      open: lastBar.open,
      high: Math.max(lastBar.high, ltp),
      low: Math.min(lastBar.low, ltp),
      close: ltp,
      volume: (lastBar.volume || 0) + (liveQuote.volume ? 1 : 0),
    };

    chartInstanceRef.current.updateData(updatedBar);
    lastBarRef.current = updatedBar;
  }, [liveQuote]);

  // 5. Drawing Tool Trigger Helper
  const triggerOverlay = (overlayName: string) => {
    if (!chartInstanceRef.current) return;
    chartInstanceRef.current.createOverlay(overlayName);
  };

  // 6. Clear All Drawings
  const clearDrawings = () => {
    if (!chartInstanceRef.current) return;
    chartInstanceRef.current.removeOverlay();
  };

  // 7. Toggle Indicators
  const toggleIndicator = (indName: string) => {
    if (!chartInstanceRef.current) return;
    const isCurrentlyActive = !!activeIndicators[indName];

    if (isCurrentlyActive) {
      if (indName === 'EMA' || indName === 'BOLL') {
        chartInstanceRef.current.removeIndicator('candle_pane', indName);
      } else {
        chartInstanceRef.current.removeIndicator(`pane_${indName}`, indName);
      }
      setActiveIndicators((prev) => ({ ...prev, [indName]: false }));
    } else {
      if (indName === 'EMA' || indName === 'BOLL') {
        chartInstanceRef.current.createIndicator(indName, false, { id: 'candle_pane' });
      } else {
        chartInstanceRef.current.createIndicator(indName, false, { id: `pane_${indName}` });
      }
      setActiveIndicators((prev) => ({ ...prev, [indName]: true }));
    }
  };

  if (!activeChart) return null;

  const currentPrice = liveQuote?.ltp || lastBarRef.current?.close || '--';
  const changePct = liveQuote?.changePct;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
      <div className="relative flex flex-col w-full max-w-6xl h-[92vh] bg-[#0c121e] border border-slate-800 rounded-xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        
        {/* Top Header Bar */}
        <div className="flex flex-wrap items-center justify-between px-3 py-2.5 border-b border-slate-800/80 bg-[#080d1a] gap-2">
          {/* Symbol Info */}
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-bold text-white text-base tracking-wide truncate">
              {displayName}
            </span>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20">
              KLine
            </span>
            {currentPrice !== '--' && (
              <span className="text-sm font-semibold text-white ml-1">
                ₹{Number(currentPrice).toFixed(2)}
              </span>
            )}
            {typeof changePct === 'number' && (
              <span
                className={`text-xs font-bold ${
                  changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {changePct >= 0 ? '+' : ''}
                {changePct.toFixed(2)}%
              </span>
            )}
          </div>

          {/* Timeframe Selector */}
          <div className="flex items-center gap-1 bg-slate-900/80 p-0.5 rounded-lg border border-slate-800">
            {RESOLUTION_OPTIONS.map((item) => (
              <button
                key={item.value}
                onClick={() => setResolution(item.value)}
                className={`px-2 py-1 text-xs font-semibold rounded transition-all cursor-pointer ${
                  resolution === item.value
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Top Actions: Full TradingView & Close */}
          <div className="flex items-center gap-2">
            <a
              href={`https://in.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-700 hover:text-white border border-slate-700/60 rounded-lg transition-colors cursor-pointer"
            >
              <span>TradingView</span>
              <ExternalLink className="w-3 h-3 text-slate-400" />
            </a>
            <button
              onClick={closeChart}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tools Bar: Drawings & Indicators */}
        <div className="flex flex-wrap items-center justify-between px-3 py-1.5 bg-[#090f1d] border-b border-slate-800/80 text-xs gap-2">
          {/* Drawing Tools Buttons */}
          <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1 mr-1">
              <PenTool className="w-3 h-3" /> Tools:
            </span>
            <button
              onClick={() => triggerOverlay('horizontalStraightLine')}
              title="Horizontal Support/Resistance Line"
              className="px-2 py-0.5 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-200 border border-slate-700/60 transition cursor-pointer"
            >
              Horiz Line
            </button>
            <button
              onClick={() => triggerOverlay('straightLine')}
              title="Trendline (Click 2 points)"
              className="px-2 py-0.5 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-200 border border-slate-700/60 transition cursor-pointer"
            >
              Trendline
            </button>
            <button
              onClick={() => triggerOverlay('rayLine')}
              title="Ray Line"
              className="px-2 py-0.5 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-200 border border-slate-700/60 transition cursor-pointer"
            >
              Ray
            </button>
            <button
              onClick={() => triggerOverlay('fibonacciLine')}
              title="Fibonacci Retracement"
              className="px-2 py-0.5 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-200 border border-slate-700/60 transition cursor-pointer"
            >
              Fibonacci
            </button>
            <button
              onClick={() => triggerOverlay('parallelStraightLine')}
              title="Parallel Channel"
              className="px-2 py-0.5 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-200 border border-slate-700/60 transition cursor-pointer"
            >
              Channel
            </button>
            <button
              onClick={clearDrawings}
              title="Clear all drawings"
              className="px-1.5 py-0.5 rounded bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-800/40 transition cursor-pointer flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" /> Clear
            </button>
          </div>

          {/* Indicator Toggles */}
          <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1 mr-1">
              <Eye className="w-3 h-3" /> Indicators:
            </span>
            {['EMA', 'VOL', 'RSI', 'MACD', 'BOLL'].map((ind) => {
              const active = !!activeIndicators[ind];
              return (
                <button
                  key={ind}
                  onClick={() => toggleIndicator(ind)}
                  className={`px-2 py-0.5 rounded font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-emerald-600/30 text-emerald-300 border border-emerald-500/50'
                      : 'bg-slate-800/50 text-slate-400 border border-slate-700/40 hover:text-slate-200'
                  }`}
                >
                  {ind}
                </button>
              );
            })}
          </div>
        </div>

        {/* Chart Canvas Area */}
        <div className="relative flex-1 w-full bg-[#080d1a] overflow-hidden">
          {loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#080d1a]/80 backdrop-blur-xs text-slate-300 gap-2">
              <RefreshCw className="w-7 h-7 animate-spin text-blue-500" />
              <span className="text-xs font-medium">Loading candles from Upstox...</span>
            </div>
          )}

          {errorMsg && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#080d1a]/95 text-slate-300 p-4 text-center gap-3">
              <div className="text-rose-400 font-semibold text-sm">{errorMsg}</div>
              <p className="text-xs text-slate-400 max-w-sm">
                Upstox historical candle API data nahi bhej raha hai. Aap direct TradingView me chart dekh sakte hain:
              </p>
              <a
                href={`https://in.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <span>Open on TradingView</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          <div ref={chartContainerRef} className="w-full h-full" />
        </div>
      </div>
    </div>
  );
};
