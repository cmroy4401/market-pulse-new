import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { upstoxFeed } from '../../services/upstoxFeed';
import { useMarketStore } from '../../store/useMarketStore';
import { getISTDateTime } from '../../utils/timeUtils';
import { AlertNotificationCenter } from './AlertNotificationCenter';

const ISTClockText = () => {
  const [formattedTime, setFormattedTime] = useState(getISTDateTime);

  useEffect(() => {
    const timer = window.setInterval(() => setFormattedTime(getISTDateTime()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return <>{formattedTime}</>;
};

export const MobileDateTimeBar = () => (
  <div className="md:hidden px-4 py-1.5 bg-[#0a0f1d] border-b border-emerald-500 text-xs font-bold text-emerald-400 tracking-wide shrink-0">
    <ISTClockText />
  </div>
);

interface LiveDelayBadgeProps {
  at?: number | null;
}

const LiveDelayBadge = ({ at }: LiveDelayBadgeProps) => {
  const storeLastTickAt = useMarketStore((state) => state.lastTickAt);
  const tickTime = at !== undefined ? at : storeLastTickAt;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  if (!tickTime) {
    return (
      <div
        title="No tick received yet"
        className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold bg-gray-800/70 border border-slate-700/60 text-slate-400 select-none"
      >
        —
      </div>
    );
  }

  const diffSec = Math.max(0, (now - tickTime) / 1000);
  const displayTime =
    diffSec < 10
      ? `${diffSec.toFixed(1)}s`
      : diffSec < 60
      ? `${Math.floor(diffSec)}s`
      : diffSec < 3600
      ? `${Math.floor(diffSec / 60)}m`
      : `${Math.floor(diffSec / 3600)}h`;

  const colorClasses =
    diffSec < 2
      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-400 shadow-sm shadow-emerald-500/20'
      : diffSec <= 5
      ? 'bg-amber-500/15 border-amber-500/50 text-amber-400 shadow-sm shadow-amber-500/20'
      : 'bg-red-500/15 border-red-500/50 text-rose-400 shadow-sm shadow-red-500/20';

  return (
    <div
      title={`Live feed latency: ${diffSec.toFixed(1)}s`}
      className={`w-8 h-8 rounded-full flex items-center justify-center text-[10px] font-black tracking-tight border transition-colors select-none ${colorClasses}`}
    >
      <span>{displayTime}</span>
    </div>
  );
};

const WebSocketStatusBadge = () => {
  const connectionStatus = useMarketStore((state) => state.connectionStatus);
  const isConnected = connectionStatus === 'connected';

  const handleReconnect = () => {
    if (!isConnected) {
      upstoxFeed.disconnect();
      window.setTimeout(() => upstoxFeed.start(), 300);
    }
  };

  return (
    <button
      type="button"
      onClick={handleReconnect}
      title={isConnected ? 'WebSocket Connected' : 'WebSocket Disconnected (Click to reconnect)'}
      className={`relative flex items-center justify-center w-8 h-8 rounded-full text-[11px] font-black tracking-tight transition-all focus:outline-none cursor-pointer ${
        isConnected
          ? 'bg-emerald-500/15 border border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/25 shadow-sm shadow-emerald-500/20'
          : 'bg-red-500/15 border border-red-500/50 text-rose-400 hover:bg-red-500/25 shadow-sm shadow-red-500/20'
      }`}
    >
      <span>WS</span>
      <span
        className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#0b0f19] ${
          isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-red-500'
        }`}
      />
    </button>
  );
};

export const AppHeader = () => (
  <header className="flex items-center justify-between px-3 md:px-6 py-2.5 bg-[#03060c]/90 border-b border-emerald-500/20 shrink-0">
    <div className="flex items-center gap-2.5 overflow-hidden">
      <div className="bg-emerald-500/10 p-1.5 rounded-lg text-emerald-400 shrink-0 border border-emerald-500/25 shadow-[0_0_16px_-4px_rgba(16,185,129,0.4)]">
        <Activity size={16} strokeWidth={2.5} />
      </div>
      <h1 className="text-base md:text-lg font-extrabold tracking-[0.14em] uppercase select-none flex items-center leading-none">
        <span className="text-slate-100">STOCK</span>
        <span className="text-emerald-400 ml-1.5">PULSE</span>
      </h1>
    </div>
    <div className="hidden md:flex items-center justify-center text-xs md:text-sm font-bold text-emerald-400 tracking-wide">
      <ISTClockText />
    </div>
    <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
      <LiveDelayBadge />
      <WebSocketStatusBadge />
      <AlertNotificationCenter />
    </div>
  </header>
);