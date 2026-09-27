import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, Crosshair, User } from 'lucide-react';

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

// 1. Page Level Date & Time (Theme Green Color)
const PageDateTime = () => {
  const [formatted, setFormatted] = useState(getISTDateTime);

  useEffect(() => {
    const timer = setInterval(() => {
      setFormatted(getISTDateTime());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="text-sm font-medium text-[var(--color-primary)] mb-4 tracking-wide">
      {formatted}
    </div>
  );
};

// 2. Tab Pages
const IntradayBooster = () => (
  <div className="p-4 text-white">
    <PageDateTime />
    <h2 className="text-xl font-bold">Intraday Booster</h2>
  </div>
);

const Market = () => (
  <div className="p-4 text-white">
    <PageDateTime />
    <h2 className="text-xl font-bold">Market</h2>
  </div>
);

const SignalEngine = () => (
  <div className="p-4 text-white">
    <PageDateTime />
    <h2 className="text-xl font-bold">Signal Engine</h2>
  </div>
);

const Profile = () => (
  <div className="p-4 text-white">
    <PageDateTime />
    <h2 className="text-xl font-bold">Profile</h2>
  </div>
);

// 3. Header LIVE Timer Component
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

// 4. Desktop Navigation (Sirf Desktop view me header ke theek neeche dikhega)
const DesktopNav = () => {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold tracking-wide transition-all ${
      isActive
        ? 'bg-[#1e293b] text-[var(--color-primary)] border border-gray-700/60 shadow-sm'
        : 'text-gray-400 hover:text-gray-200 hover:bg-[#1e293b]/40'
    }`;

  return (
    <div className="hidden md:flex items-center gap-2 px-4 py-2.5 border-b border-gray-800 bg-[#0c1322]">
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

// 5. Mobile Navigation (Sirf Mobile me screen ke bottom par dikhega)
const MobileNav = () => {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center flex-1 py-1.5 px-2 text-[10px] font-medium transition-colors gap-1 ${
      isActive ? 'text-[var(--color-primary)]' : 'text-gray-400 hover:text-gray-200'
    }`;

  return (
    <nav className="md:hidden flex bg-[#0f172a] border-t border-gray-800 shrink-0 justify-between px-1 pb-1">
      <NavLink to="/intraday" className={navClass}>
        <Zap size={18} />
        <span>Intraday Booster</span>
      </NavLink>
      <NavLink to="/market" className={navClass}>
        <BarChart2 size={18} />
        <span>Market</span>
      </NavLink>
      <NavLink to="/signal" className={navClass}>
        <Crosshair size={18} />
        <span>Signal Engine</span>
      </NavLink>
      <NavLink to="/profile" className={navClass}>
        <User size={18} />
        <span>Profile</span>
      </NavLink>
    </nav>
  );
};

// 6. Top Header (Clean: Logo + LIVE Timer only)
const Header = () => (
  <header className="flex items-center justify-between px-3 py-2.5 bg-[#0f172a] border-b border-gray-800 shrink-0">
    <div className="flex items-center gap-2 overflow-hidden">
      <div className="bg-[#1e293b] p-1.5 rounded-full text-[var(--color-primary)] shrink-0">
        <Activity size={16} strokeWidth={2.5} />
      </div>
      <h1 className="text-base font-bold text-white tracking-wide uppercase truncate">
        Stock<span className="text-[var(--color-primary)]">Pulse</span>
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

// 7. Main Application Layout
export default function App() {
  return (
    <Router>
      <div className="fixed inset-0 flex flex-col bg-[#0b0f19] overflow-hidden text-white font-sans">
        {/* Top Header */}
        <Header />

        {/* Content Area */}
        <main className="flex-1 overflow-y-auto flex flex-col">
          {/* Desktop site: Tabs bar directly below header */}
          <DesktopNav />

          {/* Tab Views */}
          <div className="flex-1">
            <Routes>
              <Route path="/" element={<Navigate to="/intraday" replace />} />
              <Route path="/intraday" element={<IntradayBooster />} />
              <Route path="/market" element={<Market />} />
              <Route path="/signal" element={<SignalEngine />} />
              <Route path="/profile" element={<Profile />} />
            </Routes>
          </div>
        </main>

        {/* Mobile View: Bottom navigation untouched */}
        <MobileNav />
      </div>
    </Router>
  );
}
