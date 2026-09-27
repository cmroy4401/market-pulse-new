import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, Crosshair, User } from 'lucide-react';

// 1. Page Level Date & Time (Format: Monday, 28 Sept 2026 · 12:10 AM IST)
const PageDateTime = () => {
  const [formatted, setFormatted] = useState('');

  useEffect(() => {
    const update = () => {
      const now = new Date();
      const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
      
      // Calculate exact IST time (UTC + 5:30)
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

      setFormatted(`${dayName}, ${date} ${month} ${year} · ${hours}:${minutes} ${ampm} IST`);
    };

    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="text-xs text-gray-400 font-medium mb-3 tracking-wide">
      {formatted}
    </div>
  );
};

// 2. Tab Pages (Har page ke top me Date & Time)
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

// 3. Header Timer Component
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

// 4. Navigation Links Component with Icons
const NavLinks = ({ isMobile }: { isMobile?: boolean }) => {
  const baseClass = "transition-colors font-medium flex items-center justify-center gap-1.5";
  const mobileClass = "flex-col flex-1 py-2 text-[10px]";
  const desktopClass = "text-sm px-3 py-1 rounded-md";
  
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `${baseClass} ${isMobile ? mobileClass : desktopClass} ${
      isActive 
        ? (isMobile ? 'text-[var(--color-primary)]' : 'bg-[#1e293b] text-[var(--color-primary)]') 
        : 'text-gray-400 hover:text-gray-200'
    }`;

  return (
    <>
      <NavLink to="/intraday" className={navClass}>
        <Zap size={isMobile ? 18 : 15} />
        Intraday Booster
      </NavLink>
      <NavLink to="/market" className={navClass}>
        <BarChart2 size={isMobile ? 18 : 15} />
        Market
      </NavLink>
      <NavLink to="/signal" className={navClass}>
        <Crosshair size={isMobile ? 18 : 15} />
        Signal Engine
      </NavLink>
      <NavLink to="/profile" className={navClass}>
        <User size={isMobile ? 18 : 15} />
        Profile
      </NavLink>
    </>
  );
};

// 5. Top Header
const Header = () => (
  <header className="flex items-center justify-between px-3 py-2.5 bg-[#0f172a] border-b border-gray-800 shrink-0">
    <div className="flex items-center gap-4 overflow-hidden">
      {/* Logo */}
      <div className="flex items-center gap-2">
        <div className="bg-[#1e293b] p-1.5 rounded-full text-[var(--color-primary)] shrink-0">
          <Activity size={16} strokeWidth={2.5} />
        </div>
        <h1 className="text-base font-bold text-white tracking-wide uppercase truncate">
          Stock<span className="text-[var(--color-primary)]">Pulse</span>
        </h1>
      </div>
      
      {/* Desktop Nav */}
      <nav className="hidden md:flex items-center gap-1">
        <NavLinks />
      </nav>
    </div>

    {/* Right Side: LIVE Timer */}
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

// 6. Mobile Bottom Nav
const MobileNav = () => (
  <nav className="md:hidden flex bg-[#0f172a] border-t border-gray-800 shrink-0 justify-between px-1 pb-1">
    <NavLinks isMobile={true} />
  </nav>
);

// 7. Main Application Layout
export default function App() {
  return (
    <Router>
      <div className="fixed inset-0 flex flex-col bg-[#0b0f19] overflow-hidden text-white font-sans">
        <Header />
        
        {/* Main Content Area */}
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
