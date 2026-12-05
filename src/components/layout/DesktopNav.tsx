import { NavLink } from 'react-router-dom';
import { BarChart2, Crosshair, TrendingUp, User, Zap } from 'lucide-react';

export const DesktopNav = () => {
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-[11px] font-bold uppercase tracking-[0.12em] transition-all whitespace-nowrap ${
      isActive
        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/50 shadow-[0_0_20px_-6px_rgba(16,185,129,0.5)]'
        : 'text-slate-200 hover:text-white hover:bg-slate-800/70 border border-transparent'
    }`;

  return (
    <div className="hidden md:flex items-center gap-1.5 px-4 py-2 border-b border-slate-800/90 bg-[#05080f]/90 shrink-0">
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