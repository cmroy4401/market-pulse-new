import { useState, useEffect, useMemo } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, TrendingUp, Crosshair, User, AlertTriangle, CheckCircle2, X, RefreshCw } from 'lucide-react';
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

// Compact Alert Notification Center (Top-Right Icon)
interface SystemAlert {
  id: string;
  title: string;
  detail: string;
  severity: 'error' | 'warning';
}

const AlertNotificationCenter = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);

  const connectionStatus = useMarketStore((s: any) => s.connectionStatus);
  const connectionError = useMarketStore((s: any) => s.connectionError);
  const quotes = useMarketStore((s) => s.quotes);
  const settings = useMarketStore((s) => s.settings);

  const totalQuotes = useMemo(() => Object.keys(quotes || {}).length, [quotes]);
  const token = settings?.accessToken || (import.meta as any).env?.VITE_UPSTOX_ACCESS_TOKEN;

  const alerts = useMemo<SystemAlert[]>(() => {
    const list: SystemAlert[] = [];

    if (!token) {
      list.push({
        id: 'token_missing',
        title: 'Access Token Missing',
        detail: 'Upstox Access Token set nahi hai (.env ya Settings me daalein).',
        severity: 'error',
      });
    }

    if (connectionStatus === 'error' || connectionStatus === 'disconnected') {
      list.push({
        id: 'ws_offline',
        title: 'WebSocket Disconnected',
        detail: connectionError || 'Upstox live market feed se connection disconnect ho gaya.',
        severity: 'error',
      });
    }

    if (token && connectionStatus === 'connected' && totalQuotes === 0) {
      list.push({
        id: 'quotes_zero',
        title: '0 Live Quotes Received',
        detail: 'WebSocket connected hai par market feed se abhi tak koi quotes push nahi hue.',
        severity: 'warning',
      });
    }

    return list;
  }, [token, connectionStatus, connectionError, totalQuotes]);

  const errorCount = alerts.filter((a) => a.severity === 'error').length;
  const hasIssues = alerts.length > 0;

  const handleReconnect = async () => {
    setIsReconnecting(true);
    try {
      upstoxFeed.disconnect();
      setTimeout(() => {
        upstoxFeed.connect();
        setIsReconnecting(false);
      }, 600);
    } catch {
      setIsReconnecting(false);
    }
  };

  return (
    <div className="relative">
      {/* Top-Right Circular Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-label="System Alerts"
        className={`relative flex items-center justify-center w-8 h-8 rounded-full border transition-all ${
          hasIssues
            ? 'bg-rose-500/20 border-rose-500/60 text-rose-400 hover:bg-rose-500/30'
            : 'bg-emerald-500/20 border-emerald-500/60 text-emerald-400 hover:bg-emerald-500/30'
        }`}
      >
        {hasIssues ? (
          <AlertTriangle size={15} className="animate-pulse" />
        ) : (
          <CheckCircle2 size={15} />
        )}

        {/* Badge when errors are present */}
        {hasIssues && (
          <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 bg-red-600 text-white text-[10px] font-black rounded-full flex items-center justify-center shadow-lg border border-[#0f172a]">
            {errorCount > 0 ? errorCount : '!'}
          </span>
        )}
      </button>

      {/* Click-outside backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Dropdown Modal */}
      {isOpen && (
        <div className="absolute right-0 top-10 z-50 w-[290px] sm:w-[330px] bg-[#0c1322] border border-gray-700/80 rounded-xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          <div className="flex items-center justify-between px-3.5 py-2.5 bg-[#131b2e] border-b border-gray-700/60">
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${hasIssues ? 'bg-rose-500 animate-ping' : 'bg-emerald-400'}`} />
              <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                {hasIssues ? `${alerts.length} System Issues` : 'All Systems OK'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="text-gray-400 hover:text-white p-0.5 rounded transition"
            >
              <X size={14} />
            </button>
          </div>

          <div className="p-3 max-h-[300px] overflow-y-auto space-y-2">
            {alerts.length === 0 ? (
              <div className="text-center py-4">
                <CheckCircle2 size={32} className="text-emerald-400 mx-auto mb-1.5 opacity-80" />
                <p className="text-xs font-semibold text-emerald-400">Sab kuch theek chal raha hai</p>
                <p className="text-[10px] text-gray-400 mt-0.5">Live WebSocket stream active hai.</p>
              </div>
            ) : (
              alerts.map((alert, index) => (
                <div
                  key={alert.id}
                  className={`p-2.5 rounded-lg border text-left ${
                    alert.severity === 'error'
                      ? 'bg-rose-950/40 border-rose-800/60'
                      : 'bg-amber-950/40 border-amber-800/60'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded mt-0.5 ${
                        alert.severity === 'error' ? 'bg-rose-600 text-white' : 'bg-amber-600 text-black'
                      }`}
                    >
                      #{index + 1}
                    </span>
                    <div className="flex-1">
                      <p className="text-xs font-bold text-white">{alert.title}</p>
                      <p className="text-[11px] text-gray-300 mt-0.5 leading-snug">{alert.detail}</p>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="px-3 py-2 bg-[#080d1a] border-t border-gray-800 flex items-center justify-between text-[11px]">
            <span className="text-gray-400 font-mono">
              Quotes: <strong className="text-emerald-400">{totalQuotes}</strong>
            </span>
            <button
              type="button"
              onClick={handleReconnect}
              disabled={isReconnecting}
              className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold rounded uppercase tracking-wider transition disabled:opacity-50"
            >
              <RefreshCw size={11} className={isReconnecting ? 'animate-spin' : ''} />
              {isReconnecting ? 'Connecting...' : 'Reconnect Feed'}
            </button>
          </div>
        </div>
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

    {/* Top Right: Alert Notification Icon */}
    <div className="flex items-center shrink-0">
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
