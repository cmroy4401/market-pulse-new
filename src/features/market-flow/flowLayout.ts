export interface LabelAnchor {
  id: string;
  y: number;
}

export interface LabelBounds {
  height: number;
  top: number;
  bottom: number;
}

export function labelCapacity({ height, top, bottom }: LabelBounds): number {
  return Math.max(0, Math.floor((bottom - top) / height) + 1);
}

export function stackLabels(anchors: readonly LabelAnchor[], bounds: LabelBounds): Map<string, number> {
  const { height, top, bottom } = bounds;
  const sorted = [...anchors].sort((a, b) => a.y - b.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  interface Cluster { ids: string[]; wanted: number[]; start: number }
  const clusters: Cluster[] = [];
  const startOf = (cluster: Cluster) => {
    const mean = cluster.wanted.reduce((sum, y, i) => sum + (y - i * height), 0) / cluster.wanted.length;
    const lo = top;
    const hi = bottom - (cluster.ids.length - 1) * height;
    return Math.max(lo, Math.min(hi, mean));
  };
  for (const anchor of sorted) {
    let current: Cluster = { ids: [anchor.id], wanted: [anchor.y], start: 0 };
    current.start = startOf(current);
    let previous = clusters[clusters.length - 1];
    while (previous && previous.start + previous.ids.length * height > current.start + 1e-9) {
      current = { ids: [...previous.ids, ...current.ids], wanted: [...previous.wanted, ...current.wanted], start: 0 };
      current.start = startOf(current);
      clusters.pop();
      previous = clusters[clusters.length - 1];
    }
    clusters.push(current);
  }
  const out = new Map<string, number>();
  for (const cluster of clusters) cluster.ids.forEach((id, i) => out.set(id, cluster.start + i * height));
  return out;
}

export function niceStep(range: number, plotPx: number, minGap: number, candidates: readonly number[]): number {
  for (const step of candidates) if ((range / step) * minGap <= plotPx) return step;
  return candidates[candidates.length - 1];
}

export const CHANGE_STEPS = [0.1, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 50] as const;
export const TIME_STEPS_MIN = [5, 10, 15, 30, 60, 120] as const;

export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)))];
}

export function axisReach(changes: readonly number[], floorPct: number, include = 0): number {
  const sorted = changes.map(Math.abs).sort((a, b) => a - b);
  return Math.max(floorPct * 2, quantile(sorted, 0.99) * 1.06, include * 1.05, 0.2);
}
