// src/pages/intraday/StrategyInspectorModal.tsx
import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  TrendingUp,
  TrendingDown,
  Cpu,
  ShieldCheck,
  Newspaper,
  Sparkles,
  BarChart2,
} from 'lucide-react';
import { useMarketStore } from '../../store/useMarketStore';
import { signalEngine } from '../../services/signalEngine';
import { upstoxFeed } from '../../services/upstoxFeed';
import { runAiTradingDesk } from '../../ai-agents/agentDeskCoordinator';
import type { MasterTradeSetup } from '../../strategies/masterSetupEngine';
import { StockLogoBadge } from '../../components/common/StockLogoBadge';

interface StrategyInspectorModalProps {
  symbol: string;
  name?: string;
  setup?: MasterTradeSetup | null;
  onClose: () => void;
  onOpenChart: (symbol: string, name?: string) => void;
}

type InspectorTab = 'VERDICT' | 'EVOLVE' | 'STRATEGIES';

export const StrategyInspectorModal: React.FC<StrategyInspectorModalProps> = ({
  symbol,
  name,
  setup,
  onClose,
  onOpenChart,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('VERDICT');
  const [seedTick, setSeedTick] = useState(0);
  const quotes = useMarketStore((s) => s.quotes);
  const sym = symbol.toUpperCase().trim();
  const quote = quotes[sym] || null;

  useEffect(() => {
    let alive = true;
    void signalEngine.seedSymbol(sym).then(() => {
      if (alive) setSeedTick((v) => v + 1);
    });
    return () => {
      alive = false;
    };
  }, [sym]);

  const report = useMemo(() => {
    void seedTick;
    const candles = signalEngine.getCandles(sym);
    const liveAtm = upstoxFeed.getAtmPremium(sym);
    return runAiTradingDesk({
      symbol: sym,
      quotes,
      candles,
      liveAtm,
      mode: 'intraday',
      tfMin: 5,
      exitMode: 'rr2',
    });
  }, [sym, quotes, seedTick]);

  const { judge, scanner, flow, news, evolve, backtest, committee, optionPlan, risk } = report;
  const isCE = judge.actionSide === 'CE' || (judge.actionSide === 'NONE' && optionPlan.side === 'CE');
  const isSkip = judge.verdict === 'SKIP';

  const verdictBadgeClass = isSkip
    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
    : isCE
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
      : 'bg-rose-500/20 text-rose-300 border-rose-500/45';

  const ranked = scanner.selection.rankedReports;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#080d16] border border-slate-800 rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 bg-[#0b1220] border-b border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <StockLogoBadge symbol={sym} />
              <h2 className="text-base sm:text-lg font-black tracking-wide text-white uppercase">
                {sym}
              </h2>
              {name && name !== sym && (
                <span className="text-xs text-slate-400 truncate max-w-[180px]">{name}</span>
              )}
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black border ${verdictBadgeClass}`}>
                {judge.headline}
              </span>
              <span className="text-[11px] font-mono font-bold text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 px-2 py-0.5 rounded-full">
                {judge.confidencePct}% Conf
              </span>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-300">
              <span>
                Spot: <b className="text-white">₹{quote?.ltp ? quote.ltp.toFixed(2) : '--'}</b>{' '}
                <b className={(quote?.changePct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  ({(quote?.changePct ?? 0) >= 0 ? '+' : ''}
                  {(quote?.changePct ?? 0).toFixed(2)}%)
                </b>
              </span>
              <span className="text-slate-600">|</span>
              <span className="text-emerald-300 font-semibold">
                ★ Auto-Picked: {evolve.baseStrategy} ({evolve.activeVersion})
              </span>
              <span className="text-slate-600">|</span>
              <span className="text-slate-400">
                {scanner.passedCount}/{scanner.totalTested} Strategies Passed
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenChart(sym, name)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <BarChart2 size={13} />
              <span>Chart</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
              aria-label="Close"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="px-4 py-2 bg-[#0a101d] border-b border-slate-800/80 flex gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('VERDICT')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'VERDICT'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-white bg-slate-900/70 border border-slate-800'
            }`}
          >
            <Cpu size={13} />
            <span>AI Verdict &amp; Option Plan</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('EVOLVE')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'EVOLVE'
                ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-white bg-slate-900/70 border border-slate-800'
            }`}
          >
            <Sparkles size={13} />
            <span>Self-Improvement ({evolve.activeVersion})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('STRATEGIES')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'STRATEGIES'
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-white bg-slate-900/70 border border-slate-800'
            }`}
          >
            <ShieldCheck size={13} />
            <span>39 Strategies ({scanner.passedCount} Pass / {scanner.failedCount} Fail)</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {activeTab === 'VERDICT' && (
            <>
              {/* Option Buying Plan Card */}
              <div
                className={`rounded-xl border p-3.5 ${
                  optionPlan.side === 'CE'
                    ? 'bg-emerald-950/20 border-emerald-500/35'
                    : 'bg-rose-950/20 border-rose-500/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap mb-2.5">
                  <div className="flex items-center gap-2">
                    {optionPlan.side === 'CE' ? (
                      <TrendingUp size={16} className="text-emerald-400" />
                    ) : (
                      <TrendingDown size={16} className="text-rose-400" />
                    )}
                    <span className="text-sm font-black text-white">
                      BUY {optionPlan.contractLabel}
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-black/40 text-cyan-300 border border-cyan-500/30">
                      {optionPlan.isLivePremium ? 'Live ATM Premium' : 'Delta-Est ATM Premium'}
                    </span>
                  </div>
                  <span className="text-xs font-mono font-bold text-slate-300">
                    {risk.ruleLabel}
                  </span>
                </div>

                <div className="grid grid-cols-5 gap-1.5 text-center font-mono bg-black/40 rounded-lg p-2.5 border border-slate-800">
                  <div>
                    <div className="text-[10px] text-slate-400">Entry</div>
                    <div className="text-sm font-black text-white">
                      ₹{(setup?.entryPrice || optionPlan.entryPremium).toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-rose-400">SL</div>
                    <div className="text-sm font-black text-rose-400">
                      ₹{(setup?.stopLoss || optionPlan.stopLossPremium).toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-400">T1 (1.2R)</div>
                    <div className="text-sm font-black text-emerald-400">
                      ₹{(setup?.target1 || optionPlan.target1Premium).toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-400">T2 (2.2R)</div>
                    <div className="text-sm font-black text-emerald-400">
                      ₹{(setup?.target2 || optionPlan.target2Premium).toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-300">T3 (3.2R)</div>
                    <div className="text-sm font-black text-emerald-300">
                      ₹{(setup?.target3 || optionPlan.target3Premium).toFixed(1)}
                    </div>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>
                    Capital: <b className="text-white">₹{risk.capitalRequiredInr.toLocaleString('en-IN')}</b> ({risk.capitalPct}%) · Max Risk: <b className="text-rose-300">₹{risk.maxLossInr.toLocaleString('en-IN')}</b>
                  </span>
                  <span className="text-cyan-300 font-semibold">{risk.trailingAdvice}</span>
                </div>
              </div>

              {/* Bull vs Bear Committee Debate */}
              <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-wider text-white">
                    Argon Committee Debate (BUY CE vs BUY PE)
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-300">
                    {committee.scoreLabel}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="bg-emerald-950/20 border border-emerald-500/25 rounded-lg p-2.5 space-y-1">
                    <div className="font-bold text-emerald-400">
                      Bull Case (BUY CE) — {committee.bullVotes} Votes
                    </div>
                    {committee.bullPoints.length === 0 ? (
                      <div className="text-slate-500 text-[11px]">No bullish arguments strong enough</div>
                    ) : (
                      committee.bullPoints.map((pt, i) => (
                        <div key={i} className="text-[11px] text-slate-300">
                          • {pt}
                        </div>
                      ))
                    )}
                  </div>
                  <div className="bg-rose-950/20 border border-rose-500/25 rounded-lg p-2.5 space-y-1">
                    <div className="font-bold text-rose-400">
                      Bear Case (BUY PE) — {committee.bearVotes} Votes
                    </div>
                    {committee.bearPoints.length === 0 ? (
                      <div className="text-slate-500 text-[11px]">No bearish arguments strong enough</div>
                    ) : (
                      committee.bearPoints.map((pt, i) => (
                        <div key={i} className="text-[11px] text-slate-300">
                          • {pt}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Order Flow & News Agent */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3 space-y-1">
                  <div className="text-[11px] font-black uppercase tracking-wider text-cyan-300">
                    Order Flow &amp; Regime Agent
                  </div>
                  <div className="text-xs font-semibold text-white">{scanner.regime}</div>
                  <div className="text-[11px] text-slate-400">{flow.summary}</div>
                </div>
                <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1">
                      <Newspaper size={12} /> News &amp; Events Agent
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">
                      {news.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300">{news.summary}</div>
                </div>
              </div>

              {/* Self-Learning Note */}
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl px-3.5 py-2.5 text-[11px] text-slate-300">
                <b className="text-emerald-300">Judge &amp; Self-Learning:</b> {judge.selfLearningNote}
              </div>
            </>
          )}

          {activeTab === 'EVOLVE' && (
            <div className="space-y-3">
              <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3.5 space-y-1.5">
                <div className="text-xs font-black uppercase tracking-wider text-cyan-300">
                  Controlled 7-Step Self-Improvement Loop ({evolve.baseStrategy})
                </div>
                <div className="text-xs text-slate-200">
                  <b>Diagnosis:</b> {evolve.diagnosis}
                </div>
                <div className="text-xs text-slate-400">
                  <b>Hypothesis:</b> {evolve.hypothesis}
                </div>
              </div>

              <div className="bg-[#0d1526] border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2 border-b border-slate-800 text-xs font-bold text-white">
                  Experiment Table (Keep Only If Better Than v1.0)
                </div>
                {evolve.experiments.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">
                    Waiting for 25+ candles to run v1.0 → v2.1 experiments.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="bg-black/30 text-[10px] text-slate-400 uppercase">
                      <tr>
                        <th className="px-3 py-2">Ver</th>
                        <th className="px-3 py-2">Rule Change</th>
                        <th className="px-3 py-2 text-right">Trades</th>
                        <th className="px-3 py-2 text-right">Win%</th>
                        <th className="px-3 py-2 text-right">Net R</th>
                        <th className="px-3 py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {evolve.experiments.map((row) => (
                        <tr key={row.version}>
                          <td className="px-3 py-2 font-bold text-white">{row.version}</td>
                          <td className="px-3 py-2 font-sans text-slate-300">{row.change}</td>
                          <td className="px-3 py-2 text-right">{row.tradesCount}</td>
                          <td className="px-3 py-2 text-right">{row.winRate}%</td>
                          <td
                            className={`px-3 py-2 text-right font-bold ${
                              row.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {row.totalR >= 0 ? '+' : ''}
                            {row.totalR}R
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                row.status === 'PROMOTED'
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                  : row.status === 'BASELINE'
                                    ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                                    : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* 5 Robustness Gates */}
              <div className="bg-[#0d1526] border border-slate-800 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase text-white">
                    5-Gate Walk-Forward Robustness ({backtest.gatesPassed}/{backtest.gatesTotal})
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                      backtest.status === 'PASS'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {backtest.status}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {backtest.checks.map((c) => (
                    <div key={c.gate} className="flex items-center justify-between text-xs">
                      <span className={c.passed ? 'text-emerald-300' : 'text-rose-300'}>
                        {c.passed ? '✓' : '✗'} {c.gate}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">{c.detail}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'STRATEGIES' && (
            <div className="bg-[#0d1526] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-bold text-white">
                  All {ranked.length} Intraday Strategies Tested on {sym}
                </span>
                <span className="font-mono text-emerald-400">
                  {scanner.passedCount} Passed · {scanner.failedCount} Rejected
                </span>
              </div>
              {ranked.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Candle history loading — strategies evaluate automatically once 12+ bars arrive.
                </div>
              ) : (
                <div className="max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="bg-black/35 text-[10px] text-slate-400 uppercase sticky top-0">
                      <tr>
                        <th className="px-3 py-2">Strategy</th>
                        <th className="px-3 py-2 text-right">Trades</th>
                        <th className="px-3 py-2 text-right">Win%</th>
                        <th className="px-3 py-2 text-right">Net R</th>
                        <th className="px-3 py-2 text-right">WF</th>
                        <th className="px-3 py-2 text-right">Live / Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {ranked.map((r) => (
                        <tr
                          key={r.strategy}
                          className={r.strategy === evolve.baseStrategy ? 'bg-emerald-950/20' : ''}
                        >
                          <td className="px-3 py-2 font-sans font-semibold text-white">
                            {r.strategy === evolve.baseStrategy ? '★ ' : ''}
                            {r.strategy}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-300">{r.closedCount}</td>
                          <td className="px-3 py-2 text-right">{r.winRate}%</td>
                          <td
                            className={`px-3 py-2 text-right font-bold ${
                              r.totalR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {r.totalR >= 0 ? '+' : ''}
                            {r.totalR}R
                          </td>
                          <td className="px-3 py-2 text-right text-slate-400">
                            {r.walkForwardPassed}/{r.walkForwardTotal}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {r.latestActiveTrade ? (
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-black ${
                                  r.latestActiveTrade.side === 'CE'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-rose-500/20 text-rose-300'
                                }`}
                              >
                                BUY {r.latestActiveTrade.side}
                              </span>
                            ) : (
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  r.passed
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : 'bg-slate-800 text-slate-500'
                                }`}
                              >
                                {r.passed ? 'PASS' : 'FAIL'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};