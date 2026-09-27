import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';

// 1. Blank Pages (Sirf Headings, No Dummy Data)
const IntradayBooster = () => <div className="p-4 text-white"><h2 className="text-xl font-bold">Intraday Booster</h2></div>;
const Market = () => <div className="p-4 text-white"><h2 className="text-xl font-bold">Market</h2></div>;
const SignalEngine = () => <div className="p-4 text-white"><h2 className="text-xl font-bold">Signal Engine</h2></div>;
const Profile = () => <div className="p-4 text-white"><h2 className="text-xl font-bold">Profile</h2></div>;

// 2. Navigation Links Component
const NavLinks = ({ isMobile }: { isMobile?: boolean }) => {
  const baseClass = "transition-colors font-medium text-center";
  const mobileClass = "flex flex-col items-center justify-center flex-1 py-3 text-[11px] sm:text-xs"; // Mobile me thoda chota text taaki fit ho jaye
  const desktopClass = "text-sm";
  
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `${baseClass} ${isMobile ? mobileClass : desktopClass} ${
      isActive ? 'text-[var(--color-primary)]' : 'text-gray-500 hover:text-gray-300'
    }`;

  return (
    <>
      <NavLink to="/intraday" className={navClass}>Intraday Booster</NavLink>
      <NavLink to="/market" className={navClass}>Market</NavLink>
      <NavLink to="/signal" className={navClass}>Signal Engine</NavLink>
      <NavLink to="/profile" className={navClass}>Profile</NavLink>
    </>
  );
};

// 3. Top Header
const Header = () => (
  <header className="flex items-center justify-between p-4 bg-[var(--color-card)] border-b border-gray-800 shrink-0">
    <div className="flex items-center gap-6">
      {/* Left: Heading */}
      <h1 className="text-xl font-bold text-white tracking-widest uppercase">
        Stock<span className="text-[var(--color-primary)]">Pulse</span>
      </h1>
      
      {/* Desktop Nav: Sirf laptop/PC me left side logo ke bagal me dikhega */}
      <nav className="hidden md:flex items-center gap-6">
        <NavLinks />
      </nav>
    </div>

    {/* Right: Live Signal Indicator */}
    <div className="flex items-center gap-2 bg-[var(--color-dark)] px-3 py-1 rounded-full border border-gray-800 shrink-0">
      <span className="relative flex h-2.5 w-2.5">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--color-primary)] opacity-75"></span>
        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[var(--color-primary)]"></span>
      </span>
      <span className="text-xs font-semibold tracking-wider text-[var(--color-primary)] uppercase whitespace-nowrap">Live Signal</span>
    </div>
  </header>
);

// 4. Mobile Bottom Nav
const MobileNav = () => (
  <nav className="md:hidden flex bg-[var(--color-card)] border-t border-gray-800 shrink-0 justify-between px-1">
    <NavLinks isMobile={true} />
  </nav>
);

// 5. Main Application Layout
export default function App() {
  return (
    <Router>
      <div className="h-screen w-full flex flex-col bg-[var(--color-dark)] overflow-hidden text-white font-sans">
        
        {/* Top Header */}
        <Header />
        
        {/* Main Blank Content Area */}
        <main className="flex-1 overflow-y-auto">
          <Routes>
            <Route path="/" element={<Navigate to="/intraday" replace />} />
            <Route path="/intraday" element={<IntradayBooster />} />
            <Route path="/market" element={<Market />} />
            <Route path="/signal" element={<SignalEngine />} />
            <Route path="/profile" element={<Profile />} />
          </Routes>
        </main>

        {/* Mobile Bottom Navigation */}
        <MobileNav />
        
      </div>
    </Router>
  );
}
