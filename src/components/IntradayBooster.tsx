import { Link } from 'react-router-dom';
import React, { useMemo, useState } from "react";
import { TRACKED_STOCKS, InstrumentInfo } from "../data/instruments";
import { useMarketStore, Quote } from "../store/useMarketStore";
import {
  signalEngine,
  computeActionableSetups,
  computeIndexOptionSetups,
  ActionableTradeSetup,
} from "../services/signalEngine";

type MoversTab = "GAINERS" | "LOSERS";
type InstTab = "INFLOW" | "OUTFLOW";
type IndexTab = "CE" | "PE";

const SLOTS = [0, 1, 2, 3, 4];

/** Failed logo URLs cached so WS re-renders don't retry = no blink */
const LOGO_FAIL = new Set<string>();
const NO_LOGO_SYMBOLS = new Set([
  "NIFTY",
  "BANKNIFTY",
  "FINNIFTY",
  "MIDCPNIFTY",
  "SENSEX",
  "INDIAVIX",
]);

const StockLogoBadge: React.FC<{ symbol: string }> = React.memo(({ symbol }) => {
  const clean = symbol ? symbol.toUpperCase().trim() : "";
  const url = clean
    ? `https://assets.upstox.com/market-quote/images/one-symbol/${clean}.svg`
    : "";
  const skipImg =
    !clean || NO_LOGO_SYMBOLS.has(clean) || LOGO_FAIL.has(clean);

  const [imgErr, setImgErr] = useState(skipImg);

  // Keep fallback stable across quote ticks
  if (imgErr || skipImg) {
    return (
      <span className="w-5 h-5 rounded-md bg-slate-800 border border-slate-600/50 text-[9px] font-extrabold text-slate-300 flex items-center justify-center shrink-0">
        {clean ? clean.slice(0, 2) : "--"}
      </span>
    );
  }

  return (
    <span className="w-5 h-5 rounded-md bg-slate-900 border border-slate-700/60 overflow-hidden flex items-center justify-center shrink-0 p-0.5">
      <img
        src={url}
        alt={clean}
        className="w-full h-full object-contain"
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => {
          LOGO_FAIL.add(clean);
          setImgErr(true);
        }}
      />
    </span>
  );
});
StockLogoBadge.displayName = "StockLogoBadge";

export const IntradayBooster: React.FC = () => {
  const quotes = useMarketStore((s) => s.quotes);
  const focus = useMarketStore((s) => s.focus);
  const setFocus = useMarketStore((s) => s.setFocus);
  const openChart = useMarketStore((s) => s.openChart);

  const [activeMoverTab, setActiveMoverTab] = useState<MoversTab>("GAINERS");
  const [activeInstTab, setActiveInstTab] = useState<InstTab>("INFLOW");
  const [activeIndexTab, setActiveIndexTab] = useState<IndexTab>("CE");

  const institutionalSetups = useMemo(
    () => computeActionableSetups(quotes, TRACKED_STOCKS),
    [quotes]
  );

  const indexOptionSetups = useMemo(
    () => computeIndexOptionSetups(quotes),
    [quotes]
  );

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

    const gainers = [...activeList]
      .filter((x) => (x.quote.changePct ?? 0) >= 0)
      .sort((a, b) => (b.quote.changePct ?? 0) - (a.quote.changePct ?? 0))
      .slice(0, 5);

    const losers = [...activeList]
      .filter((x) => (x.quote.changePct ?? 0) < 0)
      .sort((a, b) => (a.quote.changePct ?? 0) - (b.quote.changePct ?? 0))
      .slice(0, 5);

    const maxG =
      gainers.length > 0
        ? Math.max(...gainers.map((g) => Math.abs(g.quote.changePct ?? 0)), 0.01)
        : 1;
    const maxL =
      losers.length > 0
        ? Math.max(...losers.map((l) => Math.abs(l.quote.changePct ?? 0)), 0.01)
        : 1;

    return {
      topGainers: gainers,
      topLosers: losers,
      maxGainerPct: maxG,
      maxLoserPct: maxL,
    };
  }, [quotes]);

  const openStock = (symbol: string, name?: string) => {
    setFocus(symbol);
    openChart({ name: name || symbol, symbol, exchange: "NSE" });
  };

  const renderMoverRows = (
    list: { item: InstrumentInfo; quote: Quote }[],
    maxPct: number,
    side: "up" | "down"
  ) => (
    <div className="space-y-2">
      {SLOTS.map((index) => {
        const entry = list[index];
        const hasData = Boolean(entry && entry.quote);
        const isFocused = hasData && focus === entry.item.symbol;
        const pct = hasData ? entry.quote.changePct ?? 0 : 0;
        const ltp = hasData ? entry.quote.ltp ?? 0 : 0;
        const prevClose = hasData ? entry.quote.prevClose ?? 0 : 0;
        const chg = hasData
          ? prevClose > 0
            ? ltp - prevClose
            : (ltp * pct) / 100
          : 0;
        const barWidth = hasData
          ? Math.min(100, Math.max(10, (Math.abs(pct) / maxPct) * 100))
          : 0;

        return (
          <div
            key={`${side}-${index}`}
            onClick={() => {
              if (!hasData) return;
              openStock(entry.item.symbol, entry.item.name);
            }}
            className={`relative flex items-center justify-between px-3 py-2.5 rounded-xl border select-none ${
              isFocused
                ? "sp-row-active bg-emerald-950/30 border-emerald-500/45"
                : side === "up"
                ? "sp-row bg-[#0a0f1a] border-emerald-500/20"
                : "sp-row bg-[#0a0f1a] border-rose-500/20"
            } ${hasData ? "cursor-pointer" : "opacity-50"}`}
          >
            <div className="relative z-10 flex items-center gap-2 md:gap-3">
              <span className="text-[11px] font-mono font-bold text-slate-500 w-4">
                {index + 1}.
              </span>
              {hasData ? (
                <StockLogoBadge symbol={entry.item.symbol} />
              ) : (
                <span className="w-5 h-5 rounded-md bg-slate-800 border border-slate-700 text-[9px] text-slate-500 flex items-center justify-center">
                  --
                </span>
              )}
              <span className="text-xs md:text-sm font-bold tracking-wide text-slate-100">
                {hasData ? entry.item.symbol : "--"}
              </span>
            </div>
            <div className="relative z-10 text-right">
              <div className="text-xs md:text-sm font-mono font-bold text-white">
                {hasData ? ltp.toFixed(2) : "--"}
              </div>
              <div
                className={`text-[10px] md:text-xs font-mono font-bold ${
                  side === "up" ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {hasData
                  ? `${side === "up" ? "+" : ""}${chg.toFixed(2)} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)`
                  : "--"}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderSetupCard = (
    card: ActionableTradeSetup,
    idx: number,
    side: "CE" | "PE"
  ) => {
    const isWait = card.stage === "WAITING_RETEST";
    const isBull = side === "CE";
    return (
      <div
        key={card.id || `${side}-${idx}`}
        className={`rounded-xl border p-3 transition-all ${
          isWait
            ? "bg-[#080d16] border-slate-800"
            : isBull
            ? "bg-emerald-950/20 border-emerald-500/30 shadow-[0_0_20px_-12px_rgba(16,185,129,0.4)]"
            : "bg-rose-950/20 border-rose-500/30 shadow-[0_0_20px_-12px_rgba(244,63,94,0.35)]"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-mono text-slate-500">#{idx + 1}</span>
            <StockLogoBadge symbol={card.symbol} />
            <div className="min-w-0">
              <div className="text-sm font-black text-white tracking-wide truncate">
                {card.symbol}
              </div>
              <div className="text-[10px] text-amber-300/90 font-mono">
                {card.timestamp}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isWait ? (
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-900 text-slate-400 border border-slate-700">
                WAIT
              </span>
            ) : (
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-black tracking-wider border ${
                  isBull
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                    : "bg-rose-500/15 text-rose-300 border-rose-500/40"
                }`}
              >
                BUY {side}
              </span>
            )}
            <button
              type="button"
              onClick={() => openStock(card.symbol, card.name)}
              className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-600/50 hover:border-emerald-500/40 hover:text-emerald-300"
            >
              Chart
            </button>
          </div>
        </div>

        {isWait ? (
          <p className="mt-2 text-[11px] text-slate-400">
            {card.setupTag || "Retest watch"} — confirm ke baad promote
          </p>
        ) : (
          <>
            <div className="mt-2.5 grid grid-cols-5 gap-1 text-center font-mono text-[10px] sm:text-xs bg-black/35 rounded-lg p-2 border border-slate-800/80">
              <div>
                <div className="text-slate-500 text-[9px]">Entry</div>
                <div className="font-bold text-white">
                  {card.entryPrice > 0 ? card.entryPrice.toFixed(1) : "--"}
                </div>
              </div>
              <div>
                <div className="text-rose-400 text-[9px]">SL</div>
                <div className="font-bold text-rose-400">
                  {card.stopLoss > 0 ? card.stopLoss.toFixed(1) : "--"}
                </div>
              </div>
              <div>
                <div className="text-emerald-400 text-[9px]">T1</div>
                <div className="font-bold text-emerald-400">
                  {card.target1 > 0 ? card.target1.toFixed(1) : "--"}
                </div>
              </div>
              <div>
                <div className="text-emerald-400 text-[9px]">T2</div>
                <div className="font-bold text-emerald-400">
                  {card.target2 > 0 ? card.target2.toFixed(1) : "--"}
                </div>
              </div>
              <div>
                <div className="text-emerald-300 text-[9px]">T3</div>
                <div className="font-bold text-emerald-300">
                  {card.target3 > 0 ? card.target3.toFixed(1) : "--"}
                </div>
              </div>
            </div>
            {card.entryPrice > 0 && card.entryPrice < 500 && (
              <div className="mt-1 text-[9px] text-cyan-400/90 font-semibold tracking-wide">
                ATM option premium · SL/T on premium
              </div>
            )}
          </>
        )}
        {card.setupTag && !isWait && (
          <div className="mt-1.5 text-[10px] text-slate-500 font-medium">
            {card.setupTag}
          </div>
        )}
      </div>
    );
  };

  const SetupColumn = ({
    title,
    side,
    list,
  }: {
    title: string;
    side: "CE" | "PE";
    list: ActionableTradeSetup[];
  }) => (
    <div
      className={`rounded-2xl p-3 sm:p-4 space-y-2.5 ${
        side === "CE" ? "sp-card-bull" : "sp-card-bear"
      }`}
    >
      <div className="flex items-center justify-between pb-2 border-b border-slate-800/60">
        <div className="flex items-center gap-2">
          <span
            className={`w-6 h-6 rounded-full text-[10px] font-black flex items-center justify-center border ${
              side === "CE"
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                : "bg-rose-500/15 text-rose-300 border-rose-500/40"
            }`}
          >
            {side}
          </span>
          <span className="text-xs sm:text-sm font-black uppercase tracking-wide text-white">
            {title}
          </span>
        </div>
        <span className="text-[10px] font-mono text-slate-500">
          {list.length ? `${list.length} setups` : "watching"}
        </span>
      </div>
      {list.length === 0 ? (
        <div className="text-xs text-slate-600 py-8 text-center border border-dashed border-slate-800 rounded-xl">
          Waiting for confirmed setups…
        </div>
      ) : (
        list.map((c, i) => renderSetupCard(c, i, side))
      )}
    </div>
  );

  return (
    <div className="px-2 sm:px-3 md:px-4 py-3 md:py-5 space-y-5 md:space-y-6 select-none max-w-[1400px] mx-auto">
      {/* Header — high-visibility redesign banner */}
      <div
        className="relative overflow-hidden rounded-2xl border border-emerald-500/30 px-4 py-3 md:px-5 md:py-4"
        style={{
          background:
            "linear-gradient(135deg, rgba(16,185,129,0.15) 0%, rgba(8,12,22,0.95) 45%, rgba(244,63,94,0.08) 100%)",
          boxShadow: "0 0 40px -12px rgba(16,185,129,0.35)",
        }}
      >
        <div className="flex items-center justify-between gap-3 relative z-10">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_10px_#10b981]" />
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300/90">
                Live terminal
              </span>
            </div>
            <Link
              to="/order-flow"
              className="mb-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
            >
              Order Flow →
            </Link>
            <h1 className="text-lg md:text-2xl font-black uppercase tracking-[0.14em] text-white">
              Market Movers
            </h1>
            <p className="text-[11px] text-slate-400 mt-1">
              F&amp;O stocks · option premium · index options
            </p>
          </div>
          <span className="text-[10px] md:text-xs font-mono font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 rounded-full shrink-0">
            {TRACKED_STOCKS.length} stocks
          </span>
        </div>
      </div>

      {/* ===== 1. TOP GAINERS / LOSERS ===== */}
      <section>
        <div className="md:hidden mb-2 grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveMoverTab("GAINERS")}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeMoverTab === "GAINERS"
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : "text-slate-500"
            }`}
          >
            Top Gainers
          </button>
          <button
            type="button"
            onClick={() => setActiveMoverTab("LOSERS")}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeMoverTab === "LOSERS"
                ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                : "text-slate-500"
            }`}
          >
            Top Losers
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
          <div
            className={`sp-card-bull overflow-hidden p-3 md:p-4 ${
              activeMoverTab === "GAINERS" ? "block" : "hidden md:block"
            }`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800/70 mb-3">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 text-[10px] font-black flex items-center justify-center">
                  GA
                </span>
                <span className="text-xs md:text-sm font-black uppercase tracking-wider text-white">
                  Top Gainers
                </span>
              </div>
              <span className="text-[11px] font-mono font-bold text-emerald-400">
                {topGainers.length || 0} active
              </span>
            </div>
            {renderMoverRows(topGainers, maxGainerPct, "up")}
          </div>

          <div
            className={`sp-card-bear overflow-hidden p-3 md:p-4 ${
              activeMoverTab === "LOSERS" ? "block" : "hidden md:block"
            }`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800/70 mb-3">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/35 text-[10px] font-black flex items-center justify-center">
                  LO
                </span>
                <span className="text-xs md:text-sm font-black uppercase tracking-wider text-white">
                  Top Losers
                </span>
              </div>
              <span className="text-[11px] font-mono font-bold text-rose-400">
                {topLosers.length || 0} active
              </span>
            </div>
            {renderMoverRows(topLosers, maxLoserPct, "down")}
          </div>
        </div>
      </section>

      {/* ===== 2. STOCK INSTITUTIONAL ===== */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <h2 className="sp-section-title text-base md:text-lg font-black uppercase tracking-[0.1em] text-white">
                Institutional Inflow &amp; Outflow
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Stock F&amp;O · ATM option premium Entry/SL/Targets · slots 1–2 confirm · #3 retest
            </p>
          </div>
        </div>

        <div className="md:hidden grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveInstTab("INFLOW")}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeInstTab === "INFLOW"
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : "text-slate-500"
            }`}
          >
            Inflow (CE)
          </button>
          <button
            type="button"
            onClick={() => setActiveInstTab("OUTFLOW")}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeInstTab === "OUTFLOW"
                ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                : "text-slate-500"
            }`}
          >
            Outflow (PE)
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
          <div className={activeInstTab === "INFLOW" ? "block" : "hidden md:block"}>
            <SetupColumn
              title="Stock Inflow · Buy CE"
              side="CE"
              list={institutionalSetups.inflow}
            />
          </div>
          <div className={activeInstTab === "OUTFLOW" ? "block" : "hidden md:block"}>
            <SetupColumn
              title="Stock Outflow · Buy PE"
              side="PE"
              list={institutionalSetups.outflow}
            />
          </div>
        </div>
      </section>

      {/* ===== 3. INDEX OPTIONS (NEW) ===== */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
              <h2 className="sp-section-title text-base md:text-lg font-black uppercase tracking-[0.1em] text-cyan-100">
                Index Options
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              NIFTY (lot 65) · BANKNIFTY (lot 30) · SENSEX (lot 20) — ATM option PREMIUM only
            </p>
          </div>
        </div>

        <div className="md:hidden grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/80 border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveIndexTab("CE")}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeIndexTab === "CE"
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : "text-slate-500"
            }`}
          >
            Index CE
          </button>
          <button
            type="button"
            onClick={() => setActiveIndexTab("PE")}
            className={`py-2 text-xs font-black uppercase rounded-lg ${
              activeIndexTab === "PE"
                ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                : "text-slate-500"
            }`}
          >
            Index PE
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
          <div className={activeIndexTab === "CE" ? "block" : "hidden md:block"}>
            <SetupColumn
              title="Index CE · Buy Call"
              side="CE"
              list={indexOptionSetups.inflow}
            />
          </div>
          <div className={activeIndexTab === "PE" ? "block" : "hidden md:block"}>
            <SetupColumn
              title="Index PE · Buy Put"
              side="PE"
              list={indexOptionSetups.outflow}
            />
          </div>
        </div>
      </section>
    </div>
  );
};

export default IntradayBooster;
