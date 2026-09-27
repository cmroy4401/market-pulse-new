import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, Crosshair, User } from 'lucide-react';

// 1. Ticker Data: Complete sequence with blank placeholders (--), zero fake data
const INDICES_DATA = [
  { name: 'GIFT NIFTY', price: '--', change: '--' },
  { name: 'NIFTY 50', price: '--', change: '--' },
  { name: 'SENSEX', price: '--', change: '--' },
  { name: 'BANK NIFTY', price: '--', change: '--' },
  { name: 'MIDCAP NIFTY', price: '--', change: '--' },
  { name: 'FINNIFTY', price: '--', change: '--' },
  { name: 'INDIA VIX', price: '--', change: '--' },
];

// Helper: Calculate Exact IST DateTime
const getISTDateObject = () => {
  const now = new Date();
  const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
  return new Date(utc + (3600000 * 5.5));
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

// 2. Global Date & Time Strip (with Seconds)
const DateTimeBar = () => {
  const [formatted, setFormatted] = useState(getISTDateTime);

  useEffect(() => {
    const timer = setInterval(() => {
      setFormatted(getISTDateTime());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="px-4 py-1.5 bg-[#0a0f1d] border-b border-emerald-500 text-xs md:text-sm font-medium text-[var(--color-primary)] tracking-wide shrink-0">
      {formatted}
    </div>
  );
};

// 3. Continuous Scrolling Indices Ticker Strip
const IndicesTicker = () => {
  const displayList = [...INDICES_DATA, ...INDICES_DATA];

  return (
    <div className="bg-[#080d1a] border-b border-emerald-500 overflow-hidden py-1.5 select-none shrink-0">
      <style>{`
        @keyframes ticker-scroll {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        .ticker-track {
          display: flex;
          width: max-content;
          animation: ticker-scroll 30s linear infinite;
        }
        .ticker-track:hover {
          animation-play-state: paused;
        }
      `}</style>
      <div className="ticker-track flex items-center">
        {displayList.map((item, index) => (
          <div key={index} className="flex items-center text-xs font-medium px-3.5 whitespace-nowrap">
            <span className="text-gray-500 mr-3">|</span>
            <span className="text-gray-200 font-semibold uppercase mr-1.5 tracking-wider">{item.name}</span>
            <span className="text-gray-400 mr-1.5">{item.price}</span>
            <span className="text-gray-500">{item.change}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

// 4. Tab Pages
const IntradayBooster = () => (
  <div className="p-4 text-white">
    <h2 className="text-xl font-bold">Intraday Booster</h2>
  </div>
);

// Market Tab (Khali rakha hai)
const Market = () => (
  <div className="p-4 text-white"></div>
);

const SignalEngine = () => (
  <div className="p-4 text-white">
    <h2 className="text-xl font-bold">Signal Engine</h2>
  </div>
);

const Profile = () => (
  <div className="p-4 text-white">
    <h2 className="text-xl font-bold">Profile</h2>
  </div>
);

// 5. Header Market Feed Status (Feed Live vs Feed Closed)
const MarketFeedStatus = () => {
  const [isFeedLive, setIsFeedLive] = useState(false);

  useEffect(() => {
    const checkMarketStatus = () => {
      const ist = getISTDateObject();
      const day = ist.getDay(); // 0 = Sunday, 6 = Saturday
      const totalMinutes = ist.getHours() * 60 + ist.getMinutes();

      // Monday to Friday (1 to 5)
      const isWeekday = day >= 1 && day <= 5;
      // 9:00 AM = 540 mins, 3:30 PM = 930 mins
      const isMarketHours = totalMinutes >= 540 && totalMinutes <= 930;

      setIsFeedLive(isWeekday && isMarketHours);
    };

    checkMarketStatus();
    const interval = setInterval(checkMarketStatus, 10000); // Har 10 second me check karega
    return () => clearInterval(interval);
  }, []);

  if (isFeedLive) {
    return (
      <div className="flex items-center gap-1.5 bg-[#064e3b]/30 px-2.5 py-1 rounded-full border border-emerald-500">
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
        </span>
        <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider">
          Feed Live
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 bg-[#450a0a]/30 px-2.5 py-1 rounded-full border border-red-500">
      <span className="relative flex h-2 w-2">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75"></span>
        <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
      </span>
      <span className="text-[11px] font-bold text-red-400 uppercase tracking-wider">
        Feed Closed
      </span>
    </div>
  );
};

// 6. Desktop Navigation
const DesktopNav = () => {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold tracking-wide transition-all ${
      isActive
        ? 'bg-[#1e293b] text-[var(--color-primary)] border border-gray-600 shadow-sm'
        : 'text-gray-400 hover:text-gray-200 hover:bg-[#1e293b]/40'
    }`;

  return (
    <div className="hidden md:flex items-center gap-2 px-4 py-2 border-b border-emerald-500 bg-[#0c1322] shrink-0">
      <NavLink to="/intraday" className={navClass}>
        <Zap size={15} />
        <span>Intraday Booster</span>
      </NavLink>
      <NavLink to="/market" className={navClass}>
        <BarChart2 size={15} />
        <span>Market</span>
      </NavLink>
      <NavLink to="/signal" className={navClass}>
        <Crosshair size={15} />
        <span>Signal Engine</span>
      </NavLink>
      <NavLink to="/profile" className={navClass}>
        <User size={15} />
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
        <Zap size={18} />
        Intraday Booster
      </NavLink>
      <NavLink to="/market" className={mobileNavClass}>
        <BarChart2 size={18} />
        Market
      </NavLink>
      <NavLink to="/signal" className={mobileNavClass}>
        <Crosshair size={18} />
        Signal Engine
      </NavLink>
      <NavLink to="/profile" className={mobileNavClass}>
        <User size={18} />
        Profile
      </NavLink>
    </nav>
  );
};

// 8. Top Header (With Feed Status Badge)
const Header = () => (
  <header className="flex items-center justify-between px-3 py-2.5 bg-[#0f172a] border-b border-emerald-500 shrink-0">
    <div className="flex items-center gap-2 overflow-hidden">
      <div className="bg-[#1e293b] p-1.5 rounded-full text-[var(--color-primary)] shrink-0">
        <Activity size={16} strokeWidth={2.5} />
      </div>
      <h1 className="text-base font-bold tracking-wide uppercase truncate">
        <span className="text-white">Stock</span>
        <span className="text-[var(--color-primary)]">Pulse</span>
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
