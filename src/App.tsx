import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, TrendingUp, Crosshair, User } from 'lucide-react';
import { SectorHeatmap } from './components/SectorHeatmap';
import { SectorAIHub } from './components/SectorAIHub';
import { StocksTab } from './components/StocksTab';
import { IntradayBooster as IntradayBoosterComponent } from './components/IntradayBooster';
import { useMarketStore } from './store/useMarketStore';

// 1. Ticker Data: Mapped to Master Store Symbols
interface TickerConfigItem {
  id: string;
  name: string;
  symbolKey?: string; // Store quote lookup key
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

// Helper: Calculate Exact IST Date Object
const getISTDateObject = () => {
  const now = new Date();
  const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
  return new Date(utc + (3600000 * 5.5));
};

// Market Timing Checks (IST)
const isGiftNiftySessionOpen = (ist: Date): boolean => {
  const day = ist.getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const totalMinutes = ist.getHours() * 60 + ist.getMinutes();

  if (day === 0) return false;
  if (day === 6) return totalMinutes <= 165; // Saturday up to 2:45 AM
  if (day === 1) {
    if (totalMinutes >= 390 && totalMinutes <= 940) return true; // 6:30 AM - 3:40 PM
    if (totalMinutes >= 1005) return true; // 4:35 PM onwards
    return false;
  }
  // Tuesday to Friday:
  if (totalMinutes <= 165) return true; // 0:00 to 2:45 AM
  if (totalMinutes >= 390 && totalMinutes <= 940) return true; // 6:30 AM to 3:40 PM
  if (totalMinutes >= 1005) return true; // 4:35 PM onwards
  return false;
};

const isDomesticSessionOpen = (ist: Date): boolean => {
  const day = ist.getDay();
  if (day < 1 || day > 5) return false; // Mon - Fri only
  const totalMinutes = ist.getHours() * 60 + ist.getMinutes();
  return totalMinutes >= 540 && totalMinutes <= 930; // 9:00 AM to 3:30 PM
};

// Function: Calculate Exact IST DateTime String with Seconds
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

// 2. Global Date & Time Strip (SIRF Mobile par dikhega)
const MobileDateTimeBar = ({ formattedTime }: { formattedTime: string }) => {
  return (
    <div className="md:hidden px-4 py-1.5 bg-[#0a0f1d] border-b border-emerald-500 text-xs font-bold text-emerald-400 tracking-wide shrink-0">
      {formattedTime}
    </div>
  );
};

// 3. Continuous Scrolling Indices Ticker Strip (Linked with Zero-Fake-Data Store)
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
          
          // Real Quote Lookup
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

// 4. Tab Pages (Total 5 Tabs)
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

// 5. Header Market Feed Status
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

// 6. Desktop Navigation: 5 Tabs, Pure White, All Caps, Bold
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

// 7. Mobile Bottom Navigation: 5 Tabs, Pure White, All Caps, Bold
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

// 8. Top Header: Brand STOCK PULSE (All Caps, Bold)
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

    <div className="flex items-center shrink-0">
      <MarketFeedStatus />
    </div>
  </header>
);

// 9. Main Application Layout
export default function App() {
  const [formattedTime, setFormattedTime] = useState(getISTDateTime);

  useEffect(() => {
    const timer = setInterval(() => {
      setFormattedTime(getISTDateTime());
    }, 1000);
    return () => clearInterval(timer);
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
