import React, { useState, useEffect } from 'react';
import { SectorHeatmap } from './components/SectorHeatmap';
import { SectorAIHub } from './components/SectorAIHub';
import { StocksTab } from './components/StocksTab';

type MainTab = 'INTRADAY BOOSTER' | 'MARKET' | 'STOCKS' | 'SIGNAL ENGINE' | 'PROFILE';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<MainTab>('MARKET');
  const [currentTime, setCurrentTime] = useState<string>('');

  // Live IST Clock
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          weekday: 'long',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }) + ' IST'
      );
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Top Index Ticker Bar (Baseline Standby --)
  const tickerIndices = [
    'GIFT NIFTY',
    'NIFTY 50',
    'SENSEX',
    'BANK NIFTY',
    'MIDCAP NIFTY',
    'FINNIFTY',
    'INDIA VIX',
  ];

  return (
    <div className="min-h-screen bg-[#070b14] text-white flex flex-col font-sans select-none">
      {/* 1. TOP HEADER BAR */}
      <header className="border-b border-gray-800/80 bg-[#0b1120] px-3.5 py-2.5 flex items-center justify-between sticky top-0 z-30 shadow-md">
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <h1 className="text-sm md:text-base font-extrabold tracking-wider uppercase text-white flex items-center gap-1.5">
            <span className="text-emerald-400">⚡</span> STOCK PULSE
          </h1>
        </div>

        <div className="hidden sm:block text-[11px] font-mono text-gray-400">
          {currentTime || 'Loading market clock...'}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-950/60 border border-emerald-500/40 text-[10px] font-mono text-emerald-400 font-bold">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            STANDBY
          </div>
        </div>
      </header>

      {/* 2. MAIN NAVIGATION TABS */}
      <nav className="bg-[#0b1329] border-b border-gray-800 px-3 pt-2 pb-1 overflow-x-auto scrollbar-thin">
        <div className="flex items-center gap-1.5 min-w-max">
          {(['INTRADAY BOOSTER', 'MARKET', 'STOCKS', 'SIGNAL ENGINE', 'PROFILE'] as MainTab[]).map(
            (tab) => {
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`px-3.5 py-1.5 rounded-t-lg text-[11px] md:text-xs font-bold uppercase tracking-wider transition-all duration-150 flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-[#0f172a] text-cyan-400 border-t-2 border-x border-cyan-400/80 shadow-md'
                      : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800/40'
                  }`}
                >
                  {tab === 'INTRADAY BOOSTER' && <span>⚡</span>}
                  {tab === 'MARKET' && <span>📊</span>}
                  {tab === 'STOCKS' && <span>📈</span>}
                  {tab === 'SIGNAL ENGINE' && <span>🎯</span>}
                  {tab === 'PROFILE' && <span>⚙️</span>}
                  <span>{tab}</span>
                </button>
              );
            }
          )}
        </div>
      </nav>

      {/* 3. SUB-HEADER TICKER STRIP (Neutral Baseline --) */}
      <div className="bg-[#090e1a] border-b border-gray-800/70 px-3 py-1.5 overflow-x-auto scrollbar-thin">
        <div className="flex items-center gap-4 min-w-max text-[10px] md:text-[11px] font-mono">
          {tickerIndices.map((idx) => (
            <div key={idx} className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-gray-600" />
              <span className="text-gray-300 font-bold uppercase">{idx}</span>
              <span className="text-gray-500">--</span>
              <span className="text-gray-600 font-semibold">(--%)</span>
            </div>
          ))}
        </div>
      </div>

      {/* 4. DYNAMIC BODY CONTENT AREA */}
      <main className="flex-1 p-3.5 md:p-5 max-w-7xl w-full mx-auto space-y-4">
        {/* TAB 1: MARKET */}
        {activeTab === 'MARKET' && (
          <div className="space-y-4">
            <SectorHeatmap />
            <SectorAIHub />
          </div>
        )}

        {/* TAB 2: STOCKS */}
        {activeTab === 'STOCKS' && <StocksTab />}

        {/* TAB 3: INTRADAY BOOSTER */}
        {activeTab === 'INTRADAY BOOSTER' && (
          <div className="bg-[#0f172a] border border-gray-800 rounded-xl p-8 text-center space-y-2">
            <div className="text-sm font-bold text-gray-400 uppercase tracking-wider">
              ⚡ INTRADAY BOOSTER STANDBY
            </div>
            <p className="text-xs text-gray-600 max-w-sm mx-auto">
              Momentum scanners, volume shockers, and breakout filters will initialize here.
            </p>
          </div>
        )}

        {/* TAB 4: SIGNAL ENGINE */}
        {activeTab === 'SIGNAL ENGINE' && (
          <div className="bg-[#0f172a] border border-gray-800 rounded-xl p-8 text-center space-y-2">
            <div className="text-sm font-bold text-gray-400 uppercase tracking-wider">
              🎯 SIGNAL ENGINE STANDBY
            </div>
            <p className="text-xs text-gray-600 max-w-sm mx-auto">
              Smart Money Concepts, ICT setups, and liquidity sweep alerts will stream here.
            </p>
          </div>
        )}

        {/* TAB 5: PROFILE */}
        {activeTab === 'PROFILE' && (
          <div className="bg-[#0f172a] border border-gray-800 rounded-xl p-8 text-center space-y-2">
            <div className="text-sm font-bold text-gray-400 uppercase tracking-wider">
              ⚙️ USER PROFILE & BROKER CONFIG
            </div>
            <p className="text-xs text-gray-600 max-w-sm mx-auto">
              API key bindings (Upstox / FYERS) and terminal preferences.
            </p>
          </div>
        )}
      </main>
    </div>
  );
};

export default App;
