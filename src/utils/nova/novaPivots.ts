// src/utils/nova/novaPivots.ts
import type { Candle } from '../../types/nova.types';
import { toMs } from './novaMath';

export interface PivotLevel {
  price: number;
  color: string;
  label: string;
  scope: 'D' | 'W' | 'M' | 'Y';
}

const IST_MS = 19800_000;
const DAY_MS = 86400_000;

function bucketKeyFor(t: number, tf: string): { key: number; scope: PivotLevel['scope'] } {
  const istMs = toMs(t) + IST_MS;
  const dayNum = Math.floor(istMs / DAY_MS);

  if (tf === 'D') {
    // Monday-anchored trading week index
    return { key: Math.floor((dayNum + 3) / 7), scope: 'W' };
  }
  if (tf === 'W') {
    const d = new Date(istMs);
    return { key: d.getUTCFullYear() * 12 + d.getUTCMonth(), scope: 'M' };
  }
  if (tf === 'M') {
    const d = new Date(istMs);
    return { key: d.getUTCFullYear(), scope: 'Y' };
  }
  return { key: dayNum, scope: 'D' };
}

export function computeAccuratePivots(candles: Candle[], timeframe: string): PivotLevel[] {
  if (candles.length < 3) return [];

  const buckets = new Map<number, Candle[]>();
  let scope: PivotLevel['scope'] = 'D';

  for (const c of candles) {
    if (!(c.h > 0) || !(c.l > 0) || c.h < c.l) continue;
    const b = bucketKeyFor(c.t, timeframe);
    scope = b.scope;
    let list = buckets.get(b.key);
    if (!list) {
      list = [];
      buckets.set(b.key, list);
    }
    list.push(c);
  }

  const keys = Array.from(buckets.keys()).sort((a, b) => a - b);
  let prior: Candle[] | undefined;

  if (keys.length >= 2) {
    // On intraday charts, skip a single-bar corrupt/auction fragment if an earlier full day exists
    const candidate = buckets.get(keys[keys.length - 2])!;
    if (scope === 'D' && candidate.length < 2 && keys.length >= 3) {
      prior = buckets.get(keys[keys.length - 3])!;
    } else {
      prior = candidate;
    }
  } else {
    const half = Math.max(1, Math.floor(candles.length * 0.6));
    prior = candles.slice(0, half);
  }

  if (!prior || prior.length === 0) return [];

  const H = Math.max(...prior.map((c) => c.h));
  const L = Math.min(...prior.map((c) => c.l));
  const C = prior[prior.length - 1].c;
  if (!(H > 0) || !(L > 0) || !(C > 0)) return [];

  const PP = (H + L + C) / 3;
  const range = H - L;

  const raw: PivotLevel[] = [
    { price: H + 2 * (PP - L), color: '#b91c1c', label: 'R3', scope },
    { price: PP + range, color: '#dc2626', label: 'R2', scope },
    { price: 2 * PP - L, color: '#f87171', label: 'R1', scope },
    { price: PP, color: '#6366f1', label: 'PP', scope },
    { price: 2 * PP - H, color: '#4ade80', label: 'S1', scope },
    { price: PP - range, color: '#16a34a', label: 'S2', scope },
    { price: L - 2 * (H - PP), color: '#15803d', label: 'S3', scope },
  ];

  return raw.filter((p) => Number.isFinite(p.price) && p.price > 0);
}