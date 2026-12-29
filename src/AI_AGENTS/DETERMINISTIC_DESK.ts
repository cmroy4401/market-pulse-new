// src/AI_AGENTS/DETERMINISTIC_DESK.ts
/**
 * ============================================================================
 * FILE: src/AI_AGENTS/DETERMINISTIC_DESK.ts — STEP 06 (FILE 06/16)
 * ZERO-HALLUCINATION LOCAL QUANT DESK & OFFLINE FALLBACK REASONER
 * ============================================================================
 *
 * Single Responsibility:
 *   Build honest, data-grounded agent reports (`AgentCardReport[]`) and a
 *   concise fallback Hinglish/English verdict strictly from real verified
 *   inputs (`ActiveChartContext`, `MatchedNewsItem[]`, `HealthSnapshot`,
 *   `MarketBreadthSummary`). Never fabricates prices, IV, or news.
 * ============================================================================
 */

import type { MarketBreadthSummary } from "../DATA_HUB";
import type {
  ActiveChartContext,
  AgentCardReport,
  AiLanguage,
  HealthSnapshot,
  MatchedNewsItem,
} from "./AI_TYPES";

function fmtOpt(val: number | null | undefined, digits = 2): string {
  return typeof val === "number" && Number.isFinite(val) ? val.toFixed(digits) : "—";
}

function summarizeNewsSentiment(news: readonly MatchedNewsItem[]): {
  readonly bull: number;
  readonly bear: number;
  readonly neutral: number;
} {
  let bull = 0;
  let bear = 0;
  let neutral = 0;
  for (const n of news) {
    if (n.sentiment === "BULLISH") bull += 1;
    else if (n.sentiment === "BEARISH") bear += 1;
    else neutral += 1;
  }
  return { bull, bear, neutral };
}

export function buildDeterministicReports(params: {
  readonly chart: ActiveChartContext | null;
  readonly news: readonly MatchedNewsItem[];
  readonly health: HealthSnapshot;
  readonly breadth: MarketBreadthSummary;
  readonly nowMs?: number;
}): readonly AgentCardReport[] {
  const { chart, news, health, breadth } = params;
  const nowMs = params.nowMs ?? Date.now();
  const reports: AgentCardReport[] = [];

  // 1) Quant Verdict / Judge Agent
  const sig = chart?.signal ?? null;
  const newsCounts = summarizeNewsSentiment(news);
  const sigTone =
    !sig ? "neutral" : sig.direction === "LONG" ? "bull" : "bear";
  const conflict =
    sig &&
    ((sig.direction === "LONG" && newsCounts.bear > newsCounts.bull) ||
      (sig.direction === "SHORT" && newsCounts.bull > newsCounts.bear));

  reports.push({
    id: "quant-judge",
    name: "Quant Judge",
    role: "Signal & Risk Gate",
    tone: conflict ? "warn" : sigTone,
    headline: sig
      ? `${sig.direction} · ${sig.name}`
      : chart
        ? `${chart.symbol} — No active signal`
        : "Chart focus waiting",
    summary: sig
      ? conflict
        ? "Chart setup aur matching news me conflict hai — size chhota rakho ya confirmation lo."
        : `Entry ${fmtOpt(sig.entry)} · SL ${fmtOpt(sig.sl)} · T1 ${fmtOpt(sig.target1)} (${fmtOpt(sig.rr)}R).`
      : "Koi active setup R:R >= 1.5 gate clear nahi kar raha. Chart open karo ya scan refresh karo.",
    bullets: sig
      ? [
          `Confidence: ${Math.round(sig.confidence)}% · Regime: ${chart?.regime ?? "UNKNOWN"}`,
          `Risk:Reward: ${fmtOpt(sig.rr)}R`,
          conflict
            ? `News tilt against signal (${newsCounts.bull}↑ / ${newsCounts.bear}↓)`
            : `News tilt: ${newsCounts.bull}↑ / ${newsCounts.bear}↓ / ${newsCounts.neutral} neutral`,
        ]
      : [
          `Market Breadth: ${breadth.advances}↑ / ${breadth.declines}↓`,
          breadth.adRatio !== null
            ? `A/D Ratio: ${breadth.adRatio.toFixed(2)}`
            : "A/D Ratio: — (live quotes waiting)",
        ],
    confidence: sig ? Math.round(sig.confidence) : null,
    updatedAt: nowMs,
  });

  // 2) SMC & MTF Structure Agent
  const smc = chart?.smc ?? null;
  const mtf = chart?.mtf ?? null;
  const mtfTone =
    !mtf
      ? "neutral"
      : mtf.bullCount > mtf.bearCount
        ? "bull"
        : mtf.bearCount > mtf.bullCount
          ? "bear"
          : "neutral";

  reports.push({
    id: "smc-mtf",
    name: "SMC & MTF Reader",
    role: "Structure & Multi-TF",
    tone: mtfTone,
    headline: mtf
      ? `${mtf.bullCount}↑ / ${mtf.bearCount}↓ MTF (${chart?.timeframe ?? "—"})`
      : smc?.lastStructureLabel ?? "Scan Chart to load SMC",
    summary: smc
      ? `BOS ${smc.bosCount} · CHoCH ${smc.chochCount} · OB ${smc.bullObCount}B/${smc.bearObCount}S · FVG ${smc.bullFvgCount}B/${smc.bearFvgCount}S.`
      : "Chart tab me 'Scan Chart' dabane par causal BOS/CHoCH/OB/FVG yahan live sync honge.",
    bullets: [
      `Last structure: ${smc?.lastStructureLabel ?? "—"}`,
      mtf
        ? `RSI ${fmtOpt(mtf.rsi, 1)} · ADX ${fmtOpt(mtf.adx, 1)} (${mtf.biasLabel ?? "—"})`
        : "MTF HUD snapshot: —",
    ],
    confidence: mtf && mtf.totalCount > 0
      ? Math.round((Math.max(mtf.bullCount, mtf.bearCount) / mtf.totalCount) * 100)
      : null,
    updatedAt: nowMs,
  });

  // 3) Options Flow & OI Wall Agent
  const oi = chart?.oi ?? null;
  reports.push({
    id: "oi-gex",
    name: "Options & OI Walls",
    role: "PCR, Max Pain & GEX",
    tone:
      oi?.pcrOi !== null && oi?.pcrOi !== undefined
        ? oi.pcrOi >= 1.15
          ? "bull"
          : oi.pcrOi <= 0.85
            ? "bear"
            : "neutral"
        : "neutral",
    headline:
      oi?.maxPain !== null && oi?.maxPain !== undefined
        ? `Max Pain ${oi.maxPain}`
        : "OI data unavailable",
    summary: oi
      ? `Call Wall ${oi.callWall ?? "—"} · Put Wall ${oi.putWall ?? "—"} · PCR ${fmtOpt(oi.pcrOi)}.`
      : "Cash-only equity ya option chain load na hone par OI walls honestly blank rehte hain.",
    bullets: [
      `Call Wall (Resistance): ${oi?.callWall ?? "—"}`,
      `Put Wall (Support): ${oi?.putWall ?? "—"}`,
      `Net GEX: ${oi?.netGex !== null && oi?.netGex !== undefined ? oi.netGex.toFixed(2) : "—"}`,
    ],
    confidence: null,
    updatedAt: nowMs,
  });

  // 4) News Cross-Matcher Agent
  reports.push({
    id: "news-matcher",
    name: "News Matcher",
    role: "Live /api/news Match",
    tone:
      newsCounts.bull > newsCounts.bear
        ? "bull"
        : newsCounts.bear > newsCounts.bull
          ? "bear"
          : "neutral",
    headline: `${news.length} headlines matched`,
    summary:
      news.length > 0
        ? news[0].title
        : "Abhi koi matching live headline nahi mili (ya /api/news unreachable hai).",
    bullets: [
      `Bullish: ${newsCounts.bull} · Bearish: ${newsCounts.bear} · Neutral: ${newsCounts.neutral}`,
      news[0] ? `Latest source: ${news[0].source}` : "Source: waiting",
    ],
    confidence: null,
    updatedAt: nowMs,
  });

  // 5) Website Health Doctor
  reports.push({
    id: "health-doctor",
    name: "Health Doctor",
    role: "Live Monitor & Auto-Heal",
    tone:
      health.status === "HEALTHY"
        ? "bull"
        : health.status === "HEALING"
          ? "warn"
          : "bear",
    headline: `${health.score}/100 · ${health.status}`,
    summary:
      health.missingCoreIndices.length > 0
        ? `Missing core indices: ${health.missingCoreIndices.join(", ")}.`
        : `${health.liveQuotesCount} live quotes active · ${health.autoHealsCount} auto-heal(s).`,
    bullets: [
      `Active alerts logged: ${health.alerts.length}`,
      `Toast alerts: ${health.snoozed ? "Snoozed" : "Live"}`,
    ],
    confidence: health.score,
    updatedAt: nowMs,
  });

  return reports;
}

export function buildDeterministicSummaryText(params: {
  readonly chart: ActiveChartContext | null;
  readonly news: readonly MatchedNewsItem[];
  readonly language: AiLanguage;
  readonly reason?: string | null;
}): string {
  const { chart, news, language, reason } = params;
  const counts = summarizeNewsSentiment(news);
  const isEn = language === "english";

  if (!chart) {
    return isEn
      ? "No active chart focused yet. Open any stock/index in Chart tab to sync live SMC, MTF, OI walls, and matching news."
      : "Abhi koi chart focus me nahi hai. Chart tab me koi bhi stock/index kholo — live SMC, MTF, OI walls aur matching news auto-sync ho jayenge.";
  }

  const lines: string[] = [];
  if (reason) {
    lines.push(isEn ? `[Offline Quant Summary — ${reason}]` : `[Offline Quant Summary — ${reason}]`);
  }

  const sig = chart.signal;
  if (sig) {
    lines.push(
      isEn
        ? `• Bias: ${sig.direction} (${sig.name}, ${Math.round(sig.confidence)}% conf, ${fmtOpt(sig.rr)}R).`
        : `• Bias: ${sig.direction} (${sig.name}, ${Math.round(sig.confidence)}% conf, ${fmtOpt(sig.rr)}R).`,
    );
    lines.push(
      `• Levels: Entry ${fmtOpt(sig.entry)} | SL ${fmtOpt(sig.sl)} | T1 ${fmtOpt(sig.target1)}`,
    );
  } else {
    lines.push(
      isEn
        ? `• Bias: Neutral / Waiting (${chart.symbol} ${chart.timeframe}, regime ${chart.regime ?? "UNKNOWN"}).`
        : `• Bias: Neutral / Waiting (${chart.symbol} ${chart.timeframe}, regime ${chart.regime ?? "UNKNOWN"}).`,
    );
  }

  if (chart.mtf || chart.smc) {
    lines.push(
      `• MTF/SMC: ${chart.mtf ? `${chart.mtf.bullCount}↑/${chart.mtf.bearCount}↓ RSI ${fmtOpt(chart.mtf.rsi, 1)} ADX ${fmtOpt(chart.mtf.adx, 1)}` : "MTF —"} | ${chart.smc ? `BOS ${chart.smc.bosCount}, CHoCH ${chart.smc.chochCount}, OB ${chart.smc.bullObCount}B/${chart.smc.bearObCount}S, FVG ${chart.smc.bullFvgCount}B/${chart.smc.bearFvgCount}S` : "SMC not scanned"}`,
    );
  }

  if (chart.oi) {
    lines.push(
      `• OI: Call ${chart.oi.callWall ?? "—"} | Put ${chart.oi.putWall ?? "—"} | Max Pain ${chart.oi.maxPain ?? "—"} | PCR ${fmtOpt(chart.oi.pcrOi)}`,
    );
  }

  const conflict =
    sig &&
    ((sig.direction === "LONG" && counts.bear > counts.bull) ||
      (sig.direction === "SHORT" && counts.bull > counts.bear));

  lines.push(
    conflict
      ? isEn
        ? `• News Conflict: ${counts.bull} bullish vs ${counts.bear} bearish — reduce size or wait.`
        : `• News Conflict: ${counts.bull} bullish vs ${counts.bear} bearish — caution! Size chhota rakho ya confirmation lo.`
      : isEn
        ? `• News: ${news.length} matched (${counts.bull}↑ / ${counts.bear}↓ / ${counts.neutral} neutral).`
        : `• News: ${news.length} matched (${counts.bull}↑ / ${counts.bear}↓ / ${counts.neutral} neutral).`,
  );

  lines.push(
    isEn
      ? "• Risk note: Follow hard SL and max daily loss cap."
      : "• Risk note: Hard SL aur daily loss limit strictly follow karo.",
  );

  return lines.join("\n");
}
