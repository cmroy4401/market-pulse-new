import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, Crosshair, User } from 'lucide-react';

// 1. Ticker Data (NIFTY 50 -> SENSEX -> BANK NIFTY -> MIDCAP NIFTY -> FINNIFTY)
const INDICES_DATA = [
  { name: 'NIFTY 50', price: '25,810.50', change: '+120.30', percent: '+0.47%', isUp: true },
  { name: 'SENSEX', price: '84,290.15', change: '+380.20', percent: '+0.45%', isUp: true },
  { name: 'BANK NIFTY', price: '53,950.80', change: '-115.40', percent: '-0.21%', isUp: false },
  { name: 'MIDCAP NIFTY', price: '14,027.70', change: '-12.60', percent: '-0.09%', isUp: false },
  { name: 'FINNIFTY', price: '24,780.25', change: '+45.80', percent: '+0.19%', isUp: true },
];

// Function: Calculate Exact IST DateTime
const getISTDateTime = () => {
  const now = new Date();
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
  
  const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
  const istDate = new Date(utc + (3600000 * 5.5));

  const dayName = days[istDate.getDay()];
  const date = istDate.getDate();
  const month = months[istDate.getMonth()];
  const year = istDate.getFullYear();

  let hours = istDate.getHours();
  const minutes = istDate.getMinutes().toString().padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;

  return `${dayName}, ${date} ${month} ${year} · ${hours}:${minutes} ${ampm} IST`;
};

// 2. Global Date & Time Strip (StockPulse ke theek neeche)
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

// 3. Continuous Scrolling Indices Ticker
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
          animation: ticker-scroll 25s linear infinite;
        }
        .ticker-track:hover {
          animation-play-state: paused;
        }
      `}</style>
      <div className="ticker-track flex items-center">
        {displayList.map((item, index) => (
          <div key={index} className="flex items-center text-xs font-medium px-3 whitespace-nowrap">
            <span className="text-gray-500 mr-3">|</span>
            <span className="text-gray-200 font-semibold uppercase mr-1.5 tracking-wider">{item.name}</span>
            <span className="text-white mr-1.5">{item.price}</span>
            <span className={item.isUp ? 'text-green-500 font-medium' : 'text-red-500 font-medium'}>
              {item.change} ({item.percent})
            </span>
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

// Market tab: title removed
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

// 5. Header LIVE Timer
const LiveTimer = () => {
  const [time, setTime] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide ml-1">
      {time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true })}
    </span>
  );
};

// 6. Desktop Navigation (Date & Time ke theek neeche, green border ke sath)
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

// 7. Mobile Bottom Nav (Green top border ke sath)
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

// 8. Top Header (Stock in White, Pulse in Green, Green border below)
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

    <div className="flex items-center gap-2 shrink-0">
      <div className="flex items-center gap-1.5 bg-[#064e3b]/30 px-2.5 py-1 rounded-full border border-[#064e3b]">
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-500 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
        </span>
        <span className="text-[11px] font-bold text-green-500 uppercase tracking-wider">LIVE</span>
        <LiveTimer />
      </div>
    </div>
  </header>
);

// 9. Main Application Layout
export default function App() {
  return (
    <Router>
      <div className="fixed inset-0 flex flex-col bg-[#0b0f19] overflow-hidden text-white font-sans">
        {/* 1. Header (StockPulse + Live) */}
        <Header />

        {/* 2. Date and Time Strip */}
        <DateTimeBar />

        {/* 3. Desktop Tabs (Sirf Desktop view me aayega, mobile par automatically hidden hai) */}
        <DesktopNav />

        {/* 4. Index Ticker (Desktop me tabs ke neeche, Mobile me Date-Time ke neeche) */}
        <IndicesTicker />

        {/* 5. Main Content Area */}
        <main className="flex-1 overflow-y-auto">
          <Routes>
            <Route path="/" element={<Navigate to="/intraday" replace />} />
            <Route path="/intraday" element={<IntradayBooster />} />
            <Route path="/market" element={<Market />} />
            <Route path="/signal" element={<SignalEngine />} />
            <Route path="/profile" element={<Profile />} />
          </Routes>
        </main>

        {/* 6. Mobile View: Bottom Navigation */}
        <MobileNav />
      </div>
    </Router>
  );
}
