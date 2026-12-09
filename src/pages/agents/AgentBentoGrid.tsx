// src/pages/agents/AgentBentoGrid.tsx
import React, { useMemo } from 'react';
import type { AiAgentsViewProps } from './AiAgentsPage';
import {
  AgentRadarSvg,
  CircularGateGaugeSvg,
  MiniHistogramBar,
  SparklineCurveSvg,
  StrategyMatrixGrid,
  UniverseNodeGraphSvg,
} from './AgentVisualWidgets';

interface AgentBentoGridProps {
  props: AiAgentsViewProps;
  isLight: boolean;
}

export const AgentBentoGrid: React.FC<AgentBentoGridProps> = ({ props, isLight }) => {
  const {
    selectedSymbol,
    report,
    syncStatus,
    doctorReport,
    timeline,
    riskProfile,
    onPaperFeedback,
    onRunSyncNow,
    onRunDoctorScan,
    onOpenChart,
  } = props;

  const { scanner, flow, news, evolve, backtest, committee, optionPlan, risk, judge } = report;
  const isCE =
    judge.actionSide === 'CE' || (judge.actionSide === 'NONE' && optionPlan.side === 'CE');

  // Top 5 telemetry strip data (Video top bar style)
  const topTelemetry = useMemo(() => {
    const ranked = scanner.selection.rankedReports;
    const rHist = ranked.slice(0, 14).map((r) => Math.max(5, Math.round(r.winRate)));
    const flowHist = [
      flow.buyersVolPct,
      100 - flow.buyersVolPct,
      Math.round(50 + flow.sectorAvgPct * 20),
      Math.round(50 + flow.relativeStrengthPct * 20),
      Math.round(50 + flow.displacement * 22),
      flow.buyersVolPct,
      Math.round(55 + flow.sectorAvgPct * 15),
      flow.buyersVolPct,
    ];
    const optHist = [
      optionPlan.stopLossPremium,
      optionPlan.entryPremium,
      optionPlan.target1Premium,
      optionPlan.target2Premium,
      optionPlan.target3Premium,
      optionPlan.entryPremium * 1.1,
      optionPlan.target1Premium,
    ];
    const expHist =
      evolve.experiments.length > 0
        ? evolve.experiments.map((e) => Math.max(10, Math.round((e.totalR + 2) * 18)))
        : [25, 32, 40, 48, 55];

    return [
      {
        title: 'upstox.feed',
        status: doctorReport.status,
        meta: `${doctorReport.liveQuotesCount} live quotes`,
        values: [65, 78, 82, 91, 88, 95, 92, 98, 94, 100],
        color: '#10b981',
      },
      {
        title: 'strategy.scan',
        status: `${scanner.passedCount}/${scanner.totalTested} pass`,
        meta: `${scanner.ceTriggers} CE · ${scanner.peTriggers} PE active`,
        values: rHist.length ? rHist : [40, 55, 62, 70, 58, 45, 80],
        color: '#6366f1',
      },
      {
        title: 'order.flow',
        status: flow.sectorAligned ? 'aligned' : 'mixed',
        meta: `Buyers ${flow.buyersVolPct}% · RS ${flow.relativeStrengthPct >= 0 ? '+' : ''}${flow.relativeStrengthPct}%`,
        values: flowHist,
        color: flow.buyersVolPct >= 50 ? '#10b981' : '#f43f5e',
      },
      {
        title: 'option.desk',
        status: `BUY ${optionPlan.side}`,
        meta: `${optionPlan.contractLabel} @ ₹${optionPlan.entryPremium.toFixed(1)}`,
        values: optHist,
        color: optionPlan.side === 'CE' ? '#10b981' : '#f43f5e',
      },
      {
        title: 'evolve.loop',
        status: evolve.activeVersion,
        meta: evolve.promoted ? 'promoted v2.1' : 'baseline v1.0',
        values: expHist,
        color: '#8b5cf6',
      },
    ];
  }, [scanner, flow, optionPlan, evolve, doctorReport]);

  // Radar 5-axis scores (0..100) for Box 02
  const radarScores: [number, number, number, number, number] = [
    Math.max(15, Math.min(100, flow.buyersVolPct)),
    Math.max(15, Math.min(100, Math.round(50 + flow.relativeStrengthPct * 25))),
    Math.max(15, Math.min(100, Math.round(50 + flow.sectorAvgPct * 25))),
    Math.max(15, Math.min(100, Math.round(50 + Math.abs(flow.displacement) * 28))),
    Math.max(15, Math.min(100, backtest.winRate || 55)),
  ];

  // Sparkline points for Autoresearch & Self-Improving Loop
  const curvePoints = useMemo(() => {
    const trades = evolve.activeReport?.trades || scanner.selection.bestStrategy?.trades || [];
    if (trades.length >= 2) {
      let sum = 0;
      return [0, ...trades.slice(-10).map((t) => Number((sum += t.netR).toFixed(2)))];
    }
    return [0, 0.35, 0.2, 0.85, 1.25, 1.75];
  }, [evolve, scanner]);

  // Theme classes (Supports both Image 1 White Paper theme and Video Dark Terminal theme)
  const shellBg = isLight
    ? 'bg-[#f4f6fa] text-slate-900 border-slate-300'
    : 'bg-[#06090f] text-slate-100 border-slate-800';
  const cardBg = isLight
    ? 'bg-white border-slate-200/90 shadow-[0_2px_10px_rgba(15,23,42,0.04)] hover:border-indigo-400'
    : 'bg-[#0b101b]/95 border-slate-800/90 shadow-[0_4px_20px_rgba(0,0,0,0.45)] hover:border-emerald-500/50';
  const subBoxBg = isLight
    ? 'bg-slate-100/90 border-slate-200/80 text-slate-800'
    : 'bg-[#060a12] border-slate-800/80 text-slate-200';
  const mutedTxt = isLight ? 'text-slate-500' : 'text-slate-400';
  const codeFootBg = isLight
    ? 'bg-slate-50 border-t border-slate-200/80 text-slate-500'
    : 'bg-[#05080f] border-t border-slate-800/80 text-slate-400';

  const activePill = (ok = true, label = 'ACTIVE') => (
    <span
      className={`px-2 py-0.5 rounded-full text-[9.5px] font-mono font-bold tracking-wider flex items-center gap-1 border ${
        ok
          ? isLight
            ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
            : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
          : isLight
            ? 'bg-amber-50 text-amber-700 border-amber-300'
            : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />
      {label}
    </span>
  );

  const numBadge = (num: string, colorClass: string) => (
    <span
      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black border ${colorClass}`}
    >
      {num}
    </span>
  );

  return (
    <div className={`rounded-2xl border p-3 sm:p-4 space-y-4 font-mono ${shellBg}`}>
      {/* ── 0. STACKED TOP DISTRIBUTION BAR (Image 1 header bar style) ── */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-black tracking-wider uppercase">
              11 AI AGENTS · AUTONOMOUS QUANT DESK // {selectedSymbol}
            </span>
          </div>
          <div className={`flex items-center gap-3 text-[10.5px] ${mutedTxt}`}>
            <span>
              ★ <b className={isLight ? 'text-slate-900' : 'text-white'}>{scanner.totalTested}</b>{' '}
              strategies
            </span>
            <span>
              passed:{' '}
              <b className="text-emerald-500">
                {scanner.passedCount}/{scanner.totalTested}
              </b>
            </span>
            <span>
              verdict: <b className={isCE ? 'text-emerald-500' : 'text-rose-500'}>{judge.headline}</b>
            </span>
          </div>
        </div>

        {/* Multi-color stacked bar */}
        <div className="h-3.5 w-full rounded-md overflow-hidden flex text-[9px] font-bold text-white leading-[14px]">
          <div
            className="bg-indigo-600 px-1.5 truncate"
            style={{ width: '24%' }}
            title="Scanner & 39 Strategies"
          >
            scanner {scanner.passedCount}/{scanner.totalTested}
          </div>
          <div
            className="bg-emerald-600 px-1.5 truncate"
            style={{ width: '22%' }}
            title="Order Flow & Buyers Share"
          >
            flow {flow.buyersVolPct}%
          </div>
          <div
            className="bg-purple-600 px-1.5 truncate"
            style={{ width: '19%' }}
            title="Self-Improvement Loop"
          >
            evolve {evolve.activeVersion}
          </div>
          <div
            className="bg-amber-600 px-1.5 truncate"
            style={{ width: '18%' }}
            title="Walk-Forward Gates"
          >
            replay {backtest.gatesPassed}/5
          </div>
          <div
            className="bg-rose-600 px-1.5 truncate"
            style={{ width: '17%' }}
            title="Carbon Judge Confidence"
          >
            judge {judge.confidencePct}%
          </div>
        </div>
      </div>

      {/* ── 1. TOP 5 TELEMETRY HISTOGRAM STRIP (Video top row style) ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {topTelemetry.map((item) => (
          <div key={item.title} className={`rounded-xl border p-2.5 flex flex-col justify-between ${cardBg}`}>
            <div className="flex items-center justify-between gap-1 text-[11px]">
              <span className="font-black truncate">{item.title}</span>
              <span
                className="text-[9.5px] px-1.5 py-0.5 rounded font-bold"
                style={{
                  backgroundColor: isLight ? '#f1f5f9' : '#1e293b',
                  color: item.color,
                }}
              >
                {item.status}
              </span>
            </div>
            <div className={`text-[9.5px] truncate mt-0.5 ${mutedTxt}`}>{item.meta}</div>
            <MiniHistogramBar values={item.values} isLight={isLight} accentColor={item.color} />
          </div>
        ))}
      </div>

      {/* ── 2. MAIN 12-BOX BENTO AGENT GRID (11 AI Agents + 1 Self-Improving Loop) ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* AGENT 01: SCANNER / 39 STRATEGIES */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('01', 'bg-amber-500/15 text-amber-500 border-amber-500/40')}
                <span className="text-xs font-bold truncate">
                  scanner/<b className="font-black">strategy-39</b>
                </span>
              </div>
              {activePill(scanner.passedCount > 0, 'ACTIVE')}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ {scanner.totalTested} tested</span>
              <span className="text-emerald-500 font-bold">
                {scanner.passedCount} passed · {scanner.ceTriggers} CE / {scanner.peTriggers} PE
              </span>
            </div>

            {/* 39-strategy colored square matrix (like 04 agent-skills) */}
            <div className={`rounded-lg border p-2 space-y-1.5 ${subBoxBg}`}>
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-bold">39 skills matrix</span>
                <span>
                  {scanner.passedCount} / {scanner.totalTested} synced
                </span>
              </div>
              <StrategyMatrixGrid reports={scanner.selection.rankedReports} isLight={isLight} />
              <div className="text-[10px] text-emerald-500 font-bold truncate">
                ✓ #1 Pick: {scanner.autoPickedStrategy}
              </div>
            </div>

            {/* Top 3 strategies mini progress bars */}
            <div className="space-y-1 text-[10px]">
              {scanner.selection.rankedReports.slice(0, 3).map((r) => (
                <div key={r.strategy} className="grid grid-cols-[1fr_54px_34px] items-center gap-1.5">
                  <span className="truncate">{r.strategy}</span>
                  <div className="h-1.5 rounded-full bg-slate-500/20 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${r.totalR >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}
                      style={{ width: `${Math.max(15, Math.min(100, r.winRate))}%` }}
                    />
                  </div>
                  <span className="text-right font-bold">{r.winRate}%</span>
                </div>
              ))}
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ scan --sym={selectedSymbol} --pool=39 --tf=5m
          </div>
        </div>

        {/* AGENT 02: ORDER FLOW & SECTOR (with Pentagon Radar Chart like Video `guess.data`) */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('02', 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40')}
                <span className="text-xs font-bold truncate">
                  flow/<b className="font-black">order-tape</b>
                </span>
              </div>
              {activePill(flow.sectorAligned, flow.sectorAligned ? 'ALIGNED' : 'MIXED')}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ {flow.sectorName}</span>
              <span className={flow.buyersVolPct >= 50 ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                Buyers {flow.buyersVolPct}% · Disp {flow.displacement >= 0 ? '+' : ''}
                {flow.displacement}x
              </span>
            </div>

            <div className={`rounded-lg border p-2 ${subBoxBg}`}>
              <div className="flex items-center justify-between text-[9.5px] uppercase font-bold mb-0.5">
                <span>WHAT FLOW MEASURED</span>
                <span>5 AXES</span>
              </div>
              <AgentRadarSvg
                scores={radarScores}
                labels={['BUY%', 'RS', 'SECT', 'DISP', 'EDGE']}
                isLight={isLight}
                isBull={flow.buyersVolPct >= 50}
              />
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ flow --sector=&quot;{flow.sectorName}&quot; --rs={flow.relativeStrengthPct}%
          </div>
        </div>

        {/* AGENT 03: NEWS & SENTIMENT NLP (Styled like `02 google-gemini/demolab`) */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('03', 'bg-rose-500/15 text-rose-500 border-rose-500/40')}
                <span className="text-xs font-bold truncate">
                  news/<b className="font-black">sentiment-nlp</b>
                </span>
              </div>
              {activePill(news.status !== 'CAUTION', news.status)}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ {news.headlines.length} headlines</span>
              <span className="font-bold">bias: {news.newsBias}</span>
            </div>

            <div className={`rounded-lg border p-2.5 space-y-2 ${subBoxBg}`}>
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-bold">deep-sentiment</span>
                <span>4 subagents</span>
              </div>
              {[
                { lbl: 'results', w: news.status === 'CAUTION' ? 85 : 25, col: 'bg-amber-500' },
                { lbl: 'policy', w: 35, col: 'bg-indigo-500' },
                { lbl: 'tailwind', w: news.newsBias === 'CE' ? 82 : 45, col: 'bg-emerald-500' },
                { lbl: 'shock-gap', w: news.eventAlert ? 90 : 18, col: 'bg-rose-500' },
              ].map((b) => (
                <div key={b.lbl} className="grid grid-cols-[1fr_48px] items-center gap-2 text-[9.5px]">
                  <div className="h-1.5 rounded-full bg-slate-500/20 overflow-hidden">
                    <div className={`h-full rounded-full ${b.col}`} style={{ width: `${b.w}%` }} />
                  </div>
                  <span className="text-right truncate">{b.lbl}</span>
                </div>
              ))}
              <div className="text-[10px] leading-snug pt-0.5 truncate" title={news.summary}>
                {news.summary}
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ nlp-scan --sym={selectedSymbol} --guard=results,rbi
          </div>
        </div>

        {/* AGENT 04: EVOLVE / AUTORESEARCH (Styled like `01 karpathy/autoresearch`) */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('04', 'bg-purple-500/15 text-purple-500 border-purple-500/40')}
                <span className="text-xs font-bold truncate">
                  evolve/<b className="font-black">autoresearch</b>
                </span>
              </div>
              {activePill(true, evolve.activeVersion)}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ {evolve.baseStrategy}</span>
              <span className="text-emerald-500 font-bold">
                {evolve.promoted ? 'PROMOTED ↑' : 'BASELINE'}
              </span>
            </div>

            <div className={`rounded-lg border p-2 space-y-1 text-[10px] ${subBoxBg}`}>
              <div className="flex justify-between">
                <span className="font-bold">strategy.md</span>
                <span className={mutedTxt}>human brief</span>
              </div>
              <div className="flex justify-between">
                <span>
                  rules.ts <b className="text-emerald-500">+12</b>{' '}
                  <b className="text-rose-500">-4</b>
                </span>
                <span className={mutedTxt}>agent edits</span>
              </div>
              <div className="flex justify-between">
                <span>backtest.ts</span>
                <span className="text-amber-500 font-bold">eval · LOCKED</span>
              </div>
              <SparklineCurveSvg
                points={curvePoints}
                isLight={isLight}
                positive={(evolve.activeReport?.totalR ?? 0) >= 0}
              />
              <div className="flex items-center justify-between text-[9.5px] pt-0.5">
                <span className="font-bold">TRY #{evolve.experiments.length || 5}</span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-500 font-bold">
                  {evolve.promoted ? `KEPT ${evolve.activeVersion} ↑` : 'KEPT v1.0'}
                </span>
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ uv run evolve.py --ver={evolve.activeVersion}
          </div>
        </div>

        {/* AGENT 05: REPLAY / 5-GATE WALK-FORWARD (Styled like `03 google-gemini/gemini-skills`) */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('05', 'bg-cyan-500/15 text-cyan-500 border-cyan-500/40')}
                <span className="text-xs font-bold truncate">
                  replay/<b className="font-black">walk-forward</b>
                </span>
              </div>
              {activePill(backtest.status === 'PASS', `${backtest.gatesPassed}/5 GATES`)}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ WF {backtest.walkForwardLabel}</span>
              <span className="font-bold">
                {backtest.winRate}% Win · PF {backtest.profitFactor}
              </span>
            </div>

            <div className={`rounded-lg border p-2.5 space-y-1.5 text-[10px] ${subBoxBg}`}>
              <div className="grid grid-cols-[54px_1fr_32px] items-center gap-1.5">
                <span className="font-bold">Win%</span>
                <div className="h-2 rounded-full bg-slate-500/20 overflow-hidden">
                  <div
                    className="h-full bg-purple-500 rounded-full"
                    style={{ width: `${Math.max(12, Math.min(100, backtest.winRate))}%` }}
                  />
                </div>
                <span className="text-right font-bold">{backtest.winRate}%</span>
              </div>
              <div className="grid grid-cols-[54px_1fr_32px] items-center gap-1.5">
                <span className="font-bold">Gates</span>
                <div className="h-2 rounded-full bg-slate-500/20 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full"
                    style={{ width: `${(backtest.gatesPassed / 5) * 100}%` }}
                  />
                </div>
                <span className="text-right font-bold">{backtest.gatesPassed}/5</span>
              </div>
              <div className="pt-1 space-y-0.5 text-[9.5px]">
                {backtest.checks.slice(0, 4).map((c) => (
                  <div key={c.gate} className="flex items-center justify-between truncate">
                    <span className={c.passed ? 'text-emerald-500' : 'text-rose-500'}>
                      {c.passed ? '✓' : '✗'} {c.gate}
                    </span>
                    <span className={mutedTxt}>{c.passed ? 'pass' : 'fail'}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ replay --wf={backtest.walkForwardLabel} --cost=0.08R
          </div>
        </div>

        {/* AGENT 06: COMMITTEE BULL VS BEAR DEBATE */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('06', 'bg-indigo-500/15 text-indigo-500 border-indigo-500/40')}
                <span className="text-xs font-bold truncate">
                  debate/<b className="font-black">argon-committee</b>
                </span>
              </div>
              {activePill(committee.winner !== 'SPLIT', committee.scoreLabel)}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ 5-Vote Committee</span>
              <span
                className={`font-bold ${
                  committee.winner === 'CE'
                    ? 'text-emerald-500'
                    : committee.winner === 'PE'
                      ? 'text-rose-500'
                      : 'text-amber-500'
                }`}
              >
                Winner: {committee.winner}
              </span>
            </div>

            <div className={`rounded-lg border p-2.5 space-y-2 text-[10px] ${subBoxBg}`}>
              {/* Bull vs Bear Tug-of-War Bar */}
              <div className="flex h-2.5 w-full rounded-full overflow-hidden bg-slate-500/20">
                <div
                  className="bg-emerald-500"
                  style={{
                    width: `${
                      (committee.bullVotes /
                        Math.max(1, committee.bullVotes + committee.bearVotes)) *
                      100
                    }%`,
                  }}
                />
                <div
                  className="bg-rose-500"
                  style={{
                    width: `${
                      (committee.bearVotes /
                        Math.max(1, committee.bullVotes + committee.bearVotes)) *
                      100
                    }%`,
                  }}
                />
              </div>
              <div className="space-y-1 text-[9.5px]">
                {committee.bullPoints.slice(0, 2).map((pt, i) => (
                  <div key={`b-${i}`} className="text-emerald-500 truncate" title={pt}>
                    ▲ {pt}
                  </div>
                ))}
                {committee.bearPoints.slice(0, 2).map((pt, i) => (
                  <div key={`r-${i}`} className="text-rose-500 truncate" title={pt}>
                    ▼ {pt}
                  </div>
                ))}
                {committee.bullPoints.length === 0 && committee.bearPoints.length === 0 && (
                  <div className={mutedTxt}>Awaiting directional votes…</div>
                )}
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ debate --bull={committee.bullVotes} --bear={committee.bearVotes}
          </div>
        </div>

        {/* AGENT 07: ATM OPTION BUYING DESK */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('07', 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40')}
                <span className="text-xs font-bold truncate">
                  option/<b className="font-black">atm-buyer-desk</b>
                </span>
              </div>
              {activePill(true, `BUY ${optionPlan.side}`)}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ {optionPlan.contractLabel}</span>
              <span className="font-bold">Lot {optionPlan.lotSize}</span>
            </div>

            <div className={`rounded-lg border p-2.5 space-y-2 text-[10px] ${subBoxBg}`}>
              <div className="flex items-center justify-between">
                <span className="font-black text-xs">BUY {optionPlan.contractLabel}</span>
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-500 font-bold">
                  {optionPlan.isLivePremium ? 'LIVE CHAIN' : 'DELTA-EST'}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1 text-center pt-1">
                <div>
                  <div className={`text-[8.5px] ${mutedTxt}`}>ENTRY</div>
                  <div className="font-black">₹{optionPlan.entryPremium.toFixed(1)}</div>
                </div>
                <div>
                  <div className="text-[8.5px] text-rose-500">SL</div>
                  <div className="font-black text-rose-500">
                    ₹{optionPlan.stopLossPremium.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[8.5px] text-emerald-500">T1</div>
                  <div className="font-black text-emerald-500">
                    ₹{optionPlan.target1Premium.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[8.5px] text-emerald-500">T2</div>
                  <div className="font-black text-emerald-500">
                    ₹{optionPlan.target2Premium.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-[8.5px] text-emerald-500">T3</div>
                  <div className="font-black text-emerald-500">
                    ₹{optionPlan.target3Premium.toFixed(1)}
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ order-plan --contract=&quot;{optionPlan.contractLabel}&quot;
          </div>
        </div>

        {/* AGENT 08: RISK & BUDGET MANAGER (Styled like `05 mksglu/context-mode`) */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('08', 'bg-amber-500/15 text-amber-500 border-amber-500/40')}
                <span className="text-xs font-bold truncate">
                  risk/<b className="font-black">budget-guardian</b>
                </span>
              </div>
              {activePill(risk.status === 'SAFE', risk.status)}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ Cap ₹{riskProfile.capitalInr.toLocaleString('en-IN')}</span>
              <span className="font-bold">
                {risk.recommendedLots} Lot ({risk.totalQty} qty)
              </span>
            </div>

            <div className={`rounded-lg border p-2.5 space-y-1.5 text-[10px] ${subBoxBg}`}>
              <div className="grid grid-cols-[54px_1fr_44px] items-center gap-1.5">
                <span className="font-bold">deploy</span>
                <div className="h-1.5 rounded-full bg-slate-500/20 overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 rounded-full"
                    style={{ width: `${Math.min(100, risk.capitalPct)}%` }}
                  />
                </div>
                <span className="text-right font-bold text-indigo-500">{risk.capitalPct}%</span>
              </div>
              <div className="grid grid-cols-[54px_1fr_44px] items-center gap-1.5">
                <span className="font-bold">sl risk</span>
                <div className="h-1.5 rounded-full bg-slate-500/20 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full"
                    style={{ width: `${Math.min(100, risk.riskPctOfCapital * 20)}%` }}
                  />
                </div>
                <span className="text-right font-bold text-emerald-500">
                  {risk.riskPctOfCapital}%
                </span>
              </div>
              <div className="flex justify-between pt-1">
                <span className={mutedTxt}>capital req</span>
                <span className="font-black">
                  ₹{risk.capitalRequiredInr.toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className={mutedTxt}>max sl loss</span>
                <span className="font-black text-rose-500">
                  -₹{risk.maxLossInr.toLocaleString('en-IN')}
                </span>
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ risk-check --lots={risk.recommendedLots} --max-loss=₹{risk.maxLossInr}
          </div>
        </div>

        {/* AGENT 09: CARBON JUDGE & SELF-LEARNING MEMORY */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('09', 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40')}
                <span className="text-xs font-bold truncate">
                  judge/<b className="font-black">carbon-verdict</b>
                </span>
              </div>
              {activePill(judge.verdict !== 'SKIP', `${judge.confidencePct}% CONF`)}
            </div>

            <div className={`rounded-lg border p-2.5 flex items-center gap-3 ${subBoxBg}`}>
              <CircularGateGaugeSvg
                passed={Math.round(judge.confidencePct / 20)}
                total={5}
                label={`${judge.confidencePct}%`}
                isLight={isLight}
              />
              <div className="min-w-0 flex-1 space-y-1 text-[10px]">
                <div
                  className={`font-black truncate ${
                    judge.verdict === 'SKIP'
                      ? 'text-amber-500'
                      : isCE
                        ? 'text-emerald-500'
                        : 'text-rose-500'
                  }`}
                >
                  {judge.headline}
                </div>
                <div className={`text-[9.5px] line-clamp-2 ${mutedTxt}`}>
                  {judge.reasons[0] || judge.selfLearningNote}
                </div>
                <div className="flex gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onPaperFeedback('WIN')}
                    className="px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 border border-emerald-500/30 text-[9.5px] font-bold"
                  >
                    ✓ Win
                  </button>
                  <button
                    type="button"
                    onClick={() => onPaperFeedback('LOSS')}
                    className="px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 border border-rose-500/30 text-[9.5px] font-bold"
                  >
                    ✗ Loss
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ judge --verdict={judge.verdict} --conf={judge.confidencePct}%
          </div>
        </div>

        {/* AGENT 10: DAILY F&O UNIVERSE SYNC (Styled like `06 Graphify-Labs/graphify`) */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('10', 'bg-cyan-500/15 text-cyan-500 border-cyan-500/40')}
                <span className="text-xs font-bold truncate">
                  sync/<b className="font-black">fno-universe</b>
                </span>
              </div>
              {activePill(syncStatus.state === 'SYNCED', syncStatus.state)}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ 09:00–09:15 IST</span>
              <button
                type="button"
                onClick={onRunSyncNow}
                className="text-cyan-500 hover:underline font-bold"
              >
                [Sync Now ↻]
              </button>
            </div>

            <div className={`rounded-lg border p-2 flex items-center justify-between gap-2 ${subBoxBg}`}>
              <UniverseNodeGraphSvg isLight={isLight} />
              <div className="space-y-1 text-[10px] text-right">
                <div className="font-black">UNIVERSE.md</div>
                <div>
                  stocks: <b>{syncStatus.totalStocks}</b>
                </div>
                <div>
                  sectors: <b>{syncStatus.totalSectors}</b>
                </div>
                <div>
                  indices: <b>{syncStatus.totalIndices}</b>
                </div>
                <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 text-[9px] font-bold">
                  EXTRACTED {syncStatus.totalStocks}
                </span>
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ fno-sync --stocks={syncStatus.totalStocks} --lots=live
          </div>
        </div>

        {/* AGENT 11: SYSTEM HEALTH DOCTOR (Styled like `07 google-gemini/gemini-cli`) */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {numBadge('11', 'bg-rose-500/15 text-rose-500 border-rose-500/40')}
                <span className="text-xs font-bold truncate">
                  doctor/<b className="font-black">auto-healer</b>
                </span>
              </div>
              {activePill(doctorReport.healthScore >= 85, `${doctorReport.healthScore}% OK`)}
            </div>

            <div className={`flex items-center justify-between text-[10.5px] ${mutedTxt}`}>
              <span>★ auto-heals: {doctorReport.autoHealsToday}</span>
              <button
                type="button"
                onClick={onRunDoctorScan}
                className="text-emerald-500 hover:underline font-bold"
              >
                [Scan Now ↻]
              </button>
            </div>

            <div className={`rounded-lg border p-2.5 space-y-1 text-[10px] ${subBoxBg}`}>
              <div className={mutedTxt}>$ doctor --watchdog=20s</div>
              <div className="text-emerald-500">
                ✓ quotes_live: {doctorReport.liveQuotesCount} active
              </div>
              <div className="text-emerald-500">
                ✓ core_indices: {5 - doctorReport.missingCoreIndices.length}/5 ok
              </div>
              <div className="text-cyan-500">
                ✓ storage_json: verified ({doctorReport.autoHealsToday} healed)
              </div>
              <div className="truncate text-[9.5px] pt-0.5">
                &gt; {doctorReport.logs[0]?.actionTaken || 'All feeds nominal'}
              </div>
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] truncate ${codeFootBg}`}>
            $ health-doctor --score={doctorReport.healthScore}%
          </div>
        </div>

        {/* CARD 12: ✦ SELF-IMPROVING LOOP (Exact match to 8th card in Image 1!) */}
        <div className={`rounded-xl border flex flex-col justify-between overflow-hidden ${cardBg}`}>
          <div className="p-3 space-y-2">
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-black flex items-center gap-1.5">
                <span className="text-purple-500">✦</span> self-improving loop
              </span>
              <span className={`text-[10px] ${mutedTxt}`}>replay</span>
            </div>

            <div className={`text-[10.5px] ${mutedTxt}`}>
              kept{' '}
              <b className="text-emerald-500">
                {evolve.experiments.filter((e) => e.status !== 'REJECTED').length || 1}
              </b>{' '}
              · reverted{' '}
              <b className="text-rose-500">
                {evolve.experiments.filter((e) => e.status === 'REJECTED').length || 3}
              </b>{' '}
              · {backtest.winRate}%
            </div>

            <div className={`rounded-lg border p-2 space-y-1 text-[10px] ${subBoxBg}`}>
              <SparklineCurveSvg points={curvePoints} isLight={isLight} positive />
              {(evolve.experiments.length > 0
                ? evolve.experiments.slice(-3)
                : [
                    { version: 'v1.0', change: 'Base Strategy', status: 'BASELINE' as const },
                    { version: 'v2.0', change: 'EMA9/21 + ADX>18', status: 'REJECTED' as const },
                    { version: 'v2.1', change: 'ATR + Trend Guard', status: 'PROMOTED' as const },
                  ]
              ).map((exp) => (
                <div key={exp.version} className="flex items-center justify-between text-[9.5px]">
                  <span className="truncate">
                    TRY {exp.version} · {exp.change}
                  </span>
                  <span
                    className={`font-bold shrink-0 ${
                      exp.status === 'REJECTED' ? 'text-rose-500' : 'text-emerald-500'
                    }`}
                  >
                    {exp.status === 'REJECTED' ? '- REVERTED' : '+ KEPT ↑'}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className={`px-3 py-1.5 text-[9.5px] text-center ${codeFootBg}`}>
            keep every win · revert every miss
          </div>
        </div>
      </div>

      {/* ── 3. BOTTOM 4-COLUMN TERMINAL DOCK (Exact match to Image 1 & Video bottom panel!) ── */}
      <div className={`rounded-xl border overflow-hidden ${cardBg}`}>
        {/* Terminal Top Header Bar */}
        <div
          className={`px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-[10.5px] ${
            isLight ? 'bg-slate-100 border-slate-200' : 'bg-[#070b14] border-slate-800'
          }`}
        >
          <div className="flex items-center gap-3">
            <span className="font-black">zsh · ~/neon-loop</span>
            <span className={mutedTxt}>loop.log</span>
            <span className={mutedTxt}>replay</span>
            <span className={mutedTxt}>AGENTS.md</span>
          </div>
          <div className={`flex items-center gap-2 ${mutedTxt}`}>
            <span>stock-pulse-cli</span>
            <span>·</span>
            <span>11 Agents</span>
            <span>·</span>
            <span className="text-emerald-500 font-bold">{selectedSymbol}</span>
          </div>
        </div>

        {/* 4-Column Dock Body */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-500/20 text-[10.5px]">
          {/* Col 1: Experiment & Event Stream (5 cols wide) */}
          <div className="lg:col-span-5 p-3 space-y-1.5">
            <div className={`text-[9.5px] font-bold uppercase tracking-wider ${mutedTxt}`}>
              RUN LOG · STREAM
            </div>
            {(evolve.experiments.length > 0
              ? evolve.experiments
              : [
                  {
                    version: 'v1.0',
                    change: 'Base Strategy',
                    tradesCount: 6,
                    winRate: backtest.winRate,
                    totalR: backtest.totalR,
                    status: 'BASELINE' as const,
                  },
                  {
                    version: 'v1.1',
                    change: 'ATR Volatility Filter',
                    tradesCount: 5,
                    winRate: backtest.winRate,
                    totalR: backtest.totalR,
                    status: 'REJECTED' as const,
                  },
                  {
                    version: 'v2.1',
                    change: 'ATR + Trend + Session Guard',
                    tradesCount: 5,
                    winRate: backtest.winRate,
                    totalR: backtest.totalR,
                    status: evolve.promoted ? ('PROMOTED' as const) : ('REJECTED' as const),
                  },
                ]
            ).map((exp, i) => (
              <div key={exp.version} className="flex items-center justify-between gap-2">
                <div className="truncate">
                  <span className="font-bold">TRY #{i + 1}</span>{' '}
                  <span className={mutedTxt}>{exp.version}</span>{' '}
                  <span className="text-emerald-500">+{exp.tradesCount + 8}</span>{' '}
                  <span className="text-rose-500">-{Math.max(1, i * 2)}</span>{' '}
                  <span>{exp.change}</span>
                </div>
                <span
                  className={`font-bold shrink-0 ${
                    exp.status === 'REJECTED' ? 'text-rose-500' : 'text-emerald-500'
                  }`}
                >
                  {exp.status === 'REJECTED' ? '- REVERTED' : '+ KEPT ↑'}
                </span>
              </div>
            ))}
            {timeline.slice(0, 2).map((ev) => (
              <div key={ev.id} className="flex items-center justify-between gap-2">
                <span className="truncate">
                  <b className="text-cyan-500">✓ {ev.type.toLowerCase()}</b> {ev.detail}
                </span>
                <span className={`shrink-0 ${mutedTxt}`}>{ev.timeIst}</span>
              </div>
            ))}
          </div>

          {/* Col 2: EXPOSURE & METRICS (3 cols wide) */}
          <div className="lg:col-span-3 p-3 space-y-1.5">
            <div className={`text-[9.5px] font-bold uppercase tracking-wider ${mutedTxt}`}>
              EXPOSURE · TELEMETRY
            </div>
            <div className="flex justify-between">
              <span className={mutedTxt}>agents active</span>
              <span className="font-bold text-emerald-500">11 / 11 online</span>
            </div>
            <div className="flex justify-between">
              <span className={mutedTxt}>net expectancy</span>
              <span className="font-bold">
                {backtest.totalR >= 0 ? '+' : ''}
                {backtest.totalR}R ({backtest.winRate}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className={mutedTxt}>profit factor</span>
              <span className="font-bold">{backtest.profitFactor}</span>
            </div>
            <div className="flex justify-between">
              <span className={mutedTxt}>option capital</span>
              <span className="font-bold">
                ₹{risk.capitalRequiredInr.toLocaleString('en-IN')} ({risk.capitalPct}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className={mutedTxt}>fno universe</span>
              <span className="font-bold">
                {syncStatus.totalStocks} stocks · {syncStatus.totalSectors} sec
              </span>
            </div>
          </div>

          {/* Col 3: CHECKS · LIVE (2 cols wide) */}
          <div className="lg:col-span-2 p-3 space-y-1.5">
            <div className={`text-[9.5px] font-bold uppercase tracking-wider ${mutedTxt}`}>
              CHECKS · LIVE
            </div>
            {[
              { k: 'strategy', ok: scanner.passedCount > 0, v: 'pass' },
              { k: 'order_flow', ok: flow.sectorAligned, v: flow.sectorAligned ? 'ok' : 'mix' },
              { k: 'news_guard', ok: news.status !== 'CAUTION', v: news.status.toLowerCase() },
              { k: 'walk_fwd', ok: backtest.status === 'PASS', v: backtest.walkForwardLabel },
              { k: 'risk_cap', ok: risk.status === 'SAFE', v: `${risk.riskPctOfCapital}%` },
            ].map((c) => (
              <div key={c.k} className="grid grid-cols-[62px_1fr_32px] items-center gap-1.5">
                <span className="truncate">{c.k}</span>
                <div className="h-1.5 rounded-full bg-slate-500/20 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${c.ok ? 'bg-emerald-500' : 'bg-amber-500'}`}
                    style={{ width: c.ok ? '92%' : '45%' }}
                  />
                </div>
                <span className={`text-right font-bold ${c.ok ? 'text-emerald-500' : 'text-amber-500'}`}>
                  {c.v}
                </span>
              </div>
            ))}
          </div>

          {/* Col 4: GATES / LOCKED (2 cols wide) */}
          <div className="lg:col-span-2 p-3 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className={`text-[9.5px] font-bold uppercase tracking-wider ${mutedTxt}`}>
                GATES / VERDICT
              </span>
              <span className="text-[10px] font-bold">
                {backtest.gatesPassed} / {backtest.gatesTotal}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 my-1">
              <div>
                <div className="text-2xl font-black leading-none">{backtest.gatesPassed}</div>
                <div className={`text-[9.5px] mt-1 ${mutedTxt}`}>{judge.headline}</div>
              </div>
              <button
                type="button"
                onClick={() => onOpenChart(selectedSymbol, props.research.name)}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold shadow cursor-pointer"
              >
                Chart ↗
              </button>
            </div>
            <div className={`text-[9.5px] truncate ${mutedTxt}`}>
              BUY {optionPlan.contractLabel} @ ₹{optionPlan.entryPremium.toFixed(1)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};