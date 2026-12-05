import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, X } from 'lucide-react';
import { TRACKED_INDICES, TRACKED_STOCKS } from '../../data/instruments';
import { INITIAL_SECTORS_DATA } from '../../data/sectorsData';
import { upstoxFeed } from '../../services/upstoxFeed';
import { useMarketStore } from '../../store/useMarketStore';

interface SystemAlert {
  id: string;
  title: string;
  detail: string;
  severity: 'error' | 'warning';
}

export const AlertNotificationCenter = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [healthTick, setHealthTick] = useState(0);

  const connectionStatus = useMarketStore((state) => state.connectionStatus);
  const connectionError = useMarketStore((state) => state.connectionError);

  useEffect(() => {
    const ms = connectionStatus === 'connecting' ? 3000 : 12000;
    const id = window.setInterval(() => setHealthTick((t) => t + 1), ms);
    return () => window.clearInterval(id);
  }, [connectionStatus]);

  const { alerts, quotesCount, totalSectors } = useMemo(() => {
    void healthTick;
    void isOpen;

    const { quotes, lastTickAt } = useMarketStore.getState();
    const allTracked = [...TRACKED_STOCKS, ...TRACKED_INDICES];
    const validQuotesCount = allTracked.filter(
      (s) => Boolean(quotes[s.symbol] && quotes[s.symbol].ltp > 0),
    ).length;
    const totalExpected = allTracked.length;
    const hasToken = connectionStatus !== 'no-token';

    const list: SystemAlert[] = [];
    const now = Date.now();
    const ist = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
    const day = ist.getDay();
    const mins = ist.getHours() * 60 + ist.getMinutes();
    const inSession = day >= 1 && day <= 5 && mins >= 9 * 60 && mins <= 15 * 60 + 40;

    if (connectionStatus === 'no-token') {
      list.push({
        id: 'token-missing',
        title: 'Upstox Token Missing',
        detail: 'Upstox token nahi mila. Render me UPSTOX_ACCESS_TOKEN set karein.',
        severity: 'error',
      });
    } else if (connectionStatus === 'error' || connectionStatus === 'disconnected') {
      list.push({
        id: 'ws-disconnected',
        title: 'WebSocket Disconnected',
        detail: connectionError || 'Upstox live feed disconnect. Reconnect dabao.',
        severity: 'error',
      });
    } else if (connectionStatus === 'connecting') {
      list.push({
        id: 'ws-connecting',
        title: 'Connecting to Upstox',
        detail: connectionError || 'Backend se live feed handshake chal raha hai...',
        severity: 'warning',
      });
    }

    if (hasToken && connectionStatus === 'connected' && validQuotesCount === 0) {
      list.push({
        id: 'no-quotes',
        title: 'No Market Data Received',
        detail: 'WS connected hai par koi bhi LTP tick nahi aaya (stocks + indices).',
        severity: 'error',
      });
    }

    if (
      hasToken &&
      connectionStatus === 'connected' &&
      validQuotesCount > 0 &&
      validQuotesCount < totalExpected * 0.8
    ) {
      list.push({
        id: 'partial-feed',
        title: 'Incomplete Feed',
        detail: `${validQuotesCount}/${totalExpected} instruments live. Kuch subscribe miss ho sakte hain.`,
        severity: 'warning',
      });
    }

    if (
      hasToken &&
      connectionStatus === 'connected' &&
      inSession &&
      lastTickAt &&
      now - lastTickAt > 45000
    ) {
      const sec = Math.round((now - lastTickAt) / 1000);
      list.push({
        id: 'stale-ticks',
        title: 'Feed Stale',
        detail: `Last tick ${sec}s pehle. Market open hai par data ruk sa gaya — Reconnect try karo.`,
        severity: 'warning',
      });
    }

    const coreIdx: { sym: string; label: string }[] = [
      { sym: 'NIFTY', label: 'Nifty 50' },
      { sym: 'BANKNIFTY', label: 'Bank Nifty' },
      { sym: 'SENSEX', label: 'Sensex' },
      { sym: 'FINNIFTY', label: 'FinNifty' },
      { sym: 'MIDCPNIFTY', label: 'Midcap Nifty' },
      { sym: 'INDIAVIX', label: 'India VIX' },
    ];
    const missingCore = coreIdx.filter((x) => !(quotes[x.sym]?.ltp > 0));
    if (hasToken && connectionStatus === 'connected' && validQuotesCount > 0 && missingCore.length) {
      list.push({
        id: 'core-indices-missing',
        title: 'Index Box Data Missing',
        detail: `Intraday Booster / indices: ${missingCore.map((x) => x.label).join(', ')} ka LTP nahi aa raha.`,
        severity: missingCore.some((x) => x.sym === 'NIFTY' || x.sym === 'BANKNIFTY')
          ? 'error'
          : 'warning',
      });
    }

    const sectorIndexStatus = INITIAL_SECTORS_DATA.filter((s) => s.indexSymbol).map((s) => ({
      name: s.name,
      symbol: s.indexSymbol!,
      ok: Boolean(quotes[s.indexSymbol!] && quotes[s.indexSymbol!].ltp > 0),
    }));
    const missingSectors = sectorIndexStatus.filter((s) => !s.ok);
    const sectorCount = sectorIndexStatus.length || 1;
    if (
      hasToken &&
      connectionStatus === 'connected' &&
      validQuotesCount > 0 &&
      missingSectors.length > 0
    ) {
      const names = missingSectors
        .slice(0, 6)
        .map((s) => `${s.name} (${s.symbol})`)
        .join(', ');
      list.push({
        id: 'sector-data-missing',
        title: 'Sector / Market Tab Gaps',
        detail: `${missingSectors.length}/${sectorCount} sector indices missing: ${names}${missingSectors.length > 6 ? '…' : ''}.`,
        severity: 'warning',
      });
    }

    const stockLive = TRACKED_STOCKS.filter((s) => quotes[s.symbol]?.ltp > 0).length;
    const stockTotal = TRACKED_STOCKS.length;
    if (hasToken && connectionStatus === 'connected' && stockLive > 0 && stockLive < stockTotal * 0.7) {
      const dead = TRACKED_STOCKS.filter((s) => !(quotes[s.symbol]?.ltp > 0))
        .slice(0, 8)
        .map((s) => s.symbol);
      list.push({
        id: 'stocks-partial',
        title: 'Stocks Tab Incomplete',
        detail: `${stockLive}/${stockTotal} F&O stocks live. Missing e.g. ${dead.join(', ')}${stockTotal - stockLive > 8 ? '…' : ''}.`,
        severity: 'warning',
      });
    }

    if (hasToken && connectionStatus === 'connected' && !inSession && validQuotesCount === 0) {
      list.push({
        id: 'off-session',
        title: 'Market Closed Window',
        detail: 'IST session ke bahar ho sakte ho — live ticks kam / zero normal ho sakta hai.',
        severity: 'warning',
      });
    }

    return { alerts: list, quotesCount: validQuotesCount, totalSectors: sectorCount };
  }, [connectionStatus, connectionError, healthTick, isOpen]);

  const errorCount = alerts.filter((a) => a.severity === 'error').length;
  const warningCount = alerts.filter((a) => a.severity === 'warning').length;
  const isHealthy = alerts.length === 0;
  const hasErrors = errorCount > 0;

  const handleReconnect = () => {
    setIsReconnecting(true);
    upstoxFeed.disconnect();
    window.setTimeout(() => {
      upstoxFeed.start();
      setIsReconnecting(false);
    }, 600);
  };

  const iconBtnClass = isHealthy
    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/25'
    : hasErrors
    ? 'bg-red-500/15 border border-red-500/50 text-rose-400 hover:bg-red-500/25 shadow-sm shadow-red-500/20'
    : 'bg-amber-500/15 border border-amber-500/50 text-amber-400 hover:bg-amber-500/25 shadow-sm shadow-amber-500/20';

  const badgeClass = hasErrors ? 'bg-red-600' : 'bg-amber-500';
  const dotClass = isHealthy
    ? 'bg-emerald-400 animate-pulse'
    : hasErrors
    ? 'bg-red-500 animate-ping'
    : 'bg-amber-400 animate-pulse';
  const headerTitle = isHealthy
    ? 'Site Health OK'
    : hasErrors
    ? `${errorCount} Error(s)`
    : `${warningCount} Warning(s)`;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        title={headerTitle}
        className={`relative flex items-center justify-center w-8 h-8 rounded-full transition-all focus:outline-none ${iconBtnClass}`}
      >
        {isHealthy ? (
          <CheckCircle2 size={16} strokeWidth={2.5} />
        ) : (
          <AlertTriangle size={16} strokeWidth={2.5} className="animate-pulse" />
        )}
        {!isHealthy && (
          <span
            className={`absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 ${badgeClass} text-white text-[10px] font-black rounded-full flex items-center justify-center shadow`}
          >
            {hasErrors ? errorCount : warningCount}
          </span>
        )}
      </button>

      {isOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setIsOpen(false)}
          />
          <div className="absolute right-0 top-10 z-50 w-[290px] sm:w-[330px] bg-[#080d16] border border-emerald-500/40 rounded-xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between px-3.5 py-2.5 bg-[#0a0f1a] border-b border-slate-800">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${dotClass}`} />
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  {headerTitle}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-md"
              >
                <X size={15} />
              </button>
            </div>

            <div className="p-3 max-h-[320px] overflow-y-auto space-y-2 text-xs">
              {isHealthy ? (
                <div className="p-3 bg-emerald-950/20 border border-emerald-500/30 rounded-lg text-emerald-300">
                  <p className="font-bold">Full site scan OK</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Token, WebSocket, core indices, sectors ({totalSectors}), stocks feed — koi critical issue nahi.
                  </p>
                </div>
              ) : (
                alerts.map((alert, idx) => (
                  <div
                    key={alert.id}
                    className={`p-2.5 rounded-lg border ${
                      alert.severity === 'error'
                        ? 'bg-red-950/25 border-red-500/40 text-red-300'
                        : 'bg-amber-950/25 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold">
                      <span className="text-[10px] opacity-75">#{idx + 1}</span>
                      <span>{alert.title}</span>
                    </div>
                    <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">{alert.detail}</p>
                  </div>
                ))
              )}
            </div>

            <div className="px-3.5 py-2.5 bg-[#0a0f1d] border-t border-slate-800 flex items-center justify-between text-[11px]">
              <span className="text-slate-400 font-mono">
                Quotes: <b className="text-emerald-400">{quotesCount}</b>
              </span>
              <button
                type="button"
                onClick={handleReconnect}
                disabled={isReconnecting}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-md transition-colors"
              >
                <RefreshCw size={11} className={isReconnecting ? 'animate-spin' : ''} />
                <span>{isReconnecting ? 'Connecting...' : 'Reconnect Feed'}</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};