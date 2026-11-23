/**
 * P5 — build path polylines from intraday candles (Render API) or synthetic fallback.
 * Candle row: [ts, o, h, l, c, vol, oi?]
 */
import { fetchIntradayCandles } from '../../services/candleApi';
import type { FlowStock } from './flowModel';

export type PathPoint = { t: number; yPct: number }; // t 0..1 session, yPct change from open

export function syntheticPath(changePct: number, seed: number): PathPoint[] {
  const pts: PathPoint[] = [{ t: 0, yPct: 0 }];
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const ease = Math.pow(t, 0.85);
    const w = Math.sin(seed * 1.7 + i * 1.3) * changePct * 0.12 * (1 - t * 0.3);
    pts.push({ t, yPct: changePct * ease + w });
  }
  return pts;
}

/** Convert candle closes to % from first open, normalized time 0..1 */
export function candlesToPath(candles: any[]): PathPoint[] | null {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const rows = candles
    .map((c) => {
      if (Array.isArray(c)) {
        return { ts: Number(c[0]), o: Number(c[1]), c: Number(c[4]) };
      }
      return { ts: Number(c.ts ?? c.timestamp), o: Number(c.open), c: Number(c.close) };
    })
    .filter((r) => Number.isFinite(r.ts) && Number.isFinite(r.c));
  if (rows.length < 2) return null;
  rows.sort((a, b) => a.ts - b.ts);
  const open = rows[0].o || rows[0].c;
  if (!(open > 0)) return null;
  const t0 = rows[0].ts;
  const t1 = rows[rows.length - 1].ts;
  const span = Math.max(1, t1 - t0);
  // downsample to ~24 points max
  const step = Math.max(1, Math.floor(rows.length / 24));
  const pts: PathPoint[] = [];
  for (let i = 0; i < rows.length; i += step) {
    const r = rows[i];
    pts.push({ t: (r.ts - t0) / span, yPct: ((r.c - open) / open) * 100 });
  }
  const last = rows[rows.length - 1];
  pts.push({ t: 1, yPct: ((last.c - open) / open) * 100 });
  return pts;
}

/** Fetch paths for top symbols (limit concurrency). Failures → no entry (canvas uses synthetic). */
export async function loadIntradayPaths(
  stocks: FlowStock[],
  keyBySymbol: Record<string, string>,
  limit = 24,
  signal?: AbortSignal
): Promise<Record<string, PathPoint[]>> {
  const top = stocks.slice(0, limit);
  const out: Record<string, PathPoint[]> = {};
  const queue = [...top];
  const workers = 4;

  async function worker() {
    while (queue.length) {
      if (signal?.aborted) return;
      const st = queue.shift();
      if (!st) return;
      const ik = keyBySymbol[st.symbol];
      if (!ik) continue;
      try {
        const res = await fetchIntradayCandles(ik, '1minute', signal);
        if (res.ok && res.candles?.length) {
          const path = candlesToPath(res.candles);
          if (path) out[st.symbol] = path;
        }
      } catch {
        /* ignore single failures */
      }
    }
  }

  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}
