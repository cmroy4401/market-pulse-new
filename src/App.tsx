import InstitutionalChart from "./components/InstitutionalChart";
import NovaQuantChart from "./components/NovaQuantChart";
import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate, useLocation } from 'react-router-dom';
import { 
  Activity, 
  Zap, 
  BarChart2, 
  TrendingUp, 
  Crosshair, 
  User, 
  AlertTriangle, 
  CheckCircle2, 
  X, 
  RefreshCw,
  Bot,
} from 'lucide-react';
import { MarketSectorFlow } from './components/MarketSectorFlow';
import { StockChartDrawer } from './components/StockChartDrawer';
import { StocksTab } from './components/StocksTab';
import { IntradayBooster as IntradayBoosterComponent } from './components/IntradayBooster';
import { SignalEngineTab } from './components/SignalEngineTab';
import TradingBotPanel from './components/TradingBotPanel';
import { StockJournal } from './components/StockJournal';
import { getStoredJournal } from './services/signalEngine';
import { useMarketStore } from './store/useMarketStore';
import { upstoxFeed } from './services/upstoxFeed';
import { OfflineBanner } from './components/OfflineBanner';
import { TRACKED_STOCKS, TRACKED_INDICES } from './data/instruments';
import { INITIAL_SECTORS_DATA } from './data/sectorsData';

interface TickerConfigItem {
  id: string;
  name: string;
  symbolKey?: string;
}


const getIndexTvUrl = (id: string, name: string): string => {
  switch (id) {
    case 'nifty_50': return 'https://in.tradingview.com/chart/?symbol=NSE:NIFTY';
    case 'sensex': return 'https://in.tradingview.com/chart/?symbol=BSE:SENSEX';
    case 'bank_nifty': return 'https://in.tradingview.com/chart/?symbol=NSE:BANKNIFTY';
    case 'finnifty': return 'https://in.tradingview.com/chart/?symbol=NSE:CNXFINANCE';
    case 'midcap_nifty': return 'https://in.tradingview.com/chart/?symbol=NSE:NIFTY_MID_SELECT';
    case 'india_vix': return 'https://in.tradingview.com/chart/?symbol=NSE:INDIAVIX';
    default: return `https://in.tradingview.com/chart/?symbol=NSE:${encodeURIComponent(name.replace(/\s+/g, ''))}`;
  }
};

const INDICES_CONFIG: TickerConfigItem[] = [
  { id: 'nifty_50', name: 'NIFTY 50', symbolKey: 'NIFTY' },
  { id: 'sensex', name: 'SENSEX', symbolKey: 'SENSEX' },
  { id: 'bank_nifty', name: 'BANK NIFTY', symbolKey: 'BANKNIFTY' },
  { id: 'midcap_nifty', name: 'MIDCAP NIFTY', symbolKey: 'MIDCPNIFTY' },
  { id: 'finnifty', name: 'FINNIFTY', symbolKey: 'FINNIFTY' },
  { id: 'india_vix', name: 'INDIA VIX', symbolKey: 'INDIAVIX' },
];

const getISTDateObject = () => {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 3600000 * 5.5);
};

const isGiftNiftySessionOpen = (ist: Date): boolean => {
  const day = ist.getDay();
  const totalMinutes = ist.getHours() * 60 + ist.getMinutes();

  if (day === 0) return false;
  if (day === 6) return totalMinutes <= 165;
  if (day === 1) {
    if (totalMinutes >= 390 && totalMinutes <= 940) return true;
    if (totalMinutes >= 1005) return true;
    return false;
  }
  if (totalMinutes <= 165) return true;
  if (totalMinutes >= 390 && totalMinutes <= 940) return true;
  if (totalMinutes >= 1005) return true;
  return false;
};

const isDomesticSessionOpen = (ist: Date): boolean => {
  const day = ist.getDay();
  if (day < 1 || day > 5) return false;
  const totalMinutes = ist.getHours() * 60 + ist.getMinutes();
  return totalMinutes >= 540 && totalMinutes <= 930;
};

const getISTDateTime = () => {
  const istDate = getISTDateObject();
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];

  const dayName = days[istDate.getDay()];
  const date = istDate.getDate();
  const month = months[istDate.getMonth()];
  const year = istDate.getFullYear();

  let hours = istDate.getHours();
  const minutes = istDate.getMinutes().toString().padStart(2, '0');
  const seconds = istDate.getSeconds().toString().padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;

  return `${dayName}, ${date} ${month} ${year} · ${hours}:${minutes}:${seconds} ${ampm} IST`;
};

const MobileDateTimeBar = ({ formattedTime }: { formattedTime: string }) => {
  return (
    <div className="md:hidden px-4 py-1.5 bg-[#0a0f1d] border-b border-emerald-500 text-xs font-bold text-emerald-400 tracking-wide shrink-0">
      {formattedTime}
    </div>
  );
};


// -------------------------------------------------------------
// INDICES GRID (FOR INTRADAY BOOSTER TAB)
// -------------------------------------------------------------
const GRID_INDICES: TickerConfigItem[] = [
  { id: 'nifty_50', name: 'NIFTY 50', symbolKey: 'NIFTY' },
  { id: 'sensex', name: 'SENSEX', symbolKey: 'SENSEX' },
  { id: 'bank_nifty', name: 'BANK NIFTY', symbolKey: 'BANKNIFTY' },
  { id: 'finnifty', name: 'FINNIFTY', symbolKey: 'FINNIFTY' },
  { id: 'midcap_nifty', name: 'MIDCAP NIFTY', symbolKey: 'MIDCPNIFTY' },
  { id: 'india_vix', name: 'INDIA VIX', symbolKey: 'INDIAVIX' },
];

const IndicesGrid = () => {
  const [istTime, setIstTime] = useState(getISTDateObject);
  const quotes = useMarketStore((state) => state.quotes);
  const indexModal = useMarketStore((state) => state.indexModal);
  const openIndexModal = useMarketStore((state) => state.openIndexModal);
  const openChart = useMarketStore((state) => state.openChart);
  const closeIndexModal = useMarketStore((state) => state.closeIndexModal);

  useEffect(() => {
    const timer = setInterval(() => {
      setIstTime(getISTDateObject());
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="bg-[#080d1a] border-b border-emerald-500/60 px-2 py-1.5 md:py-2.5 md:px-4 lg:px-6 shrink-0 select-none overflow-x-auto">
      <div className="max-w-7xl mx-auto">
        {/* Mobile: 2×3 | Desktop: all 6 boxes always visible (scroll if narrow) */}
        <div className="grid grid-cols-3 md:grid-cols-6 gap-1.5 sm:gap-2 md:gap-2 lg:gap-3 w-full">
          {GRID_INDICES.map((item) => {
            const isOpen = isDomesticSessionOpen(istTime);
            // Robust quote key for FINNIFTY / indices (WS may use alternate keys)
            const quote = item.symbolKey
              ? quotes[item.symbolKey] ||
                quotes[item.symbolKey.toUpperCase()] ||
                (item.symbolKey === 'FINNIFTY'
                  ? quotes['FINNIFTY'] || quotes['FinNifty'] || quotes['Nifty Fin Service']
                  : undefined) ||
                null
              : null;
            const hasData = Boolean(quote && quote.ltp > 0);

            let priceDisplay = '--';
            let changePtsDisplay = '--';
            let changePctDisplay = '--';
            let isPositive = false;
            let isNegative = false;

            if (hasData && quote) {
              priceDisplay = quote.ltp.toFixed(2);

              const effectivePrevClose =
                quote.prevClose > 0
                  ? quote.prevClose
                  : quote.changePct !== 0
                  ? quote.ltp / (1 + quote.changePct / 100)
                  : quote.ltp;

              const pointsChange =
                quote.prevClose > 0
                  ? quote.ltp - quote.prevClose
                  : quote.ltp - effectivePrevClose;

              const pctChange = quote.changePct;

              isPositive = pointsChange > 0 || pctChange > 0;
              isNegative = pointsChange < 0 || pctChange < 0;

              changePtsDisplay = `${isPositive ? '+' : ''}${pointsChange.toFixed(2)}`;
              changePctDisplay = `${isPositive ? '+' : ''}${pctChange.toFixed(2)}%`;
            }

            const changeColor = !hasData
              ? 'text-slate-400'
              : isPositive
              ? 'text-emerald-400'
              : isNegative
              ? 'text-rose-400'
              : 'text-slate-300';

            const isSelected = Boolean(indexModal && indexModal.name === item.name);

            return (
              <div
                key={item.id}
                onClick={(e) => {
                  e.stopPropagation();
                  const matched = TRACKED_INDICES.find(
                    (idx) => idx.symbol === item.symbolKey || idx.name.toLowerCase() === item.name.toLowerCase()
                  );
                  openChart({
                    name: item.name,
                    symbol: item.symbolKey || item.name,
                    instrumentKey: matched?.instrumentKey,
                    isIndex: true,
                  });
                }} 
                className={`relative min-w-0 overflow-visible ${isSelected ? 'z-50' : 'z-0'} bg-[#080d16] border ${isSelected ? 'border-emerald-500/50 ring-2 ring-emerald-500/40' : 'border-slate-800/90 hover:border-emerald-500/50'} rounded-lg py-2 px-1.5 md:py-3 md:px-2 flex flex-col items-center justify-center transition-all shadow-sm min-w-0 text-center cursor-pointer active:scale-95`}
              >
                {/* Popover anchored directly to the clicked index card */}
                {isSelected && (
                  <div 
                    className="absolute top-full mt-2 left-1/2 -translate-x-1/2 z-50 whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#181c27] border border-emerald-500/50 shadow-2xl shadow-black text-xs text-white"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <a
                      href={indexModal?.url || "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setTimeout(() => closeIndexModal(), 150);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 hover:bg-blue-500 active:bg-blue-700 font-semibold text-white text-[11px] transition-colors cursor-pointer"
                    >
                      <span>Full Chart</span>
                      <span className="text-[9px]">↗</span>
                    </a>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeIndexModal();
                      }}
                      className="p-0.5 rounded-full text-slate-400 hover:text-white hover:bg-gray-700/60 transition-colors"
                      aria-label="Close"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {/* Line 1: Center Aligned Pulsing Dot + Index Name */}
                <div className="flex items-center justify-center gap-1.5 w-full">
                  <div className="relative flex items-center justify-center h-2.5 w-2.5 md:h-3 md:w-3 shrink-0">
                    <span
                      className={`animate-sonar absolute inline-flex h-full w-full rounded-full ${
                        isOpen ? 'bg-emerald-500' : 'bg-red-500'
                      }`}
                    ></span>
                    <span
                      className={`relative inline-flex rounded-full h-1.5 w-1.5 md:h-2 md:w-2 ${
                        isOpen ? 'bg-emerald-400' : 'bg-red-400'
                      }`}
                    ></span>
                  </div>

                  <span className="text-[10px] sm:text-[11px] md:text-xs font-bold uppercase text-slate-100 tracking-tight whitespace-nowrap">
                    {item.name}
                  </span>
                </div>

                {/* Line 2: Center Aligned Price (larger on desktop) */}
                <div className="font-mono text-xs sm:text-sm md:text-base font-bold text-white mt-1 leading-tight tracking-tight">
                  {priceDisplay}
                </div>

                {/* Line 3: Center Aligned Change & Percentage */}
                <div
                  className={`flex items-center justify-center gap-1 text-[9px] sm:text-[10px] md:text-[11.5px] font-mono font-semibold mt-0.5 leading-tight ${changeColor}`}
                >
                  <span>{changePtsDisplay}</span>
                  <span className="opacity-90">({changePctDisplay})</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Transparent backdrop for outside-click dismiss without blacking out screen */}
      {indexModal && (
        <div 
          className="fixed inset-0 z-40 bg-transparent"
          onClick={() => closeIndexModal()}
        />
      )}
    </div>
  );
};

// -------------------------------------------------------------
// INDICES TICKER
// -------------------------------------------------------------
const IndicesTicker = () => {
  const [istTime, setIstTime] = useState(getISTDateObject);
  const quotes = useMarketStore((state) => state.quotes);
  const openIndexModal = useMarketStore((state) => state.openIndexModal);
  const openChart = useMarketStore((state) => state.openChart);

  useEffect(() => {
    const timer = setInterval(() => {
      setIstTime(getISTDateObject());
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  const displayList = [...INDICES_CONFIG, ...INDICES_CONFIG];

  return (
    <div className="bg-[#080d1a] border-b border-emerald-500 overflow-hidden py-1.5 select-none shrink-0">
      <div className="ticker-track flex items-center">
        {displayList.map((item, index) => {
          const isOpen =
            item.id === 'gift_nifty'
              ? isGiftNiftySessionOpen(istTime)
              : isDomesticSessionOpen(istTime);

          const quote = item.symbolKey ? quotes[item.symbolKey] : null;
          const hasData = Boolean(quote && quote.ltp > 0);

          let priceDisplay = '--';
          let changePtsDisplay = '--';
          let changePctDisplay = '--';
          let isPositive = false;
          let isNegative = false;

          if (hasData && quote) {
            priceDisplay = quote.ltp.toFixed(2);

            const effectivePrevClose =
              quote.prevClose > 0
                ? quote.prevClose
                : quote.changePct !== 0
                ? quote.ltp / (1 + quote.changePct / 100)
                : quote.ltp;

            const pointsChange =
              quote.prevClose > 0
                ? quote.ltp - quote.prevClose
                : quote.ltp - effectivePrevClose;

            const pctChange = quote.changePct;

            isPositive = pointsChange > 0 || pctChange > 0;
            isNegative = pointsChange < 0 || pctChange < 0;

            changePtsDisplay = `${isPositive ? '+' : ''}${pointsChange.toFixed(2)}`;
            changePctDisplay = `${isPositive ? '+' : ''}${pctChange.toFixed(2)}%`;
          }

          const changeColor = !hasData
            ? 'text-slate-500'
            : isPositive
            ? 'text-emerald-400'
            : isNegative
            ? 'text-rose-400'
            : 'text-slate-400';

          return (
            <div
              key={index}
              className="flex items-center text-xs font-bold px-3.5 whitespace-nowrap"
            >
              <span className="text-gray-600 mr-3">|</span>

              <div className="relative flex items-center justify-center h-2.5 w-2.5 mr-1.5">
                <span
                  className={`animate-sonar absolute inline-flex h-full w-full rounded-full ${
                    isOpen ? 'bg-emerald-500' : 'bg-red-500'
                  }`}
                ></span>
                <span
                  className={`relative inline-flex rounded-full h-1.5 w-1.5 ${
                    isOpen ? 'bg-emerald-400' : 'bg-red-400'
                  }`}
                ></span>
              </div>

              <span className="text-white font-bold uppercase mr-2 tracking-wider">
                {item.name}
              </span>

              <span className="text-slate-100 font-mono mr-2">
                {priceDisplay}
              </span>

              <span className={`font-mono mr-1.5 ${changeColor}`}>
                {changePtsDisplay}
              </span>

              <span className={`font-mono ${changeColor}`}>
                {changePctDisplay}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// -------------------------------------------------------------
// ALERT NOTIFICATION CENTER
// -------------------------------------------------------------
interface SystemAlert {
  id: string;
  title: string;
  detail: string;
  severity: 'error' | 'warning';
}

const AlertNotificationCenter = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [healthTick, setHealthTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setHealthTick((t) => t + 1), 15000);
    return () => clearInterval(id);
  }, []);
  void healthTick; // force periodic re-scan

  const settings = useMarketStore((state) => state.settings);
  const quotes = useMarketStore((state) => state.quotes);
  const openIndexModal = useMarketStore((state) => state.openIndexModal);
  const openChart = useMarketStore((state) => state.openChart);
  const connectionStatus = useMarketStore((state) => state.connectionStatus);
  const connectionError = useMarketStore((state) => state.connectionError);
  const lastTickAt = useMarketStore((state) => state.lastTickAt);

  const quotesCount = [...TRACKED_STOCKS, ...TRACKED_INDICES].filter(
    (item) => Boolean(quotes[item.symbol] && quotes[item.symbol].ltp > 0)
  ).length;
  // Token ab backend (Render) me hai; browser ko token nahi chahiye
  const hasToken = connectionStatus !== 'no-token';

  const alerts: SystemAlert[] = [];
  const now = Date.now();

  // Market hours IST rough check (09:00–15:40 weekdays)
  const ist = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const day = ist.getDay(); // 0 Sun
  const mins = ist.getHours() * 60 + ist.getMinutes();
  const inSession = day >= 1 && day <= 5 && mins >= 9 * 60 && mins <= 15 * 60 + 40;

  // ── 1. Token / WebSocket ──
  if (connectionStatus === 'no-token') {
    alerts.push({
      id: 'token-missing',
      title: 'Upstox Token Missing',
      detail: 'Upstox token nahi mila. Render me UPSTOX_ACCESS_TOKEN set karein.',
      severity: 'error',
    });
  } else if (connectionStatus === 'error' || connectionStatus === 'disconnected') {
    alerts.push({
      id: 'ws-disconnected',
      title: 'WebSocket Disconnected',
      detail: connectionError || 'Upstox live feed disconnect. Reconnect dabao.',
      severity: 'error',
    });
  } else if (connectionStatus === 'connecting') {
    alerts.push({
      id: 'ws-connecting',
      title: 'Connecting to Upstox',
      detail: connectionError || 'Backend se live feed handshake chal raha hai...',
      severity: 'warning',
    });
  }

  const allTracked = [...TRACKED_STOCKS, ...TRACKED_INDICES];
  const validQuotesCount = allTracked.filter(
    (s) => Boolean(quotes[s.symbol] && quotes[s.symbol].ltp > 0)
  ).length;
  const totalExpected = allTracked.length;

  // ── 2. Feed volume ──
  if (hasToken && connectionStatus === 'connected' && validQuotesCount === 0) {
    alerts.push({
      id: 'no-quotes',
      title: 'No Market Data Received',
      detail: 'WS connected hai par koi bhi LTP tick nahi aaya (stocks + indices).',
      severity: 'error',
    });
  }
  if (
    hasToken &&
    connectionStatus === 'connected' &&
    validQuotesCount > 0 &&
    validQuotesCount < totalExpected * 0.8
  ) {
    alerts.push({
      id: 'partial-feed',
      title: 'Incomplete Feed',
      detail: `${validQuotesCount}/${totalExpected} instruments live. Kuch subscribe miss ho sakte hain.`,
      severity: 'warning',
    });
  }

  // ── 3. Stale ticks (session ke dauran) ──
  if (
    hasToken &&
    connectionStatus === 'connected' &&
    inSession &&
    lastTickAt &&
    now - lastTickAt > 45000
  ) {
    const sec = Math.round((now - lastTickAt) / 1000);
    alerts.push({
      id: 'stale-ticks',
      title: 'Feed Stale',
      detail: `Last tick ${sec}s pehle. Market open hai par data ruk sa gaya — Reconnect try karo.`,
      severity: 'warning',
    });
  }

  // ── 4. Core indices (Intraday Booster boxes) ──
  const coreIdx: { sym: string; label: string }[] = [
    { sym: 'NIFTY', label: 'Nifty 50' },
    { sym: 'BANKNIFTY', label: 'Bank Nifty' },
    { sym: 'SENSEX', label: 'Sensex' },
    { sym: 'FINNIFTY', label: 'FinNifty' },
    { sym: 'MIDCPNIFTY', label: 'Midcap Nifty' },
    { sym: 'INDIAVIX', label: 'India VIX' },
  ];
  const missingCore = coreIdx.filter((x) => !(quotes[x.sym]?.ltp > 0));
  if (hasToken && connectionStatus === 'connected' && validQuotesCount > 0 && missingCore.length) {
    alerts.push({
      id: 'core-indices-missing',
      title: 'Index Box Data Missing',
      detail: `Intraday Booster / indices: ${missingCore.map((x) => x.label).join(', ')} ka LTP nahi aa raha.`,
      severity: missingCore.some((x) => x.sym === 'NIFTY' || x.sym === 'BANKNIFTY')
        ? 'error'
        : 'warning',
    });
  }

  // ── 5. Sector indices (Market / sector flow) ──
  const sectorIndexStatus = INITIAL_SECTORS_DATA.filter((s) => s.indexSymbol).map((s) => ({
    name: s.name,
    symbol: s.indexSymbol!,
    ok: Boolean(quotes[s.indexSymbol!] && quotes[s.indexSymbol!].ltp > 0),
  }));
  const missingSectors = sectorIndexStatus.filter((s) => !s.ok);
  const totalSectors = sectorIndexStatus.length || 1;
  if (
    hasToken &&
    connectionStatus === 'connected' &&
    validQuotesCount > 0 &&
    missingSectors.length > 0
  ) {
    const names = missingSectors
      .slice(0, 6)
      .map((s) => `${s.name} (${s.symbol})`)
      .join(', ');
    alerts.push({
      id: 'sector-data-missing',
      title: 'Sector / Market Tab Gaps',
      detail: `${missingSectors.length}/${totalSectors} sector indices missing: ${names}${
        missingSectors.length > 6 ? '…' : ''
      }.`,
      severity: 'warning',
    });
  }

  // ── 6. Stocks tab coverage ──
  const stockLive = TRACKED_STOCKS.filter((s) => quotes[s.symbol]?.ltp > 0).length;
  const stockTotal = TRACKED_STOCKS.length;
  if (
    hasToken &&
    connectionStatus === 'connected' &&
    stockLive > 0 &&
    stockLive < stockTotal * 0.7
  ) {
    const dead = TRACKED_STOCKS.filter((s) => !(quotes[s.symbol]?.ltp > 0))
      .slice(0, 8)
      .map((s) => s.symbol);
    alerts.push({
      id: 'stocks-partial',
      title: 'Stocks Tab Incomplete',
      detail: `${stockLive}/${stockTotal} F&O stocks live. Missing e.g. ${dead.join(', ')}${
        stockTotal - stockLive > 8 ? '…' : ''
      }.`,
      severity: 'warning',
    });
  }

  // ── 7. Chart readiness (instrument keys present for tracked list) ──
  const noKey = TRACKED_STOCKS.filter((s) => !s.instrumentKey).length;
  if (noKey > 0) {
    alerts.push({
      id: 'instrument-keys',
      title: 'Chart Key Gap',
      detail: `${noKey} stocks me instrumentKey missing — NovaQuant chart empty aa sakta hai.`,
      severity: 'warning',
    });
  }

  // ── 8. Signal / Booster data health (need LTP + prevClose for % ) ──
  const withPrev = allTracked.filter(
    (s) => quotes[s.symbol]?.ltp > 0 && (quotes[s.symbol]?.prevClose || 0) > 0
  ).length;
  if (
    hasToken &&
    connectionStatus === 'connected' &&
    validQuotesCount > 20 &&
    withPrev < validQuotesCount * 0.5
  ) {
    alerts.push({
      id: 'prevclose-missing',
      title: 'Change% / Signals Weak',
      detail: `Bohot se quotes me prevClose nahi — Top gainers/losers aur signal % galat/empty dikh sakte hain.`,
      severity: 'warning',
    });
  }

  // ── 9. Off-session note (info as warning soft) ──
  if (hasToken && connectionStatus === 'connected' && !inSession && validQuotesCount === 0) {
    alerts.push({
      id: 'off-session',
      title: 'Market Closed Window',
      detail: 'IST session ke bahar ho sakte ho — live ticks kam / zero normal ho sakta hai.',
      severity: 'warning',
    });
  }

  const errorCount = alerts.filter((a) => a.severity === 'error').length;
  const warningCount = alerts.filter((a) => a.severity === 'warning').length;
  const totalIssues = alerts.length;
  const isHealthy = totalIssues === 0;
  const hasErrors = errorCount > 0;

  const handleReconnect = () => {
    setIsReconnecting(true);
    upstoxFeed.disconnect();
    setTimeout(() => {
      upstoxFeed.start();
      setIsReconnecting(false);
    }, 600);
  };

  const iconBtnClass = isHealthy
    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/25'
    : hasErrors
    ? 'bg-red-500/15 border border-red-500/50 text-rose-400 hover:bg-red-500/25 shadow-sm shadow-red-500/20'
    : 'bg-amber-500/15 border border-amber-500/50 text-amber-400 hover:bg-amber-500/25 shadow-sm shadow-amber-500/20';

  const badgeClass = hasErrors ? 'bg-red-600' : 'bg-amber-500';
  const dotClass = isHealthy
    ? 'bg-emerald-400 animate-pulse'
    : hasErrors
    ? 'bg-red-500 animate-ping'
    : 'bg-amber-400 animate-pulse';
  const headerTitle = isHealthy
    ? 'Site Health OK'
    : hasErrors
    ? `${errorCount} Error(s)`
    : `${warningCount} Warning(s)`;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        title={headerTitle}
        className={`relative flex items-center justify-center w-8 h-8 rounded-full transition-all focus:outline-none ${iconBtnClass}`}
      >
        {isHealthy ? (
          <CheckCircle2 size={16} strokeWidth={2.5} />
        ) : (
          <AlertTriangle size={16} strokeWidth={2.5} className="animate-pulse" />
        )}

        {!isHealthy && (
          <span
            className={`absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 ${badgeClass} text-white text-[10px] font-black rounded-full flex items-center justify-center shadow`}
          >
            {hasErrors ? errorCount : warningCount}
          </span>
        )}
      </button>

      {isOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setIsOpen(false)}
          />

          <div className="absolute right-0 top-10 z-50 w-[290px] sm:w-[330px] bg-[#080d16] border border-emerald-500/40 rounded-xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between px-3.5 py-2.5 bg-[#0a0f1a] border-b border-slate-800">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${dotClass}`} />
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  {headerTitle}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-md"
              >
                <X size={15} />
              </button>
            </div>

            <div className="p-3 max-h-[320px] overflow-y-auto space-y-2 text-xs">
              {isHealthy ? (
                <div className="p-3 bg-emerald-950/20 border border-emerald-500/30 rounded-lg text-emerald-300">
                  <p className="font-bold">Full site scan OK</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Token, WebSocket, core indices, sectors ({totalSectors}), stocks feed — koi critical issue nahi. Quotes live aa rahe hain.
                  </p>
                </div>
              ) : (
                alerts.map((alert, idx) => (
                  <div
                    key={alert.id}
                    className={`p-2.5 rounded-lg border ${
                      alert.severity === 'error'
                        ? 'bg-red-950/25 border-red-500/40 text-red-300'
                        : 'bg-amber-950/25 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold">
                      <span className="text-[10px] opacity-75">#{idx + 1}</span>
                      <span>{alert.title}</span>
                    </div>
                    <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                      {alert.detail}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="px-3.5 py-2.5 bg-[#0a0f1d] border-t border-slate-800 flex items-center justify-between text-[11px]">
              <span className="text-slate-400 font-mono">
                Quotes: <b className="text-emerald-400">{quotesCount}</b>
              </span>
              <button
                type="button"
                onClick={handleReconnect}
                disabled={isReconnecting}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-md transition-colors"
              >
                <RefreshCw size={11} className={isReconnecting ? 'animate-spin' : ''} />
                <span>{isReconnecting ? 'Connecting...' : 'Reconnect Feed'}</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// -------------------------------------------------------------
// PAGE VIEWS
// -------------------------------------------------------------
const IntradayBooster = () => (
  <div className="p-3 md:p-6 text-white max-w-7xl mx-auto space-y-4">
    <IntradayBoosterComponent />
  </div>
);


const Market = () => (
  <div className="p-3 md:p-6 text-white max-w-7xl mx-auto space-y-4">
    <MarketSectorFlow />
  </div>
);

const Stocks = () => (
  <div className="p-3 md:p-6 text-white max-w-7xl mx-auto space-y-4">
    <StocksTab />
  </div>
);

const SignalEngine = () => (
  <SignalEngineTab />
);

const BotDesk = () => (
  <div className="p-3 md:p-6 text-white max-w-6xl mx-auto space-y-4 pb-24">
    <TradingBotPanel />
  </div>
);

const Profile = () => {
  const [showJournal, setShowJournal] = useState(false);
  const journalEntries = getStoredJournal();

  return (
    <div className="p-4 md:p-6 text-white max-w-4xl mx-auto space-y-5 pb-24">
      {/* Profile Header */}
      <div className="bg-[#0a0f1a] border border-slate-800 rounded-3xl p-5 shadow-xl flex items-center justify-between">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center font-black text-lg text-white shadow-lg">
            RK
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black tracking-wide text-white">
              Rinki Kumari
            </h2>
            <p className="text-xs text-slate-400 font-medium">
              F&O Intraday Trader · Algorithmic Desk
            </p>
          </div>
        </div>
        <span className="text-xs font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 px-3 py-1 rounded-full">
          Active
        </span>
      </div>

      {/* 1. STOCK JOURNAL CARD */}
      <div className="space-y-3">
        <h3 className="text-xs font-bold uppercase text-slate-400 tracking-wider">
          Account & Trading Tools
        </h3>

        <div
          onClick={() => setShowJournal(true)}
          className="bg-[#0a0f1a] hover:bg-[#131e36] border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-4 transition-all cursor-pointer shadow-lg flex items-center justify-between group select-none active:scale-[0.99]"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-blue-500/20 border border-slate-600/50 flex items-center justify-center text-emerald-400 group-hover:scale-105 transition-all">
              <Crosshair size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-white group-hover:text-slate-300 transition-colors">
                  1. Stock Journal
                </h4>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800/80 text-slate-300 border border-slate-600/50 font-bold">
                  {journalEntries.length} Today
                </span>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-0.5">
                Automated daily records of all triggered setups, RR outcomes & completed targets.
              </p>
            </div>
          </div>

          <span className="text-xs font-bold text-emerald-400 flex items-center gap-1 group-hover:translate-x-1 transition-transform">
            Open Journal →
          </span>
        </div>
      </div>

      {/* Stock Journal Modal */}
      {showJournal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-4xl">
            <StockJournal onClose={() => setShowJournal(false)} />
          </div>
        </div>
      )}
    </div>
  );
};

// -------------------------------------------------------------
// NAVIGATION
// -------------------------------------------------------------
const DesktopNav = () => {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-[0.12em] transition-all whitespace-nowrap ${
      isActive
        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/50 shadow-[0_0_20px_-6px_rgba(16,185,129,0.5)]'
        : 'text-slate-200 hover:text-white hover:bg-slate-800/70 border border-transparent'
    }`;

  return (
    <div className="hidden md:flex items-center gap-1.5 px-4 py-2 border-b border-slate-800/90 bg-[#05080f]/90 shrink-0">
      <NavLink to="/intraday" className={navClass}>
        <Zap size={15} />
        <span>INTRADAY BOOSTER</span>
      </NavLink>
      <NavLink to="/market" className={navClass}>
        <BarChart2 size={15} />
        <span>MARKET</span>
      </NavLink>
      <NavLink to="/stocks" className={navClass}>
        <TrendingUp size={15} />
        <span>STOCKS</span>
      </NavLink>
      <NavLink to="/signal" className={navClass}>
        <Crosshair size={15} />
        <span>SIGNAL ENGINE</span>
      </NavLink>
      <NavLink to="/bot" className={navClass}>
        <Bot size={15} />
        <span>BOT</span>
      </NavLink>
      <NavLink to="/profile" className={navClass}>
        <User size={15} />
        <span>PROFILE</span>
      </NavLink>
    </div>
  );
};

const MobileNav = () => {
  const mobileNavClass = ({ isActive }: { isActive: boolean }) =>
    `flex-col min-w-[56px] flex-1 py-2 text-[9px] transition-colors font-bold uppercase tracking-tight flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
      isActive ? 'text-emerald-400' : 'text-slate-200 hover:text-white'
    }`;

  return (
    <nav className="md:hidden flex bg-[#0a0f1a] border-t border-slate-800 shrink-0 overflow-x-auto scrollbar-hide px-1 pb-1 gap-0.5">
      <NavLink to="/intraday" className={mobileNavClass}>
        <Zap size={16} />
        INTRA
      </NavLink>
      <NavLink to="/market" className={mobileNavClass}>
        <BarChart2 size={16} />
        MARKET
      </NavLink>
      <NavLink to="/stocks" className={mobileNavClass}>
        <TrendingUp size={16} />
        STOCKS
      </NavLink>
      <NavLink to="/signal" className={mobileNavClass}>
        <Crosshair size={16} />
        SIGNAL
      </NavLink>
      <NavLink to="/bot" className={mobileNavClass}>
        <Bot size={16} />
        BOT
      </NavLink>
      <NavLink to="/profile" className={mobileNavClass}>
        <User size={16} />
        PROFILE
      </NavLink>
    </nav>
  );
};


// -------------------------------------------------------------
// LIVE TICK DELAY ICON (ROUND)
// -------------------------------------------------------------
interface LiveDelayBadgeProps {
  at?: number | null;
}

const LiveDelayBadge = ({ at }: LiveDelayBadgeProps) => {
  const storeLastTickAt = useMarketStore((state) => state.lastTickAt);
  const tickTime = at !== undefined ? at : storeLastTickAt;

  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 500);
    return () => clearInterval(timer);
  }, []);

  if (!tickTime) {
    return (
      <div
        title="No tick received yet"
        className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold bg-gray-800/70 border border-slate-700/60 text-slate-400 select-none"
      >
        —
      </div>
    );
  }

  const diffSec = Math.max(0, (now - tickTime) / 1000);

  // Compact display for circular icon (e.g. 1.2s, 9s, 45s, 5m, 1h)
  let displayTime = "";
  if (diffSec < 10) {
    displayTime = `${diffSec.toFixed(1)}s`;
  } else if (diffSec < 60) {
    displayTime = `${Math.floor(diffSec)}s`;
  } else if (diffSec < 3600) {
    displayTime = `${Math.floor(diffSec / 60)}m`;
  } else {
    displayTime = `${Math.floor(diffSec / 3600)}h`;
  }

  // colour: <2s green, 2–5s amber, >5s red
  let colorClasses = "";
  if (diffSec < 2) {
    colorClasses = "bg-emerald-500/15 border-emerald-500/50 text-emerald-400 shadow-sm shadow-emerald-500/20";
  } else if (diffSec <= 5) {
    colorClasses = "bg-amber-500/15 border-amber-500/50 text-amber-400 shadow-sm shadow-amber-500/20";
  } else {
    colorClasses = "bg-red-500/15 border-red-500/50 text-rose-400 shadow-sm shadow-red-500/20";
  }

  return (
    <div
      title={`Live feed latency: ${diffSec < 60 ? diffSec.toFixed(1) + "s" : Math.floor(diffSec) + "s"} (Last tick: ${new Date(tickTime).toLocaleTimeString()})`}
      className={`w-8 h-8 rounded-full flex items-center justify-center text-[10px] font-black tracking-tight border transition-colors select-none ${colorClasses}`}
    >
      <span>{displayTime}</span>
    </div>
  );
};

// -------------------------------------------------------------
// WEBSOCKET (WS) STATUS INDICATOR
// -------------------------------------------------------------
const WebSocketStatusBadge = () => {
  const connectionStatus = useMarketStore((state) => state.connectionStatus);
  const isConnected = connectionStatus === "connected";

  const handleReconnect = () => {
    if (!isConnected) {
      upstoxFeed.disconnect();
      setTimeout(() => {
        upstoxFeed.start();
      }, 300);
    }
  };

  return (
    <button
      type="button"
      onClick={handleReconnect}
      title={isConnected ? "WebSocket Connected" : "WebSocket Disconnected (Click to reconnect)"}
      className={`relative flex items-center justify-center w-8 h-8 rounded-full text-[11px] font-black tracking-tight transition-all focus:outline-none cursor-pointer ${
        isConnected
          ? "bg-emerald-500/15 border border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/25 shadow-sm shadow-emerald-500/20"
          : "bg-red-500/15 border border-red-500/50 text-rose-400 hover:bg-red-500/25 shadow-sm shadow-red-500/20"
      }`}
    >
      <span>WS</span>
      <span
        className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#0b0f19] ${
          isConnected ? "bg-emerald-400 animate-pulse" : "bg-red-500"
        }`}
      />
    </button>
  );
};

// -------------------------------------------------------------
// HEADER
// -------------------------------------------------------------
const Header = ({ formattedTime }: { formattedTime: string }) => (
  <header className="flex items-center justify-between px-3 md:px-6 py-2.5 bg-[#03060c]/90 border-b border-emerald-500/20 shrink-0">
    <div className="flex items-center gap-2.5 overflow-hidden">
      <div className="bg-emerald-500/10 p-1.5 rounded-lg text-emerald-400 shrink-0 border border-emerald-500/25 shadow-[0_0_16px_-4px_rgba(16,185,129,0.4)]">
        <Activity size={16} strokeWidth={2.5} />
      </div>
      <h1 className="text-base md:text-lg font-extrabold tracking-[0.14em] uppercase select-none flex items-center leading-none">
        <span className="text-slate-100">STOCK</span>
        <span className="text-emerald-400 ml-1.5">PULSE</span>
      </h1>
    </div>

    <div className="hidden md:flex items-center justify-center text-xs md:text-sm font-bold text-emerald-400 tracking-wide">
      {formattedTime}
    </div>

    <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
      <LiveDelayBadge />
      <WebSocketStatusBadge />
      <AlertNotificationCenter />
    </div>
  </header>
);

// -------------------------------------------------------------
// ROOT APP
// -------------------------------------------------------------
function AppContent({ formattedTime }: { formattedTime: string }) {
  const location = useLocation();
  const isIntradayTab = location.pathname === '/intraday' || location.pathname === '/';

  return (
    <div className="fixed inset-0 flex flex-col bg-[#03060c]/55 overflow-hidden text-slate-100 font-sans">
      <style>{`
        @keyframes custom-sonar {
          0% {
            transform: scale(0.9);
            opacity: 0.85;
          }
          100% {
            transform: scale(2.6);
            opacity: 0;
          }
        }
        .animate-sonar {
          animation: custom-sonar 2s cubic-bezier(0, 0, 0.2, 1) infinite;
        }

        @keyframes ticker-scroll {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        .ticker-track {
          display: flex;
          width: max-content;
          animation: ticker-scroll 32s linear infinite;
        }
        .ticker-track:hover {
          animation-play-state: paused;
        }
      `}</style>

      <Header formattedTime={formattedTime} />
      <OfflineBanner />
      <MobileDateTimeBar formattedTime={formattedTime} />
      <DesktopNav />

      {/* Intraday Booster tab me 2x3 Grid boxes, baaki tabs me continuous ticker */}
      {isIntradayTab ? <IndicesGrid /> : <IndicesTicker />}

      <main className="flex-1 overflow-y-auto sp-scroll">
        <Routes>
          <Route path="/" element={<Navigate to="/intraday" replace />} />
          <Route path="/intraday" element={<IntradayBooster />} />
          <Route path="/market" element={<Market />} />
          <Route path="/stocks" element={<Stocks />} />
          <Route path="/signal" element={<SignalEngine />} />
          <Route path="/bot" element={<BotDesk />} />
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </main>

      <MobileNav />
    </div>
  );
}

export default function App() {
  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const chartSymbol = searchParams?.get('chart');
  const chartName = searchParams?.get('name');

  useEffect(() => {
    upstoxFeed.start();
    return () => {
      upstoxFeed.disconnect();
    };
  }, []);

  if (chartSymbol) {
    return (
      <div className="box-border flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-50">
        <OfflineBanner />
        <div className="min-h-0 flex-1">
        <NovaQuantChart
          symbol={chartSymbol}
          name={chartName || chartSymbol}
          onClose={() => {
            if (window.opener) {
              window.close();
            } else {
              window.location.href = window.location.pathname;
            }
          }}
        />
        </div>
      </div>
    );
  }

  const [formattedTime, setFormattedTime] = useState(getISTDateTime);
  const indexModal = useMarketStore((state) => state.indexModal);
  const closeIndexModal = useMarketStore((state) => state.closeIndexModal);

  useEffect(() => {
    const timer = setInterval(() => {
      setFormattedTime(getISTDateTime());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    upstoxFeed.start();
    return () => {
      upstoxFeed.disconnect();
    };
  }, []);

  return (
    <Router>
      <AppContent formattedTime={formattedTime} />
    
      {/* Index & Sector Chart Modal (Popup with Full Chart and Cancel/X button) */}
      {indexModal && !['NIFTY 50', 'SENSEX', 'BANK NIFTY', 'FINNIFTY', 'MIDCAP NIFTY', 'INDIA VIX'].includes(indexModal.name) && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-transparent"
          onClick={() => closeIndexModal()}
        >
          <div 
            className="inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-[#181c27] border border-emerald-500/40 shadow-2xl text-xs text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="font-semibold text-slate-100">{indexModal.name}:</span>
            <a
              href={indexModal?.url || "#"}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => closeIndexModal()}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-600 hover:bg-blue-500 font-semibold text-white transition-colors"
            >
              <span>Full Chart</span>
              <span className="text-[10px]">↗</span>
            </a>
            <button
              onClick={() => closeIndexModal()}
              className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-gray-800 transition-colors"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* In-App Stock Chart Drawer (BSE Stocks) */}
      <StockChartDrawer />

    </Router>
  );
}
