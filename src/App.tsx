import { useEffect } from 'react';
import { BrowserRouter as Router, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { IntradayBooster as IntradayBoosterComponent } from './components/IntradayBooster';
import { MarketSectorFlow } from './components/MarketSectorFlow';
import NovaQuantChart from './components/NovaQuantChart';
import { OfflineBanner } from './components/OfflineBanner';
import { SignalEngineTab } from './components/SignalEngineTab';
import { StocksTab } from './components/StocksTab';
import { AppHeader, MobileDateTimeBar } from './components/layout/AppHeader';
import { DesktopNav } from './components/layout/DesktopNav';
import { IndicesGrid, IndicesTicker } from './components/layout/IndicesBar';
import { MobileNav } from './components/layout/MobileNav';
import Profile from './pages/profile/Profile';
import { upstoxFeed } from './services/upstoxFeed';
import {
  bootBackgroundAiAgents,
  stopBackgroundAiAgents,
} from './ai-agents/agentDeskCoordinator';

const IntradayBooster = () => (
  <div className="p-3 md:p-6 text-white max-w-7xl mx-auto space-y-4">
    <IntradayBoosterComponent />
  </div>
);

const Market = () => (
  <div className="w-full h-full overflow-hidden">
    <MarketSectorFlow />
  </div>
);

const Stocks = () => (
  <div className="p-3 md:p-6 text-white max-w-7xl mx-auto space-y-4">
    <StocksTab />
  </div>
);

const SignalEngine = () => <SignalEngineTab />;

function AppContent() {
  const location = useLocation();
  const isIntradayTab = location.pathname === '/intraday' || location.pathname === '/';

  return (
    <div className="fixed inset-0 flex flex-col bg-[#03060c]/55 overflow-hidden text-slate-100 font-sans">
      <style>{`
        @keyframes custom-sonar {
          0% { transform: scale(0.9); opacity: 0.85; }
          100% { transform: scale(2.6); opacity: 0; }
        }
        .animate-sonar { animation: custom-sonar 2s cubic-bezier(0, 0, 0.2, 1) infinite; }
        @keyframes ticker-scroll {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        .ticker-track {
          display: flex;
          width: max-content;
          animation: ticker-scroll 32s linear infinite;
        }
        .ticker-track:hover { animation-play-state: paused; }
      `}</style>

      <AppHeader />
      <OfflineBanner />
      <MobileDateTimeBar />
      <DesktopNav />
      {isIntradayTab ? <IndicesGrid /> : <IndicesTicker />}
      <main className="flex-1 overflow-y-auto sp-scroll">
        <Routes>
          <Route path="/" element={<Navigate to="/intraday" replace />} />
          <Route path="/intraday" element={<IntradayBooster />} />
          <Route path="/market" element={<Market />} />
          <Route path="/stocks" element={<Stocks />} />
          <Route path="/signal" element={<SignalEngine />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/intraday" replace />} />
        </Routes>
      </main>
      <MobileNav />
    </div>
  );
}

export default function App() {
  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const chartSymbol = searchParams?.get('chart');
  const chartName = searchParams?.get('name');

  useEffect(() => {
    upstoxFeed.start();
    bootBackgroundAiAgents();
    return () => {
      upstoxFeed.disconnect();
      stopBackgroundAiAgents();
    };
  }, []);

  if (chartSymbol) {
    return (
      <div className="box-border flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-50">
        <OfflineBanner />
        <div className="min-h-0 flex-1">
          <NovaQuantChart
            symbol={chartSymbol}
            name={chartName || chartSymbol}
            onClose={() => {
              if (window.opener) window.close();
              else window.location.href = window.location.pathname;
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <Router>
      <AppContent />
    </Router>
  );
}