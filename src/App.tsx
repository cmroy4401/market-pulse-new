import { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { Activity, Zap, BarChart2, Crosshair, User, AlertTriangle } from 'lucide-react';

// 1. Blank Pages
const IntradayBooster = () => <div className="p-4 text-white"><h2 className="text-xl font-bold">Intraday Booster</h2></div>;
const Market = () => <div className="p-4 text-white"><h2 className="text-xl font-bold">Market</h2></div>;
const SignalEngine = () => <div className="p-4 text-white"><h2 className="text-xl font-bold">Signal Engine</h2></div>;
const Profile = () => <div className="p-4 text-white"><h2 className="text-xl font-bold">Profile</h2></div>;

// 2. Timer Component for Header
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

// 3. Navigation Links Component with Icons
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

// 4. Top Header
const Header = () => (
  <header className="flex items-center justify-between px-4 py-3 bg-[#0f172a] border-b border-gray-800 shrink-0">
    <div className="flex items-center gap-6">
      
      {/* Logo */}
      <div className="flex items-center gap-2">
        <div className="bg-[#1e293b] p-1.5 rounded-full text-[var(--color-primary)]">
          <Activity size={18} strokeWidth={2.5} />
        </div>
        <h1 className="text-lg font-bold text-white tracking-wide uppercase">
          Stock<span className="text-[var(--color-primary)]">Pulse</span>
        </h1>
      </div>
      
      {/* Desktop Nav */}
      <nav className="hidden md:flex items-center gap-2 ml-4">
        <NavLinks />
      </nav>
    </div>

    {/* Right Side: LIVE Timer & Alert */}
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 bg-[#064e3b]/30 px-3 py-1.5 rounded-full border border-[#064e3b]">
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-500 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
        </span>
        <span className="text-xs font-bold text-green-500 uppercase tracking-wider">LIVE</span>
        <LiveTimer />
      </div>

      <div className="relative p-1.5 rounded-full border border-yellow-600/30 text-yellow-500 bg-yellow-900/20 cursor-pointer">
        <AlertTriangle size={18} />
        <span className="absolute top-0 right-0 flex h-3 w-3 items-center justify-center rounded-full bg-red-500 text-[8px] font-bold text-white translate-x-1 -translate-y-1">
          1
        </span>
      </div>
    </div>
  </header>
);

// 5. Mobile Bottom Nav
const MobileNav = () => (
  <nav className="md:hidden flex bg-[#0f172a] border-t border-gray-800 shrink-0 justify-between px-1 pb-1">
    <NavLinks isMobile={true} />
  </nav>
);

// 6. Main Application Layout
export default function App() {
  return (
    <Router>
      <div className="fixed inset-0 flex flex-col bg-[#0b0f19] overflow-hidden text-white font-sans">
        <Header />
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
