import React, { useMemo, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, BarChart3, Search, Wifi } from 'lucide-react';
import { INITIAL_SECTORS_DATA } from '../data/sectorsData';
import { useMarketStore } from '../store/useMarketStore';

const number = (value?: number) => typeof value === 'number' && Number.isFinite(value)
  ? value.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '--';
const percent = (value?: number) => typeof value === 'number' && Number.isFinite(value)
  ? `${value > 0 ? '+' : ''}${value.toFixed(2)}%` : '--';

type MarketStock = {
  symbol: string;
  name: string;
  sector: string;
  ltp?: number;
  changePct?: number;
  volume?: number;
};

const StockTile: React.FC<{ stock: MarketStock; negative?: boolean; focused: boolean; onClick: () => void }> = ({ stock, negative, focused, onClick }) => {
  const change = stock.changePct;
  const positive = typeof change === 'number' && change > 0;
  const color = typeof change !== 'number' ? 'text-slate-400' : positive ? 'text-emerald-300' : change < 0 ? 'text-rose-300' : 'text-slate-300';
  const bar = Math.min(100, Math.max(5, Math.abs(change || 0) * 12));
  return (
    <button onClick={onClick} className={`relative min-w-0 overflow-hidden rounded-lg border bg-[#080f19] p-2 text-left transition hover:-translate-y-0.5 ${focused ? 'border-cyan-400 ring-1 ring-cyan-400/30' : negative ? 'border-rose-950 hover:border-rose-700' : 'border-emerald-950 hover:border-emerald-700'}`}>
      <div className={`absolute bottom-0 ${negative ? 'right-0 bg-rose-500/20' : 'left-0 bg-emerald-500/20'} h-1`} style={{ width: `${bar}%` }} />
      <div className="flex items-center justify-between gap-1"><span className="truncate text-[10px] font-extrabold tracking-wide text-slate-100">{stock.symbol}</span><span className={`shrink-0 font-mono text-[10px] font-bold ${color}`}>{percent(change)}</span></div>
      <div className="mt-1 flex items-center justify-between gap-1"><span className="truncate text-[9px] text-slate-500">{stock.sector}</span><span className="font-mono text-[10px] text-slate-300">{number(stock.ltp)}</span></div>
      <div className={`mt-1 h-1 overflow-hidden rounded-full ${negative ? 'bg-rose-950' : 'bg-emerald-950'}`}><div className={`h-full ${negative ? 'bg-rose-500' : 'bg-emerald-400'}`} style={{ width: `${bar}%` }} /></div>
    </button>
  );
};

const FlowGraphic: React.FC<{ breadth: number }> = ({ breadth }) => (
  <svg viewBox="0 0 420 360" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
    <defs>
      <pattern id="marketFlowGrid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="#1e3549" strokeWidth=".7" /></pattern>
      <linearGradient id="marketFlowGreen"><stop stopColor="#064e3b" stopOpacity=".08"/><stop offset="1" stopColor="#34d399" stopOpacity=".9"/></linearGradient>
      <linearGradient id="marketFlowRed"><stop stopColor="#7f1d1d" stopOpacity=".08"/><stop offset="1" stopColor="#fb7185" stopOpacity=".85"/></linearGradient>
    </defs>
    <rect width="420" height="360" fill="url(#marketFlowGrid)" />
    {Array.from({ length: 26 }, (_, i) => {
      const y = 18 + i * 13;
      const drift = Math.sin(i * 1.65) * 30 + (breadth - 50) * 1.2;
      const d = `M0 ${y} C85 ${y - 15} 120 ${y + drift} 205 ${y + drift * .4} S325 ${y - drift} 420 ${y + drift * .2}`;
      return <path key={i} d={d} fill="none" stroke={i % 4 === 0 ? 'url(#marketFlowRed)' : 'url(#marketFlowGreen)'} strokeWidth={i % 3 === 0 ? 1.6 : .9} opacity={.45 + (i % 5) * .1} />;
    })}
    <path d="M0 180 C95 150 125 220 210 180 S330 155 420 190" fill="none" stroke="#38bdf8" strokeWidth="1.4" opacity=".75" />
    <line x1="210" y1="0" x2="210" y2="360" stroke="#64748b" strokeDasharray="4 5" opacity=".6" />
  </svg>
);

/**
 * New Market tab design panel. Uses the existing Upstox quote store and stock universe.
 * Add this component inside StocksTab; no new API or dummy market prices are introduced.
 */
export const MarketFlowView: React.FC = () => {
  const quotes = useMarketStore(state => state.quotes);
  const focus = useMarketStore(state => state.focus);
  const setFocus = useMarketStore(state => state.setFocus);
  const openChart = useMarketStore(state => state.openChart);
  const connectionStatus = useMarketStore(state => state.connectionStatus);
  const [search, setSearch] = useState('');
  const [universe, setUniverse] = useState('ALL STOCKS');

  const stocks = useMemo<MarketStock[]>(() => INITIAL_SECTORS_DATA.flatMap(sector =>
    sector.stocks.map(stock => {
      const quote = quotes[stock.symbol];
      return { symbol: stock.symbol, name: stock.name, sector: sector.name, ltp: quote?.ltp, changePct: quote?.changePct, volume: quote?.volume };
    })
  ), [quotes]);

  const filtered = useMemo(() => stocks.filter(stock => {
    const matchesSearch = !search || `${stock.symbol} ${stock.name} ${stock.sector}`.toLowerCase().includes(search.toLowerCase());
    const matchesUniverse = universe === 'ALL STOCKS' || (universe === 'BANKS' ? /BANK/i.test(stock.sector) : universe === 'IT' ? stock.sector === 'IT' : universe === 'AUTO' ? stock.sector === 'AUTO' : true);
    return matchesSearch && matchesUniverse;
  }), [stocks, search, universe]);

  const live = filtered.filter(stock => typeof stock.ltp === 'number' && stock.ltp > 0);
  const gainers = [...live].filter(stock => (stock.changePct ?? 0) > 0).sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0)).slice(0, 18);
  const losers = [...live].filter(stock => (stock.changePct ?? 0) < 0).sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0)).slice(0, 18);
  const advancers = live.filter(stock => (stock.changePct ?? 0) > 0).length;
  const decliners = live.filter(stock => (stock.changePct ?? 0) < 0).length;
  const breadth = advancers + decliners ? Math.round(advancers / (advancers + decliners) * 100) : 50;
  const active = [...live].sort((a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0)).slice(0, 10);
  const isConnected = connectionStatus === 'connected';

  const selectStock = (stock: MarketStock) => {
    setFocus(stock.symbol);
    openChart({ name: stock.name, symbol: stock.symbol });
  };

  return (
    <div className="space-y-3 text-slate-200">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#20384d] bg-[#07111d] p-3">
        <div className="flex items-center gap-3"><div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300"><Activity size={18}/></div><div><h2 className="text-xs font-black tracking-[.18em] text-white">MARKET FLOW TERMINAL</h2><p className="mt-0.5 text-[9px] tracking-[.16em] text-slate-500">LIVE BREADTH · MOMENTUM · MARKET ROTATION</p></div></div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[9px] font-bold ${isConnected ? 'border-emerald-700/60 text-emerald-300' : 'border-amber-700/60 text-amber-300'}`}><Wifi size={11}/>{isConnected ? 'LIVE FEED' : connectionStatus.toUpperCase()}</span>
          <select value={universe} onChange={event => setUniverse(event.target.value)} className="rounded-md border border-slate-700 bg-[#0b1725] px-2 py-1.5 text-[10px] font-bold text-slate-200 outline-none"><option>ALL STOCKS</option><option>BANKS</option><option>IT</option><option>AUTO</option></select>
          <label className="relative"><Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500"/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search symbol" className="w-36 rounded-md border border-slate-700 bg-[#0b1725] py-1.5 pl-7 pr-2 text-[10px] text-white outline-none focus:border-cyan-500"/></label>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[{ label: 'ADVANCING', value: live.length ? advancers : '--', color: 'text-emerald-300', icon: <ArrowUpRight size={15}/> }, { label: 'DECLINING', value: live.length ? decliners : '--', color: 'text-rose-300', icon: <ArrowDownRight size={15}/> }, { label: 'MARKET BREADTH', value: live.length ? `${breadth}%` : '--', color: 'text-cyan-300', icon: <BarChart3 size={15}/> }, { label: 'LIVE SYMBOLS', value: live.length || '--', color: 'text-white', icon: <Activity size={15}/> }].map(item => (
          <div key={item.label} className="rounded-lg border border-[#20384d] bg-[#091522] px-3 py-2.5"><div className="flex items-center justify-between text-[9px] font-bold tracking-[.14em] text-slate-500"><span>{item.label}</span><span className={item.color}>{item.icon}</span></div><div className={`mt-1 font-mono text-2xl font-black ${item.color}`}>{item.value}</div></div>
        ))}
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-[minmax(230px,1fr)_minmax(0,1.7fr)]">
        <section className="overflow-hidden rounded-xl border border-[#20384d] bg-[#050c15]"><div className="flex items-center justify-between border-b border-slate-800 px-3 py-2"><div><h3 className="text-[10px] font-black tracking-widest text-slate-100">MARKET PRESSURE MAP</h3><p className="text-[9px] text-slate-500">Visual breadth representation</p></div><span className="rounded bg-emerald-950/60 px-2 py-1 text-[9px] text-emerald-300">BUY {live.length ? `${breadth}%` : '--'}</span></div><div className="relative h-[310px]"><FlowGraphic breadth={breadth}/><span className="absolute bottom-2 right-2 rounded bg-black/60 px-2 py-1 text-[9px] text-rose-300">SELL {live.length ? `${100 - breadth}%` : '--'}</span></div></section>
        <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
          <section className="min-w-0 overflow-hidden rounded-xl border border-emerald-900/70 bg-[#07120f]"><div className="flex items-center justify-between border-b border-emerald-900/60 px-3 py-2"><div><h3 className="text-[10px] font-black tracking-widest text-emerald-300">TOP GAINERS</h3><p className="text-[9px] text-slate-500">Positive momentum</p></div><ArrowUpRight size={15} className="text-emerald-400"/></div><div className="grid grid-cols-2 gap-1.5 p-2">{gainers.length ? gainers.map(stock => <StockTile key={stock.symbol} stock={stock} focused={focus === stock.symbol} onClick={() => selectStock(stock)}/>) : <p className="col-span-2 py-12 text-center text-[10px] text-slate-500">No live positive ticks yet</p>}</div></section>
          <section className="min-w-0 overflow-hidden rounded-xl border border-rose-900/70 bg-[#160b11]"><div className="flex items-center justify-between border-b border-rose-900/60 px-3 py-2"><div><h3 className="text-[10px] font-black tracking-widest text-rose-300">TOP LOSERS</h3><p className="text-[9px] text-slate-500">Negative momentum</p></div><ArrowDownRight size={15} className="text-rose-400"/></div><div className="grid grid-cols-2 gap-1.5 p-2">{losers.length ? losers.map(stock => <StockTile key={stock.symbol} stock={stock} negative focused={focus === stock.symbol} onClick={() => selectStock(stock)}/>) : <p className="col-span-2 py-12 text-center text-[10px] text-slate-500">No live negative ticks yet</p>}</div></section>
        </div>
      </div>

      <section className="overflow-hidden rounded-xl border border-[#20384d] bg-[#08121e]"><div className="flex items-center justify-between border-b border-slate-800 px-3 py-2"><div><h3 className="text-[10px] font-black tracking-widest text-white">MOST ACTIVE MOVERS</h3><p className="text-[9px] text-slate-500">Largest absolute percentage moves in current live universe</p></div><span className="text-[9px] text-slate-500">Select a tile to open chart</span></div><div className="grid grid-cols-2 gap-1.5 p-2 sm:grid-cols-3 lg:grid-cols-5">{active.map(stock => <StockTile key={stock.symbol} stock={stock} negative={(stock.changePct ?? 0) < 0} focused={focus === stock.symbol} onClick={() => selectStock(stock)}/>)}</div></section>
      <p className="px-1 text-[9px] text-slate-600">Prices and percentage changes are read from your existing Upstox live quote store. No dummy prices are generated.</p>
    </div>
  );
};

export default MarketFlowView;
