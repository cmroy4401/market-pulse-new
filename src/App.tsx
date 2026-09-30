import { useState, useEffect, useMemo } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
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
  RefreshCw 
} from 'lucide-react';
import { SectorHeatmap } from './components/SectorHeatmap';
import { SectorAIHub } from './components/SectorAIHub';
import { StocksTab } from './components/StocksTab';
import { IntradayBooster as IntradayBoosterComponent } from './components/IntradayBooster';
import { useMarketStore } from './store/useMarketStore';
import { upstoxFeed } from './services/upstoxFeed';

interface TickerConfigItem {
  id: string;
  name: string;
  symbolKey?: string;
}

const INDICES_CONFIG: TickerConfigItem[] = [
  { id: 'gift_nifty', name: 'GIFT NIFTY' },
  { id: 'nifty_50', name: 'NIFTY 50', symbolKey: 'NIFTY' },
  { id: 'sensex', name: 'SENSEX', symbolKey: 'SENSEX' },
  { id: 'bank_nifty', name: 'BANK NIFTY', symbolKey: 'BANKNIFTY' },
  { id: 'midcap_nifty', name: 'MIDCAP NIFTY', symbolKey: 'MIDCPNIFTY' },
  { id: 'finnifty', name: 'FINNIFTY', symbolKey: 'FINNIFTY' },
  { id: 'india_vix', name: 'INDIA VIX' },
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

const IndicesTicker = () => {
  const [istTime, setIstTime] = useState(getISTDateObject);
  const quotes = useMarketStore((state) => state.quotes);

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
          const isOpen = item.id === 'gift_nifty' ? isGiftNiftySessionOpen(istTime) : isDomesticSessionOpen(istTime);
          const quote = item.symbolKey ? quotes[item.symbolKey] : null;
          const hasData = quote && quote.ltp > 0;

          const priceDisplay = hasData ? `₹${quote.ltp.toFixed(2)}` : '--';
          const changeDisplay = hasData
            ? `${quote.changePct > 0 ? '+' : ''}${quote.changePct.toFixed(2)}%`
            : '--';

          const changeColor = !hasData
            ? 'text-gray-500'
            : quote.changePct > 0
            ? 'text-emerald-400'
            : 'text-rose-400';

          return (
            <div key={index} className="flex items-center text-xs font-bold px-3.5 whitespace-nowrap">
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

              <span className="text-white font-bold uppercase mr-1.5 tracking-wider">{item.name}</span>
              <span className="text-gray-400 mr-1.5 font-mono">{priceDisplay}</span>
              <span className={`font-mono ${changeColor}`}>{changeDisplay}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const IntradayBooster = () => (
  <div className="p-3 md:p-6 text-white max-w-7xl mx-auto space-y-4">
    <IntradayBoosterComponent />
  </div>
);

const Market = () => (
  <div className="p-3 md:p-6 text-white max-w-7xl mx-auto space-y-4">
    <SectorHeatmap />
    <SectorAIHub />
  </div>
);

const Stocks = () => (
  <div className="p-3 md:p-6 text-white max-w-7xl mx-auto space-y-4">
    <StocksTab />
  </div>
);

const SignalEngine = () => (
  <div className="p-4 text-white">
    <h2 className="text-xl font-bold uppercase">SIGNAL ENGINE</h2>
  </div>
);

const Profile = () => (
  <div className="p-4 text-white">
    <h2 className="text-xl font-bold uppercase">PROFILE</h2>
  </div>
);

const MarketFeedStatus = () => {
  const [isFeedLive, setIsFeedLive] = useState(false);

  useEffect(() => {
    const checkMarketStatus = () => {
      const ist = getISTDateObject();
      setIsFeedLive(isDomesticSessionOpen(ist));
    };

    checkMarketStatus();
    const interval = setInterval(checkMarketStatus, 10000);
    return () => clearInterval(interval);
  }, []);

  if (isFeedLive) {
    return (
      <div className="flex items-center gap-1.5 bg-[#064e3b]/30 px-2.5 py-1 rounded-full border border-emerald-500">
        <span className="relative flex h-2 w-2 items-center justify-center">
          <span className="animate-sonar absolute inline-flex h-full w-full rounded-full bg-emerald-500"></span>
          <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400"></span>
        </span>
        <span className="text-[10px] md:text-[11px] font-bold text-emerald-400 uppercase tracking-wider">
          Feed Live
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 bg-[#450a0a]/30 px-2.5 py-1 rounded-full border border-red-500">
      <span className="relative flex h-2 w-2 items-center justify-center">
        <span className="animate-sonar absolute inline-flex h-full w-full rounded-full bg-red-500"></span>
        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-red-400"></span>
      </span>
      <span className="text-[10px] md:text-[11px] font-bold text-red-400 uppercase tracking-wider">
        Feed Closed
      </span>
    </div>
  );
};

// -------------------------------------------------------------
// Alert Center: Compact Alert Button + Notification Counter Badge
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
  const quotes = useMarketStore((state) => state.quotes);
  const connectionStatus = useMarketStore((state: any) => state.connectionStatus) || 'connecting';
  const connectionError = useMarketStore((state: any) => state.connectionError) || null;
  const settings = useMarketStore((state: any) => state.settings);

  // Dynamic system errors calculation
  const alerts = useMemo<SystemAlert[]>(() => {
    const list: SystemAlert[] = [];
    const totalQuotes = Object.keys(quotes || {}).length;
    const hasToken = Boolean(
      settings?.accessToken || (import.meta as any).env?.VITE_UPSTOX_ACCESS_TOKEN
    );

    // 1. Token Check
    if (!hasToken) {
      list.push({
        id: 'token',
        title: 'Upstox Token Missing',
        detail: 'Access token .env ya settings me nahi mila.',
        severity: 'error',
      });
    }

    // 2. WebSocket Connection Check
    if (connectionStatus === 'error' || connectionStatus === 'disconnected' || connectionStatus === 'no-token') {
      list.push({
        id: 'ws',
        title: 'WebSocket Disconnected',
        detail: connectionError || 'Live feed server se connected nahi hai.',
        severity: 'error',
      });
    } else if (connectionStatus === 'connecting') {
      list.push({
        id: 'ws-conn',
        title: 'Connecting WebSocket Feed',
        detail: 'Upstox server se handshake chal raha hai...',
        severity: 'warning',
      });
    }

    // 3. Live Quotes Check
    if (totalQuotes === 0) {
      list.push({
        id: 'quotes',
        title: '0 Live Quotes Received',
        detail: 'Ek bhi stock/index ka quote store me nahi aaya hai.',
        severity: 'error',
      });
    }

    // 4. Indices Data Check
    const hasNifty = quotes?.['NIFTY'] && quotes['NIFTY'].ltp > 0;
    const hasSensex = quotes?.['SENSEX'] && quotes['SENSEX'].ltp > 0;
    if (!hasNifty || !hasSensex) {
      list.push({
        id: 'indices',
        title: 'Indices Showing "--"',
        detail: 'NIFTY 50 ya SENSEX ka real-time quote blank hai.',
        severity: 'warning',
      });
    }

    // 5. Offline Check
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      list.push({
        id: 'offline',
        title: 'No Internet Connection',
        detail: 'Device network offline detected.',
        severity: 'error',
      });
    }

    return list;
  }, [quotes, connectionStatus, connectionError, settings]);

  const errorCount = alerts.length;
  const hasErrors = alerts.some((a) => a.severity === 'error');
  const isAllGood = errorCount === 0;

  const handleManualReconnect = () => {
    setIsReconnecting(true);
    upstoxFeed.disconnect();
    setTimeout(() => {
      upstoxFeed.connect();
      setIsReconnecting(false);
    }, 600);
  };

  return (
    <div className="relative">
      {/* Screenshot wala Circular Alert Button with Top-Right Badge */}
      <button
        onClick={() => setIsOpen((prev) => !prev)}
        className={`relative flex items-center justify-center w-9 h-9 rounded-full transition-all focus:outline-none ${
          isAllGood
            ? 'bg-emerald-500/15 border border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/25'
            : hasErrors
            ? 'bg-red-500/20 border border-red-500/60 text-red-400 hover:bg-red-500/30'
            : 'bg-amber-500/20 border border-amber-500/60 text-amber-400 hover:bg-amber-500/30'
        }`}
        title={`${errorCount} system alert(s)`}
        aria-label="System Alerts"
      >
        {isAllGood ? (
          <CheckCircle2 size={18} />
        ) : (
          <AlertTriangle size={18} className="animate-pulse" />
        )}

        {/* Counter Badge (Jaise screenshot me '5' red bubble hai) */}
        {errorCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-red-600 text-white text-[10px] font-black rounded-full flex items-center justify-center shadow-md border-2 border-[#0f172a]">
            {errorCount}
          </span>
        )}
      </button>

      {/* Popover Card with Backdrop */}
      {isOpen && (
        <>
          {/* Click outside backdrop: Page me kahin bhi tap karne par popup band ho jayega */}
          <div
            className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setIsOpen(false)}
          />

          {/* Alert List Dropdown */}
          <div className="absolute right-0 top-11 z-50 w-[300px] sm:w-[340px] bg-[#0c1322] border border-red-500/50 rounded-xl shadow-2xl p-4 text-white text-xs space-y-3">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-gray-800 pb-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    isAllGood
                      ? 'bg-emerald-400'
                      : hasErrors
                      ? 'bg-red-500 animate-ping'
                      : 'bg-amber-400'
                  }`}
                />
                <span className="font-bold uppercase tracking-wider text-sm">
                  {isAllGood ? 'All Systems OK' : `${errorCount} Active Issues`}
                </span>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="text-gray-400 hover:text-white p-1 rounded-md hover:bg-gray-800"
              >
                <X size={15} />
              </button>
            </div>

            {/* Error List */}
            {errorCount === 0 ? (
              <div className="py-4 text-center text-emerald-400 space-y-1">
                <CheckCircle2 size={26} className="mx-auto" />
                <p className="font-semibold">Koi error nahi hai</p>
                <p className="text-[11px] text-gray-400">WebSocket live hai aur live data receive ho raha hai.</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {alerts.map((alert, idx) => (
                  <div
                    key={alert.id}
                    className={`p-2.5 rounded-lg border text-[11px] leading-relaxed flex items-start gap-2.5 ${
                      alert.severity === 'error'
                        ? 'bg-red-950/40 border-red-500/40 text-red-200'
                        : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                    }`}
                  >
                    <span className="font-mono font-bold text-xs shrink-0 w-4 h-4 rounded-full bg-red-500/30 flex items-center justify-center text-white mt-0.5">
                      {idx + 1}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-white tracking-wide">{alert.title}</div>
                      <div className="text-gray-300 text-[10px] mt-0.5">{alert.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Action Footer: Reconnect Button */}
            <div className="border-t border-gray-800 pt-2.5 flex items-center justify-between">
              <span className="text-[10px] text-gray-400">
                Quotes: <span className="text-emerald-400 font-mono font-bold">{Object.keys(quotes || {}).length}</span>
              </span>

              <button
                onClick={handleManualReconnect}
                disabled={isReconnecting}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 font-bold hover:bg-emerald-500/30 transition-all text-[11px]"
              >
                <RefreshCw size={12} className={isReconnecting ? 'animate-spin' : ''} />
                <span>{isReconnecting ? 'Connecting...' : 'Reconnect Feed'}</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

const DesktopNav = () => {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
      isActive
        ? 'bg-[#1e293b] text-emerald-400 border border-emerald-500/50 shadow-sm'
        : 'text-white hover:text-emerald-400 hover:bg-[#1e293b]/40'
    }`;

  return (
    <div className="hidden md:flex items-center gap-2 px-4 py-2 border-b border-emerald-500 bg-[#0c1322] shrink-0">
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
      <NavLink to="/profile" className={navClass}>
        <User size={15} />
        <span>PROFILE</span>
      </NavLink>
    </div>
  );
};

const MobileNav = () => {
  const mobileNavClass = ({ isActive }: { isActive: boolean }) =>
    `flex-col flex-1 py-2 text-[9px] transition-colors font-bold uppercase tracking-tight flex items-center justify-center gap-1 whitespace-nowrap ${
      isActive ? 'text-emerald-400' : 'text-white hover:text-emerald-400'
    }`;

  return (
    <nav className="md:hidden flex bg-[#0f172a] border-t border-emerald-500 shrink-0 justify-between px-0.5 pb-1">
      <NavLink to="/intraday" className={mobileNavClass}>
        <Zap size={16} />
        INTRADAY BOOSTER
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
        SIGNAL ENGINE
      </NavLink>
      <NavLink to="/profile" className={mobileNavClass}>
        <User size={16} />
        PROFILE
      </NavLink>
    </nav>
  );
};

const Header = ({ formattedTime }: { formattedTime: string }) => (
  <header className="flex items-center justify-between px-3 md:px-6 py-2.5 bg-[#0f172a] border-b border-emerald-500 shrink-0">
    <div className="flex items-center gap-2 overflow-hidden">
      <div className="bg-[#1e293b] p-1.5 rounded-full text-emerald-400 shrink-0 border border-emerald-500/30">
        <Activity size={16} strokeWidth={2.5} />
      </div>
      <h1 className="text-base md:text-lg font-bold tracking-wider uppercase select-none flex items-center leading-none">
        <span className="text-white font-bold">STOCK</span>
        <span className="text-emerald-400 ml-1.5 font-bold">PULSE</span>
      </h1>
    </div>

    <div className="hidden md:flex items-center justify-center text-xs md:text-sm font-bold text-emerald-400 tracking-wide">
      {formattedTime}
    </div>

    {/* Right corner: Feed Status + Compact Alert Notification Icon */}
    <div className="flex items-center gap-2 shrink-0">
      <MarketFeedStatus />
      <AlertNotificationCenter />
    </div>
  </header>
);

export default function App() {
  const [formattedTime, setFormattedTime] = useState(getISTDateTime);

  // Time ticker effect
  useEffect(() => {
    const timer = setInterval(() => {
      setFormattedTime(getISTDateTime());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Upstox Live WebSocket Feed Connection Hook
  useEffect(() => {
    upstoxFeed.connect();
    return () => {
      upstoxFeed.disconnect();
    };
  }, []);

  return (
    <Router>
      <div className="fixed inset-0 flex flex-col bg-[#0b0f19] overflow-hidden text-white font-sans">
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
        <MobileDateTimeBar formattedTime={formattedTime} />
        <DesktopNav />
        <IndicesTicker />

        <main className="flex-1 overflow-y-auto">
          <Routes>
            <Route path="/" element={<Navigate to="/intraday" replace />} />
            <Route path="/intraday" element={<IntradayBooster />} />
            <Route path="/market" element={<Market />} />
            <Route path="/stocks" element={<Stocks />} />
            <Route path="/signal" element={<SignalEngine />} />
            <Route path="/profile" element={<Profile />} />
          </Routes>
        </main>

        <MobileNav />
      </div>
    </Router>
  );
}
