import React, { useEffect, useMemo, useState } from 'react';
import { ActionableTradeSetup, getStoredJournal, clearStoredJournal } from '../services/signalEngine';
import { useMarketStore } from '../store/useMarketStore';

interface StockJournalProps {
  onClose?: () => void;
}

export const StockJournal: React.FC<StockJournalProps> = ({ onClose }) => {
  const [filter, setFilter] = useState<'ALL' | 'CE' | 'PE' | 'TRIGGERED' | 'TARGET_HIT'>('ALL');
  const [records, setRecords] = useState<ActionableTradeSetup[]>(() => getStoredJournal());
  const openChart = useMarketStore((state) => state.openChart);
  const setFocus = useMarketStore((state) => state.setFocus);

  useEffect(() => {
    const id = window.setInterval(() => {
      setRecords(getStoredJournal());
    }, 3000);
    return () => window.clearInterval(id);
  }, []);

  const handleClear = () => {
    if (window.confirm("Are you sure you want to clear today's Stock Journal?")) {
      clearStoredJournal();
      setRecords([]);
    }
  };

  const stats = useMemo(() => {
    const total = records.length;
    const ceCount = records.filter((r) => r.type === 'CE').length;
    const peCount = records.filter((r) => r.type === 'PE').length;
    const triggered = records.filter((r) => r.stage === 'TRIGGERED' || r.stage === 'TARGET_HIT').length;
    const targetHits = records.filter((r) => r.stage === 'TARGET_HIT').length;
    const winRate = triggered > 0 ? Math.round((targetHits / triggered) * 100) : 0;
    return { total, ceCount, peCount, triggered, targetHits, winRate };
  }, [records]);

  const filteredRecords = useMemo(() => {
    if (filter === 'ALL') return records;
    if (filter === 'CE') return records.filter((r) => r.type === 'CE');
    if (filter === 'PE') return records.filter((r) => r.type === 'PE');
    if (filter === 'TRIGGERED') return records.filter((r) => r.stage === 'TRIGGERED');
    if (filter === 'TARGET_HIT') return records.filter((r) => r.stage === 'TARGET_HIT');
    return records;
  }, [records, filter]);

  return (
    <div className="bg-[#0b1220] border border-gray-800 rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
      {/* Header */}
      <div className="p-4 sm:p-5 bg-[#0e1628] border-b border-gray-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" />
          <div>
            <h2 className="text-base sm:text-lg font-black uppercase tracking-wider text-white">
              INSTITUTIONAL STOCK JOURNAL
            </h2>
            <p className="text-xs text-gray-400 font-medium">
              Daily automated log with exact setup trigger time (@Time) &amp; Target/SL completion time.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {records.length > 0 && (
            <button
              onClick={handleClear}
              className="text-[11px] text-gray-400 hover:text-rose-400 font-semibold px-2.5 py-1 rounded-lg border border-gray-800 hover:border-rose-500/40 transition-all"
            >
              Clear Log
            </button>
          )}
          {onClose && (
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-gray-800 hover:bg-gray-700 text-gray-300 flex items-center justify-center font-bold text-sm"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 sm:p-4 bg-[#0a0f1c] border-b border-gray-800/80">
        <div className="bg-[#10192d] p-3 rounded-2xl border border-gray-800/80">
          <span className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">
            Total Setups Logged
          </span>
          <div className="text-xl font-black font-mono text-white mt-1">
            {stats.total}
          </div>
        </div>

        <div className="bg-[#10192d] p-3 rounded-2xl border border-gray-800/80">
          <span className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider">
            CE Inflows vs PE Outflows
          </span>
          <div className="text-xl font-black font-mono text-white mt-1 flex items-center gap-2">
            <span className="text-emerald-400">{stats.ceCount} CE</span>
            <span className="text-gray-600">/</span>
            <span className="text-rose-400">{stats.peCount} PE</span>
          </div>
        </div>

        <div className="bg-[#10192d] p-3 rounded-2xl border border-gray-800/80">
          <span className="text-[10px] text-blue-400 font-bold uppercase tracking-wider">
            Active / Triggered
          </span>
          <div className="text-xl font-black font-mono text-blue-300 mt-1">
            {stats.triggered}
          </div>
        </div>

        <div className="bg-[#10192d] p-3 rounded-2xl border border-gray-800/80">
          <span className="text-[10px] text-amber-400 font-bold uppercase tracking-wider">
            Target Completion Rate
          </span>
          <div className="text-xl font-black font-mono text-amber-300 mt-1">
            {stats.winRate > 0 ? `${stats.winRate}%` : 'Evaluating'}
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="px-4 py-2.5 bg-[#0e1628] border-b border-gray-800/70 flex gap-2 overflow-x-auto scrollbar-none">
        {(['ALL', 'CE', 'PE', 'TRIGGERED', 'TARGET_HIT'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setFilter(tab)}
            className={`px-3 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
              filter === tab
                ? 'bg-blue-600 text-white shadow'
                : 'text-gray-400 hover:text-white bg-[#0a101f] border border-gray-800'
            }`}
          >
            {tab === 'ALL'
              ? `All (${records.length})`
              : tab === 'CE'
              ? `Inflows CE (${stats.ceCount})`
              : tab === 'PE'
              ? `Outflows PE (${stats.peCount})`
              : tab === 'TRIGGERED'
              ? 'Triggered Active'
              : 'Target Completed'}
          </button>
        ))}
      </div>

      {/* Journal Table / List */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
        {filteredRecords.length === 0 ? (
          <div className="text-center py-12 text-gray-500 text-xs">
            No trade setups recorded in journal for this filter yet.
          </div>
        ) : (
          filteredRecords.map((trade) => {
            const isCE = trade.type === 'CE';
            const rrLabel =
              trade.currentRR >= 0
                ? `@ Running · 1:${trade.currentRR.toFixed(1)}`
                : `@ Running · ${trade.currentRR.toFixed(1)}R`;
            return (
              <div
                key={trade.id}
                className="bg-[#0e1628] border border-gray-800/80 hover:border-gray-700 rounded-2xl p-3.5 transition-all shadow flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                {/* Left info */}
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-black tracking-wider ${
                        isCE
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                          : 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                      }`}
                    >
                      {trade.type === 'CE' ? 'INFLOW (BUY CE)' : 'OUTFLOW (BUY PE)'}
                    </span>
                    <span className="text-sm font-black text-white font-mono">
                      {trade.symbol}
                    </span>
                    <span className="text-[10px] text-amber-300 font-mono px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-bold">
                      {trade.timestamp}
                    </span>
                    {trade.stage === 'TRIGGERED' && (
                      <span className="text-[10px] text-blue-300 font-mono px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 font-bold">
                        @ Running
                      </span>
                    )}
                    {trade.completedAt && (
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold ${
                          trade.stage === 'TARGET_HIT'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                        }`}
                      >
                        {trade.stage === 'TARGET_HIT' ? '✓ Hit' : '✗ SL'} @ {trade.completedAt}
                      </span>
                    )}
                    <span className="text-[10px] text-gray-400 bg-gray-800/70 px-2 py-0.5 rounded">
                      {trade.setupTag}
                    </span>
                  </div>

                  <div className="text-xs text-gray-400 flex flex-wrap items-center gap-3 font-mono pt-1">
                    <span>Entry: <strong className="text-white">{trade.entryPrice.toFixed(2)}</strong></span>
                    <span>SL: <strong className="text-rose-400">{trade.stopLoss.toFixed(2)}</strong></span>
                    <span>T1 (1:1): <strong className="text-emerald-300">{trade.target1.toFixed(2)}</strong></span>
                    <span>T2 (1:2): <strong className="text-emerald-400">{trade.target2.toFixed(2)}</strong></span>
                    <span>T3 (1:3): <strong className="text-emerald-500">{trade.target3.toFixed(2)}</strong></span>
                  </div>
                </div>

                {/* Right Action / Status */}
                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <div className="text-right">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        trade.stage === 'TARGET_HIT'
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                          : trade.stage === 'SL_HIT'
                          ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                          : trade.stage === 'TRIGGERED'
                          ? 'bg-blue-500/20 text-blue-400 border border-blue-500/40'
                          : 'bg-gray-800 text-gray-400'
                      }`}
                    >
                      {trade.stage === 'TRIGGERED'
                        ? rrLabel
                        : trade.stage === 'TARGET_HIT'
                        ? `TARGET HIT ${trade.completedAt ? `@ ${trade.completedAt}` : ''}`
                        : trade.stage === 'SL_HIT'
                        ? `SL HIT ${trade.completedAt ? `@ ${trade.completedAt}` : ''}`
                        : 'RETESTING'}
                    </span>
                  </div>

                  <button
                    onClick={() => {
                      setFocus(trade.symbol);
                      openChart({
                        name: trade.symbol,
                        symbol: trade.symbol,
                        exchange: 'NSE',
                      });
                    }}
                    className="px-2.5 py-1 rounded-xl bg-blue-600/30 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 text-xs font-bold transition-all shadow"
                  >
                    Chart →
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};