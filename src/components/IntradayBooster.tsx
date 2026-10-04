import React, { useState, useMemo } from "react";
import { TRACKED_STOCKS, InstrumentInfo } from "../data/instruments";
import { useMarketStore, Quote } from "../store/useMarketStore";
import { signalEngine } from "../services/signalEngine";


type MoversTab = "GAINERS" | "LOSERS";

const SLOTS = [0, 1, 2, 3, 4];

// Diverse Color Palette for Stock Badges (Purple, Blue, Pink, Cyan, Amber, Teal, Orange, etc.)
const STOCK_COLOR_PALETTES = [
  { bg: "bg-purple-950/60", text: "text-purple-300", border: "border-purple-500/50" },
  { bg: "bg-blue-950/60", text: "text-blue-300", border: "border-blue-500/50" },
  { bg: "bg-cyan-950/60", text: "text-cyan-300", border: "border-cyan-500/50" },
  { bg: "bg-orange-950/60", text: "text-orange-300", border: "border-orange-500/50" },
  { bg: "bg-amber-950/60", text: "text-amber-300", border: "border-amber-500/50" },
  { bg: "bg-fuchsia-950/60", text: "text-fuchsia-300", border: "border-fuchsia-500/50" },
  { bg: "bg-teal-950/60", text: "text-teal-300", border: "border-teal-500/50" },
  { bg: "bg-rose-950/60", text: "text-rose-300", border: "border-rose-500/50" },
  { bg: "bg-indigo-950/60", text: "text-indigo-300", border: "border-indigo-500/50" },
  { bg: "bg-emerald-950/60", text: "text-emerald-300", border: "border-emerald-500/50" },
  { bg: "bg-pink-950/60", text: "text-pink-300", border: "border-pink-500/50" },
  { bg: "bg-sky-950/60", text: "text-sky-300", border: "border-sky-500/50" },
];

const getStockPalette = (symbol: string) => {
  let hash = 0;
  for (let i = 0; i < symbol.length; i++) {
    hash = symbol.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % STOCK_COLOR_PALETTES.length;
  return STOCK_COLOR_PALETTES[index];
};

// Stock Logo Badge with distinct per-stock colors
const StockLogoBadge: React.FC<{ symbol: string }> = ({ symbol }) => {
  const [imgErr, setImgErr] = useState(false);
  const clean = symbol ? symbol.toUpperCase().trim() : "";
  const url = `https://assets.upstox.com/market-quote/images/one-symbol/${clean}.svg`;
  const palette = getStockPalette(clean);

  if (imgErr || !clean) {
    return (
      <span
        className={`w-5 h-5 rounded-full ${palette.bg} ${palette.border} ${palette.text} border text-[9px] font-extrabold flex items-center justify-center shrink-0 shadow-sm`}
      >
        {clean ? clean.slice(0, 2) : "--"}
      </span>
    );
  }

  return (
    <span className="w-5 h-5 rounded-full bg-slate-900 border border-slate-700/60 overflow-hidden flex items-center justify-center shrink-0 p-0.5">
      <img
        src={url}
        alt={clean}
        className="w-full h-full object-contain rounded-full"
        loading="lazy"
        onError={() => setImgErr(true)}
      />
    </span>
  );
};

export const IntradayBooster: React.FC = () => {
  const [activeMoverTab, setActiveMoverTab] = useState<MoversTab>("GAINERS");

  const quotes = useMarketStore((state) => state.quotes);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);
  const openChart = useMarketStore((state) => state.openChart);

  // Real quotes filter & sort (Exact 5 Slots)
  const { topGainers, topLosers, maxGainerPct, maxLoserPct } = useMemo(() => {
    const activeList: { item: InstrumentInfo; quote: Quote }[] = [];

    TRACKED_STOCKS.forEach((stock) => {
      const q = quotes[stock.symbol];
      if (q && q.ltp > 0) {
        signalEngine.processQuote(q);
        activeList.push({ item: stock, quote: q });
      }
    });

    if (activeList.length === 0) {
      return { topGainers: [], topLosers: [], maxGainerPct: 1, maxLoserPct: 1 };
    }

    // Sort descending for Gainers
    const gainers = [...activeList]
      .filter((x) => (x.quote.changePct ?? 0) >= 0)
      .sort((a, b) => (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0))
      .slice(0, 5);

    // Sort ascending for Losers
    const losers = [...activeList]
      .filter((x) => (x.quote.changePct ?? 0) < 0)
      .sort((a, b) => (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0))
      .slice(0, 5);

    const maxG = gainers.length > 0 ? Math.max(...gainers.map((g) => Math.abs(g.quote.changePct ?? 0)), 0.01) : 1;
    const maxL = losers.length > 0 ? Math.max(...losers.map((l) => Math.abs(l.quote.changePct ?? 0)), 0.01) : 1;

    return { topGainers: gainers, topLosers: losers, maxGainerPct: maxG, maxLoserPct: maxL };
  }, [quotes]);

  // Top Gainers Card (Left: Name | Right: Price & % | Bar: Right to Left)
  const renderGainersCard = () => (
    <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-3 md:p-4">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-gray-800/70 mb-3">
        <div className="flex items-center gap-2.5">
          <span className="w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-black bg-amber-500/20 text-amber-400 border border-amber-500/30">
            GA
          </span>
          <span className="text-xs md:text-sm font-black uppercase tracking-wider text-white">
            Top Gainers
          </span>
        </div>
        <span className="text-[11px] md:text-xs font-mono font-bold text-emerald-400">
          {topGainers.length > 0 ? `${topGainers.length} active` : "5 slots"}
        </span>
      </div>

      {/* 5 Slots */}
      <div className="space-y-2">
        {SLOTS.map((index) => {
          const entry = topGainers[index];
          const hasData = Boolean(entry && entry.quote);
          const isFocused = hasData && focus === entry.item.symbol;

          const pct = hasData ? (entry.quote.changePct ?? 0) : 0;
          const ltp = hasData ? (entry.quote.ltp ?? 0) : 0;
          const prevClose = hasData ? (entry.quote.prevClose ?? 0) : 0;
          const chg = hasData ? (prevClose > 0 ? ltp - prevClose : (ltp * pct) / 100) : 0;
          const barWidth = hasData ? Math.min(100, Math.max(10, (Math.abs(pct) / maxGainerPct) * 100)) : 0;

          return (
            <div
              key={`gainer-${index}`}
              onClick={() => {
                setFocus(entry.item.symbol);
                openChart({
                  name: entry.item.name,
                  symbol: entry.item.symbol,
                  exchange: 'NSE'
                });
              }}
              className={`relative overflow-hidden flex items-center justify-between px-3 py-2.5 rounded-xl border transition-colors select-none ${
                isFocused
                  ? "bg-[#15233d] border-blue-500"
                  : "bg-[#0a141e] border-gray-800/80 hover:border-emerald-600/50"
              } ${hasData ? "cursor-pointer" : ""}`}
            >
              {/* Green Bar (Center to Left: right edge se start hokar left ki taraf grow karegi) */}
              {hasData && (
                <div
                  className="absolute inset-y-0 right-0 bg-[#064e3b]/75 border-l-2 border-emerald-400 pointer-events-none transition-all cursor-pointer active:scale-[0.98] duration-300"
                  style={{ width: `${barWidth}%` }}
                />
              )}

              {/* Left: Slot + Logo + Name & Time */}
              <div className="relative z-10 flex items-center gap-2 md:gap-3">
                <span className="text-[11px] md:text-xs font-mono font-bold text-gray-400 w-4">
                  {index + 1}.
                </span>
                {hasData ? (
                  <StockLogoBadge symbol={entry.item.symbol} />
                ) : (
                  <span className="w-5 h-5 rounded-full bg-slate-800 border border-slate-700 text-[9px] font-bold text-gray-400 flex items-center justify-center">
                    --
                  </span>
                )}
                <div className="flex flex-col">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs md:text-sm font-bold tracking-wide text-gray-200">
                      {hasData ? entry.item.symbol : "--"}
                    </span>
                    {hasData && signalEngine.getSignal(entry.item.symbol)?.confirmedAt && (
                      <span className="text-[9px] md:text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-semibold">
                        {signalEngine.getSignal(entry.item.symbol)?.confirmedAt}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: LTP on top, Change and % below */}
              <div className="relative z-10 text-right">
                <div className="text-xs md:text-sm font-mono font-bold text-white">
                  {hasData ? `₹${ltp.toFixed(2)}` : "--"}
                </div>
                <div className="text-[10px] md:text-xs font-mono font-bold text-emerald-400">
                  {hasData ? `+${Math.abs(chg).toFixed(2)} (+${Math.abs(pct).toFixed(2)}%)` : "--"}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  // Top Losers Card (Left: Price & % | Right: Name | Bar: Left to Right)
  const renderLosersCard = () => (
    <div className="bg-[#0e1626] rounded-2xl border border-gray-800/80 overflow-hidden shadow-lg p-3 md:p-4">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-gray-800/70 mb-3">
        <div className="flex items-center gap-2.5">
          <span className="w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[10px] md:text-xs font-black bg-rose-500/20 text-rose-400 border border-rose-500/30">
            LO
          </span>
          <span className="text-xs md:text-sm font-black uppercase tracking-wider text-white">
            Top Losers
          </span>
        </div>
        <span className="text-[11px] md:text-xs font-mono font-bold text-rose-400">
          {topLosers.length > 0 ? `${topLosers.length} active` : "5 slots"}
        </span>
      </div>

      {/* 5 Slots */}
      <div className="space-y-2">
        {SLOTS.map((index) => {
          const entry = topLosers[index];
          const hasData = Boolean(entry && entry.quote);
          const isFocused = hasData && focus === entry.item.symbol;

          const pct = hasData ? (entry.quote.changePct ?? 0) : 0;
          const ltp = hasData ? (entry.quote.ltp ?? 0) : 0;
          const prevClose = hasData ? (entry.quote.prevClose ?? 0) : 0;
          const chg = hasData ? (prevClose > 0 ? ltp - prevClose : (ltp * pct) / 100) : 0;
          const barWidth = hasData ? Math.min(100, Math.max(10, (Math.abs(pct) / maxLoserPct) * 100)) : 0;

          return (
            <div
              key={`loser-${index}`}
              onClick={() => {
                setFocus(entry.item.symbol);
                openChart({
                  name: entry.item.name,
                  symbol: entry.item.symbol,
                  exchange: 'NSE'
                });
              }}
              className={`relative overflow-hidden flex items-center justify-between px-3 py-2.5 rounded-xl border transition-colors select-none ${
                isFocused
                  ? "bg-[#15233d] border-blue-500"
                  : "bg-[#180d12] border-gray-800/80 hover:border-rose-600/50"
              } ${hasData ? "cursor-pointer" : ""}`}
            >
              {/* Red Bar (Center to Right: left edge se start hokar right ki taraf grow karegi) */}
              {hasData && (
                <div
                  className="absolute inset-y-0 left-0 bg-[#881337]/75 border-r-2 border-rose-400 pointer-events-none transition-all cursor-pointer active:scale-[0.98] duration-300"
                  style={{ width: `${barWidth}%` }}
                />
              )}

              {/* Left: LTP on top, Change and % below (Center side) */}
              <div className="relative z-10 text-left">
                <div className="text-xs md:text-sm font-mono font-bold text-white">
                  {hasData ? `₹${ltp.toFixed(2)}` : "--"}
                </div>
                <div className="text-[10px] md:text-xs font-mono font-bold text-rose-400">
                  {hasData ? `-${Math.abs(chg).toFixed(2)} (-${Math.abs(pct).toFixed(2)}%)` : "--"}
                </div>
              </div>

              {/* Right: Name & Time + Logo + Slot (Outer side) */}
              <div className="relative z-10 flex items-center gap-2 md:gap-3">
                <div className="flex flex-col items-end">
                  <div className="flex items-center gap-1.5">
                    {hasData && signalEngine.getSignal(entry.item.symbol)?.confirmedAt && (
                      <span className="text-[9px] md:text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/20 font-semibold">
                        {signalEngine.getSignal(entry.item.symbol)?.confirmedAt}
                      </span>
                    )}
                    <span className="text-xs md:text-sm font-bold tracking-wide text-gray-200">
                      {hasData ? entry.item.symbol : "--"}
                    </span>
                  </div>
                </div>
                {hasData ? (
                  <StockLogoBadge symbol={entry.item.symbol} />
                ) : (
                  <span className="w-5 h-5 rounded-full bg-slate-800 border border-slate-700 text-[9px] font-bold text-gray-400 flex items-center justify-center">
                    --
                  </span>
                )}
                <span className="text-[11px] md:text-xs font-mono font-bold text-gray-400 w-4 text-right">
                  {index + 1}.
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-4 md:space-y-6 select-none">
      {/* 1. Main Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl md:text-2xl font-black uppercase tracking-wider text-white">
          MARKET MOVERS
        </h1>
        <span className="text-[10px] md:text-xs font-mono text-gray-500 font-semibold">
          F&O Basket ({TRACKED_STOCKS.length} Stocks)
        </span>
      </div>

      {/* 2. MOBILE VIEW */}
      <div className="block md:hidden space-y-3">
        <div className="w-full bg-[#131b2e] p-1 rounded-2xl border border-gray-800 grid grid-cols-2 gap-1">
          <button
            onClick={() => setActiveMoverTab("GAINERS")}
            className={`py-2 text-center text-xs font-bold uppercase tracking-wider rounded-xl transition-all cursor-pointer active:scale-[0.98] duration-200 ${
              activeMoverTab === "GAINERS"
                ? "bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/30"
                : "text-gray-400 hover:text-white"
            }`}
          >
            Top Gainers
          </button>

          <button
            onClick={() => setActiveMoverTab("LOSERS")}
            className={`py-2 text-center text-xs font-bold uppercase tracking-wider rounded-xl transition-all cursor-pointer active:scale-[0.98] duration-200 ${
              activeMoverTab === "LOSERS"
                ? "bg-[#1e293b] text-rose-400 shadow-md border border-rose-500/30"
                : "text-gray-400 hover:text-white"
            }`}
          >
            Top Losers
          </button>
        </div>

        {activeMoverTab === "GAINERS" ? renderGainersCard() : renderLosersCard()}
      </div>

      {/* 3. PC VIEW */}
      <div className="hidden md:grid md:grid-cols-2 gap-4">
        {renderGainersCard()}
        {renderLosersCard()}
      </div>
    </div>
  );
};

export default IntradayBooster;
