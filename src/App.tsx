import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, TrendingUp, Crosshair, User, RefreshCw, X, ShieldAlert, Wifi, CheckCircle2 } from 'lucide-react';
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

// ==========================================
// TOP-RIGHT CORNER STATUS INDICATOR COMPONENT
// ==========================================
const ConnectionStatusIndicator = () => {
  const [showModal, setShowModal] = useState(false);
  const status = useMarketStore((state) => state.connectionStatus);
  const errorMsg = useMarketStore((state) => state.connectionError);
  const quotes = useMarketStore((state) => state.quotes);
  const lastTickAt = useMarketStore((state) => state.lastTickAt);
  const settings = useMarketStore((state) => state.settings);

  const quoteCount = Object.keys(quotes).length;
  const tokenPresent = Boolean(settings?.accessToken || import.meta.env.VITE_UPSTOX_ACCESS_TOKEN);

  // Status computation:
  // RED: Token missing, WebSocket error, or disconnected
  // GREEN: Connected AND quotes received
  // ORANGE: Connecting, or Connected but 0 quotes (Waiting for tick data)
  let signalColor = 'bg-rose-500 border-rose-400 text-rose-400';
  let signalDot = 'bg-rose-500';
  let statusText = 'Connection Error';

  if (!tokenPresent || status === 'no-token') {
    signalColor = 'bg-rose-500/20 border-rose-500 text-rose-400';
    signalDot = 'bg-rose-500';
    statusText = 'Token Missing';
  } else if (status === 'error' || status === 'disconnected') {
    signalColor = 'bg-rose-500/20 border-rose-500 text-rose-400';
    signalDot = 'bg-rose-500';
    statusText = 'Disconnected';
  } else if (status === 'connecting') {
    signalColor = 'bg-amber-500/20 border-amber-500 text-amber-400';
    signalDot = 'bg-amber-400';
    statusText = 'Connecting...';
  } else if (status === 'connected') {
    if (quoteCount > 0) {
      signalColor = 'bg-emerald-500/20 border-emerald-500 text-emerald-400';
      signalDot = 'bg-emerald-400';
      statusText = 'Live Active';
    } else {
      signalColor = 'bg-amber-500/20 border-amber-500 text-amber-400';
      signalDot = 'bg-amber-400';
      statusText = 'No Ticks (0 Quotes)';
    }
  }

  const handleManualReconnect = (e: React.MouseEvent) => {
    e.stopPropagation();
    upstoxFeed.connect();
  };

  return (
    <div className="relative">
      {/* Clickable Header Icon Badge */}
      <button
        onClick={() => setShowModal(!showModal)}
        title="Tap for Connection Details"
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-bold transition-all select-none ${signalColor}`}
      >
        <span className="relative flex h-2.5 w-2.5 items-center justify-center">
          <span className={`animate-sonar absolute inline-flex h-full w-full rounded-full ${signalDot}`}></span>
          <span className={`relative inline-flex rounded-full h-1.5 w-1.5 ${signalDot}`}></span>
        </span>
        <span className="text-[10px] md:text-[11px] uppercase tracking-wider font-mono">
          {statusText}
        </span>
      </button>

      {/* Floating Detailed Diagnostic Popup for Mobile & PC */}
      {showModal && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50"
            onClick={() => setShowModal(false)}
          />
          <div className="absolute right-0 top-10 mt-1 w-72 md:w-80 bg-[#0f172a] border border-emerald-500/70 rounded-xl shadow-2xl z-50 p-3.5 text-xs text-white">
            <div className="flex items-center justify-between pb-2 border-b border-gray-800">
              <span className="font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <Wifi size={14} /> Diagnostic Status
              </span>
              <button
                onClick={() => setShowModal(false)}
                className="text-gray-400 hover:text-white p-1"
              >
                <X size={14} />
              </button>
            </div>

            <div className="space-y-2.5 py-3">
              <div className="flex justify-between items-center">
                <span className="text-gray-400">Upstox Token:</span>
                <span className={`font-mono font-bold ${tokenPresent ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {tokenPresent ? 'Present' : 'Missing'}
                </span>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-gray-400">WebSocket:</span>
                <span className="font-mono font-bold uppercase text-white">
                  {status}
                </span>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-gray-400">Quotes in Memory:</span>
                <span className={`font-mono font-bold ${quoteCount > 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {quoteCount} instruments
                </span>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-gray-400">Last Tick:</span>
                <span className="font-mono text-gray-300">
                  {lastTickAt ? new Date(lastTickAt).toLocaleTimeString() : 'None'}
                </span>
              </div>

              {errorMsg && (
                <div className="p-2 bg-rose-950/50 border border-rose-800/80 rounded text-[11px] text-rose-300 break-words font-mono">
                  {errorMsg}
                </div>
              )}
            </div>

            <button
              onClick={handleManualReconnect}
              className="w-full mt-1 flex items-center justify-center gap-2 py-1.5 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold uppercase tracking-wider text-xs transition-colors"
            >
              <RefreshCw size={12} /> Reconnect Feed
            </button>
          </div>
        </>
      )}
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
      <div className="flex items-center gap-2 bg-[#064e3b]/30 px-3 py-1 rounded-full border border-emerald-500">
        <span className="relative flex h-2.5 w-2.5 items-center justify-center">
          <span className="animate-sonar absolute inline-flex h-full w-full rounded-full bg-emerald-500"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
        </span>
        <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider">
          Feed Live
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 bg-[#450a0a]/30 px-3 py-1 rounded-full border border-red-500">
      <span className="relative flex h-2.5 w-2.5 items-center justify-center">
        <span className="animate-sonar absolute inline-flex h-full w-full rounded-full bg-red-500"></span>
        <span className="relative inline-flex rounded-full h-2 w-2 bg-red-400"></span>
      </span>
      <span className="text-[11px] font-bold text-red-400 uppercase tracking-wider">
        Feed Closed
      </span>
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

    {/* Top Right Corner Status Indicators */}
    <div className="flex items-center gap-2 shrink-0">
      <ConnectionStatusIndicator />
      <MarketFeedStatus />
    </div>
  </header>
);

export default function App() {
  const [formattedTime, setFormattedTime] = useState(getISTDateTime);

  useEffect(() => {
    const timer = setInterval(() => {
      setFormattedTime(getISTDateTime());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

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
