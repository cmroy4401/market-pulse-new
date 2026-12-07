// src/ai-agents/newsSentimentAgent.ts
import { masterUniverse } from '../data/masterUniverse';
import { marketParts } from '../lib/marketSession';
import type { Quote } from '../types/market.types';

export type NewsTag = 'RESULTS' | 'POLICY' | 'NEWS' | 'EVENT';

export interface NewsHeadlineItem {
  title: string;
  source: string;
  time: string;
  link: string;
  tag: NewsTag;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface NewsAgentReport {
  agent: 'NEWS';
  symbol: string;
  status: 'SAFE' | 'TAILWIND' | 'HEADWIND' | 'CAUTION';
  newsBias: 'CE' | 'PE' | 'NEUTRAL';
  eventAlert: string | null;
  headlines: NewsHeadlineItem[];
  summary: string;
}

const API_BASE = (
  import.meta.env.VITE_API_BASE ||
  import.meta.env.VITE_BACKEND_URL ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'http://localhost:8787'
    : '')
).replace(/\/+$/, '');

const RESULTS_RE = /\b(q[1-4]|quarter|results?|profit|earnings|revenue|ebitda|net income|dividend|fy2\d)\b/i;
const POLICY_RE = /\b(rbi|sebi|government|govt|ministry|policy|budget|tariff|gst|duty|cabinet|regulat|ban|subsid|f&o|fno|tax)\b/i;
const BULLISH_RE = /\b(surge|jump|beat|order win|win|rally|upgrade|approval|record high|profit up|growth|partnership|launch)\b/i;
const BEARISH_RE = /\b(fall|drop|loss|ban|penalty|probe|raid|downgrade|miss|warn|fire|default|fraud|slump|cut)\b/i;

const NEWS_CACHE = new Map<string, { at: number; items: NewsHeadlineItem[] }>();
const IN_FLIGHT = new Set<string>();

function classifyTag(title: string): NewsTag {
  if (RESULTS_RE.test(title)) return 'RESULTS';
  if (POLICY_RE.test(title)) return 'POLICY';
  return 'NEWS';
}

function classifySentiment(title: string): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  const b = BULLISH_RE.test(title);
  const r = BEARISH_RE.test(title);
  if (b && !r) return 'BULLISH';
  if (r && !b) return 'BEARISH';
  return 'NEUTRAL';
}

/**
 * Non-blocking background fetch for news headlines (if backend /api/news exists).
 * Safe if backend does not expose /api/news yet — falls back cleanly to event/gap checks.
 */
export function prefetchSymbolNews(symbol: string): void {
  const sym = symbol.toUpperCase().trim();
  const cached = NEWS_CACHE.get(sym);
  if (cached && Date.now() - cached.at < 15 * 60_000) return;
  if (IN_FLIGHT.has(sym) || typeof fetch !== 'function') return;

  IN_FLIGHT.add(sym);
  const inst = masterUniverse.getInstrument(sym);
  const name = inst?.name || sym;

  fetch(
    `${API_BASE}/api/news?sym=${encodeURIComponent(sym)}&name=${encodeURIComponent(name)}`,
    { signal: AbortSignal.timeout(5000) }
  )
    .then((r) => (r.ok ? r.json() : null))
    .then((json) => {
      const rawItems = Array.isArray(json?.headlines)
        ? json.headlines
        : Array.isArray(json?.items)
          ? json.items
          : [];
      const parsed: NewsHeadlineItem[] = rawItems.slice(0, 8).map((it: any) => {
        const title = String(it.title || '');
        return {
          title,
          source: String(it.source || 'News'),
          time: String(it.time || ''),
          link: String(it.link || ''),
          tag: classifyTag(title),
          sentiment: classifySentiment(title),
        };
      });
      NEWS_CACHE.set(sym, { at: Date.now(), items: parsed });
    })
    .catch(() => {
      NEWS_CACHE.set(sym, { at: Date.now(), items: [] });
    })
    .finally(() => {
      IN_FLIGHT.delete(sym);
    });
}

/**
 * AGENT 9 (NEWS & EVENTS MONITOR):
 * Evaluates headline tags (RESULTS / POLICY / NEWS), gap shocks (>2.5%),
 * and index expiry-day volatility so the AI Judge never walks blindly into a news spike.
 */
export function runNewsSentimentAgent(params: {
  symbol: string;
  quote: Quote | null;
  targetBias: 'CE' | 'PE' | 'NEUTRAL';
}): NewsAgentReport {
  const sym = params.symbol.toUpperCase().trim();
  const q = params.quote;
  const cached = NEWS_CACHE.get(sym)?.items || [];

  // Trigger async refresh in background without blocking UI render
  prefetchSymbolNews(sym);

  const parts = marketParts(Date.now());
  const weekday = parts.weekday; // 2 = Tue (Nifty), 4 = Thu (Sensex)
  const inst = masterUniverse.getInstrument(sym);
  const isIndex = Boolean(inst?.isIndex);

  let eventAlert: string | null = null;
  if (isIndex && ((sym === 'NIFTY' && weekday === 2) || (sym === 'SENSEX' && weekday === 4))) {
    eventAlert = `${sym} Expiry Day — elevated gamma & premium decay`;
  }

  const gapPct =
    q && q.prevClose > 0 && q.open > 0
      ? ((q.open - q.prevClose) / q.prevClose) * 100
      : 0;
  if (Math.abs(gapPct) >= 2.5) {
    eventAlert = `Large Gap ${gapPct > 0 ? '+' : ''}${gapPct.toFixed(1)}% (Likely Results / News catalyst)`;
  }

  const hasResultsOrPolicy = cached.some((h) => h.tag === 'RESULTS' || h.tag === 'POLICY');
  const bullNews = cached.filter((h) => h.sentiment === 'BULLISH').length;
  const bearNews = cached.filter((h) => h.sentiment === 'BEARISH').length;

  let newsBias: 'CE' | 'PE' | 'NEUTRAL' = 'NEUTRAL';
  if (bullNews > bearNews) newsBias = 'CE';
  else if (bearNews > bullNews) newsBias = 'PE';

  let status: NewsAgentReport['status'] = 'SAFE';
  if (hasResultsOrPolicy || Math.abs(gapPct) >= 3.0) {
    status = 'CAUTION';
  } else if (
    newsBias !== 'NEUTRAL' &&
    params.targetBias !== 'NEUTRAL' &&
    newsBias === params.targetBias
  ) {
    status = 'TAILWIND';
  } else if (
    newsBias !== 'NEUTRAL' &&
    params.targetBias !== 'NEUTRAL' &&
    newsBias !== params.targetBias
  ) {
    status = 'HEADWIND';
  }

  const summary = eventAlert
    ? eventAlert
    : cached.length > 0
      ? `${cached.length} headlines (${bullNews} positive, ${bearNews} negative) · ${
          hasResultsOrPolicy ? 'Results/Policy active' : 'Normal news flow'
        }`
      : 'No shock news or event risk detected';

  return {
    agent: 'NEWS',
    symbol: sym,
    status,
    newsBias,
    eventAlert,
    headlines: cached,
    summary,
  };
}