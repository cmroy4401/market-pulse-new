import { BrowserRouter as Router, Routes, Route, NavLink, Navigate } from 'react-router-dom';

const IntradayBooster = () => <div className="p-4 text-gray-400">Intraday Booster Data Coming Soon...</div>;
const Market = () => <div className="p-4 text-gray-400">Top Gainers / Losers Coming Soon...</div>;
const SignalEngine = () => <div className="p-4 text-gray-400">SMC / ICT Signals Coming Soon...</div>;
const Profile = () => <div className="p-4 text-gray-400">User Settings Coming Soon...</div>;

const Header = () => (
  <header className="flex items-center justify-between p-4 bg-[var(--color-card)] border-b border-gray-800">
    <h1 className="text-xl font-bold text-white tracking-widest uppercase">
      Stock<span className="text-[var(--color-primary)]">Pulse</span>
    </h1>
    <div className="flex items-center gap-2 bg-[var(--color-dark)] px-3 py-1 rounded-full border border-gray-800">
      <span className="relative flex h-2.5 w-2.5">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--color-primary)] opacity-75"></span>
        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[var(--color-primary)]"></span>
      </span>
      <span className="text-xs font-semibold tracking-wider text-[var(--color-primary)] uppercase">Live Signal</span>
    </div>
  </header>
);

const Navigation = () => {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 ${
      isActive ? 'text-[var(--color-primary)] border-[var(--color-primary)]' : 'text-gray-500 border-transparent hover:text-gray-300'
    }`;

  return (
    <nav className="flex bg-[var(--color-card)] border-b border-gray-800 overflow-x-auto scrollbar-hide">
      <NavLink to="/intraday" className={navClass}>Intraday Booster</NavLink>
      <NavLink to="/market" className={navClass}>Market</NavLink>
      <NavLink to="/signal" className={navClass}>Signal Engine</NavLink>
      <NavLink to="/profile" className={navClass}>Profile</NavLink>
    </nav>
  );
};

export default function App() {
  return (
    <Router>
      <div className="h-screen w-full flex flex-col bg-[var(--color-dark)] overflow-hidden text-white">
        <Header />
        <Navigation />
        <main className="flex-1 overflow-y-auto">
          <Routes>
            <Route path="/" element={<Navigate to="/market" replace />} />
            <Route path="/intraday" element={<IntradayBooster />} />
            <Route path="/market" element={<Market />} />
            <Route path="/signal" element={<SignalEngine />} />
            <Route path="/profile" element={<Profile />} />
          </Routes>
        </main>
      </div>
    </Router>
  );
}
