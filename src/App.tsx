import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, Crosshair, User } from 'lucide-react';

// 1. Ticker Data: Complete sequence with blank placeholders (--), zero fake data
const INDICES_CONFIG = [
  { id: 'gift_nifty', name: 'GIFT NIFTY', price: '--', change: '--' },
  { id: 'nifty_50', name: 'NIFTY 50', price: '--', change: '--' },
  { id: 'sensex', name: 'SENSEX', price: '--', change: '--' },
  { id: 'bank_nifty', name: 'BANK NIFTY', price: '--', change: '--' },
  { id: 'midcap_nifty', name: 'MIDCAP NIFTY', price: '--', change: '--' },
  { id: 'finnifty', name: 'FINNIFTY', price: '--', change: '--' },
  { id: 'india_vix', name: 'INDIA VIX', price: '--', change: '--' },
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
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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

// 2. Global Date & Time Strip (Compact 24px height like trading terminals)
const DateTimeBar = () => {
  const [formatted, setFormatted] = useState(getISTDateTime);

  useEffect(() => {
    const timer = setInterval(() => {
      setFormatted(getISTDateTime());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="px-4 py-1 bg-[#090e1a] border-b border-emerald-500/80 text-[11px] md:text-xs font-mono font-medium text-[var(--color-primary)] tracking-wide shrink-0">
      {formatted}
    </div>
  );
};

// 3. Indices Ticker Strip (Compact 28px height, 12px font)
const IndicesTicker = () => {
  const [istTime, setIstTime] = useState(getISTDateObject);

  useEffect(() => {
    const timer = setInterval(() => {
      setIstTime(getISTDateObject());
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  const displayList = [...INDICES_CONFIG, ...INDICES_CONFIG];

  return (
    <div className="bg-[#070b14] border-b border-emerald-500/80 overflow-hidden py-1 select-none shrink-0 h-7 flex items-center">
      <div className="ticker-track flex items-center">
        {displayList.map((item, index) => {
          const isOpen = item.id === 'gift_nifty' ? isGiftNiftySessionOpen(istTime) : isDomesticSessionOpen(istTime);

          return (
            <div key={index} className="flex items-center text-xs font-medium px-4 whitespace-nowrap">
              <span className="text-gray-600 mr-3">|</span>

              {/* Precise 8px Status Dot */}
              <div className="relative flex items-center justify-center h-2 w-2 mr-2">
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

              <span className="text-gray-200 font-semibold uppercase mr-1.5 tracking-wider">{item.name}</span>
              <span className="text-gray-400 mr-1.5 font-mono">{item.price}</span>
              <span className="text-gray-500 font-mono">{item.change}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// 4. Tab Pages (Takes 85%+ of screen space)
const IntradayBooster = () => (
  <div className="p-4 text-white max-w-7xl mx-auto">
    <h2 className="text-lg font-bold">Intraday Booster</h2>
  </div>
);

// Market Tab
const Market = () => (
  <div className="p-4 text-white max-w-7xl mx-auto"></div>
);

const SignalEngine = () => (
  <div className="p-4 text-white max-w-7xl mx-auto">
    <h2 className="text-lg font-bold">Signal Engine</h2>
  </div>
);

const Profile = () => (
  <div className="p-4 text-white max-w-7xl mx-auto">
    <h2 className="text-lg font-bold">Profile</h2>
  </div>
);

// 5. Header Market Feed Status (Compact Pill)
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
      <div className="flex items-center gap-1.5 bg-[#064e3b]/30 px-2.5 py-0.5 rounded-full border border-emerald-500/80">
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
    <div className="flex items-center gap-1.5 bg-[#450a0a]/30 px-2.5 py-0.5 rounded-full border border-red-500/80">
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

// 6. Desktop Navigation (Compact 36px, 13px typography like Kite/Upstox)
const DesktopNav = () => {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 px-3.5 py-1.5 rounded-md text-[13px] font-semibold tracking-wide transition-all ${
      isActive
        ? 'bg-[#1e293b] text-[var(--color-primary)] border border-emerald-500/60 shadow-sm'
        : 'text-gray-400 hover:text-gray-200 hover:bg-[#1e293b]/40'
    }`;

  return (
    <div className="hidden md:flex items-center gap-2 px-4 py-1.5 border-b border-emerald-500/80 bg-[#0b101d] shrink-0 h-10">
      <NavLink to="/intraday" className={navClass}>
        <Zap size={14} />
        <span>Intraday Booster</span>
      </NavLink>
      <NavLink to="/market" className={navClass}>
        <BarChart2 size={14} />
        <span>Market</span>
      </NavLink>
      <NavLink to="/signal" className={navClass}>
        <Crosshair size={14} />
        <span>Signal Engine</span>
      </NavLink>
      <NavLink to="/profile" className={navClass}>
        <User size={14} />
        <span>Profile</span>
      </NavLink>
    </div>
  );
};

// 7. Mobile Bottom Navigation
const MobileNav = () => {
  const mobileNavClass = ({ isActive }: { isActive: boolean }) =>
    `flex-col flex-1 py-2 text-[10px] transition-colors font-medium flex items-center justify-center gap-1.5 whitespace-nowrap ${
      isActive ? 'text-[var(--color-primary)]' : 'text-gray-400 hover:text-gray-200'
    }`;

  return (
    <nav className="md:hidden flex bg-[#0f172a] border-t border-emerald-500 shrink-0 justify-between px-1 pb-1">
      <NavLink to="/intraday" className={mobileNavClass}>
        <Zap size={17} />
        Intraday Booster
      </NavLink>
      <NavLink to="/market" className={mobileNavClass}>
        <BarChart2 size={17} />
        Market
      </NavLink>
      <NavLink to="/signal" className={mobileNavClass}>
        <Crosshair size={17} />
        Signal Engine
      </NavLink>
      <NavLink to="/profile" className={mobileNavClass}>
        <User size={17} />
        Profile
      </NavLink>
    </nav>
  );
};

// 8. Top Header (Crisp 44px-46px height, 16px-18px solid typography)
const Header = () => (
  <header className="flex items-center justify-between px-4 py-2 bg-[#0f172a] border-b border-emerald-500/80 shrink-0 h-11 md:h-12">
    <div className="flex items-center gap-2">
      <div className="bg-[#1e293b] p-1.5 rounded-full text-emerald-400 shrink-0 border border-emerald-500/30">
        <Activity size={16} strokeWidth={2.5} />
      </div>
      <h1 className="text-base md:text-lg font-bold tracking-wider uppercase select-none flex items-center leading-none">
        <span className="text-white">Stock</span>
        <span className="text-emerald-400 ml-1">Pulse</span>
      </h1>
    </div>

    {/* Live Status Badge */}
    <div className="flex items-center shrink-0">
      <MarketFeedStatus />
    </div>
  </header>
);

// 9. Main Application Layout
export default function App() {
  return (
    <Router>
      <div className="fixed inset-0 flex flex-col bg-[#0b0f19] overflow-hidden text-white font-sans">
        {/* Custom CSS for Sonar Pulse and Scrolling Marquee */}
        <style>{`
          @keyframes custom-sonar {
            0% {
              transform: scale(0.9);
              opacity: 0.85;
            }
            100% {
              transform: scale(2.2);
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
            animation: ticker-scroll 34s linear infinite;
          }
          .ticker-track:hover {
            animation-play-state: paused;
          }
        `}</style>

        <Header />
        <DateTimeBar />
        <DesktopNav />
        <IndicesTicker />

        <main className="flex-1 overflow-y-auto">
          <Routes>
            <Route path="/" element={<Navigate to="/intraday" replace />} />
            <Route path="/intraday" element={<IntradayBooster />} />
            <Route path="/market" element={<Market />} />
            <Route path="/signal" element={<SignalEngine />} />
            <Route path="/profile" element={<Profile />} />
          </Routes>
        </main>

        <MobileNav />
      </div>
    </Router>
  );
}
