/**
 * Professional Trading Bot Panel
 * Drop into: src/components/TradingBotPanel.tsx
 * Wire in Signal Engine tab or Intraday page.
 */
import React, { useEffect, useState } from "react";
import { useMarketStore } from "../store/useMarketStore";
import { TRACKED_STOCKS } from "../data/instruments";
import {
  tradingBot,
  BotStateSnapshot,
  BotMode,
} from "../services/tradingBot";

export function TradingBotPanel() {
  const quotes = useMarketStore((s) => s.quotes);
  const [snap, setSnap] = useState<BotStateSnapshot>(() => tradingBot.snapshot());

  useEffect(() => {
    tradingBot.configure({
      getQuotes: () => useMarketStore.getState().quotes,
      getTracked: () =>
        (TRACKED_STOCKS || []).map((x: any) => ({
          symbol: x.symbol,
          name: x.name || x.symbol,
        })),
      scanIntervalMs: 15_000,
    });
    return tradingBot.subscribe(setSnap);
  }, []);

  // keep quotes reference warm
  useEffect(() => {
    void quotes;
  }, [quotes]);

  const setMode = (m: BotMode) => tradingBot.setMode(m);

  return (
    <div className="rounded-xl border border-slate-700/80 bg-[#0a0f1a] text-slate-100 shadow-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div>
          <div className="text-sm font-bold tracking-wide text-emerald-400">
            PRO TRADING BOT
          </div>
          <div className="text-[10px] text-slate-500">
            Signal + risk · no live order placement · paper optional
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              snap.status === "RUNNING"
                ? "bg-emerald-500/20 text-emerald-400"
                : snap.status === "PAUSED"
                  ? "bg-amber-500/20 text-amber-400"
                  : "bg-slate-700 text-slate-400"
            }`}
          >
            {snap.status}
          </span>
          <select
            value={snap.mode}
            onChange={(e) => setMode(e.target.value as BotMode)}
            className="rounded bg-slate-900 border border-slate-700 text-xs px-2 py-1"
          >
            <option value="SIGNAL_ONLY">Signal only</option>
            <option value="PAPER">Paper</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-4 py-3 text-center">
        <div className="rounded-lg bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500 uppercase">Open</div>
          <div className="text-lg font-bold">{snap.openCount}</div>
        </div>
        <div className="rounded-lg bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500 uppercase">Today</div>
          <div className="text-lg font-bold">{snap.signalsToday}</div>
        </div>
        <div className="rounded-lg bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500 uppercase">Paper PnL</div>
          <div
            className={`text-lg font-bold ${
              snap.paperPnlPct >= 0 ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {snap.paperPnlPct.toFixed(2)}%
          </div>
        </div>
        <div className="rounded-lg bg-slate-900/80 p-2">
          <div className="text-[9px] text-slate-500 uppercase">Last scan</div>
          <div className="text-xs font-mono text-slate-300">
            {snap.lastScanAt
              ? new Date(snap.lastScanAt).toLocaleTimeString("en-GB", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  timeZone: "Asia/Kolkata",
                })
              : "—"}
          </div>
        </div>
      </div>

      {snap.lastError && (
        <div className="mx-4 mb-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          {snap.lastError}
        </div>
      )}

      <div className="flex flex-wrap gap-2 px-4 pb-3">
        <button
          type="button"
          onClick={() => {
            tradingBot.requestNotifyPermission();
            tradingBot.start();
          }}
          className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-bold"
        >
          Start
        </button>
        <button
          type="button"
          onClick={() => tradingBot.pause()}
          className="rounded-lg bg-amber-600/90 hover:bg-amber-500 px-3 py-1.5 text-xs font-bold"
        >
          Pause
        </button>
        <button
          type="button"
          onClick={() => tradingBot.stop()}
          className="rounded-lg bg-slate-700 hover:bg-slate-600 px-3 py-1.5 text-xs font-bold"
        >
          Stop
        </button>
        <button
          type="button"
          onClick={() => tradingBot.scanOnce()}
          className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-300"
        >
          Scan now
        </button>
      </div>

      {/* Risk */}
      <div className="border-t border-slate-800 px-4 py-3">
        <div className="text-[10px] font-bold uppercase text-slate-500 mb-2">Risk</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
          <label className="flex flex-col gap-0.5">
            <span className="text-slate-500">Max open</span>
            <input
              type="number"
              min={1}
              max={10}
              value={snap.risk.maxOpenTrades}
              onChange={(e) =>
                tradingBot.setRisk({ maxOpenTrades: Number(e.target.value) || 3 })
              }
              className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-slate-500">Min confidence %</span>
            <input
              type="number"
              min={30}
              max={95}
              value={snap.risk.minConfidence}
              onChange={(e) =>
                tradingBot.setRisk({ minConfidence: Number(e.target.value) || 55 })
              }
              className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-slate-500">Cooldown minutes</span>
            <input
              type="number"
              min={5}
              max={120}
              value={snap.risk.cooldownMinutes}
              onChange={(e) =>
                tradingBot.setRisk({ cooldownMinutes: Number(e.target.value) || 20 })
              }
              className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-slate-500">Max signals / day</span>
            <input
              type="number"
              min={1}
              max={50}
              value={snap.risk.maxSignalsPerDay}
              onChange={(e) =>
                tradingBot.setRisk({ maxSignalsPerDay: Number(e.target.value) || 12 })
              }
              className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-slate-500">Day loss stop %</span>
            <input
              type="number"
              step={0.5}
              value={snap.risk.dailyLossStopPct}
              onChange={(e) =>
                tradingBot.setRisk({ dailyLossStopPct: Number(e.target.value) })
              }
              className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
            />
          </label>
          <label className="flex items-center gap-2 mt-4">
            <input
              type="checkbox"
              checked={snap.risk.marketHoursOnly}
              onChange={(e) => tradingBot.setRisk({ marketHoursOnly: e.target.checked })}
            />
            <span className="text-slate-400">Market hours only</span>
          </label>
        </div>
      </div>

      {/* Active signals */}
      <div className="border-t border-slate-800 px-4 py-3 max-h-64 overflow-y-auto">
        <div className="text-[10px] font-bold uppercase text-slate-500 mb-2">
          Active signals ({snap.active.filter((a) => a.status === "ACTIVE").length})
        </div>
        {snap.active.filter((a) => a.status === "ACTIVE").length === 0 ? (
          <div className="text-xs text-slate-500 py-4 text-center">
            No active signals — Start bot during market hours
          </div>
        ) : (
          <div className="space-y-2">
            {snap.active
              .filter((a) => a.status === "ACTIVE")
              .map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700/60 bg-slate-900/50 px-3 py-2"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm">{s.symbol}</span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          s.side === "CE"
                            ? "bg-emerald-500/20 text-emerald-400"
                            : "bg-rose-500/20 text-rose-400"
                        }`}
                      >
                        {s.action}
                      </span>
                      <span className="text-[10px] text-slate-500">{s.confidence}%</span>
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                      E {s.entry} · SL {s.stopLoss} · T1 {s.target1}
                    </div>
                    <div className="text-[10px] text-slate-600">{s.reason}</div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`text-sm font-bold ${
                        (s.pnlPct || 0) >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {(s.pnlPct || 0).toFixed(2)}%
                    </div>
                    <button
                      type="button"
                      onClick={() => tradingBot.closeSignal(s.id)}
                      className="text-[10px] text-slate-500 hover:text-rose-400"
                    >
                      Close
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>

      <div className="border-t border-slate-800 px-4 py-2 text-[9px] text-slate-600">
        Disclaimer: Signals are rule-based, not advice. You place trades. Live auto-order is
        intentionally disabled.
      </div>
    </div>
  );
}

export default TradingBotPanel;
