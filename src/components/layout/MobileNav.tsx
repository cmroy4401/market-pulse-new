import { NavLink } from 'react-router-dom';
import { BarChart2, Crosshair, TrendingUp, User, Zap } from 'lucide-react';

export const MobileNav = () => {
  const mobileNavClass = ({ isActive }: { isActive: boolean }) =>
    `flex-col min-w-[56px] flex-1 py-2 text-[9px] transition-colors font-bold uppercase tracking-tight flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
      isActive ? 'text-emerald-400' : 'text-slate-200 hover:text-white'
    }`;

  return (
    <nav className="md:hidden flex bg-[#0a0f1a] border-t border-slate-800 shrink-0 overflow-x-auto scrollbar-hide px-1 pb-1 gap-0.5">
      <NavLink to="/intraday" className={mobileNavClass}>
        <Zap size={16} />
        INTRA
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
        SIGNAL
      </NavLink>
      <NavLink to="/profile" className={mobileNavClass}>
        <User size={16} />
        PROFILE
      </NavLink>
    </nav>
  );
};