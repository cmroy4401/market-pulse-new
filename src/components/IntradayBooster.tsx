import React, { useState, useMemo } from "react";
import { TRACKED_STOCKS, InstrumentInfo } from "../data/instruments";
import { useMarketStore, Quote } from "../store/useMarketStore";
import { signalEngine, computeActionableSetups, ActionableTradeSetup } from "../services/signalEngine";


type MoversTab = "GAINERS" | "LOSERS";
type InstitutionalTab = "INFLOW" | "OUTFLOW";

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

  // Render Inflow (Buy CE) Action Cards
  const renderInflowCard = () => (
    <div className="bg-[#0b1322] border border-emerald-500/30 rounded-2xl p-3 sm:p-4 shadow-xl space-y-3">
            <div className="flex items-center justify-between border-b border-gray-800/80 pb-2">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 font-black text-xs flex items-center justify-center">
                  CE
                </span>
                <span className="text-xs sm:text-sm font-black uppercase tracking-wide text-white">
                  3 Inflow Setups (Buy CE)
                </span>
              </div>
              <span className="text-[10px] font-mono text-emerald-400 font-bold">
                Discount Zone Retest
              </span>
            </div>

            <div className="space-y-2.5">
              {institutionalSetups.inflow.map((card, idx) => {
                const isWait = card.stage === 'WAITING_RETEST';
                return (
                  <div
                    key={card.id || `inflow-${idx}`}
                    className={`rounded-xl p-3 border transition-all ${
                      isWait
                        ? 'bg-[#09101d] border-gray-800/80'
                        : 'bg-[#0e1a2e] border-emerald-500/30 shadow-md'
                    }`}
                  >
                    {/* Top Row: Rank + Stock + Time + Badge */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono font-black text-gray-400 w-4">
                          #{idx + 1}
                        </span>
                        <StockLogoBadge symbol={card.symbol} />
                        <span className="text-sm font-black text-white font-mono tracking-wide">
                          {card.symbol}
                        </span>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                          {card.timestamp}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {isWait ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-800 text-gray-400 border border-gray-700">
                            WAIT (Retest)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-black tracking-wider bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                            BUY CE
                          </span>
                        )}
                        <button
                          onClick={() => {
                            setFocus(card.symbol);
                            openChart({
                              name: card.symbol,
                              symbol: card.symbol,
                              exchange: 'NSE',
                            });
                          }}
                          className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600/30 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 transition-all"
                        >
                          Chart →
                        </button>
                      </div>
                    </div>

                    {/* Content */}
                    {isWait ? (
                      <div className="mt-2 text-[11px] text-gray-400 font-medium bg-[#060c16] p-2 rounded-lg border border-gray-800/60 flex items-center justify-between">
                        <span>{card.setupTag} — Awaiting rejection wick to promote to #1/#2</span>
                        <span className="text-gray-500 font-mono text-[10px]">Rank #3</span>
                      </div>
                    ) : (
                      <div className="mt-2.5 space-y-2">
                        {/* Entry / SL / Targets */}
                        <div className="grid grid-cols-5 gap-1 text-center font-mono text-[10px] sm:text-xs bg-[#070e1c] p-1.5 rounded-lg border border-gray-800/60">
                          <div>
                            <span className="text-gray-500 block text-[9px]">Entry</span>
                            <span className="font-bold text-white">₹{card.entryPrice.toFixed(1)}</span>
                          </div>
                          <div>
                            <span className="text-rose-400 block text-[9px]">SL</span>
                            <span className="font-bold text-rose-400">₹{card.stopLoss.toFixed(1)}</span>
                          </div>
                          <div>
                            <span className="text-emerald-400/80 block text-[9px]">1:1 T1</span>
                            <span className="font-bold text-emerald-400">₹{card.target1.toFixed(1)}</span>
                          </div>
                          <div>
                            <span className="text-emerald-400/80 block text-[9px]">1:2 T2</span>
                            <span className="font-bold text-emerald-400">₹{card.target2.toFixed(1)}</span>
                          </div>
                          <div>
                            <span className="text-emerald-300 block text-[9px]">1:3 T3</span>
                            <span className="font-bold text-emerald-300">₹{card.target3.toFixed(1)}</span>
                          </div>
                        </div>

                        {/* Live RR Bar */}
                        <div className="flex items-center justify-between text-[10px] font-mono px-1">
                          <span className="text-gray-400 font-medium">{card.setupTag}</span>
                          <span className="text-emerald-400 font-black">
                            Running RR: 1:{card.currentRR.toFixed(1)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Outflow (PE) 3 Cards */}
  );

  // Render Outflow (Buy PE) Action Cards
  const renderOutflowCard = () => (
    <div className="bg-[#150c14] border border-rose-500/30 rounded-2xl p-3 sm:p-4 shadow-xl space-y-3">
            <div className="flex items-center justify-between border-b border-gray-800/80 pb-2">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/40 font-black text-xs flex items-center justify-center">
                  PE
                </span>
                <span className="text-xs sm:text-sm font-black uppercase tracking-wide text-white">
                  3 Outflow Setups (Buy PE)
                </span>
              </div>
              <span className="text-[10px] font-mono text-rose-400 font-bold">
                Premium Zone Retest
              </span>
            </div>

            <div className="space-y-2.5">
              {institutionalSetups.outflow.map((card, idx) => {
                const isWait = card.stage === 'WAITING_RETEST';
                return (
                  <div
                    key={card.id || `outflow-${idx}`}
                    className={`rounded-xl p-3 border transition-all ${
                      isWait
                        ? 'bg-[#120a10] border-gray-800/80'
                        : 'bg-[#1e0e18] border-rose-500/30 shadow-md'
                    }`}
                  >
                    {/* Top Row: Rank + Stock + Time + Badge */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono font-black text-gray-400 w-4">
                          #{idx + 1}
                        </span>
                        <StockLogoBadge symbol={card.symbol} />
                        <span className="text-sm font-black text-white font-mono tracking-wide">
                          {card.symbol}
                        </span>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                          {card.timestamp}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {isWait ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-800 text-gray-400 border border-gray-700">
                            WAIT (Retest)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-black tracking-wider bg-rose-500/20 text-rose-400 border border-rose-500/40">
                            BUY PE
                          </span>
                        )}
                        <button
                          onClick={() => {
                            setFocus(card.symbol);
                            openChart({
                              name: card.symbol,
                              symbol: card.symbol,
                              exchange: 'NSE',
                            });
                          }}
                          className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600/30 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 transition-all"
                        >
                          Chart →
                        </button>
                      </div>
                    </div>

                    {/* Content */}
                    {isWait ? (
                      <div className="mt-2 text-[11px] text-gray-400 font-medium bg-[#10060d] p-2 rounded-lg border border-gray-800/60 flex items-center justify-between">
                        <span>{card.setupTag} — Awaiting rejection wick to promote to #1/#2</span>
                        <span className="text-gray-500 font-mono text-[10px]">Rank #3</span>
                      </div>
                    ) : (
                      <div className="mt-2.5 space-y-2">
                        {/* Entry / SL / Targets */}
                        <div className="grid grid-cols-5 gap-1 text-center font-mono text-[10px] sm:text-xs bg-[#10060d] p-1.5 rounded-lg border border-gray-800/60">
                          <div>
                            <span className="text-gray-500 block text-[9px]">Entry</span>
                            <span className="font-bold text-white">₹{card.entryPrice.toFixed(1)}</span>
                          </div>
                          <div>
                            <span className="text-rose-400 block text-[9px]">SL</span>
                            <span className="font-bold text-rose-400">₹{card.stopLoss.toFixed(1)}</span>
                          </div>
                          <div>
                            <span className="text-emerald-400/80 block text-[9px]">1:1 T1</span>
                            <span className="font-bold text-emerald-400">₹{card.target1.toFixed(1)}</span>
                          </div>
                          <div>
                            <span className="text-emerald-400/80 block text-[9px]">1:2 T2</span>
                            <span className="font-bold text-emerald-400">₹{card.target2.toFixed(1)}</span>
                          </div>
                          <div>
                            <span className="text-emerald-300 block text-[9px]">1:3 T3</span>
                            <span className="font-bold text-emerald-300">₹{card.target3.toFixed(1)}</span>
                          </div>
                        </div>

                        {/* Live RR Bar */}
                        <div className="flex items-center justify-between text-[10px] font-mono px-1">
                          <span className="text-gray-400 font-medium">{card.setupTag}</span>
                          <span className="text-rose-400 font-black">
                            Running RR: 1:{card.currentRR.toFixed(1)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
  );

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
  const quotes = useMarketStore((state) => state.quotes);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);
  const openChart = useMarketStore((state) => state.openChart);

  const [activeMoverTab, setActiveMoverTab] = useState<MoversTab>("GAINERS");
  const [activeInstTab, setActiveInstTab] = useState<InstitutionalTab>("INFLOW");

  // Compute Institutional Actionable Setups (3 Inflow CE, 3 Outflow PE)
  const institutionalSetups = useMemo(() => {
    return computeActionableSetups(quotes, TRACKED_STOCKS);
  }, [quotes]);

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

      {/* 4. INSTITUTIONAL INFLOW & OUTFLOW (3 INFLOW & 3 OUTFLOW ACTION CARDS) */}
      <div className="pt-4 border-t border-gray-800/80 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
              <h2 className="text-lg md:text-xl font-black uppercase tracking-wider text-white">
                INSTITUTIONAL INFLOW & OUTFLOW
              </h2>
            </div>
            <p className="text-xs text-gray-400 font-medium">
              FVG Retest & VWAP Reclaim Triggers · Strict 1:1, 1:2 & 1:3 RR Targets · Auto-Logged to Journal
            </p>
          </div>
          <span className="text-[10px] md:text-xs font-mono font-bold text-gray-400 bg-[#0e1628] border border-gray-800 px-3 py-1 rounded-full self-start sm:self-auto">
            Slots 1 & 2 Active · Slot 3 Waiting Retest
          </span>
        </div>

        {/* Mobile View with Switcher */}
        <div className="block md:hidden space-y-3">
          <div className="w-full bg-[#131b2e] p-1 rounded-2xl border border-gray-800 grid grid-cols-2 gap-1">
            <button
              onClick={() => setActiveInstTab("INFLOW")}
              className={`py-2 text-center text-xs font-bold uppercase tracking-wider rounded-xl transition-all cursor-pointer active:scale-[0.98] duration-200 ${
                activeInstTab === "INFLOW"
                  ? "bg-[#1e293b] text-emerald-400 shadow-md border border-emerald-500/30"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              Inflow (3 CE)
            </button>
            <button
              onClick={() => setActiveInstTab("OUTFLOW")}
              className={`py-2 text-center text-xs font-bold uppercase tracking-wider rounded-xl transition-all cursor-pointer active:scale-[0.98] duration-200 ${
                activeInstTab === "OUTFLOW"
                  ? "bg-[#1e293b] text-rose-400 shadow-md border border-rose-500/30"
                  : "text-gray-400 hover:text-white"
              }`}
            >
              Outflow (3 PE)
            </button>
          </div>

          {activeInstTab === "INFLOW" ? renderInflowCard() : renderOutflowCard()}
        </div>

        {/* PC / Desktop View: Side by Side */}
        <div className="hidden md:grid md:grid-cols-2 gap-4">
          {renderInflowCard()}
          {renderOutflowCard()}
        </div>
      </div>
    </div>
  );
};

export default IntradayBooster;
